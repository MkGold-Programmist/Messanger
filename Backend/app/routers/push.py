from __future__ import annotations

from ..i18n import tr

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import webpush
from ..database import get_db
from ..deps import get_current_user, get_membership
from ..models import ChatMember, PushSubscription, User
from ..schemas import MessageIn
from ..security import verify_reply_token

router = APIRouter(prefix="/api/push", tags=["push"])


class Keys(BaseModel):
    p256dh: str = Field(min_length=20, max_length=255)
    auth: str = Field(min_length=8, max_length=64)


class SubscriptionIn(BaseModel):
    endpoint: str = Field(min_length=10, max_length=1024, pattern="^https://")
    keys: Keys


class EndpointIn(BaseModel):
    endpoint: str = Field(max_length=1024)


@router.get("/key")
def public_key():
    key = webpush.vapid_public_key()
    return {"enabled": key is not None, "public_key": key}


@router.post("/subscribe")
def subscribe(data: SubscriptionIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if webpush.vapid_private_key() is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Push-уведомления не настроены на сервере (VAPID_PRIVATE_KEY)")
    sub = db.execute(select(PushSubscription).where(PushSubscription.endpoint == data.endpoint)).scalar_one_or_none()
    if sub is None:
        sub = PushSubscription(endpoint=data.endpoint)
        db.add(sub)
    sub.user_id = user.id  # устройство могли передать другому сотруднику
    sub.p256dh = data.keys.p256dh
    sub.auth = data.keys.auth
    sub.user_agent = request.headers.get("user-agent", "")[:255]
    db.commit()
    return {"ok": True}


@router.post("/unsubscribe")
def unsubscribe(data: EndpointIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    sub = db.execute(select(PushSubscription).where(PushSubscription.endpoint == data.endpoint, PushSubscription.user_id == user.id)).scalar_one_or_none()
    if sub:
        db.delete(sub)
        db.commit()
    return {"ok": True}


@router.post("/test")
def test_push(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Проверочное уведомление на все устройства пользователя."""
    subs = list(db.execute(select(PushSubscription).where(PushSubscription.user_id == user.id)).scalars())
    if not subs:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "На этом аккаунте нет устройств с включёнными уведомлениями")
    jobs = [(webpush.Target(s.endpoint, s.p256dh, s.auth), {"title": "CompWork", "lang": user.language or "ru", "body": tr(user.language, "Уведомления работают ✅"), "tag": "test", "url": "/settings"}) for s in subs]
    statuses = webpush.send_many(jobs)
    return {"devices": len(subs), "delivered": sum(1 for st in statuses if 200 <= st < 300), "statuses": statuses}


class PushReplyIn(BaseModel):
    token: str = Field(min_length=20, max_length=300)
    text: str | None = Field(default=None, max_length=4000)


def _reply_user(token: str, db: Session) -> tuple[User, str, int]:
    """Ключ из уведомления заменяет вход: он подписан сервером и живёт 3 дня.
    Работает, только пока на аккаунте есть устройство с уведомлениями (выход из аккаунта их снимает)."""
    parsed = verify_reply_token(token)
    if parsed is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Уведомление устарело — откройте чат")
    user_id, chat_id, message_id = parsed
    user = db.get(User, user_id)
    has_device = db.execute(select(PushSubscription.id).where(PushSubscription.user_id == user_id).limit(1)).first()
    if user is None or not user.is_active or not has_device:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Уведомление устарело — откройте чат")
    return user, chat_id, message_id


@router.post("/reply", status_code=201)
def reply_from_notification(data: PushReplyIn, request: Request, background: BackgroundTasks, db: Session = Depends(get_db)):
    """«Ответить» в уведомлении: сообщение уходит без открытия приложения."""
    from .messages import send_message

    user, chat_id, message_id = _reply_user(data.token, db)
    text = (data.text or "").strip()
    if not text:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Пустое сообщение")
    chat, _ = get_membership(db, chat_id, user)
    if chat.type == "secret":
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "В секретный чат ответьте из приложения")
    # В группе отвечаем на конкретное сообщение, в личном чате — просто пишем.
    body = MessageIn(text=text, reply_to_id=message_id if chat.type == "group" else None)
    saved = send_message(chat_id, body, request, background, user=user, db=db)
    _mark_read(db, chat_id, user, saved["id"])
    return {"ok": True, "id": saved["id"]}


@router.post("/read")
def read_from_notification(data: PushReplyIn, db: Session = Depends(get_db)):
    """«Прочитано» в уведомлении."""
    user, chat_id, message_id = _reply_user(data.token, db)
    get_membership(db, chat_id, user)
    _mark_read(db, chat_id, user, message_id)
    return {"ok": True}


def _mark_read(db: Session, chat_id: str, user: User, message_id: int) -> None:
    member = db.execute(select(ChatMember).where(ChatMember.chat_id == chat_id, ChatMember.user_id == user.id)).scalar_one_or_none()
    if member is not None and message_id > member.last_read_id:
        member.last_read_id = message_id
        db.commit()
