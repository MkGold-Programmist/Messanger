from __future__ import annotations

import hmac
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..config import settings
from ..database import get_db
from ..deps import audit, client_ip, get_current_user, get_workspace
from ..models import AuditLog, Chat, ChatMember, User, utcnow
from ..schemas import ChangePasswordIn, LoginIn, RegisterIn
from ..security import create_access_token, hash_password, verify_password
from ..services import add_system_message, me_user, workspace_dict

router = APIRouter(prefix="/api", tags=["auth"])


def _auth_response(user: User, ws) -> dict:
    return {"access_token": create_access_token(user.id, user.token_version), "token_type": "bearer", "user": me_user(user), "workspace": workspace_dict(ws, user)}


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
def register(data: RegisterIn, request: Request, db: Session = Depends(get_db)):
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
    db.commit()
    return _auth_response(user, ws)


@router.post("/auth/login")
def login(data: LoginIn, request: Request, db: Session = Depends(get_db)):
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
    db.commit()
    return _auth_response(user, get_workspace(db))


@router.get("/auth/me")
def me(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return {"user": me_user(user), "workspace": workspace_dict(get_workspace(db), user)}


@router.post("/auth/logout-all")
def logout_all(request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Завершить все сеансы на всех устройствах (старые токены перестают работать)."""
    user.token_version += 1
    audit(db, request, user, "auth.logout_all", user.username)
    db.commit()
    return _auth_response(user, get_workspace(db))


@router.post("/auth/change-password")
def change_password(data: ChangePasswordIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not verify_password(data.current_password, user.password_hash):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Текущий пароль указан неверно")
    user.password_hash = hash_password(data.new_password)
    user.token_version += 1
    audit(db, request, user, "auth.password_changed", user.username)
    db.commit()
    return _auth_response(user, get_workspace(db))
