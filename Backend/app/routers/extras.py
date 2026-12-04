"""Стикеры, GIF-коллекция и быстрые ответы."""
from __future__ import annotations


import urllib.parse

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session

from .. import outbound
from ..database import get_db
from ..deps import audit, get_current_user, get_workspace, require_admin
from ..models import StoredFile, User
from ..models_extra import FavoriteSticker, QuickReply, SavedGif, Sticker, StickerPack
from ..security import decrypt_text, encrypt_bytes, encrypt_text
from ..services import file_dict
from .files import can_view_file

router = APIRouter(prefix="/api", tags=["extras"])

STICKER_MIME = ("image/png", "image/webp", "image/gif", "image/jpeg")
GIF_MIME = ("image/gif", "video/mp4", "video/webm", "image/webp")
MAX_STICKER = 1024 * 1024
MAX_GIF = 8 * 1024 * 1024
TENOR_MEDIA_HOSTS = ("media.tenor.com", "media1.tenor.com", "c.tenor.com")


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
    return {"items": _gif_list(db, user), "search_enabled": bool(ws.gif_search_enabled and ws.gif_key_enc)}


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


def _tenor_key(db: Session) -> str:
    ws = get_workspace(db)
    if not ws.gif_search_enabled or not ws.gif_key_enc:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Поиск GIF выключен администратором")
    return decrypt_text(ws.gif_key_enc) or ""


@router.get("/gifs/search")
def search_gifs(
    q: str = Query("", max_length=60),
    pos: str | None = Query(None, max_length=60),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Поиск в каталоге Tenor. Запрос идёт с сервера: Tenor не видит адреса и данные сотрудников."""
    key = _tenor_key(db)
    params = {"key": key, "client_key": "bastion", "limit": "24", "media_filter": "tinygif,gif", "contentfilter": "medium", "locale": "ru_RU"}
    if pos:
        params["pos"] = pos
    endpoint = "search" if q.strip() else "featured"
    if q.strip():
        params["q"] = q.strip()
    try:
        data = outbound.get_json(f"https://tenor.googleapis.com/v2/{endpoint}?{urllib.parse.urlencode(params)}", timeout=8)
    except outbound.OutboundError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, f"Каталог GIF недоступен: {exc}") from exc
    items = []
    for r in data.get("results", []):
        fmt = r.get("media_formats") or {}
        tiny, full = fmt.get("tinygif") or {}, fmt.get("gif") or {}
        if not tiny.get("url") or not full.get("url"):
            continue
        dims = tiny.get("dims") or [1, 1]
        items.append({"id": r.get("id"), "title": r.get("content_description") or "", "preview": tiny["url"], "url": full["url"], "w": dims[0], "h": dims[1]})
    return {"items": items, "next": data.get("next") or None}


@router.post("/gifs/import", status_code=201)
def import_gif(data: GifImportIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Скачать выбранный GIF из каталога и сохранить у нас: в чате не будет внешних ссылок."""
    _tenor_key(db)
    parts = urllib.parse.urlsplit(data.url)
    if parts.scheme != "https" or parts.hostname not in TENOR_MEDIA_HOSTS:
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
        raise HTTPException(status.HTTP_409_CONFLICT, f"Ответ /{shortcut} уже есть")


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



