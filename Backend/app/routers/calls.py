"""Аудио- и видеозвонки один на один (WebRTC).

Сервер только передаёт сигнальные сообщения (offer/answer/ICE) между двумя
участниками; голос, видео и демонстрация экрана идут напрямую между браузерами,
зашифрованные DTLS-SRTP. Сигналы доставляются long-poll'ом, как и сообщения.
"""
from __future__ import annotations

from ..i18n import Phrase

import asyncio
import os
from datetime import timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, or_, select
from sqlalchemy.orm import Session

from .. import notify, realtime
from ..database import SessionLocal, get_db
from ..deps import get_current_user, get_membership
from ..models import ONE_TO_ONE, Chat, User, utcnow
from ..models_extra import Call, CallSignal
from ..services import add_system_message, iso
from ..work_common import aware, mini_user

router = APIRouter(prefix="/api/calls", tags=["calls"])

RING_TIMEOUT = timedelta(seconds=45)
STALE_ACTIVE = timedelta(hours=4)


class CallIn(BaseModel):
    chat_id: str
    video: bool = False


class SignalIn(BaseModel):
    kind: str = Field(pattern="^(offer|answer|ice|media)$")
    payload: str = Field(max_length=60_000)


def ice_servers() -> list[dict]:
    """STUN для обхода NAT. TURN (для строгих корпоративных сетей) задаётся переменными окружения."""
    servers = [{"urls": ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"]}]
    turn = os.getenv("TURN_URL")
    if turn:
        servers.append({"urls": [u.strip() for u in turn.split(",") if u.strip()], "username": os.getenv("TURN_USERNAME", ""), "credential": os.getenv("TURN_CREDENTIAL", "")})
    return servers


def _duration_label(seconds: int) -> str:
    if seconds < 60:
        return f"{seconds} с"
    m, s = divmod(seconds, 60)
    if m < 60:
        return f"{m} мин {s:02d} с"
    h, m = divmod(m, 60)
    return f"{h} ч {m:02d} мин"


def _finish(db: Session, call: Call, new_status: str) -> None:
    if call.status in ("ended", "missed", "declined"):
        return
    now = utcnow()
    was_active = call.status == "active"
    call.status = "ended" if was_active else new_status
    call.ended_at = now
    db.execute(delete(CallSignal).where(CallSignal.call_id == call.id))
    chat = db.get(Chat, call.chat_id)
    if chat is not None:
        kind = "Видеозвонок" if call.video else "Звонок"
        if was_active and call.answered_at:
            text = f"📞 {kind} · {_duration_label(int((now - aware(call.answered_at)).total_seconds()))}"
        elif call.status == "declined":
            text = f"📞 {kind} отклонён"
        else:
            text = f"📞 Пропущенный {kind.lower()}"
        add_system_message(db, chat, text)


def _expire(db: Session, call: Call) -> Call:
    now = utcnow()
    if call.status == "ringing" and now - aware(call.created_at) > RING_TIMEOUT:
        _finish(db, call, "missed")
        db.commit()
    elif call.status == "active" and now - aware(call.answered_at or call.created_at) > STALE_ACTIVE:
        _finish(db, call, "ended")
        db.commit()
    return call


def call_dict(db: Session, call: Call, viewer: User) -> dict:
    peer_id = call.callee_id if call.caller_id == viewer.id else call.caller_id
    peer = db.get(User, peer_id)
    return {
        "id": call.id,
        "chat_id": call.chat_id,
        "video": call.video,
        "status": call.status,
        "incoming": call.callee_id == viewer.id,
        "peer": mini_user(peer),
        "created_at": iso(call.created_at),
        "answered_at": iso(call.answered_at),
        "ice_servers": ice_servers(),
    }


def _busy(db: Session, user_id: str) -> Call | None:
    rows = db.execute(
        select(Call).where(or_(Call.caller_id == user_id, Call.callee_id == user_id), Call.status.in_(("ringing", "active")))
    ).scalars()
    for c in rows:
        _expire(db, c)
        if c.status in ("ringing", "active"):
            return c
    return None


def incoming_call(db: Session, user: User) -> dict | None:
    """Входящий звонок для /api/sync: показать окно «Вам звонят»."""
    c = db.execute(select(Call).where(Call.callee_id == user.id, Call.status == "ringing").order_by(Call.created_at.desc()).limit(1)).scalar_one_or_none()
    if c is None:
        return None
    _expire(db, c)
    return call_dict(db, c, user) if c.status == "ringing" else None


def _call(db: Session, call_id: str, user: User) -> Call:
    c = db.get(Call, call_id)
    if c is None or user.id not in (c.caller_id, c.callee_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Звонок не найден")
    return _expire(db, c)


@router.post("", status_code=201)
def start_call(data: CallIn, background: BackgroundTasks, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    chat, _ = get_membership(db, data.chat_id, user)
    if chat.type not in ONE_TO_ONE:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Звонки доступны в личных чатах")
    peer_id = next((cm.user_id for cm in chat.members if cm.user_id != user.id), None)
    if peer_id is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Себе позвонить нельзя")
    peer = db.get(User, peer_id)
    if peer is None or not peer.is_active:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Сотрудник недоступен")
    if _busy(db, user.id):
        raise HTTPException(status.HTTP_409_CONFLICT, "У вас уже идёт звонок")
    if _busy(db, peer.id):
        raise HTTPException(status.HTTP_409_CONFLICT, Phrase("{value} сейчас разговаривает", value=peer.display_name))
    call = Call(chat_id=chat.id, caller_id=user.id, callee_id=peer.id, video=data.video)
    db.add(call)
    db.commit()
    background.add_task(
        notify.deliver_simple,
        SessionLocal,
        [peer.id],
        {"title": Phrase("{call} · {name}", call=Phrase("📹 Видеозвонок" if data.video else "📞 Звонок"), name=user.display_name), "body": Phrase("Нажмите, чтобы ответить"), "tag": f"call-{call.id}", "url": f"/c/{chat.id}", "urgent": True},
    )
    return call_dict(db, call, user)


@router.get("/current")
def current_call(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    c = _busy(db, user.id)
    return call_dict(db, c, user) if c else None


@router.post("/{call_id}/answer")
def answer(call_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    c = _call(db, call_id, user)
    if c.callee_id != user.id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Ответить может только вызываемый")
    if c.status != "ringing":
        raise HTTPException(status.HTTP_409_CONFLICT, "Звонок уже завершён")
    c.status = "active"
    c.answered_at = utcnow()
    db.commit()
    return call_dict(db, c, user)


@router.post("/{call_id}/decline")
def decline(call_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    c = _call(db, call_id, user)
    _finish(db, c, "declined" if c.callee_id == user.id else "missed")
    db.commit()
    return call_dict(db, c, user)


@router.post("/{call_id}/hangup")
def hangup(call_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    c = _call(db, call_id, user)
    _finish(db, c, "missed")
    db.commit()
    return call_dict(db, c, user)


@router.post("/{call_id}/signal", status_code=201)
def signal(call_id: str, data: SignalIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    c = _call(db, call_id, user)
    if c.status not in ("ringing", "active"):
        raise HTTPException(status.HTTP_409_CONFLICT, "Звонок завершён")
    to = c.callee_id if c.caller_id == user.id else c.caller_id
    db.add(CallSignal(call_id=c.id, to_user=to, kind=data.kind, payload=data.payload))
    db.commit()
    return {"ok": True}


def _poll_once(call_id: str, user_id: str, after: int) -> dict:
    with SessionLocal() as db:
        user = db.get(User, user_id)
        c = _call(db, call_id, user)
        signals = list(
            db.execute(select(CallSignal).where(CallSignal.call_id == c.id, CallSignal.to_user == user_id, CallSignal.id > after).order_by(CallSignal.id)).scalars()
        )
        return {
            "call": call_dict(db, c, user),
            "signals": [{"id": s.id, "kind": s.kind, "payload": s.payload} for s in signals],
        }


@router.get("/{call_id}/poll")
async def poll(
    call_id: str,
    request: Request,
    after: int = Query(0, ge=0),
    known: str = Query("", max_length=16, description="Статус звонка, который уже знает клиент"),
    wait: int = Query(0, ge=0, le=20),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Long-poll сигналов звонка: отвечает, как только пришёл сигнал или сменился статус."""
    user_id = user.id
    db.commit()
    result = await asyncio.to_thread(_poll_once, call_id, user_id, after)
    if not wait or result["signals"] or result["call"]["status"] != known:
        return result
    loop = asyncio.get_running_loop()
    deadline = loop.time() + wait
    waiter = realtime.register(user_id, set())
    try:
        while True:
            left = deadline - loop.time()
            if left <= 0 or await request.is_disconnected():
                break
            try:
                await asyncio.wait_for(waiter.event.wait(), timeout=min(2.0 if realtime.listener_healthy() else 0.5, left))
            except asyncio.TimeoutError:
                pass
            waiter.event.clear()
            result = await asyncio.to_thread(_poll_once, call_id, user_id, after)
            if result["signals"] or result["call"]["status"] != known:
                break
    finally:
        realtime.unregister(waiter)
    return result
