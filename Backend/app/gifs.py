"""Каталог GIF: Klipy или GIPHY.

Tenor закрыл API для разработчиков 30 июня 2026 года, поэтому поддерживаются
два живых каталога. Запросы идут с нашего сервера: каталог не видит адреса и
данные сотрудников — вместо пользователя передаётся обезличенный идентификатор.
"""
from __future__ import annotations

import hashlib
import urllib.parse

from . import outbound

PROVIDERS = {
    "klipy": {"title": "Klipy", "hosts": ("klipy.com",)},
    "giphy": {"title": "GIPHY", "hosts": ("giphy.com",)},
}
PAGE = 24


def provider_title(provider: str | None) -> str:
    return PROVIDERS.get(provider or "klipy", PROVIDERS["klipy"])["title"]


def allowed_media(url: str) -> bool:
    """Импортировать можно только файлы с CDN самих каталогов."""
    parts = urllib.parse.urlsplit(url)
    host = (parts.hostname or "").lower()
    if parts.scheme != "https" or not host:
        return False
    return any(host == h or host.endswith("." + h) for p in PROVIDERS.values() for h in p["hosts"])


def anon_id(user_id: str, secret: str) -> str:
    return hashlib.sha256(f"{secret}:{user_id}".encode()).hexdigest()[:24]


def _num(v, default=1) -> int:
    try:
        return max(1, int(float(v)))
    except (TypeError, ValueError):
        return default


def _pick(fmt: dict, *names: str) -> dict:
    for n in names:
        v = fmt.get(n)
        if isinstance(v, dict) and v.get("url"):
            return v
    return {}


def _item(raw: dict) -> dict | None:
    if not isinstance(raw, dict) or raw.get("type") not in (None, "gif"):
        return None  # у Klipy в выдаче бывают рекламные карточки
    title = raw.get("title") or raw.get("content_description") or ""
    if isinstance(raw.get("file"), dict):  # Klipy
        f = raw["file"]
        size = lambda name: f.get(name) if isinstance(f.get(name), dict) else {}  # noqa: E731
        small = _pick(size("sm"), "gif") or _pick(size("xs"), "gif") or _pick(size("md"), "gif")
        full = _pick(size("md"), "gif") or _pick(size("hd"), "gif") or small
        prev = small
    elif isinstance(raw.get("images"), dict):  # GIPHY
        im = raw["images"]
        prev = _pick(im, "fixed_width", "fixed_width_downsampled", "downsized", "original")
        full = _pick(im, "downsized_medium", "downsized", "original")
    elif isinstance(raw.get("media_formats"), dict):  # Tenor-совместимый ответ
        mf = raw["media_formats"]
        prev = _pick(mf, "tinygif", "gif")
        full = _pick(mf, "gif", "mediumgif", "tinygif")
        dims = prev.get("dims") or [1, 1]
        prev = {**prev, "width": dims[0], "height": dims[1] if len(dims) > 1 else 1}
    else:
        return None
    if not prev.get("url") or not full.get("url"):
        return None
    return {
        "id": str(raw.get("id") or raw.get("slug") or full["url"]),
        "title": str(title)[:120],
        "preview": prev["url"],
        "url": full["url"],
        "w": _num(prev.get("width")),
        "h": _num(prev.get("height")),
    }


def parse(provider: str, data: dict, page: int) -> dict:
    """Ответ каталога → {items, next}. Устойчив к небольшим различиям форматов."""
    raw: list = []
    nxt = None
    if provider == "giphy":
        raw = data.get("data") or []
        pag = data.get("pagination") or {}
        offset, count, total = pag.get("offset", 0), pag.get("count", len(raw)), pag.get("total_count", 0)
        if raw and offset + count < min(total, 4999):
            nxt = str(offset + count)
    else:
        box = data.get("data")
        if isinstance(box, dict):
            raw = box.get("data") or []
            if box.get("has_next"):
                nxt = str(_num(box.get("current_page"), page) + 1)
        elif isinstance(box, list):
            raw = box
        else:
            raw = data.get("results") or []
            nxt = data.get("next") or None
    items = [i for i in (_item(r) for r in raw) if i]
    return {"items": items, "next": nxt}


def build_url(provider: str, key: str, q: str, cursor: str | None, customer: str) -> tuple[str, int]:
    q = q.strip()
    if provider == "giphy":
        params = {"api_key": key, "limit": str(PAGE), "offset": cursor or "0", "rating": "pg-13", "lang": "ru"}
        if q:
            params["q"] = q
        return f"https://api.giphy.com/v1/gifs/{'search' if q else 'trending'}?{urllib.parse.urlencode(params)}", 0
    page = _num(cursor, 1) if cursor else 1
    params = {"page": str(page), "per_page": str(PAGE), "customer_id": customer, "locale": "ru"}
    if q:
        params["q"] = q
    safe_key = urllib.parse.quote(key, safe="")
    return f"https://api.klipy.com/api/v1/{safe_key}/gifs/{'search' if q else 'trending'}?{urllib.parse.urlencode(params)}", page


KLIPY_MEDIA = ("static.klipy.com", "static1.klipy.com", "static2.klipy.com")


def klipy_media(url: str | None) -> bool:
    """Ссылка на файл в CDN Klipy (только https и только их домены)."""
    if not url:
        return False
    parts = urllib.parse.urlsplit(url)
    return parts.scheme == "https" and (parts.hostname or "").lower() in KLIPY_MEDIA and not parts.username and not parts.port


def error_text(code: int, body: bytes) -> str:
    """Понятная причина ошибки каталога: Klipy и GIPHY пишут её в JSON."""
    import json

    try:
        data = json.loads(body or b"{}")
    except ValueError:
        data = {}
    msg = None
    if isinstance(data, dict):
        errs = data.get("errors")
        if isinstance(errs, dict):
            m = errs.get("message")
            msg = m[0] if isinstance(m, list) and m else m
        msg = msg or (data.get("meta") or {}).get("msg") or data.get("message")
    hint = " Проверьте ключ в «Защите»." if code in (401, 403) or (msg and "key" in str(msg).lower()) else ""
    return f"{msg or f'ошибка {code}'}.{hint}".replace("..", ".")


def search(provider: str, key: str, q: str, cursor: str | None, customer: str) -> dict:
    """Поиск через сервер — только для GIPHY. Klipy по своим правилам ищет прямо из браузера."""
    provider = provider if provider in PROVIDERS else "klipy"
    url, page = build_url(provider, key, q, cursor, customer)
    code, body, _ = outbound.request(url, timeout=8)
    if code >= 400:
        raise outbound.OutboundError(error_text(code, body))
    import json

    try:
        data = json.loads(body or b"{}")
    except ValueError as exc:
        raise outbound.OutboundError("Некорректный ответ каталога") from exc
    return parse(provider, data, page)
