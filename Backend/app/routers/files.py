from __future__ import annotations

from urllib.parse import quote

from ..i18n import Phrase
from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, Response, UploadFile, status
from pydantic import BaseModel, Field
from sqlalchemy import func, or_
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import settings
from ..database import get_db
from ..deps import audit, get_current_user
from ..models import ChatMember, FileChunk, Message, StoredFile, User, utcnow
from ..security import decrypt_bytes, encrypt_bytes, verify_file_link
from ..services import alive_filter, file_dict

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
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, Phrase("Файл больше {value} МБ", value=format(settings.max_file_mb, "g")))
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


def _clean_name(raw: str | None) -> tuple[str, str]:
    name = (raw or "file").replace("\\", "/").split("/")[-1][:200] or "file"
    ext = ("." + name.rsplit(".", 1)[-1].lower()) if "." in name else ""
    if ext in BLOCKED_EXT:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Исполняемые файлы запрещены политикой безопасности")
    return name, ext


class UploadInit(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    mime: str = Field(default="application/octet-stream", max_length=120)
    size: int = Field(gt=0)


@router.post("/uploads", status_code=201)
def init_upload(data: UploadInit, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Начать загрузку большого файла частями."""
    name, _ = _clean_name(data.name)
    limit = int(settings.max_upload_mb * 1024 * 1024)
    if data.size > limit:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, Phrase("Файл больше {value} МБ", value=format(settings.max_upload_mb, "g")))
    mime = "application/octet-stream" if data.mime == "image/svg+xml" else data.mime
    parts = -(-data.size // settings.chunk_bytes)
    stored = StoredFile(owner_id=user.id, name=name, mime=mime, size=data.size, data=b"", parts=parts, complete=False)
    db.add(stored)
    db.commit()
    return {"id": stored.id, "parts": parts, "chunk_size": settings.chunk_bytes}


@router.put("/uploads/{file_id}/{idx}")
async def put_chunk(file_id: str, idx: int, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    f = db.get(StoredFile, file_id)
    if f is None or f.owner_id != user.id or f.complete:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Загрузка не найдена")
    if not 0 <= idx < (f.parts or 1):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Неверный номер части")
    body = await request.body()
    expected = settings.chunk_bytes if idx < f.parts - 1 else f.size - settings.chunk_bytes * (f.parts - 1)
    if len(body) != expected:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Неверный размер части")
    chunk = db.query(FileChunk).filter(FileChunk.file_id == f.id, FileChunk.idx == idx).one_or_none()
    if chunk is None:
        chunk = FileChunk(file_id=f.id, idx=idx)
        db.add(chunk)
    chunk.size = len(body)
    chunk.data = encrypt_bytes(body)
    db.commit()
    return {"ok": True}


@router.post("/uploads/{file_id}/complete")
def complete_upload(file_id: str, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    f = db.get(StoredFile, file_id)
    if f is None or f.owner_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Загрузка не найдена")
    count, total = db.query(func.count(FileChunk.id), func.coalesce(func.sum(FileChunk.size), 0)).filter(FileChunk.file_id == f.id).one()
    if count != f.parts or total != f.size:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Загружены не все части файла")
    f.complete = True
    audit(db, request, user, "file.uploaded", f"{f.name} ({f.size} B, {f.parts} ч.)")
    db.commit()
    return file_dict(f, user.id)


def can_view_file(db: Session, f: StoredFile, viewer_id: str) -> bool:
    """Доступ: владелец; участник чата, где файл отправлен; стикеры, сохранённые GIF, лента и истории — по своим правилам."""
    from ..models_extra import FeedPost, SavedGif, Sticker, Story

    if f.owner_id == viewer_id:
        return True
    in_chat = db.execute(
        select(Message.id)
        .join(ChatMember, ChatMember.chat_id == Message.chat_id)
        .where(or_(Message.file_id == f.id, Message.preview_file_id == f.id), ChatMember.user_id == viewer_id, Message.deleted_at.is_(None), alive_filter())
        .limit(1)
    ).first()
    if in_chat:
        return True
    # Корпоративные стикеры и вложения ленты видят все сотрудники компании.
    if db.execute(select(Sticker.id).where(Sticker.file_id == f.id).limit(1)).first():
        return True
    if db.execute(select(FeedPost.id).where(FeedPost.file_id == f.id).limit(1)).first():
        return True
    if db.execute(select(Story.id).where(Story.file_id == f.id, Story.expires_at > utcnow()).limit(1)).first():
        return True
    return db.execute(select(SavedGif.id).where(SavedGif.file_id == f.id, SavedGif.user_id == viewer_id).limit(1)).first() is not None


@router.get("/{file_id}")
def download(
    file_id: str,
    u: str = Query(...),
    e: int = Query(...),
    s: str = Query(...),
    download: bool = Query(False),
    part: int | None = Query(None, ge=0),
    db: Session = Depends(get_db),
):
    if not verify_file_link(file_id, u, e, s):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Ссылка устарела или недействительна")
    f = db.get(StoredFile, file_id)
    viewer = db.get(User, u)
    if f is None or viewer is None or not viewer.is_active:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Файл не найден")
    if not can_view_file(db, f, viewer.id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Файл не найден")

    if f.parts and f.parts > 1:
        # Большой файл: отдаём по частям (ответ функции Vercel ограничен 4,5 МБ).
        if part is None or part >= f.parts:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, Phrase("Файл состоит из {value} частей: укажите part", value=f.parts))
        chunk = db.query(FileChunk).filter(FileChunk.file_id == f.id, FileChunk.idx == part).one_or_none()
        if chunk is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Часть не найдена")
        return Response(
            content=decrypt_bytes(chunk.data),
            media_type="application/octet-stream",
            headers={"Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff", "X-Part": str(part), "X-Parts": str(f.parts)},
        )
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
