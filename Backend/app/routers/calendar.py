"""Календарь: встречи с приглашениями, ответы участников и поиск свободного времени."""
from __future__ import annotations

from ..i18n import Phrase

from datetime import datetime, timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from .. import notify
from ..database import SessionLocal, get_db
from ..deps import get_current_user
from ..models import Chat, ChatMember, User, utcnow
from ..models_work import Deal, DealActivity, Event, EventAttendee
from ..services import add_system_message
from ..work_common import active_user, aware, dec, enc, iso, mini_user, users_map

router = APIRouter(prefix="/api/calendar", tags=["calendar"])

COLORS = "^(red|blue|green|orange|violet|gray)$"


class EventIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=4000)
    location: str | None = Field(default=None, max_length=300)
    starts_at: datetime
    ends_at: datetime
    all_day: bool = False
    color: str = Field(default="red", pattern=COLORS)
    attendee_ids: list[str] = Field(default_factory=list, max_length=200)
    chat_id: str | None = None  # пригласить всех участников группы
    deal_id: int | None = None


class EventPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=4000)
    location: str | None = Field(default=None, max_length=300)
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    all_day: bool | None = None
    color: str | None = Field(default=None, pattern=COLORS)
    attendee_ids: list[str] | None = Field(default=None, max_length=200)


class RespondIn(BaseModel):
    status: str = Field(pattern="^(accepted|declined|maybe)$")


def _when(e: Event) -> str:
    start = aware(e.starts_at)
    return start.strftime("%d.%m %H:%M UTC") if not e.all_day else start.strftime("%d.%m")


def event_dict(e: Event, attendees: list[EventAttendee], people: dict[str, User], viewer: User) -> dict:
    mine = next((a for a in attendees if a.user_id == viewer.id), None)
    return {
        "id": e.id,
        "title": dec(e.title_enc),
        "description": dec(e.description_enc),
        "location": dec(e.location_enc),
        "starts_at": iso(e.starts_at),
        "ends_at": iso(e.ends_at),
        "all_day": e.all_day,
        "color": e.color,
        "cancelled": e.cancelled,
        "organizer": mini_user(people.get(e.organizer_id)),
        "chat_id": e.chat_id,
        "deal_id": e.deal_id,
        "my_status": "organizer" if e.organizer_id == viewer.id else (mine.status if mine else None),
        "attendees": [
            {"user": mini_user(people.get(a.user_id)), "status": a.status} for a in attendees if a.user_id in people
        ],
        "can_edit": e.organizer_id == viewer.id or viewer.role in ("owner", "admin"),
    }


def serialize_events(db: Session, events: list[Event], viewer: User) -> list[dict]:
    ids = [e.id for e in events]
    att: dict[int, list[EventAttendee]] = {i: [] for i in ids}
    if ids:
        for a in db.execute(select(EventAttendee).where(EventAttendee.event_id.in_(ids))).scalars():
            att[a.event_id].append(a)
    people = users_map(db, [e.organizer_id for e in events] + [a.user_id for lst in att.values() for a in lst])
    return [event_dict(e, att[e.id], people, viewer) for e in events]


def _visible(db: Session, e: Event, user: User) -> bool:
    return e.organizer_id == user.id or user.role in ("owner", "admin") or bool(
        db.scalar(select(EventAttendee.id).where(EventAttendee.event_id == e.id, EventAttendee.user_id == user.id))
    )


def _event(db: Session, event_id: int, user: User) -> Event:
    e = db.get(Event, event_id)
    if e is None or not _visible(db, e, user):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Встреча не найдена")
    return e


def _check_times(start: datetime, end: datetime) -> tuple[datetime, datetime]:
    start, end = aware(start), aware(end)
    if end <= start:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Встреча должна заканчиваться позже, чем начинается")
    if end - start > timedelta(days=31):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Встреча не может длиться больше месяца")
    return start, end


def _push(background: BackgroundTasks, ids, actor: User, title: str, e: Event) -> None:
    ids = [i for i in ids if i and i != actor.id]
    if ids:
        background.add_task(
            notify.deliver_simple, SessionLocal, ids,
            {"title": title, "body": f"{dec(e.title_enc)} · {_when(e)}"[:180], "tag": f"event-{e.id}", "url": f"/calendar?event={e.id}"},
        )


@router.get("/events")
def list_events(
    start: datetime,
    end: datetime,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    start, end = aware(start), aware(end)
    if end - start > timedelta(days=100):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Слишком большой период")
    mine = or_(Event.organizer_id == user.id, Event.id.in_(select(EventAttendee.event_id).where(EventAttendee.user_id == user.id)))
    events = list(
        db.execute(select(Event).where(mine, Event.starts_at < end, Event.ends_at > start).order_by(Event.starts_at).limit(1000)).scalars()
    )
    return serialize_events(db, events, user)


@router.get("/busy")
def busy(
    user_ids: str = Query(max_length=4000),
    start: datetime = Query(),
    end: datetime = Query(),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Занятость коллег для подбора времени (без названий чужих встреч)."""
    start, end = aware(start), aware(end)
    ids = [i for i in user_ids.split(",") if i][:50]
    rows = db.execute(
        select(EventAttendee.user_id, Event.starts_at, Event.ends_at, Event.organizer_id)
        .join(Event, Event.id == EventAttendee.event_id)
        .where(EventAttendee.user_id.in_(ids), EventAttendee.status != "declined", Event.cancelled.is_(False), Event.starts_at < end, Event.ends_at > start)
    ).all()
    org = db.execute(
        select(Event.organizer_id, Event.starts_at, Event.ends_at).where(
            Event.organizer_id.in_(ids), Event.cancelled.is_(False), Event.starts_at < end, Event.ends_at > start
        )
    ).all()
    out: dict[str, list[dict]] = {i: [] for i in ids}
    for uid, s, e, *_ in [*rows, *org]:
        out.setdefault(uid, []).append({"start": iso(s), "end": iso(e)})
    return out


@router.post("/events", status_code=201)
def create_event(data: EventIn, background: BackgroundTasks, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    start, end = _check_times(data.starts_at, data.ends_at)
    ids = [active_user(db, i).id for i in dict.fromkeys(data.attendee_ids)]
    chat = None
    if data.chat_id:
        chat = db.get(Chat, data.chat_id)
        if chat is None or not db.scalar(select(ChatMember.id).where(ChatMember.chat_id == chat.id, ChatMember.user_id == user.id)):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Чат не найден")
        ids += [m for m in db.scalars(select(ChatMember.user_id).where(ChatMember.chat_id == chat.id)) if m not in ids]
    if data.deal_id is not None and db.get(Deal, data.deal_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Сделка не найдена")
    e = Event(
        title_enc=enc(data.title),
        description_enc=enc(data.description),
        location_enc=enc(data.location),
        starts_at=start,
        ends_at=end,
        all_day=data.all_day,
        color=data.color,
        organizer_id=user.id,
        chat_id=chat.id if chat else None,
        deal_id=data.deal_id,
    )
    db.add(e)
    db.flush()
    for uid in ids:
        if uid != user.id:
            db.add(EventAttendee(event_id=e.id, user_id=uid))
    if chat is not None and chat.type not in ("secret",):
        add_system_message(db, chat, f"📅 {user.display_name} назначил(а) встречу «{data.title}» — приглашения в календаре")
    if data.deal_id is not None:
        db.add(DealActivity(deal_id=data.deal_id, author_id=user.id, kind="meeting", text_enc=enc(f"Встреча: {data.title}")))
    db.commit()
    _push(background, ids, user, Phrase("📅 {name} приглашает на встречу", name=user.display_name), e)
    return serialize_events(db, [e], user)[0]


@router.get("/events/{event_id}")
def get_event(event_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return serialize_events(db, [_event(db, event_id, user)], user)[0]


@router.patch("/events/{event_id}")
def update_event(event_id: int, data: EventPatch, background: BackgroundTasks, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    e = _event(db, event_id, user)
    if e.organizer_id != user.id and user.role not in ("owner", "admin"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Изменить встречу может организатор")
    changes = data.model_dump(exclude_unset=True)
    moved = False
    if "starts_at" in changes or "ends_at" in changes:
        e.starts_at, e.ends_at = _check_times(data.starts_at or e.starts_at, data.ends_at or e.ends_at)
        moved = True
    for field in ("title", "description", "location"):
        if field in changes and (field != "title" or changes[field]):
            setattr(e, f"{field}_enc", enc(changes[field]))
    if data.all_day is not None:
        e.all_day = data.all_day
    if data.color:
        e.color = data.color
    current = {a.user_id: a for a in db.execute(select(EventAttendee).where(EventAttendee.event_id == e.id)).scalars()}
    added: list[str] = []
    if data.attendee_ids is not None:
        wanted = [active_user(db, i).id for i in dict.fromkeys(data.attendee_ids) if i != e.organizer_id]
        for uid, a in current.items():
            if uid not in wanted:
                db.delete(a)
        for uid in wanted:
            if uid not in current:
                db.add(EventAttendee(event_id=e.id, user_id=uid))
                added.append(uid)
    if moved:
        # Время изменилось — ответы сбрасываются, участники подтверждают заново.
        for a in current.values():
            if a.status != "declined":
                a.status, a.responded_at = "pending", None
    db.commit()
    if moved:
        _push(background, list(current), user, Phrase("🕑 Встреча перенесена"), e)
    if added:
        _push(background, added, user, Phrase("📅 {name} приглашает на встречу", name=user.display_name), e)
    return serialize_events(db, [e], user)[0]


@router.post("/events/{event_id}/cancel")
def cancel_event(event_id: int, background: BackgroundTasks, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    e = _event(db, event_id, user)
    if e.organizer_id != user.id and user.role not in ("owner", "admin"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Отменить встречу может организатор")
    e.cancelled = True
    db.commit()
    _push(background, list(db.scalars(select(EventAttendee.user_id).where(EventAttendee.event_id == e.id))), user, Phrase("❌ Встреча отменена"), e)
    return serialize_events(db, [e], user)[0]


@router.delete("/events/{event_id}", status_code=204)
def delete_event(event_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    e = _event(db, event_id, user)
    if e.organizer_id != user.id and user.role not in ("owner", "admin"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Удалить встречу может организатор")
    db.delete(e)
    db.commit()


@router.post("/events/{event_id}/respond")
def respond(event_id: int, data: RespondIn, background: BackgroundTasks, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    e = _event(db, event_id, user)
    a = db.scalar(select(EventAttendee).where(EventAttendee.event_id == e.id, EventAttendee.user_id == user.id))
    if a is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Вы не приглашены на эту встречу")
    a.status, a.responded_at = data.status, utcnow()
    db.commit()
    label = {"accepted": Phrase("✅ придёт"), "declined": Phrase("🚫 не придёт"), "maybe": Phrase("🤔 возможно придёт")}[data.status]
    _push(background, [e.organizer_id], user, Phrase("{name} {response}", name=user.display_name, response=label), e)
    return serialize_events(db, [e], user)[0]


@router.get("/agenda")
def agenda(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Ближайшие 7 дней — для виджета «Сегодня» и напоминаний."""
    now = utcnow()
    mine = or_(Event.organizer_id == user.id, Event.id.in_(select(EventAttendee.event_id).where(and_(EventAttendee.user_id == user.id, EventAttendee.status != "declined"))))
    events = list(
        db.execute(select(Event).where(mine, Event.cancelled.is_(False), Event.ends_at > now, Event.starts_at < now + timedelta(days=7)).order_by(Event.starts_at).limit(50)).scalars()
    )
    return serialize_events(db, events, user)
