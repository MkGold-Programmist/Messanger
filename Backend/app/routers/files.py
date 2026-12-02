from __future__ import annotations

from urllib.parse import quote

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, Response, UploadFile, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import settings
from ..database import get_db
from ..deps import audit, get_current_user
from ..models import ChatMember, Message, StoredFile, User
from ..security import decrypt_bytes, encrypt_bytes, verify_file_link
from ..services import file_dict

router = APIRouter(prefix="/api/files", tags=["files"])

BLOCKED_EXT = {".exe", ".bat", ".cmd", ".com", ".scr", ".msi", ".ps1", ".vbs", ".js", ".jar", ".sh", ".apk"}
INLINE_MIME = ("image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf", "audio/", "video/", "text/plain")


@router.post("", status_code=201)
async def upload(request: Request, file: UploadFile = File(...), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    name = (file.filename or "file").replace("\\", "/").split("/")[-1][:200] or "file"
    ext = ("." + name.rsplit(".", 1)[-1].lower()) if "." in name else ""
    if ext in BLOCKED_EXT:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Исполняемые файлы запрещены политикой безопасности")
    limit = int(settings.max_file_mb * 1024 * 1024)
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, f"Файл больше {settings.max_file_mb:g} МБ")
    if not data:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Пустой файл")
    mime = (file.content_type or "application/octet-stream")[:120]
    if mime == "image/svg+xml":
        mime = "application/octet-stream"  # SVG может содержать скрипты — отдаём только как вложение
    stored = StoredFile(owner_id=user.id, name=name, mime=mime, size=len(data), data=encrypt_bytes(data))
    db.add(stored)
    audit(db, request, user, "file.uploaded", f"{name} ({len(data)} B)")
    db.commit()
    return file_dict(stored, user.id)


@router.get("/{file_id}")
def download(
    file_id: str,
    u: str = Query(...),
    e: int = Query(...),
    s: str = Query(...),
    download: bool = Query(False),
    db: Session = Depends(get_db),
):
    if not verify_file_link(file_id, u, e, s):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Ссылка устарела или недействительна")
    f = db.get(StoredFile, file_id)
    viewer = db.get(User, u)
    if f is None or viewer is None or not viewer.is_active:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Файл не найден")
    # Доступ: владелец файла или участник чата, где файл отправлен.
    if f.owner_id != viewer.id:
        allowed = db.execute(
            select(Message.id)
            .join(ChatMember, ChatMember.chat_id == Message.chat_id)
            .where(Message.file_id == f.id, ChatMember.user_id == viewer.id, Message.deleted_at.is_(None))
            .limit(1)
        ).first()
        if not allowed:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Файл не найден")

    inline = not download and f.mime.startswith(INLINE_MIME)
    disposition = "inline" if inline else "attachment"
    return Response(
        content=decrypt_bytes(f.data),
        media_type=f.mime if inline else "application/octet-stream",
        headers={
            "Content-Disposition": f"{disposition}; filename*=UTF-8''{quote(f.name)}",
            "Cache-Control": "private, max-age=3600",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
        },
    )
