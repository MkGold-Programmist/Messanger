"""Боты и вебхуки.

Входящий вебхук — POST /api/hooks/<token> с JSON {"text": "…"} (совместимо со Slack):
сообщение появится в чате от имени бота. Исходящий — новые сообщения чата уходят
POST-запросом на адрес интеграции с подписью X-Bastion-Signature (HMAC-SHA256);
если интеграция ответит {"text": "…"}, бот опубликует ответ в чате.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import secrets
from datetime import timedelta

from ..i18n import Phrase
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import notify, outbound
from ..database import SessionLocal, get_db
from ..deps import audit, get_current_user, get_membership
from ..models import ONE_TO_ONE, Chat, Message, User, utcnow
from ..models_extra import Bot
from ..security import decrypt_text, encrypt_text
from ..services import iso

router = APIRouter(prefix="/api", tags=["bots"])

HOOK_RATE = 30  # сообщений в минуту на бота


class BotIn(BaseModel):
    name: str = Field(min_length=1, max_length=64)
    outgoing_url: str | None = Field(default=None, max_length=500)


class BotPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=64)
    outgoing_url: str | None = Field(default=None, max_length=500)
    active: bool | None = None


class HookIn(BaseModel):
    text: str = Field(min_length=1, max_length=8000)


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _bot_dict(b: Bot, token: str | None = None) -> dict:
    data = {
        "id": b.id,
        "name": b.name,
        "chat_id": b.chat_id,
        "outgoing_url": b.outgoing_url,
        "active": b.active,
        "token_hint": b.token_hint,
        "created_at": iso(b.created_at),
        "last_used_at": iso(b.last_used_at),
        "last_error": b.last_error,
    }
    if token:
        # Токен показывается один раз — потом только последние символы.
        data["token"] = token
        data["hook_path"] = f"/api/hooks/{token}"
        data["secret"] = decrypt_text(b.secret_enc)
    return data


def _manageable_chat(db: Session, chat_id: str, user: User) -> Chat:
    chat, member = get_membership(db, chat_id, user)
    if chat.type in ONE_TO_ONE:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Ботов можно добавить в группу или канал")
    if member.role not in ("owner", "admin") and user.role not in ("owner", "admin"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Интеграции настраивают администраторы группы")
    return chat


def _check_url(url: str | None) -> str | None:
    url = (url or "").strip() or None
    if url:
        try:
            outbound.check_public_https(url)
        except outbound.OutboundError as exc:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, Phrase("Адрес интеграции: {value}", value=exc)) from exc
    return url


def _bot(db: Session, bot_id: str, user: User) -> Bot:
    b = db.get(Bot, bot_id)
    if b is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Бот не найден")
    _manageable_chat(db, b.chat_id, user)
    return b


@router.get("/chats/{chat_id}/bots")
def list_bots(chat_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    _manageable_chat(db, chat_id, user)
    return [_bot_dict(b) for b in db.execute(select(Bot).where(Bot.chat_id == chat_id).order_by(Bot.created_at)).scalars()]


@router.post("/chats/{chat_id}/bots", status_code=201)
def create_bot(chat_id: str, data: BotIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    chat = _manageable_chat(db, chat_id, user)
    if (db.scalar(select(func.count(Bot.id)).where(Bot.chat_id == chat.id)) or 0) >= 10:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "В чате не больше 10 интеграций")
    token = secrets.token_urlsafe(32)
    b = Bot(
        name=data.name.strip(),
        chat_id=chat.id,
        token_hash=_hash(token),
        token_hint=token[-4:],
        secret_enc=encrypt_text(secrets.token_hex(24)),
        outgoing_url=_check_url(data.outgoing_url),
        created_by=user.id,
    )
    db.add(b)
    audit(db, request, user, "bot.created", f"{b.name} → {chat.title}")
    db.commit()
    return _bot_dict(b, token)


@router.patch("/bots/{bot_id}")
def update_bot(bot_id: str, data: BotPatch, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    b = _bot(db, bot_id, user)
    changes = data.model_dump(exclude_unset=True)
    if "name" in changes and data.name:
        b.name = data.name.strip()
    if "outgoing_url" in changes:
        b.outgoing_url = _check_url(data.outgoing_url)
        b.last_error = None
    if data.active is not None:
        b.active = data.active
    audit(db, request, user, "bot.updated", b.name)
    db.commit()
    return _bot_dict(b)


@router.post("/bots/{bot_id}/rotate")
def rotate_bot(bot_id: str, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    b = _bot(db, bot_id, user)
    token = secrets.token_urlsafe(32)
    b.token_hash = _hash(token)
    b.token_hint = token[-4:]
    b.secret_enc = encrypt_text(secrets.token_hex(24))
    audit(db, request, user, "bot.rotated", b.name)
    db.commit()
    return _bot_dict(b, token)


@router.delete("/bots/{bot_id}")
def delete_bot(bot_id: str, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    b = _bot(db, bot_id, user)
    audit(db, request, user, "bot.deleted", b.name)
    db.delete(b)
    db.commit()
    return {"ok": True}


def post_as_bot(db: Session, b: Bot, text: str) -> Message:
    now = utcnow()
    chat = db.get(Chat, b.chat_id)
    msg = Message(
        chat_id=b.chat_id,
        sender_id=None,
        bot_name=b.name,
        kind="text",
        text_enc=encrypt_text(text.strip()),
        created_at=now,
        updated_at=now,
        expires_at=now + timedelta(seconds=chat.ttl_seconds) if chat and chat.ttl_seconds else None,
    )
    db.add(msg)
    if chat is not None:
        chat.last_activity_at = now
    b.last_used_at = now
    db.commit()
    return msg


@router.post("/hooks/{token}", status_code=201)
def incoming_hook(token: str, data: HookIn, db: Session = Depends(get_db)):
    """Входящий вебхук. Авторизация — секретный токен в адресе."""
    b = db.execute(select(Bot).where(Bot.token_hash == _hash(token))).scalar_one_or_none()
    if b is None or not b.active:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Вебхук не найден")
    recent = db.scalar(
        select(func.count(Message.id)).where(Message.chat_id == b.chat_id, Message.bot_name == b.name, Message.created_at > utcnow() - timedelta(minutes=1))
    ) or 0
    if recent >= HOOK_RATE:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Слишком много сообщений: не больше 30 в минуту", headers={"Retry-After": "60"})
    msg = post_as_bot(db, b, data.text)
    notify.deliver_message(SessionLocal, msg.id)
    return {"ok": True, "message_id": msg.id}


def sign(secret: str, body: bytes) -> str:
    return "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()


def dispatch_outgoing(message_id: int) -> None:
    """Отправить новое сообщение в исходящие вебхуки чата (фоновая задача)."""
    with SessionLocal() as db:
        msg = db.get(Message, message_id)
        if msg is None or msg.sender_id is None or msg.is_confidential or msg.kind not in ("text", "poll"):
            return
        bots = list(db.execute(select(Bot).where(Bot.chat_id == msg.chat_id, Bot.active.is_(True), Bot.outgoing_url.is_not(None))).scalars())
        if not bots:
            return
        sender = db.get(User, msg.sender_id)
        payload = {
            "event": "message",
            "chat_id": msg.chat_id,
            "message": {
                "id": msg.id,
                "text": decrypt_text(msg.text_enc) or "",
                "sender": {"id": sender.id, "username": sender.username, "display_name": sender.display_name} if sender else None,
                "created_at": iso(msg.created_at),
            },
        }
        body = json.dumps(payload, ensure_ascii=False).encode()
        for b in bots:
            try:
                code, data, _ = outbound.request(
                    b.outgoing_url,
                    method="POST",
                    body=body,
                    headers={"Content-Type": "application/json", "X-Bastion-Signature": sign(decrypt_text(b.secret_enc) or "", body), "X-Bastion-Bot": b.id},
                    timeout=6,
                    max_bytes=64 * 1024,
                )
                b.last_error = None if code < 400 else f"HTTP {code}"
                b.last_used_at = utcnow()
                reply = None
                if code < 300 and data:
                    try:
                        reply = (json.loads(data) or {}).get("text")
                    except (ValueError, AttributeError):
                        reply = None
                db.commit()
                if isinstance(reply, str) and reply.strip():
                    m = post_as_bot(db, b, reply[:8000])
                    notify.deliver_message(SessionLocal, m.id)
            except outbound.OutboundError as exc:
                b.last_error = str(exc)[:200]
                db.commit()


def has_outgoing(db: Session, chat_id: str) -> bool:
    return db.execute(select(Bot.id).where(Bot.chat_id == chat_id, Bot.active.is_(True), Bot.outgoing_url.is_not(None)).limit(1)).first() is not None


@router.post("/hooks/{token}/github")
async def github_hook(token: str, request: Request, db: Session = Depends(get_db)):
    from sqlalchemy.exc import IntegrityError
    from ..models_extra import WebhookReceipt
    from ..github_events import github_summary

    b = db.scalar(select(Bot).where(Bot.token_hash == _hash(token)))
    if b is None or not b.active:
        raise HTTPException(404, "Вебхук не найден")
    raw = bytearray()
    async for chunk in request.stream():
        raw.extend(chunk)
        if len(raw) > 1024 * 1024:
            raise HTTPException(413, "Слишком большой запрос")
    expected = sign(decrypt_text(b.secret_enc) or '', bytes(raw))
    supplied = request.headers.get('x-hub-signature-256', '')
    if not hmac.compare_digest(expected.encode(), supplied.encode()):
        raise HTTPException(403, "Неверная подпись GitHub")
    delivery = request.headers.get('x-github-delivery', '')
    if not delivery or len(delivery) > 128:
        raise HTTPException(400, "Нет идентификатора доставки")
    key = _hash(b.id + ':' + delivery)
    if db.get(WebhookReceipt, key):
        return {"ok": True, "duplicate": True}
    try:
        text = github_summary(request.headers.get('x-github-event', ''), json.loads(raw))
    except (ValueError, TypeError, AttributeError):
        raise HTTPException(422, "Некорректное событие GitHub")
    if text is None:
        return {"ok": True, "ignored": True}
    recent = db.scalar(select(func.count(Message.id)).where(
        Message.chat_id == b.chat_id, Message.bot_name == b.name,
        Message.created_at > utcnow() - timedelta(minutes=1))) or 0
    if recent >= HOOK_RATE:
        raise HTTPException(429, "Слишком много событий", headers={"Retry-After": "60"})
    db.add(WebhookReceipt(id=key))
    try:
        msg = post_as_bot(db, b, text)
    except IntegrityError:
        db.rollback()
        if db.get(WebhookReceipt, key):
            return {"ok": True, "duplicate": True}
        raise
    notify.deliver_message(SessionLocal, msg.id)
    return {"ok": True, "message_id": msg.id}
