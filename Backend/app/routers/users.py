from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import audit, get_current_user
from ..models import ChatMember, User
from ..schemas import ProfileUpdate
from ..services import me_user, public_user, set_image, utcnow

router = APIRouter(prefix="/api/users", tags=["users"])


@router.get("")
def directory(q: str = Query("", max_length=64), limit: int = Query(50, ge=1, le=200), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Справочник сотрудников компании."""
    stmt = select(User).where(User.is_active.is_(True), User.id != user.id)
    term = q.strip().lstrip("@").lower()
    if term:
        like = f"%{term}%"
        stmt = stmt.where(
            or_(
                func.lower(User.username).like(like),
                func.lower(User.display_name).like(like),
                func.lower(func.coalesce(User.department, "")).like(like),
                func.lower(func.coalesce(User.position, "")).like(like),
            )
        )
    users = db.execute(stmt.order_by(User.display_name).limit(limit)).scalars().all()
    return [public_user(u) for u in users]


@router.get("/{user_id}")
def get_user(user_id: str, _: User = Depends(get_current_user), db: Session = Depends(get_db)):
    target = db.get(User, user_id)
    if target is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Пользователь не найден")
    return public_user(target)


@router.patch("/me")
def update_me(data: ProfileUpdate, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    changes = data.model_dump(exclude_unset=True)
    if changes.get("language") is None:
        changes.pop("language", None)
    avatar_before, name_before = user.avatar_v, user.display_name
    if "username" in changes and changes["username"] != user.username:
        if db.execute(select(User.id).where(User.username == changes["username"], User.id != user.id)).first():
            raise HTTPException(status.HTTP_409_CONFLICT, "Это имя пользователя уже занято")
    if "email" in changes and changes["email"] != user.email:
        if db.execute(select(User.id).where(User.email == changes["email"], User.id != user.id)).first():
            raise HTTPException(status.HTTP_409_CONFLICT, "Этот email уже зарегистрирован")
        audit(db, request, user, "user.email_changed", changes["email"])
    for key, field, vfield in (("avatar", "avatar", "avatar_v"), ("wallpaper_image", "wallpaper_image", "wallpaper_v")):
        if key in changes:
            value = changes.pop(key)
            if not (value or "").startswith("/api/media/"):
                set_image(user, field, vfield, value)
    for key, value in changes.items():
        if key == "display_name" and not value:
            continue
        if isinstance(value, str) and key not in ("avatar",):
            value = value.strip() or None
            if key in ("theme", "accent", "wallpaper", "username", "email", "display_name") and value is None:
                continue
        setattr(user, key, value)
    if user.avatar_v != avatar_before or user.display_name != name_before:
        # Аватар или имя видны в чужих чатах: «трогаем» участие во всех чатах — long-poll
        # собеседников просыпается сразу, и старые сообщения перерисуются с новым аватаром.
        now = utcnow()
        for cm in db.execute(select(ChatMember).where(ChatMember.user_id == user.id)).scalars():
            cm.updated_at = now
    db.commit()
    return me_user(user)
