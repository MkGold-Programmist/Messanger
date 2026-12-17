"""Стикеры, GIF-коллекция и быстрые ответы."""
from __future__ import annotations


import json

from ..i18n import Phrase
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session

from .. import gifs, outbound
from ..config import settings
from ..database import get_db
from ..deps import audit, get_current_user, get_workspace, require_admin
from ..models import ChatMember, StoredFile, User
from ..models_extra import ChatFolder, FavoriteSticker, QuickReply, SavedGif, Sticker, StickerPack
from ..schemas import FolderIn, FolderOrderIn
from ..security import decrypt_text, encrypt_bytes, encrypt_text
from ..services import file_dict
from .files import can_view_file

router = APIRouter(prefix="/api", tags=["extras"])

STICKER_MIME = ("image/png", "image/webp", "image/gif", "image/jpeg")
GIF_MIME = ("image/gif", "video/mp4", "video/webm", "image/webp")
MAX_STICKER = 1024 * 1024
MAX_GIF = 8 * 1024 * 1024


# ---------- стикеры ----------


class PackIn(BaseModel):
    title: str = Field(min_length=1, max_length=64)


class StickerIn(BaseModel):
    file_id: str
    emoji: str | None = Field(default=None, max_length=16)


class FavIn(BaseModel):
    ref: str = Field(pattern=r"^(bastion/[a-z0-9_-]{1,40}|pack/\d{1,10})$")


def _pack_dict(p: StickerPack, stickers: list[Sticker], files: dict[str, StoredFile], viewer: User) -> dict:
    return {
        "id": p.id,
        "title": p.title,
        "stickers": [
            {"id": s.id, "ref": f"pack/{s.id}", "emoji": s.emoji, "file": file_dict(files.get(s.file_id), viewer.id)}
            for s in stickers
            if s.file_id in files
        ],
    }


@router.get("/stickers")
def list_stickers(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    packs = list(db.execute(select(StickerPack).order_by(StickerPack.id)).scalars())
    stickers = list(db.execute(select(Sticker).order_by(Sticker.pack_id, Sticker.position, Sticker.id)).scalars())
    files = {f.id: f for f in db.execute(select(StoredFile).where(StoredFile.id.in_([s.file_id for s in stickers]))).scalars()} if stickers else {}
    by_pack: dict[int, list[Sticker]] = {}
    for s in stickers:
        by_pack.setdefault(s.pack_id, []).append(s)
    favs = list(db.scalars(select(FavoriteSticker.ref).where(FavoriteSticker.user_id == user.id).order_by(FavoriteSticker.id.desc())))
    return {"packs": [_pack_dict(p, by_pack.get(p.id, []), files, user) for p in packs], "favorites": favs}


@router.post("/stickers/favorites")
def toggle_favorite(data: FavIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    row = db.execute(select(FavoriteSticker).where(FavoriteSticker.user_id == user.id, FavoriteSticker.ref == data.ref)).scalar_one_or_none()
    if row:
        db.delete(row)
        on = False
    else:
        if (db.scalar(select(func.count(FavoriteSticker.id)).where(FavoriteSticker.user_id == user.id)) or 0) >= 60:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "В избранном не больше 60 стикеров")
        db.add(FavoriteSticker(user_id=user.id, ref=data.ref))
        on = True
    db.commit()
    return {"favorite": on}


@router.post("/stickers/packs", status_code=201)
def create_pack(data: PackIn, request: Request, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    if (db.scalar(select(func.count(StickerPack.id))) or 0) >= 30:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Не больше 30 наборов")
    pack = StickerPack(title=data.title.strip(), created_by=admin.id)
    db.add(pack)
    audit(db, request, admin, "stickers.pack_created", data.title)
    db.commit()
    return _pack_dict(pack, [], {}, admin)


@router.patch("/stickers/packs/{pack_id}")
def rename_pack(pack_id: int, data: PackIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    pack = db.get(StickerPack, pack_id)
    if pack is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Набор не найден")
    pack.title = data.title.strip()
    db.commit()
    return {"ok": True}


@router.delete("/stickers/packs/{pack_id}")
def delete_pack(pack_id: int, request: Request, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    pack = db.get(StickerPack, pack_id)
    if pack is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Набор не найден")
    ids = list(db.scalars(select(Sticker.id).where(Sticker.pack_id == pack.id)))
    if ids:
        db.execute(delete(FavoriteSticker).where(FavoriteSticker.ref.in_([f"pack/{i}" for i in ids])))
        db.execute(delete(Sticker).where(Sticker.pack_id == pack.id))
    audit(db, request, admin, "stickers.pack_deleted", pack.title)
    db.delete(pack)
    db.commit()
    return {"ok": True}


@router.post("/stickers/packs/{pack_id}/stickers", status_code=201)
def add_sticker(pack_id: int, data: StickerIn, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    pack = db.get(StickerPack, pack_id)
    if pack is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Набор не найден")
    f = db.get(StoredFile, data.file_id)
    if f is None or f.owner_id != admin.id or f.complete is False:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Файл не найден")
    if f.mime not in STICKER_MIME:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Стикер — картинка PNG, WEBP, GIF или JPEG")
    if f.size > MAX_STICKER:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Стикер должен быть не больше 1 МБ")
    count = db.scalar(select(func.count(Sticker.id)).where(Sticker.pack_id == pack.id)) or 0
    if count >= 120:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "В наборе не больше 120 стикеров")
    st = Sticker(pack_id=pack.id, file_id=f.id, emoji=(data.emoji or "").strip() or None, position=count)
    db.add(st)
    db.commit()
    return {"id": st.id, "ref": f"pack/{st.id}", "emoji": st.emoji, "file": file_dict(f, admin.id)}


@router.delete("/stickers/{sticker_id}")
def delete_sticker(sticker_id: int, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    st = db.get(Sticker, sticker_id)
    if st is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Стикер не найден")
    db.execute(delete(FavoriteSticker).where(FavoriteSticker.ref == f"pack/{st.id}"))
    db.delete(st)
    db.commit()
    return {"ok": True}


# ---------- GIF ----------


class GifIn(BaseModel):
    file_id: str


class GifImportIn(BaseModel):
    url: str = Field(max_length=600)


def _gif_list(db: Session, user: User) -> list[dict]:
    rows = db.execute(
        select(SavedGif, StoredFile).join(StoredFile, StoredFile.id == SavedGif.file_id).where(SavedGif.user_id == user.id).order_by(SavedGif.id.desc())
    ).all()
    return [{"id": g.id, "file": file_dict(f, user.id)} for g, f in rows]


@router.get("/gifs")
def list_gifs(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    ws = get_workspace(db)
    enabled = bool(ws.gif_search_enabled and ws.gif_key_enc)
    provider = ws.gif_provider or "klipy"
    out = {"items": _gif_list(db, user), "search_enabled": enabled, "provider": provider, "provider_title": gifs.provider_title(provider)}
    if enabled and provider == "klipy":
        # Klipy требует, чтобы поиск шёл из приложения пользователя: отдаём клиентский ключ
        # и обезличенный идентификатор (имя и почта сотрудника в Klipy не попадают).
        out["klipy"] = {"key": decrypt_text(ws.gif_key_enc) or "", "customer_id": gifs.anon_id(user.id, settings.secret_key)}
    return out


@router.post("/gifs", status_code=201)
def save_gif(data: GifIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """«Сохранить GIF»: своя загрузка или GIF из сообщения в моём чате."""
    f = db.get(StoredFile, data.file_id)
    if f is None or f.complete is False or not can_view_file(db, f, user.id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Файл не найден")
    if f.mime not in GIF_MIME or f.size > MAX_GIF:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Сохранить можно GIF или короткое видео до 8 МБ")
    exists = db.execute(select(SavedGif).where(SavedGif.user_id == user.id, SavedGif.file_id == f.id)).scalar_one_or_none()
    if exists is None:
        if (db.scalar(select(func.count(SavedGif.id)).where(SavedGif.user_id == user.id)) or 0) >= 200:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "В коллекции не больше 200 GIF")
        db.add(SavedGif(user_id=user.id, file_id=f.id))
        db.commit()
    return {"items": _gif_list(db, user)}


@router.delete("/gifs/{file_id}")
def remove_gif(file_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    db.execute(delete(SavedGif).where(SavedGif.user_id == user.id, SavedGif.file_id == file_id))
    db.commit()
    return {"items": _gif_list(db, user)}


def _gif_settings(db: Session) -> tuple[str, str]:
    ws = get_workspace(db)
    if not ws.gif_search_enabled or not ws.gif_key_enc:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Поиск GIF выключен администратором")
    return (ws.gif_provider or "klipy"), (decrypt_text(ws.gif_key_enc) or "")


@router.get("/gifs/search")
def search_gifs(
    q: str = Query("", max_length=60),
    pos: str | None = Query(None, max_length=20, pattern=r"^\d{1,5}$"),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Поиск в каталоге (Klipy или GIPHY). Запрос идёт с сервера: каталог не видит адреса и данные сотрудников."""
    provider, key = _gif_settings(db)
    if provider == "klipy":
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Поиск Klipy выполняется в приложении — обновите страницу")
    try:
        data = gifs.search(provider, key, q, pos, gifs.anon_id(user.id, settings.secret_key))
    except outbound.OutboundError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, Phrase("Каталог GIF: {value}", value=exc)) from exc
    return {**data, "provider": gifs.provider_title(provider)}


@router.post("/gifs/import", status_code=201)
def import_gif(data: GifImportIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Скачать выбранный GIF из каталога и сохранить у нас: в чате не будет внешних ссылок."""
    _gif_settings(db)
    if not gifs.allowed_media(data.url):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Можно импортировать только GIF из каталога")
    try:
        code, body, headers = outbound.request(data.url, timeout=12, max_bytes=MAX_GIF)
    except outbound.OutboundError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, str(exc)) from exc
    if code != 200 or not body.startswith((b"GIF87a", b"GIF89a")):
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Не удалось загрузить GIF")
    stored = StoredFile(owner_id=user.id, name="animation.gif", mime="image/gif", size=len(body), data=encrypt_bytes(body))
    db.add(stored)
    db.flush()
    db.add(SavedGif(user_id=user.id, file_id=stored.id))
    audit(db, request, user, "gif.imported", f"{len(body)} B")
    db.commit()
    return {"file": file_dict(stored, user.id)}


# ---------- быстрые ответы ----------


class QuickReplyIn(BaseModel):
    shortcut: str = Field(min_length=1, max_length=32, pattern=r"^[\w\-]+$")
    text: str = Field(min_length=1, max_length=4000)
    company: bool = False  # шаблон для всех сотрудников (только админ)


def _qr_dict(q: QuickReply, viewer: User) -> dict:
    return {
        "id": q.id,
        "shortcut": q.shortcut,
        "text": decrypt_text(q.text_enc),
        "company": q.owner_id is None,
        "can_edit": q.owner_id == viewer.id or (q.owner_id is None and viewer.role in ("owner", "admin")),
    }


@router.get("/quick-replies")
def list_quick_replies(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.execute(
        select(QuickReply).where(or_(QuickReply.owner_id == user.id, QuickReply.owner_id.is_(None))).order_by(QuickReply.shortcut)
    ).scalars()
    return [_qr_dict(q, user) for q in rows]


def _check_shortcut(db: Session, user: User, shortcut: str, company: bool, skip_id: int | None = None) -> None:
    q = select(QuickReply.id).where(func.lower(QuickReply.shortcut) == shortcut.lower())
    q = q.where(QuickReply.owner_id.is_(None)) if company else q.where(QuickReply.owner_id == user.id)
    if skip_id:
        q = q.where(QuickReply.id != skip_id)
    if db.execute(q).first():
        raise HTTPException(status.HTTP_409_CONFLICT, Phrase("Ответ /{value} уже есть", value=shortcut))


@router.post("/quick-replies", status_code=201)
def create_quick_reply(data: QuickReplyIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if data.company and user.role not in ("owner", "admin"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Шаблоны компании создаёт администратор")
    if (db.scalar(select(func.count(QuickReply.id)).where(QuickReply.owner_id == (None if data.company else user.id))) or 0) >= 100:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Не больше 100 быстрых ответов")
    _check_shortcut(db, user, data.shortcut, data.company)
    q = QuickReply(owner_id=None if data.company else user.id, shortcut=data.shortcut, text_enc=encrypt_text(data.text.strip()))
    db.add(q)
    db.commit()
    return _qr_dict(q, user)


def _editable_qr(db: Session, qr_id: int, user: User) -> QuickReply:
    q = db.get(QuickReply, qr_id)
    if q is None or (q.owner_id is not None and q.owner_id != user.id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Быстрый ответ не найден")
    if q.owner_id is None and user.role not in ("owner", "admin"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Шаблоны компании меняет администратор")
    return q


@router.patch("/quick-replies/{qr_id}")
def update_quick_reply(qr_id: int, data: QuickReplyIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    q = _editable_qr(db, qr_id, user)
    _check_shortcut(db, user, data.shortcut, q.owner_id is None, skip_id=q.id)
    q.shortcut = data.shortcut
    q.text_enc = encrypt_text(data.text.strip())
    db.commit()
    return _qr_dict(q, user)


@router.delete("/quick-replies/{qr_id}")
def delete_quick_reply(qr_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    db.delete(_editable_qr(db, qr_id, user))
    db.commit()
    return {"ok": True}





# ---------- свои папки чатов ----------

MAX_FOLDERS = 10


def _folder_dict(f: ChatFolder) -> dict:
    try:
        ids = json.loads(f.chat_ids or "[]")
    except ValueError:
        ids = []
    return {"id": f.id, "title": f.title, "emoji": f.emoji, "chat_ids": ids, "include": [x for x in (f.include or "").split(",") if x]}


def _my_folders(db: Session, user: User) -> list[dict]:
    rows = db.execute(select(ChatFolder).where(ChatFolder.user_id == user.id).order_by(ChatFolder.position, ChatFolder.id)).scalars()
    return [_folder_dict(f) for f in rows]


def _apply_folder(db: Session, user: User, f: ChatFolder, data: FolderIn) -> None:
    mine = set(db.scalars(select(ChatMember.chat_id).where(ChatMember.user_id == user.id, ChatMember.chat_id.in_(data.chat_ids)))) if data.chat_ids else set()
    f.title = data.title.strip()
    f.emoji = (data.emoji or "").strip() or None
    f.chat_ids = json.dumps([c for c in dict.fromkeys(data.chat_ids) if c in mine])
    f.include = ",".join(data.include) or None
    if not mine and not data.include:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Добавьте в папку хотя бы один чат или тип чатов")


@router.get("/folders")
def list_folders(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return _my_folders(db, user)


@router.post("/folders", status_code=201)
def create_folder(data: FolderIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    count = db.scalar(select(func.count(ChatFolder.id)).where(ChatFolder.user_id == user.id)) or 0
    if count >= MAX_FOLDERS:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, Phrase("Можно создать не больше {value} папок", value=MAX_FOLDERS))
    f = ChatFolder(user_id=user.id, position=count)
    _apply_folder(db, user, f, data)
    db.add(f)
    db.commit()
    return _my_folders(db, user)


@router.put("/folders/order")
def reorder_folders(data: FolderOrderIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = {f.id: f for f in db.execute(select(ChatFolder).where(ChatFolder.user_id == user.id)).scalars()}
    for pos, fid in enumerate(data.ids):
        if fid in rows:
            rows[fid].position = pos
    db.commit()
    return _my_folders(db, user)


def _own_folder(db: Session, user: User, folder_id: int) -> ChatFolder:
    f = db.get(ChatFolder, folder_id)
    if f is None or f.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Папка не найдена")
    return f


@router.put("/folders/{folder_id}")
def update_folder(folder_id: int, data: FolderIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    f = _own_folder(db, user, folder_id)
    _apply_folder(db, user, f, data)
    db.commit()
    return _my_folders(db, user)


@router.delete("/folders/{folder_id}")
def delete_folder(folder_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    db.delete(_own_folder(db, user, folder_id))
    db.commit()
    return _my_folders(db, user)
