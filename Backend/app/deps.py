from __future__ import annotations

from datetime import timedelta

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from .database import get_db
from .models import AuditLog, Chat, ChatMember, User, UserSession, Workspace, utcnow
from .security import decode_access_token

bearer = HTTPBearer(auto_error=False)


def get_workspace(db: Session) -> Workspace:
    ws = db.get(Workspace, 1)
    if ws is None:
        ws = Workspace(id=1)
        db.add(ws)
        db.commit()
    return ws


def client_ip(request: Request | None) -> str | None:
    if request is None:
        return None
    # Vercel сам выставляет x-real-ip (клиент не может его подделать) — он в приоритете.
    real = request.headers.get("x-real-ip")
    if real:
        return real.strip()[:64]
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()[:64]
    return request.client.host if request.client else None


def audit(db: Session, request: Request | None, actor: User | None, action: str, target: str | None = None) -> None:
    db.add(
        AuditLog(
            actor_id=actor.id if actor else None,
            actor_name=actor.display_name if actor else None,
            action=action,
            target=(target or "")[:255] or None,
            ip=client_ip(request),
            user_agent=(request.headers.get("user-agent", "")[:255] if request else None),
        )
    )


def get_session_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> User:
    unauthorized = HTTPException(status.HTTP_401_UNAUTHORIZED, "Требуется вход", headers={"WWW-Authenticate": "Bearer"})
    if credentials is None:
        raise unauthorized
    payload = decode_access_token(credentials.credentials)
    if not payload:
        raise unauthorized
    row = db.execute(
        select(User, UserSession, Workspace.require_2fa)
        .join(UserSession, UserSession.user_id == User.id)
        .outerjoin(Workspace, Workspace.id == 1)
        .where(User.id == payload.get("sub"), UserSession.id == payload.get("sid"))
    ).first()
    if row is None:
        raise unauthorized
    user, session, require_2fa = row
    now = utcnow()
    if not user.is_active or user.token_version != payload.get("ver"):
        raise unauthorized
    if session.revoked_at is not None or session.expires_at <= now:
        raise unauthorized
    request.state.require_2fa = bool(require_2fa)
    request.state.session = session
    request.state.language = user.language
    if now - session.last_used_at > timedelta(minutes=2):
        session.last_used_at = now
        session.ip = client_ip(request)

    if user.last_seen_at is None or now - user.last_seen_at > timedelta(seconds=20):
        user.last_seen_at = now
    if db.dirty:
        db.commit()
    return user


def check_enrollment(user: User, required: bool) -> None:
    if required and not user.totp_enabled:
        raise HTTPException(status.HTTP_403_FORBIDDEN, {
            "code": "setup_2fa", "message": "Настройте двухэтапную проверку",
        })


def get_current_user(request: Request, user: User = Depends(get_session_user)) -> User:
    check_enrollment(user, request.state.require_2fa)
    return user


def require_admin(user: User = Depends(get_current_user)) -> User:
    if user.role not in ("owner", "admin"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Нужны права администратора")
    return user


def get_membership(db: Session, chat_id: str, user: User) -> tuple[Chat, ChatMember]:
    row = db.execute(
        select(Chat, ChatMember)
        .join(ChatMember, ChatMember.chat_id == Chat.id)
        .where(Chat.id == chat_id, ChatMember.user_id == user.id)
    ).first()
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Чат не найден")
    return row[0], row[1]
