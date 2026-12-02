from __future__ import annotations

import hmac
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..config import settings
from ..database import get_db
from ..deps import audit, client_ip, get_current_user, get_workspace
from ..models import AuditLog, Chat, ChatMember, User, UserSession, utcnow
from ..schemas import ChangePasswordIn, LoginIn, RegisterIn
from ..security import create_access_token, hash_password, hash_refresh_token, new_refresh_token, verify_password
from ..services import add_system_message, iso, me_user, workspace_dict

router = APIRouter(prefix="/api", tags=["auth"])


REFRESH_COOKIE = "bastion_rt"
REUSE_GRACE = timedelta(seconds=30)  # параллельные обновления из нескольких вкладок


def _is_https(request: Request) -> bool:
    return request.url.scheme == "https" or request.headers.get("x-forwarded-proto", "").startswith("https")


def _set_refresh_cookie(response: Response, request: Request, token: str) -> None:
    response.set_cookie(
        REFRESH_COOKIE,
        token,
        max_age=settings.refresh_days * 86400,
        httponly=True,  # JavaScript (и любой внедрённый скрипт) не видит токен
        secure=_is_https(request),
        samesite="strict",  # чужие сайты не могут отправить запрос с этой cookie
        path="/api/auth",
    )


def _start_session(db: Session, user: User, request: Request, response: Response) -> UserSession:
    token, digest = new_refresh_token()
    now = utcnow()
    session = UserSession(
        user_id=user.id,
        refresh_hash=digest,
        user_agent=request.headers.get("user-agent", "")[:255],
        ip=client_ip(request),
        created_at=now,
        last_used_at=now,
        expires_at=now + timedelta(days=settings.refresh_days),
    )
    db.add(session)
    db.flush()
    _set_refresh_cookie(response, request, token)
    return session


def _auth_response(user: User, ws, session: UserSession) -> dict:
    return {
        "access_token": create_access_token(user.id, user.token_version, session.id),
        "token_type": "bearer",
        "expires_in": settings.access_token_minutes * 60,
        "user": me_user(user),
        "workspace": workspace_dict(ws, user),
    }


def _ensure_saved_chat(db: Session, user: User) -> None:
    """У каждого есть «Избранное» — личный чат с самим собой, как в Telegram."""
    key = f"{user.id}:{user.id}"
    if db.execute(select(Chat.id).where(Chat.direct_key == key)).first():
        return
    chat = Chat(type="direct", direct_key=key, created_by=user.id)
    db.add(chat)
    db.flush()
    db.add(ChatMember(chat_id=chat.id, user_id=user.id, role="owner"))


def _create_news_channel(db: Session, owner: User, company: str) -> None:
    """При создании компании сразу появляется канал новостей, куда попадает каждый сотрудник."""
    chat = Chat(type="channel", title="Новости компании", description=f"Официальные объявления «{company}»", created_by=owner.id, only_admins_post=True, auto_join=True)
    db.add(chat)
    db.flush()
    db.add(ChatMember(chat_id=chat.id, user_id=owner.id, role="owner"))
    add_system_message(db, chat, "Канал создан. Сюда автоматически попадает каждый новый сотрудник.")


@router.get("/workspace/public")
def workspace_public(db: Session = Depends(get_db)):
    ws = get_workspace(db)
    users_count = db.scalar(select(func.count(User.id))) or 0
    return {
        "name": ws.name,
        "needs_setup": users_count == 0,
        "setup_code_required": users_count == 0 and bool(settings.setup_code),
        "registration_open": ws.registration_open,
        "allowed_email_domain": ws.allowed_email_domain,
    }


@router.post("/auth/register", status_code=201)
def register(data: RegisterIn, request: Request, response: Response, db: Session = Depends(get_db)):
    ws = get_workspace(db)
    is_first = (db.scalar(select(func.count(User.id))) or 0) == 0

    if is_first:
        if settings.setup_code and not hmac.compare_digest(settings.setup_code, (data.setup_code or "").strip()):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Неверный код первичной настройки (SETUP_CODE)")
        if data.workspace_name:
            ws.name = data.workspace_name.strip()
    else:
        if not ws.registration_open:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Регистрация закрыта администратором")
        code = (data.invite_code or "").strip().upper()
        if not hmac.compare_digest(code, ws.invite_code.upper()):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Неверный код приглашения компании")
        if ws.allowed_email_domain and not data.email.endswith("@" + ws.allowed_email_domain.lower().lstrip("@")):
            raise HTTPException(status.HTTP_403_FORBIDDEN, f"Разрешены только адреса @{ws.allowed_email_domain}")

    if db.execute(select(User.id).where(User.username == data.username)).first():
        raise HTTPException(status.HTTP_409_CONFLICT, "Это имя пользователя уже занято")
    if db.execute(select(User.id).where(User.email == data.email)).first():
        raise HTTPException(status.HTTP_409_CONFLICT, "Этот email уже зарегистрирован")

    user = User(
        username=data.username,
        email=data.email,
        display_name=data.display_name,
        password_hash=hash_password(data.password),
        role="owner" if is_first else "member",
        last_seen_at=utcnow(),
    )
    db.add(user)
    db.flush()
    _ensure_saved_chat(db, user)
    if is_first:
        _create_news_channel(db, user, ws.name)
    else:
        for chat in db.execute(select(Chat).where(Chat.auto_join.is_(True))).scalars():
            # Тихо: в большой компании системные «X вступил(а)» засоряли бы ленту.
            db.add(ChatMember(chat_id=chat.id, user_id=user.id, role="member"))
    audit(db, request, user, "workspace.create" if is_first else "user.register", user.username)
    session = _start_session(db, user, request, response)
    db.commit()
    return _auth_response(user, ws, session)


@router.post("/auth/login")
def login(data: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    # Защита от перебора с одного адреса по разным логинам: >20 ошибок за 15 минут — пауза.
    ip = client_ip(request)
    if ip:
        recent = db.scalar(
            select(func.count(AuditLog.id)).where(
                AuditLog.ip == ip, AuditLog.action.in_(["auth.failed", "auth.locked"]), AuditLog.created_at > utcnow() - timedelta(minutes=15)
            )
        ) or 0
        if recent >= 20:
            raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Слишком много неудачных попыток с вашего адреса. Подождите 15 минут.")
    ident = data.login.strip().lower().lstrip("@")
    user = db.execute(select(User).where(or_(User.username == ident, User.email == ident))).scalar_one_or_none()
    invalid = HTTPException(status.HTTP_401_UNAUTHORIZED, "Неверный логин или пароль")
    if user is None:
        audit(db, request, None, "auth.failed", ident)
        db.commit()
        raise invalid

    now = utcnow()
    if user.locked_until and user.locked_until > now:
        minutes = max(1, int((user.locked_until - now).total_seconds() // 60) + 1)
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, f"Слишком много попыток. Попробуйте через {minutes} мин.")

    if not verify_password(data.password, user.password_hash):
        user.failed_logins += 1
        if user.failed_logins >= settings.max_login_attempts:
            user.locked_until = now + timedelta(minutes=settings.lock_minutes)
            user.failed_logins = 0
            audit(db, request, user, "auth.locked", user.username)
        else:
            audit(db, request, user, "auth.failed", user.username)
        db.commit()
        raise invalid

    if not user.is_active:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Учётная запись заблокирована администратором")

    user.failed_logins = 0
    user.locked_until = None
    user.last_seen_at = now
    _ensure_saved_chat(db, user)
    audit(db, request, user, "auth.login", user.username)
    session = _start_session(db, user, request, response)
    db.commit()
    return _auth_response(user, get_workspace(db), session)


@router.get("/auth/me")
def me(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return {"user": me_user(user), "workspace": workspace_dict(get_workspace(db), user)}


@router.post("/auth/refresh")
def refresh(request: Request, response: Response, db: Session = Depends(get_db)):
    """Новый access-токен по refresh-cookie. Токен в cookie каждый раз меняется."""
    if request.headers.get("x-bastion") != "1":
        # Собственный заголовок нельзя отправить с чужого сайта без CORS-разрешения.
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Запрос отклонён")
    token = request.cookies.get(REFRESH_COOKIE)
    gone = HTTPException(status.HTTP_401_UNAUTHORIZED, "Сеанс завершён. Войдите снова.")
    if not token:
        raise gone
    digest = hash_refresh_token(token)
    now = utcnow()
    session = db.execute(select(UserSession).where(UserSession.refresh_hash == digest)).scalar_one_or_none()
    rotate = True
    if session is None:
        session = db.execute(select(UserSession).where(UserSession.prev_hash == digest)).scalar_one_or_none()
        if session is None:
            raise gone
        if session.rotated_at and now - session.rotated_at <= REUSE_GRACE and session.revoked_at is None:
            rotate = False  # соседняя вкладка только что обновила токен — это не кража
        else:
            # Старый refresh-токен пришёл повторно: его украли. Завершаем сеанс.
            session.revoked_at = now
            audit(db, request, db.get(User, session.user_id), "auth.refresh_reuse", session.id)
            db.commit()
            raise gone
    user = db.get(User, session.user_id)
    if session.revoked_at or session.expires_at <= now or user is None or not user.is_active:
        raise gone
    if rotate:
        new_token, new_digest = new_refresh_token()
        session.prev_hash = session.refresh_hash
        session.refresh_hash = new_digest
        session.rotated_at = now
        _set_refresh_cookie(response, request, new_token)
    session.last_used_at = now
    session.ip = client_ip(request)
    user.last_seen_at = now
    db.commit()
    return _auth_response(user, get_workspace(db), session)


def _current_session(request: Request) -> UserSession:
    return request.state.session


@router.post("/auth/logout")
def logout(request: Request, response: Response, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    session = _current_session(request)
    session.revoked_at = utcnow()
    db.commit()
    response.delete_cookie(REFRESH_COOKIE, path="/api/auth")
    return {"ok": True}


def _device_label(ua: str | None) -> str:
    ua = ua or ""
    os_name = next((n for k, n in (("iPhone", "iPhone"), ("iPad", "iPad"), ("Android", "Android"), ("Mac OS", "macOS"), ("Windows", "Windows"), ("Linux", "Linux")) if k in ua), "неизвестное устройство")
    browser = next((n for k, n in (("Edg/", "Edge"), ("YaBrowser", "Яндекс Браузер"), ("OPR/", "Opera"), ("Firefox", "Firefox"), ("Chrome", "Chrome"), ("Safari", "Safari")) if k in ua), "Приложение")
    return f"{browser}, {os_name}"


@router.get("/auth/sessions")
def sessions(request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    current = _current_session(request)
    rows = db.execute(
        select(UserSession)
        .where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None), UserSession.expires_at > utcnow())
        .order_by(UserSession.last_used_at.desc())
    ).scalars()
    return [
        {
            "id": s.id,
            "device": _device_label(s.user_agent),
            "ip": s.ip,
            "created_at": iso(s.created_at),
            "last_used_at": iso(s.last_used_at),
            "current": s.id == current.id,
        }
        for s in rows
    ]


@router.delete("/auth/sessions/{session_id}")
def end_session(session_id: str, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    target = db.get(UserSession, session_id)
    if target is None or target.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Сеанс не найден")
    target.revoked_at = utcnow()
    audit(db, request, user, "auth.session_ended", _device_label(target.user_agent))
    db.commit()
    return {"ok": True}


def _revoke_other_sessions(db: Session, user: User, keep: UserSession | None) -> None:
    now = utcnow()
    for s in db.execute(select(UserSession).where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None))).scalars():
        if keep is None or s.id != keep.id:
            s.revoked_at = now


@router.post("/auth/logout-all")
def logout_all(request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Завершить все сеансы, кроме текущего (как «Завершить другие сеансы» в Telegram)."""
    current = _current_session(request)
    _revoke_other_sessions(db, user, current)
    user.token_version += 1  # старые access-токены перестают работать сразу
    audit(db, request, user, "auth.logout_all", user.username)
    db.commit()
    return _auth_response(user, get_workspace(db), current)


@router.post("/auth/change-password")
def change_password(data: ChangePasswordIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not verify_password(data.current_password, user.password_hash):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Текущий пароль указан неверно")
    current = _current_session(request)
    user.password_hash = hash_password(data.new_password)
    _revoke_other_sessions(db, user, current)
    user.token_version += 1
    audit(db, request, user, "auth.password_changed", user.username)
    db.commit()
    return _auth_response(user, get_workspace(db), current)
