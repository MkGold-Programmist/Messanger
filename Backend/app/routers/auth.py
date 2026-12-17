from __future__ import annotations

import hmac
import json
from datetime import timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..i18n import language_for, tr, Phrase
from .. import totp
from ..config import settings
from ..database import get_db
from ..deps import audit, client_ip, get_current_user, get_session_user, get_workspace
from ..models import AuditLog, Chat, ChatMember, User, UserSession, utcnow
from ..schemas import ChangePasswordIn, CodeIn, Disable2faIn, LoginIn, MfaLoginIn, NotMeIn, RegisterIn
from ..security import burn_password_check, password_problem, sign_not_me, verify_not_me, create_access_token, create_mfa_token, decode_mfa_token, decrypt_text, encrypt_text, hash_password, hash_refresh_token, new_refresh_token, verify_password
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
        "password_reset_email": _reset_by_email(ws),
    }


def _reset_by_email(ws) -> bool:
    from .. import mailer

    cfg = mailer.config(ws)
    return cfg is not None and cfg.app_url is not None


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
            raise HTTPException(status.HTTP_403_FORBIDDEN, Phrase("Разрешены только адреса @{value}", value=ws.allowed_email_domain))

    weak = password_problem(data.password, data.username, data.email, data.display_name)
    if weak:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, weak)
    if db.execute(select(User.id).where(User.username == data.username)).first():
        raise HTTPException(status.HTTP_409_CONFLICT, "Это имя пользователя уже занято")
    if db.execute(select(User.id).where(User.email == data.email)).first():
        raise HTTPException(status.HTTP_409_CONFLICT, "Этот email уже зарегистрирован")

    user = User(
        username=data.username,
        email=data.email,
        display_name=data.display_name,
        language=language_for(request),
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
def login(data: LoginIn, request: Request, response: Response, background: BackgroundTasks, db: Session = Depends(get_db)):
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
        burn_password_check(data.password)  # одинаковое время ответа для существующих и несуществующих логинов
        audit(db, request, None, "auth.failed", ident)
        db.commit()
        raise invalid

    now = utcnow()
    if user.locked_until and user.locked_until > now:
        minutes = max(1, int((user.locked_until - now).total_seconds() // 60) + 1)
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, Phrase("Слишком много попыток. Попробуйте через {value} мин.", value=minutes))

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
    if user.totp_enabled:
        # Пароль верный — но вход завершится только после кода из приложения.
        db.commit()
        return {"mfa_required": True, "mfa_token": create_mfa_token(user.id)}
    return _finish_login(db, request, response, user, background)


def _finish_login(db: Session, request: Request, response: Response, user: User, background: BackgroundTasks | None = None) -> dict:
    now = utcnow()
    user.last_seen_at = now
    _ensure_saved_chat(db, user)
    audit(db, request, user, "auth.login", user.username)
    session = _start_session(db, user, request, response)
    alert = _login_alert(db, request, user, session)
    db.commit()
    if alert and background is not None:
        background.add_task(_send_login_alert, user.id, alert)
    return _auth_response(user, get_workspace(db), session)


def _net(ip: str | None) -> str:
    """Подсеть адреса: смена IP внутри одного провайдера/офиса не считается новым местом."""
    if not ip:
        return ""
    return ".".join(ip.split(".")[:3]) if "." in ip else ":".join(ip.split(":")[:4])


def _login_alert(db: Session, request: Request, user: User, session: UserSession) -> dict | None:
    """Вход с нового устройства или из новой сети — сообщение в «Избранное» + push + письмо.
    В отличие от «просто уведомления», в нём есть ссылка «Это не я», которая
    одним нажатием завершает чужой сеанс — даже с другого устройства, без входа."""
    now = utcnow()
    label, net = _device_label(session.user_agent), _net(session.ip)
    prev = db.execute(
        select(UserSession.user_agent, UserSession.ip).where(
            UserSession.user_id == user.id, UserSession.id != session.id, UserSession.created_at > now - timedelta(days=120)
        )
    ).all()
    if not prev:
        return None  # самый первый вход — сравнивать не с чем
    if any(_device_label(ua) == label and _net(ip) == net for ua, ip in prev):
        return None
    from .. import mailer

    ws = get_workspace(db)
    base = mailer.app_url(ws) or ""
    link = f"{base}/not-me?t={sign_not_me(user.id, session.id)}"
    where = f" · IP {session.ip}" if session.ip else ""
    label = ", ".join(tr(user.language, part) for part in label.split(", "))
    text = "\n".join([
        tr(user.language, "🔐 Новый вход в ваш аккаунт: {device}.", device=label + where),
        tr(user.language, "Если это были вы — ничего делать не нужно."),
        tr(user.language, "Если нет — нажмите «Это не я», мы сразу завершим этот сеанс: {link}", link=link),
    ])
    saved = db.execute(select(Chat).where(Chat.direct_key == f"{user.id}:{user.id}")).scalar_one_or_none()
    if saved is not None:
        msg = add_system_message(db, saved, text)
        msg.kind = "text"
        msg.bot_name = tr(user.language, "Безопасность")
    audit(db, request, user, "auth.new_device", f"{label}{where}")
    return {"label": label, "ip": session.ip, "link": link, "email": user.email, "name": user.display_name, "company": ws.name, "language": user.language}


def _send_login_alert(user_id: str, alert: dict) -> None:
    from .. import mailer, notify
    from ..database import SessionLocal

    try:
        notify.deliver_simple(SessionLocal, [user_id], {"title": Phrase("Новый вход в аккаунт"), "body": Phrase("{device}. Не вы? Откройте «Избранное».", device=alert["label"] + (" · " + alert["ip"] if alert["ip"] else "")), "url": "/settings", "tag": "login-alert"})
    except Exception:  # noqa: BLE001 — оповещение не должно ломать вход
        pass
    with SessionLocal() as db:
        cfg = mailer.config(get_workspace(db))
    if cfg is not None and alert["link"].startswith("http"):
        try:
            subject, text, html = mailer.new_login_email(alert["company"], alert["name"], alert["label"], alert["ip"], alert["link"], alert["language"])
            mailer.send(cfg, alert["email"], subject, text, html, alert["company"])
        except Exception:  # noqa: BLE001
            pass


@router.post("/auth/not-me")
def not_me(data: NotMeIn, request: Request, db: Session = Depends(get_db)):
    """«Это не я»: завершает подозрительный сеанс по подписанной ссылке из оповещения."""
    parsed = verify_not_me(data.token)
    if parsed is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Ссылка устарела или повреждена")
    user_id, session_id = parsed
    user, target = db.get(User, user_id), db.get(UserSession, session_id)
    if user is None or target is None or target.user_id != user.id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Ссылка устарела или повреждена")
    already = target.revoked_at is not None
    if not already:
        target.revoked_at = utcnow()
        user.token_version += 1  # выданные этому сеансу access-токены перестают работать сразу
        audit(db, request, user, "auth.not_me", _device_label(target.user_agent))
        db.commit()
    return {"ok": True, "already": already, "device": _device_label(target.user_agent), "username": user.username}


def _check_second_factor(db: Session, user: User, code: str) -> bool:
    """Код из приложения или одноразовый резервный код."""
    if not user.totp_secret:
        return False
    step = totp.verify(decrypt_text(user.totp_secret), code, user.totp_last_step)
    if step is not None:
        user.totp_last_step = step
        return True
    codes = json.loads(user.backup_codes or "[]")
    digest = totp.hash_backup(code)
    if digest in codes:
        codes.remove(digest)  # резервный код одноразовый
        user.backup_codes = json.dumps(codes)
        return True
    return False


@router.post("/auth/login/2fa")
def login_second_factor(data: MfaLoginIn, request: Request, response: Response, background: BackgroundTasks, db: Session = Depends(get_db)):
    user_id = decode_mfa_token(data.mfa_token)
    user = db.get(User, user_id) if user_id else None
    if user is None or not user.is_active or not user.totp_enabled:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Вход устарел. Введите пароль ещё раз.")
    now = utcnow()
    if user.locked_until and user.locked_until > now:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Слишком много попыток. Попробуйте позже.")
    if not _check_second_factor(db, user, data.code):
        user.failed_logins += 1
        if user.failed_logins >= settings.max_login_attempts:
            user.locked_until = now + timedelta(minutes=settings.lock_minutes)
            user.failed_logins = 0
        audit(db, request, user, "auth.2fa_failed", user.username)
        db.commit()
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Неверный код")
    user.failed_logins = 0
    return _finish_login(db, request, response, user, background)


@router.post("/auth/2fa/setup")
def setup_2fa(user: User = Depends(get_session_user), db: Session = Depends(get_db)):
    """Шаг 1: секрет для приложения-аутентификатора (QR-код строит клиент)."""
    if user.totp_enabled:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Двухэтапная проверка уже включена")
    secret = totp.new_secret()
    user.totp_secret = encrypt_text(secret)
    db.commit()
    return {"secret": secret, "uri": totp.otpauth_uri(secret, user.email, f"CompWork · {get_workspace(db).name}")}


@router.post("/auth/2fa/enable")
def enable_2fa(data: CodeIn, request: Request, user: User = Depends(get_session_user), db: Session = Depends(get_db)):
    """Шаг 2: подтверждаем кодом из приложения и выдаём резервные коды (показываются один раз)."""
    if user.totp_enabled or not user.totp_secret:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Сначала начните настройку")
    step = totp.verify(decrypt_text(user.totp_secret), data.code)
    if step is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Код не подошёл. Проверьте время на телефоне и попробуйте снова.")
    codes = totp.new_backup_codes()
    user.totp_enabled = True
    user.totp_last_step = step
    user.backup_codes = json.dumps([totp.hash_backup(c) for c in codes])
    audit(db, request, user, "auth.2fa_enabled", user.username)
    db.commit()
    return {"backup_codes": codes, "user": me_user(user)}


@router.post("/auth/2fa/disable")
def disable_2fa(data: Disable2faIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not user.totp_enabled:
        return {"user": me_user(user)}
    if get_workspace(db).require_2fa:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Политика компании требует двухэтапную проверку")
    if not verify_password(data.password, user.password_hash) or not _check_second_factor(db, user, data.code):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Неверный пароль или код")
    user.totp_enabled = False
    user.totp_secret = None
    user.backup_codes = None
    audit(db, request, user, "auth.2fa_disabled", user.username)
    db.commit()
    return {"user": me_user(user)}


@router.get("/auth/me")
def me(user: User = Depends(get_session_user), db: Session = Depends(get_db)):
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
def logout(request: Request, response: Response, user: User = Depends(get_session_user), db: Session = Depends(get_db)):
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
    weak = password_problem(data.new_password, user.username, user.email, user.display_name)
    if weak:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, weak)
    current = _current_session(request)
    user.password_hash = hash_password(data.new_password)
    _revoke_other_sessions(db, user, current)
    user.token_version += 1
    audit(db, request, user, "auth.password_changed", user.username)
    db.commit()
    return _auth_response(user, get_workspace(db), current)
