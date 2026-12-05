from __future__ import annotations

from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import audit, get_current_user, get_workspace, require_admin
from ..models import ONE_TO_ONE, AuditLog, Chat, Message, StoredFile, User, UserSession, new_invite_code, utcnow
from ..schemas import AdminUserUpdate, WorkspaceUpdate
from ..security import encrypt_text
from ..services import iso, me_user, public_user, workspace_dict

router = APIRouter(prefix="/api", tags=["admin"])


def _revoke_all(db: Session, target: User) -> None:
    now = utcnow()
    for s in db.execute(select(UserSession).where(UserSession.user_id == target.id, UserSession.revoked_at.is_(None))).scalars():
        s.revoked_at = now


@router.get("/workspace")
def workspace(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return workspace_dict(get_workspace(db), user)


@router.patch("/admin/workspace")
def update_workspace(data: WorkspaceUpdate, request: Request, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    ws = get_workspace(db)
    changes = data.model_dump(exclude_unset=True)
    # Ключи внешних сервисов храним зашифрованными и никогда не пишем в журнал.
    for key, field in (("ai_key", "ai_key_enc"), ("gif_key", "gif_key_enc"), ("smtp_password", "smtp_password_enc")):
        if key in changes:
            value = (changes.pop(key) or "").strip()
            setattr(ws, field, encrypt_text(value) if value else None)
            changes[key] = "задан" if value else "удалён"
    for key, value in changes.items():
        if key in ("ai_key", "gif_key", "smtp_password"):
            continue
        if key in ("smtp_host", "smtp_user", "smtp_from"):
            value = (value or "").strip() or None
            setattr(ws, key, value)
            continue
        if key == "app_url":
            value = (value or "").strip().rstrip("/") or None
            if value and not (value.startswith("https://") or value.startswith("http://localhost")):
                raise HTTPException(status.HTTP_400_BAD_REQUEST, "Адрес сайта должен начинаться с https://")
            ws.app_url = value
            continue
        if key == "quiet_tz" and value is not None:
            from zoneinfo import ZoneInfo

            try:
                ZoneInfo(value)
            except Exception as exc:  # noqa: BLE001
                raise HTTPException(status.HTTP_400_BAD_REQUEST, "Неизвестный часовой пояс") from exc
        if key == "allowed_email_domain":
            value = (value or "").strip().lstrip("@").lower() or None
        if value is not None or key == "allowed_email_domain":
            setattr(ws, key, value)
    audit(db, request, admin, "workspace.updated", ", ".join(f"{k}={v}" for k, v in changes.items()))
    db.commit()
    return workspace_dict(ws, admin)


@router.post("/admin/workspace/invite/rotate")
def rotate_invite(request: Request, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    ws = get_workspace(db)
    ws.invite_code = new_invite_code()
    audit(db, request, admin, "workspace.invite_rotated")
    db.commit()
    return workspace_dict(ws, admin)


@router.get("/admin/overview")
def overview(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    now = utcnow()
    return {
        "users": db.scalar(select(func.count(User.id))) or 0,
        "active_users": db.scalar(select(func.count(User.id)).where(User.is_active.is_(True))) or 0,
        "online": db.scalar(select(func.count(User.id)).where(User.last_seen_at > now - timedelta(seconds=60))) or 0,
        "chats": db.scalar(select(func.count(Chat.id))) or 0,
        "groups": db.scalar(select(func.count(Chat.id)).where(Chat.type.not_in(ONE_TO_ONE))) or 0,
        "messages": db.scalar(select(func.count(Message.id)).where(Message.deleted_at.is_(None))) or 0,
        "messages_today": db.scalar(select(func.count(Message.id)).where(Message.created_at > now - timedelta(days=1))) or 0,
        "files": db.scalar(select(func.count(StoredFile.id))) or 0,
        "storage_bytes": db.scalar(select(func.coalesce(func.sum(StoredFile.size), 0))) or 0,
        "failed_logins_24h": db.scalar(
            select(func.count(AuditLog.id)).where(AuditLog.action.in_(["auth.failed", "auth.locked"]), AuditLog.created_at > now - timedelta(days=1))
        )
        or 0,
    }


@router.get("/admin/users")
def admin_users(_: User = Depends(require_admin), db: Session = Depends(get_db)):
    users = db.execute(select(User).order_by(User.created_at)).scalars()
    return [{**public_user(u), "email": u.email, "created_at": iso(u.created_at), "last_seen_at": iso(u.last_seen_at)} for u in users]


@router.patch("/admin/users/{user_id}")
def admin_update_user(user_id: str, data: AdminUserUpdate, request: Request, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    target = db.get(User, user_id)
    if target is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Пользователь не найден")
    changes = data.model_dump(exclude_unset=True)
    # Дата приёма — не права доступа: её администратор может указать любому, в том числе себе.
    if set(changes) != {"hired_at"}:
        if target.role == "owner" or (target.role == "admin" and admin.role != "owner"):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Недостаточно прав для изменения этого пользователя")
        if target.id == admin.id:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Нельзя изменить собственные права")
    if "role" in changes and changes["role"] and admin.role != "owner":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Назначать администраторов может только владелец")
    for key, value in changes.items():
        if key == "hired_at":
            target.hired_at = value or None
        elif value is not None:
            setattr(target, key, value)
    if changes.get("is_active") is False:
        target.token_version += 1  # блокировка мгновенно завершает все сеансы
        _revoke_all(db, target)
    audit(db, request, admin, "admin.user_updated", f"{target.username}: " + ", ".join(f"{k}={v}" for k, v in changes.items()))
    db.commit()
    return {**me_user(target), "online": public_user(target)["online"]}


@router.post("/admin/users/{user_id}/revoke-sessions")
def revoke_sessions(user_id: str, request: Request, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    target = db.get(User, user_id)
    if target is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Пользователь не найден")
    if target.role == "owner" and admin.role != "owner":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Недостаточно прав")
    target.token_version += 1
    _revoke_all(db, target)
    audit(db, request, admin, "admin.sessions_revoked", target.username)
    db.commit()
    return {"ok": True}


@router.get("/admin/audit")
def audit_log(
    limit: int = Query(100, ge=1, le=500),
    action: str | None = Query(None, max_length=48),
    _: User = Depends(require_admin),
    db: Session = Depends(get_db),
):
    q = select(AuditLog).order_by(AuditLog.id.desc()).limit(limit)
    if action:
        q = q.where(AuditLog.action.like(f"{action}%"))
    return [
        {
            "id": a.id,
            "actor_id": a.actor_id,
            "actor_name": a.actor_name,
            "action": a.action,
            "target": a.target,
            "ip": a.ip,
            "user_agent": a.user_agent,
            "created_at": iso(a.created_at),
        }
        for a in db.execute(q).scalars()
    ]
