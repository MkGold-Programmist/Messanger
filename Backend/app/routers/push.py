from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import webpush
from ..database import get_db
from ..deps import get_current_user
from ..models import PushSubscription, User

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
    jobs = [(webpush.Target(s.endpoint, s.p256dh, s.auth), {"title": "Bastion", "body": "Уведомления работают ✅", "tag": "test", "url": "/settings"}) for s in subs]
    statuses = webpush.send_many(jobs)
    return {"devices": len(subs), "delivered": sum(1 for st in statuses if 200 <= st < 300), "statuses": statuses}
