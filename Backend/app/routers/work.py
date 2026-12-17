"""«Работа → Сегодня»: всё, что требует внимания сотрудника, одним запросом.

Вместо того чтобы обходить задачи, сделки, календарь и чаты по очереди, сотрудник
открывает один экран: что я обещал, чего жду от коллег, какие задачи горят,
какие сделки застряли и какие встречи сегодня.
"""
from __future__ import annotations

from datetime import datetime, time, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import and_, or_, select, update
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_current_user
from ..models import User, utcnow
from ..models_work import Deal, Event, EventAttendee, Task, TaskMember, WorkRoutine, PersonalPlanItem
from .calendar import serialize_events
from .commitments import list_commitments, tz_of
from .crm import OPEN_STAGES, serialize_deals
from .tasks import serialize_tasks
from ..security import encrypt_text, decrypt_text

router = APIRouter(prefix="/api", tags=["work"])

STALE_DAYS = 14  # сделка без движения дольше двух недель — «застряла»


class PlanIn(BaseModel):
    text: str = Field(min_length=1, max_length=180)


class PlanDone(BaseModel):
    done: bool


def plan_dict(item):
    return {"id": item.id, "text": decrypt_text(item.text_enc), "done": item.done}


@router.get("/work/plan")
def plan(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return [plan_dict(i) for i in db.scalars(select(PersonalPlanItem)
            .where(PersonalPlanItem.owner_id == user.id).order_by(PersonalPlanItem.created_at, PersonalPlanItem.id))]


@router.post("/work/plan", status_code=201)
def add_plan(data: PlanIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from uuid import uuid4
    text = data.text.strip()
    if not text:
        raise HTTPException(422, "Введите название дела")
    item = PersonalPlanItem(id=str(uuid4()), owner_id=user.id, text_enc=encrypt_text(text))
    db.add(item)
    db.commit()
    return plan_dict(item)


def owned_plan(db, item_id, user):
    item = db.get(PersonalPlanItem, item_id)
    if item is None or item.owner_id != user.id:
        raise HTTPException(404, "Дело не найдено")
    return item


@router.patch("/work/plan/{item_id}")
def mark_plan(item_id: str, data: PlanDone, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    item = owned_plan(db, item_id, user)
    item.done = data.done
    db.commit()
    return plan_dict(item)


@router.delete("/work/plan/{item_id}", status_code=204)
def remove_plan(item_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    db.delete(owned_plan(db, item_id, user))
    db.commit()


@router.get("/work/today")
def today(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    now = utcnow()
    tz = tz_of(db, user)
    local = now.astimezone(tz)
    day_end = datetime.combine(local.date(), time(23, 59, 59), tzinfo=tz).astimezone(timezone.utc)
    day_start = datetime.combine(local.date(), time(0, 0), tzinfo=tz).astimezone(timezone.utc)

    pacts = list_commitments(scope="open", user=user, db=db)

    # Задачи: мои горящие (срок сегодня или просрочен) + ждут моей проверки.
    mine = or_(
        Task.responsible_id == user.id,
        Task.id.in_(select(TaskMember.task_id).where(TaskMember.user_id == user.id, TaskMember.role == "accomplice")),
    )
    hot = list(
        db.execute(
            select(Task)
            .where(mine, Task.status.in_(("new", "in_progress")), Task.deadline.is_not(None), Task.deadline <= day_end)
            .order_by(Task.deadline)
            .limit(30)
        ).scalars()
    )
    review = list(db.execute(select(Task).where(Task.creator_id == user.id, Task.status == "review").order_by(Task.updated_at.desc()).limit(20)).scalars())
    fresh = list(
        db.execute(
            select(Task)
            .where(Task.responsible_id == user.id, Task.status == "new", Task.seen_by_responsible.is_(False), Task.id.not_in([t.id for t in hot] or [0]))
            .order_by(Task.created_at.desc())
            .limit(10)
        ).scalars()
    )

    # Сделки: мои открытые с просроченной датой закрытия или без движения 2+ недели.
    deals = list(
        db.execute(
            select(Deal)
            .where(
                Deal.responsible_id == user.id,
                Deal.stage.in_(OPEN_STAGES),
                or_(and_(Deal.close_date.is_not(None), Deal.close_date < now), Deal.stage_changed_at < now - timedelta(days=STALE_DAYS)),
            )
            .order_by(Deal.close_date.is_(None), Deal.close_date, Deal.stage_changed_at)
            .limit(10)
        ).scalars()
    )

    attending = select(EventAttendee.event_id).where(EventAttendee.user_id == user.id, EventAttendee.status != "declined")
    events = list(
        db.execute(
            select(Event)
            .where(or_(Event.organizer_id == user.id, Event.id.in_(attending)), Event.cancelled.is_(False), Event.ends_at > max(now, day_start), Event.starts_at < day_end)
            .order_by(Event.starts_at)
            .limit(20)
        ).scalars()
    )

    hot_d = serialize_tasks(db, hot, user)
    overdue_pacts = sum(1 for c in pacts["mine"] if c["overdue"])
    overdue_tasks = sum(1 for t in hot_d if t.get("overdue"))
    return {
        "now": now.isoformat(),
        "commitments": pacts,
        "tasks": {"hot": hot_d, "review": serialize_tasks(db, review, user), "new": serialize_tasks(db, fresh, user)},
        "deals": serialize_deals(db, deals, user),
        "events": serialize_events(db, events, user),
        "summary": {
            "overdue": overdue_pacts + overdue_tasks,
            "promised": len(pacts["mine"]),
            "waiting": len(pacts["waiting"]),
            "tasks": len(hot_d),
            "meetings": len(events),
            "deals": len(deals),
        },
    }


class RoutineIn(BaseModel):
    title: str = Field(min_length=1, max_length=250)
    interval_days: int = Field(ge=1, le=90)


def routine_dict(rule: WorkRoutine):
    return {"id": rule.id, "title": decrypt_text(rule.title_enc), "interval_days": rule.interval_days,
            "next_at": rule.next_at.isoformat(), "active": rule.active}


@router.get("/work/routines")
def routines(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return [routine_dict(r) for r in db.scalars(select(WorkRoutine).where(WorkRoutine.owner_id == user.id).order_by(WorkRoutine.id))]


@router.post("/work/routines", status_code=201)
def add_routine(data: RoutineIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    title = data.title.strip()
    if not title:
        raise HTTPException(422, "Введите название")
    if len(list(db.scalars(select(WorkRoutine.id).where(WorkRoutine.owner_id == user.id).limit(30)))) >= 30:
        raise HTTPException(409, "Не более 30 правил")
    rule = WorkRoutine(owner_id=user.id, title_enc=encrypt_text(title), interval_days=data.interval_days,
                       next_at=utcnow(), active=True)
    db.add(rule)
    db.commit()
    return routine_dict(rule)


@router.delete("/work/routines/{rule_id}", status_code=204)
def delete_routine(rule_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rule = db.get(WorkRoutine, rule_id)
    if not rule or rule.owner_id != user.id:
        raise HTTPException(404, "Правило не найдено")
    db.delete(rule)
    db.commit()


@router.post("/work/routines/sync")
def sync_routines(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    now = utcnow()
    rules = list(db.scalars(select(WorkRoutine).where(WorkRoutine.owner_id == user.id,
                         WorkRoutine.active.is_(True), WorkRoutine.next_at <= now).limit(30)))
    count = 0
    for r in rules:
        # One occurrence per rule per interval, no catch-up flood after long absences.
        due = r.next_at
        if due.tzinfo is None:
            due = due.replace(tzinfo=timezone.utc)
        interval = timedelta(days=r.interval_days)
        upcoming = due + interval * ((now - due) // interval + 1)
        claimed = db.execute(update(WorkRoutine).where(WorkRoutine.id == r.id, WorkRoutine.owner_id == user.id,
                             WorkRoutine.next_at == r.next_at, WorkRoutine.active.is_(True))
                             .values(next_at=upcoming).execution_options(synchronize_session=False))
        if claimed.rowcount != 1:
            continue
        db.add(Task(title_enc=r.title_enc, creator_id=user.id, responsible_id=user.id,
                    seen_by_responsible=False, deadline=upcoming, created_at=now, updated_at=now))
        count += 1
    db.commit()
    return {"created": count}
