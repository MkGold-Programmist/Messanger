"""«Работа → Сегодня»: всё, что требует внимания сотрудника, одним запросом.

Вместо того чтобы обходить задачи, сделки, календарь и чаты по очереди, сотрудник
открывает один экран: что я обещал, чего жду от коллег, какие задачи горят,
какие сделки застряли и какие встречи сегодня.
"""
from __future__ import annotations

from datetime import datetime, time, timedelta, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_current_user
from ..models import User, utcnow
from ..models_work import Deal, Event, EventAttendee, Task, TaskMember
from .calendar import serialize_events
from .commitments import list_commitments, tz_of
from .crm import OPEN_STAGES, serialize_deals
from .tasks import serialize_tasks

router = APIRouter(prefix="/api", tags=["work"])

STALE_DAYS = 14  # сделка без движения дольше двух недель — «застряла»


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
