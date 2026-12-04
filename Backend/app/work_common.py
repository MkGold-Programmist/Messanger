"""Общие помощники рабочих модулей (задачи, CRM, календарь, учёт времени)."""
from __future__ import annotations

from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import User
from .security import decrypt_text, encrypt_text
from .services import availability, is_online, iso, user_avatar


def enc(text: str | None) -> str | None:
    text = (text or "").strip()
    return encrypt_text(text) if text else None


def dec(value: str | None) -> str | None:
    return decrypt_text(value) if value else None


def is_admin(user: User) -> bool:
    return user.role in ("owner", "admin")


def mini_user(u: User | None) -> dict | None:
    if u is None:
        return None
    return {
        "id": u.id,
        "display_name": u.display_name,
        "username": u.username,
        "avatar": user_avatar(u),
        "position": u.position,
        "department": u.department,
        "online": is_online(u) if u.show_last_seen else None,
        **availability(u),
    }


def users_map(db: Session, ids) -> dict[str, User]:
    ids = {i for i in ids if i}
    if not ids:
        return {}
    return {u.id: u for u in db.execute(select(User).where(User.id.in_(ids))).scalars()}


def active_user(db: Session, user_id: str | None, what: str = "Сотрудник") -> User:
    u = db.get(User, user_id) if user_id else None
    if u is None or not u.is_active:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"{what} не найден")
    return u


def aware(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def user_tz(user: User) -> ZoneInfo:
    try:
        return ZoneInfo(user.timezone or "UTC")
    except Exception:  # noqa: BLE001
        return ZoneInfo("UTC")


__all__ = ["enc", "dec", "is_admin", "mini_user", "users_map", "active_user", "aware", "user_tz", "iso"]
