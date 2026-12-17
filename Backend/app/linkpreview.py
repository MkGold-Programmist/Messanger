"""Предпросмотр ссылок: заголовок, описание и картинка первой ссылки в сообщении.

Страницу открывает сервер, а не браузеры сотрудников: чужой сайт не узнаёт, кто
и когда читал переписку. Картинка сохраняется у нас (зашифрованной), как обычный
файл. Защита: только публичные https-адреса (каждый редирект проверяется заново),
ограничение размера и времени.
"""
from __future__ import annotations

import json
import os
import re
import urllib.parse
from html import unescape
from html.parser import HTMLParser

from . import outbound
from .models import Chat, Message, StoredFile, Workspace, utcnow
from .security import decrypt_text, encrypt_bytes, encrypt_text

URL_RE = re.compile(r"https?://[^\s<>\"'`]+", re.I)
CODE_RE = re.compile(r"```.*?```|`[^`\n]*`", re.S)
MAX_HTML = 512 * 1024
MAX_IMAGE = 1024 * 1024
IMAGE_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif"}


def first_url(text: str | None) -> str | None:
    if not text or text.startswith("e2e:v1:") or text.startswith("{"):
        return None
    m = URL_RE.search(CODE_RE.sub(" ", text))
    if not m:
        return None
    url = m.group(0).rstrip(".,;:!?)]»…")
    return url[:1000]


class _Meta(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.meta: dict[str, str] = {}
        self.title = ""
        self._in_title = False
        self.done = False

    def handle_starttag(self, tag, attrs):
        if self.done:
            return
        a = {k.lower(): (v or "") for k, v in attrs}
        if tag == "meta":
            key = (a.get("property") or a.get("name") or "").lower()
            if key and "content" in a and key not in self.meta:
                self.meta[key] = a["content"]
        elif tag == "title":
            self._in_title = True
        elif tag == "body":
            self.done = True

    def handle_endtag(self, tag):
        if tag == "title":
            self._in_title = False
        elif tag == "head":
            self.done = True

    def handle_data(self, data):
        if self._in_title and len(self.title) < 300:
            self.title += data


def _clean(value: str | None, limit: int) -> str | None:
    value = re.sub(r"\s+", " ", unescape(value or "")).strip()
    return (value[: limit - 1] + "…" if len(value) > limit else value) or None


def _get(url: str, max_bytes: int, accept: str) -> tuple[str, bytes, dict]:
    """GET с ручными редиректами: каждый новый адрес снова проверяется на «публичность»."""
    for _ in range(4):
        if url.startswith("http://"):
            url = "https://" + url[7:]
        status, data, headers = outbound.request(
            url, headers={"Accept": accept, "Accept-Language": "ru,en;q=0.8"}, timeout=6.0, max_bytes=max_bytes, truncate=True
        )
        lower = {k.lower(): v for k, v in headers.items()}
        if status in (301, 302, 303, 307, 308) and lower.get("location"):
            url = urllib.parse.urljoin(url, lower["location"])
            continue
        if status >= 400:
            raise outbound.OutboundError(f"Сайт ответил {status}")
        return url, data, lower
    raise outbound.OutboundError("Слишком много перенаправлений")


def fetch_page(url: str) -> dict | None:
    """Метаданные страницы и (если есть) байты картинки."""
    final, data, headers = _get(url, MAX_HTML, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1")
    ctype = headers.get("content-type", "").lower()
    if "html" not in ctype:
        return None
    charset = re.search(r"charset=([\w-]+)", ctype)
    try:
        html = data.decode(charset.group(1) if charset else "utf-8", errors="replace")
    except LookupError:
        html = data.decode("utf-8", errors="replace")
    parser = _Meta()
    try:
        parser.feed(html[:MAX_HTML])
    except Exception:  # noqa: BLE001 — кривая разметка не должна ронять отправку
        pass
    m = parser.meta
    title = _clean(m.get("og:title") or m.get("twitter:title") or parser.title, 140)
    if not title:
        return None
    out = {
        "url": final,
        "site": _clean(m.get("og:site_name"), 60) or urllib.parse.urlsplit(final).hostname,
        "title": title,
        "description": _clean(m.get("og:description") or m.get("twitter:description") or m.get("description"), 260),
        "image": None,
    }
    image_url = m.get("og:image:secure_url") or m.get("og:image") or m.get("twitter:image")
    if image_url:
        try:
            _, img, img_headers = _get(urllib.parse.urljoin(final, image_url.strip()), MAX_IMAGE, "image/*")
            mime = img_headers.get("content-type", "").split(";")[0].strip().lower()
            if mime in IMAGE_TYPES and len(img) < MAX_IMAGE:
                out["image"] = (mime, img)
        except outbound.OutboundError:
            pass
    return out


def enabled() -> bool:
    return os.getenv("LINK_PREVIEWS_FETCH", "1").strip().lower() not in {"0", "false", "no", "off"}


def wants_preview(msg: Message, chat: Chat | None, ws: Workspace | None) -> bool:
    return bool(
        chat is not None
        and chat.type != "secret"
        and msg.kind == "text"
        and not msg.is_confidential
        and not msg.file_id
        and (ws is None or ws.link_previews is not False)
    )


def attach(db_factory, message_id: int) -> None:
    """Фоновая задача после отправки: найти ссылку, сохранить карточку, разбудить клиентов."""
    if not enabled():
        return
    with db_factory() as db:
        msg = db.get(Message, message_id)
        if msg is None or msg.deleted_at or not msg.sender_id:
            return
        if not wants_preview(msg, db.get(Chat, msg.chat_id), db.get(Workspace, 1)):
            return
        url = first_url(decrypt_text(msg.text_enc))
        if not url:
            return
        try:
            page = fetch_page(url)
        except (outbound.OutboundError, ValueError, UnicodeError):
            page = None
        if not page:
            return
        image_id = None
        if page["image"]:
            mime, data = page["image"]
            f = StoredFile(owner_id=msg.sender_id, name=f"preview.{IMAGE_TYPES[mime]}", mime=mime, size=len(data), data=encrypt_bytes(data))
            db.add(f)
            db.flush()
            image_id = f.id
        # Пока страница грузилась, текст могли изменить — карточка уже не про ту ссылку.
        db.refresh(msg)
        if msg.deleted_at or first_url(decrypt_text(msg.text_enc)) != url:
            db.rollback()
            return
        card = {"url": page["url"], "site": page["site"], "title": page["title"], "description": page["description"], "image_id": image_id, "source": url}
        msg.link_preview_enc = encrypt_text(json.dumps(card, ensure_ascii=False))
        msg.preview_file_id = image_id
        msg.updated_at = utcnow()
        db.commit()


def preview_dict(msg: Message, viewer_id: str) -> dict | None:
    if not msg.link_preview_enc or msg.deleted_at:
        return None
    from .security import sign_file_link

    try:
        card = json.loads(decrypt_text(msg.link_preview_enc) or "{}")
    except ValueError:
        return None
    if not card.get("title"):
        return None
    return {
        "url": card.get("url"),
        "site": card.get("site"),
        "title": card.get("title"),
        "description": card.get("description"),
        "image": sign_file_link(card["image_id"], viewer_id) if card.get("image_id") else None,
    }
