from __future__ import annotations

import base64
import binascii

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Chat, User
from ..security import media_digest, verify_media_link

router = APIRouter(prefix="/api/media", tags=["media"])

SOURCES = {"u": (User, "avatar"), "c": (Chat, "avatar"), "w": (User, "wallpaper_image")}


@router.get("/{kind}/{obj_id}")
def media(kind: str, obj_id: str, v: str = Query(...), s: str = Query(...), db: Session = Depends(get_db)):
    """Аватар или фон по подписанной ссылке. Ответ кэшируется браузером навсегда:
    при смене картинки меняется параметр v, а значит и сама ссылка."""
    if kind not in SOURCES or not verify_media_link(kind, obj_id, v, s):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Не найдено")
    model, field = SOURCES[kind]
    obj = db.get(model, obj_id)
    data = getattr(obj, field, None) if obj else None
    if not data or media_digest(data) != v or not data.startswith("data:image/") or ";base64," not in data:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Не найдено")
    header, payload = data.split(",", 1)
    mime = header[5:].split(";")[0]
    if mime not in ("image/jpeg", "image/png", "image/webp", "image/gif"):
        mime = "application/octet-stream"
    try:
        body = base64.b64decode(payload)
    except (binascii.Error, ValueError):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Не найдено")
    return Response(
        content=body,
        media_type=mime,
        headers={"Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff"},
    )
