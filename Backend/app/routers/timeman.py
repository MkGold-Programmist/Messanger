"""Учёт рабочего времени (кнопка «Начать рабочий день») и график отсутствий."""
from __future__ import annotations

import calendar as cal
from datetime import date, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import and_, select
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_current_user
from ..models import User, utcnow
from ..models_work import ABSENCE_KINDS, Absence, WorkDay
from ..work_common import aware, dec, enc, is_admin, iso, mini_user, user_tz, users_map

router = APIRouter(prefix="/api", tags=["timeman"])

ABSENCE_LABEL = {"vacation": "Отпуск", "sick": "Больничный", "trip": "Командировка", "dayoff": "Отгул", "remote": "Удалённо"}


class FinishIn(BaseModel):
    report: str | None = Field(default=None, max_length=4000)


class AbsenceIn(BaseModel):
    user_id: str | None = None
    kind: str = Field(pattern="^(" + "|".join(ABSENCE_KINDS) + ")$")
    start_date: date
    end_date: date
    comment: str | None = Field(default=None, max_length=500)

    @field_validator("end_date")
    @classmethod
    def _order(cls, v: date, info):
        start = info.data.get("start_date")
        if start and v < start:
            raise ValueError("Дата окончания раньше даты начала")
        if start and (v - start).days > 366:
            raise ValueError("Слишком длинный период")
        return v


def _today(user: User) -> str:
    return utcnow().astimezone(user_tz(user)).date().isoformat()


def _worked(d: WorkDay, now: datetime | None = None) -> int:
    now = now or utcnow()
    end = aware(d.ended_at) or (aware(d.paused_at) if d.paused_at else now)
    return max(0, int((end - aware(d.started_at)).total_seconds()) - (d.paused_seconds or 0))


def _state(d: WorkDay | None) -> dict:
    if d is None:
        return {"status": "off", "day": None, "worked_seconds": 0}
    st = "done" if d.ended_at else "paused" if d.paused_at else "working"
    return {
        "status": st,
        "day": d.day,
        "started_at": iso(d.started_at),
        "ended_at": iso(d.ended_at),
        "paused_at": iso(d.paused_at),
        "paused_seconds": d.paused_seconds or 0,
        "worked_seconds": _worked(d),
        "report": dec(d.report_enc),
    }


def _current(db: Session, user: User) -> WorkDay | None:
    """Открытый день (даже если он начался вчера и не был закрыт) или сегодняшний."""
    open_day = db.scalar(select(WorkDay).where(WorkDay.user_id == user.id, WorkDay.ended_at.is_(None)).order_by(WorkDay.id.desc()))
    if open_day:
        return open_day
    return db.scalar(select(WorkDay).where(WorkDay.user_id == user.id, WorkDay.day == _today(user)).order_by(WorkDay.id.desc()))


@router.get("/timeman/today")
def today(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return _state(_current(db, user))


@router.post("/timeman/start")
def start_day(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    d = _current(db, user)
    now = utcnow()
    if d and not d.ended_at:
        raise HTTPException(status.HTTP_409_CONFLICT, "Рабочий день уже идёт")
    if d and d.day == _today(user):
        # «Продолжить рабочий день»: время после завершения считается перерывом.
        d.paused_seconds = (d.paused_seconds or 0) + int((now - aware(d.ended_at)).total_seconds())
        d.ended_at = None
    else:
        d = WorkDay(user_id=user.id, day=_today(user), started_at=now)
        db.add(d)
    db.commit()
    return _state(d)


@router.post("/timeman/pause")
def pause_day(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    d = _current(db, user)
    if d is None or d.ended_at or d.paused_at:
        raise HTTPException(status.HTTP_409_CONFLICT, "Рабочий день не идёт")
    d.paused_at = utcnow()
    db.commit()
    return _state(d)


@router.post("/timeman/resume")
def resume_day(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    d = _current(db, user)
    if d is None or d.ended_at or not d.paused_at:
        raise HTTPException(status.HTTP_409_CONFLICT, "Перерыв не начат")
    d.paused_seconds = (d.paused_seconds or 0) + int((utcnow() - aware(d.paused_at)).total_seconds())
    d.paused_at = None
    db.commit()
    return _state(d)


@router.post("/timeman/finish")
def finish_day(data: FinishIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    d = _current(db, user)
    if d is None or d.ended_at:
        raise HTTPException(status.HTTP_409_CONFLICT, "Рабочий день не начат")
    now = utcnow()
    if d.paused_at:
        d.paused_seconds = (d.paused_seconds or 0) + int((now - aware(d.paused_at)).total_seconds())
        d.paused_at = None
    d.ended_at = now
    if data.report:
        d.report_enc = enc(data.report)
    db.commit()
    return _state(d)


def _month_bounds(month: str | None, user: User) -> tuple[str, str, str]:
    if month:
        try:
            y, m = (int(x) for x in month.split("-"))
            date(y, m, 1)
        except Exception:  # noqa: BLE001
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Месяц в формате ГГГГ-ММ") from None
    else:
        t = date.fromisoformat(_today(user))
        y, m = t.year, t.month
    last = cal.monthrange(y, m)[1]
    return f"{y:04d}-{m:02d}", f"{y:04d}-{m:02d}-01", f"{y:04d}-{m:02d}-{last:02d}"


@router.get("/timeman/report")
def report(month: str | None = None, user_id: str | None = None, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Табель за месяц: свой — любому, чужой — администратору."""
    target = user
    if user_id and user_id != user.id:
        if not is_admin(user):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Табель коллег видит администратор")
        target = db.get(User, user_id)
        if target is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Сотрудник не найден")
    label, first, last = _month_bounds(month, target)
    days = list(db.execute(select(WorkDay).where(WorkDay.user_id == target.id, WorkDay.day >= first, WorkDay.day <= last).order_by(WorkDay.day)).scalars())
    rows = [{**_state(d), "id": d.id} for d in days]
    return {"user": mini_user(target), "month": label, "days": rows, "total_seconds": sum(r["worked_seconds"] for r in rows), "days_worked": len({r["day"] for r in rows})}


@router.get("/timeman/team")
def team(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Кто сейчас на работе: статус дня, отработано сегодня и отсутствия."""
    people = list(db.execute(select(User).where(User.is_active.is_(True)).order_by(User.display_name)).scalars())
    since = (utcnow() - timedelta(days=2)).date().isoformat()
    days: dict[str, WorkDay] = {}
    for d in db.execute(select(WorkDay).where(WorkDay.day >= since).order_by(WorkDay.id)).scalars():
        days[d.user_id] = d
    today_utc = utcnow().date().isoformat()
    absent = {
        a.user_id: a
        for a in db.execute(select(Absence).where(Absence.start_date <= today_utc, Absence.end_date >= today_utc)).scalars()
    }
    out = []
    for p in people:
        d = days.get(p.id)
        if d and d.day != _today(p) and d.ended_at:
            d = None
        st = _state(d)
        a = absent.get(p.id)
        out.append(
            {
                "user": mini_user(p),
                "status": st["status"],
                "started_at": st.get("started_at"),
                "worked_seconds": st["worked_seconds"],
                "absence": {"kind": a.kind, "label": ABSENCE_LABEL[a.kind], "until": a.end_date} if a else None,
            }
        )
    return {"members": out, "working": sum(1 for r in out if r["status"] == "working"), "absent": len(absent)}


# ---------- отсутствия ----------


def absence_dict(a: Absence, people: dict[str, User], viewer: User) -> dict:
    return {
        "id": a.id,
        "user": mini_user(people.get(a.user_id)),
        "kind": a.kind,
        "label": ABSENCE_LABEL[a.kind],
        "start_date": a.start_date,
        "end_date": a.end_date,
        "comment": dec(a.comment_enc),
        "can_delete": is_admin(viewer) or viewer.id in (a.user_id, a.created_by),
    }


@router.get("/absences")
def list_absences(month: str | None = Query(default=None, max_length=7), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    _, first, last = _month_bounds(month, user)
    rows = list(
        db.execute(select(Absence).where(and_(Absence.start_date <= last, Absence.end_date >= first)).order_by(Absence.start_date)).scalars()
    )
    people = users_map(db, [a.user_id for a in rows])
    return [absence_dict(a, people, user) for a in rows if a.user_id in people]


@router.post("/absences", status_code=201)
def create_absence(data: AbsenceIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    target_id = data.user_id or user.id
    if target_id != user.id and not is_admin(user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Отмечать отсутствие коллег может администратор")
    target = db.get(User, target_id)
    if target is None or not target.is_active:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Сотрудник не найден")
    start, end = data.start_date.isoformat(), data.end_date.isoformat()
    overlap = db.scalar(select(Absence.id).where(Absence.user_id == target.id, Absence.start_date <= end, Absence.end_date >= start))
    if overlap:
        raise HTTPException(status.HTTP_409_CONFLICT, "На эти даты уже есть отсутствие")
    a = Absence(user_id=target.id, kind=data.kind, start_date=start, end_date=end, comment_enc=enc(data.comment), created_by=user.id)
    db.add(a)
    db.commit()
    return absence_dict(a, {target.id: target}, user)


@router.delete("/absences/{absence_id}", status_code=204)
def delete_absence(absence_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    a = db.get(Absence, absence_id)
    if a is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Запись не найдена")
    if not (is_admin(user) or user.id in (a.user_id, a.created_by)):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Нет доступа")
    db.delete(a)
    db.commit()
