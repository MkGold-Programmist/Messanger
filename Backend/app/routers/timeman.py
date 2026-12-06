"""Учёт рабочего времени: день с проверкой присутствия в офисе, команда, табель,
сводка для бухгалтерии, офисы с QR-киоском и график отсутствий."""
from __future__ import annotations

import calendar as cal
import secrets
from datetime import date, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import and_, select
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import audit, client_ip, get_current_user, require_admin
from ..models import User, utcnow
from ..models_work import ABSENCE_KINDS, Absence, Office, TimePolicy, WorkDay, WorkMark
from ..presence import (
    QR_PERIOD,
    REMOTE_KINDS,
    Check,
    evaluate,
    get_policy,
    ip_office,
    late_minutes,
    new_secret,
    offices,
    qr_now,
    remote_absence,
    valid_time,
    validate_networks,
)
from ..work_common import aware, dec, enc, is_admin, iso, mini_user, user_tz, users_map

router = APIRouter(prefix="/api", tags=["timeman"])

ABSENCE_LABEL = {"vacation": "Отпуск", "sick": "Больничный", "trip": "Командировка", "dayoff": "Отгул", "remote": "Удалённо"}


class Signals(BaseModel):
    """Что устройство сообщает о месте: геопозиция, код с киоска. IP сервер видит сам."""

    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)
    accuracy: float | None = Field(default=None, ge=0, le=1_000_000)
    qr: str | None = Field(default=None, max_length=80)
    # Работа вне офиса: причина (в строгом режиме обязательна) и явное согласие.
    reason: str | None = Field(default=None, max_length=500)
    confirm_outside: bool = False


class FinishIn(Signals):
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


class PolicyIn(BaseModel):
    mode: str | None = Field(default=None, pattern="^(off|soft|strict)$")
    work_start: str | None = None
    grace_minutes: int | None = Field(default=None, ge=0, le=180)
    auto_close_hours: int | None = Field(default=None, ge=6, le=24)
    verify_finish: bool | None = None

    @field_validator("work_start")
    @classmethod
    def _time(cls, v):
        return valid_time(v)


class OfficeIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    address: str | None = Field(default=None, max_length=200)
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)
    radius_m: int = Field(default=150, ge=30, le=5000)
    networks: str | None = Field(default=None, max_length=4000)

    @field_validator("networks")
    @classmethod
    def _nets(cls, v):
        return validate_networks(v)

    @field_validator("lng")
    @classmethod
    def _pair(cls, v, info):
        if (v is None) != (info.data.get("lat") is None):
            raise ValueError("Укажите и широту, и долготу")
        return v


class ReviewIn(BaseModel):
    decision: str = Field(pattern="^(approved|rejected)$")


class DayEditIn(BaseModel):
    started_at: datetime | None = None
    ended_at: datetime | None = None


# ---------- состояние дня ----------


def _today(user: User) -> str:
    return utcnow().astimezone(user_tz(user)).date().isoformat()


def _worked(d: WorkDay, now: datetime | None = None) -> int:
    now = now or utcnow()
    end = aware(d.ended_at) or (aware(d.paused_at) if d.paused_at else now)
    return max(0, int((end - aware(d.started_at)).total_seconds()) - (d.paused_seconds or 0))


def _credited(d: WorkDay) -> int:
    """Время в зачёт: день, который руководитель отклонил, не оплачивается."""
    return 0 if d.review == "rejected" else _worked(d)


def _state(d: WorkDay | None, office_names: dict[int, str] | None = None, *, private: bool = True) -> dict:
    if d is None:
        return {"status": "off", "day": None, "worked_seconds": 0}
    st = "done" if d.ended_at else "paused" if d.paused_at else "working"
    out = {
        "id": d.id,
        "status": st,
        "day": d.day,
        "started_at": iso(d.started_at),
        "ended_at": iso(d.ended_at),
        "paused_at": iso(d.paused_at),
        "paused_seconds": d.paused_seconds or 0,
        "worked_seconds": _worked(d),
        "presence": d.presence,
        "presence_method": d.presence_method,
        "end_presence": d.end_presence,
        "office": (office_names or {}).get(d.office_id) if d.office_id else None,
        "late_minutes": d.late_minutes,
        "review": d.review,
        "auto_closed": bool(d.auto_closed),
    }
    if private:
        out["report"] = dec(d.report_enc)
        out["reason"] = dec(d.reason_enc)
    return out


def _office_names(db: Session) -> dict[int, str]:
    return {o.id: o.name for o in offices(db)}


def _settle(db: Session, d: WorkDay | None, policy: TimePolicy, user: User) -> WorkDay | None:
    """Забытый день (начат вчера и раньше, прошло больше auto_close_hours) закрываем сами:
    на начале перерыва, если он шёл, иначе через 9 часов от начала. Руководитель увидит пометку."""
    if d is None or d.ended_at:
        return d
    started = aware(d.started_at)
    limit = timedelta(hours=policy.auto_close_hours or 14)
    if d.day >= _today(user) or utcnow() - started < limit:
        return d
    end = aware(d.paused_at) if d.paused_at else started + min(timedelta(hours=9), limit)
    d.paused_at = None
    d.ended_at = max(end, started)
    d.auto_closed = True
    db.add(WorkMark(day_id=d.id, kind="auto", at=d.ended_at))
    return d


def _current(db: Session, user: User) -> WorkDay | None:
    """Открытый день (даже начатый вчера) или сегодняшний."""
    open_day = db.scalar(select(WorkDay).where(WorkDay.user_id == user.id, WorkDay.ended_at.is_(None)).order_by(WorkDay.id.desc()))
    if open_day:
        _settle(db, open_day, get_policy(db), user)
        if open_day.ended_at is None:
            return open_day
        db.commit()
    return db.scalar(select(WorkDay).where(WorkDay.user_id == user.id, WorkDay.day == _today(user)).order_by(WorkDay.id.desc()))


def _device(request: Request) -> str:
    ua = request.headers.get("user-agent", "")
    os_ = next((n for k, n in (("iPhone", "iPhone"), ("iPad", "iPad"), ("Android", "Android"), ("Windows", "Windows"), ("Mac OS", "macOS"), ("Linux", "Linux")) if k in ua), "")
    br = next((n for k, n in (("Edg/", "Edge"), ("YaBrowser", "Яндекс"), ("Chrome/", "Chrome"), ("Firefox/", "Firefox"), ("Safari/", "Safari")) if k in ua), "")
    return " · ".join(x for x in (os_, br) if x)[:80] or ua[:80]


def _check(db: Session, user: User, request: Request, s: Signals) -> Check:
    return evaluate(db, user, ip=client_ip(request), today=_today(user), lat=s.lat, lng=s.lng, accuracy=s.accuracy, qr=s.qr)


def _mark(db: Session, d: WorkDay, kind: str, request: Request, c: Check | None = None) -> None:
    db.add(
        WorkMark(
            day_id=d.id,
            kind=kind,
            at=utcnow(),
            presence=c.presence if c and c.active else None,
            method=c.method if c and c.active else None,
            office_id=c.office.id if c and c.office else None,
            distance_m=c.distance if c else None,
            accuracy_m=c.accuracy if c else None,
            ip=client_ip(request),
            device=_device(request),
        )
    )


def _need_outside_ok(c: Check, s: Signals, policy: TimePolicy) -> None:
    """Вне офиса день начинается только осознанно: с согласием (мягкий режим) или с причиной (строгий)."""
    if not c.active or c.presence != "outside":
        return
    strict = policy.mode == "strict"
    if strict and not (s.reason or "").strip():
        message = "Не удалось подтвердить, что вы в офисе. Укажите причину работы вне офиса — её увидит руководитель."
    elif not strict and not (s.confirm_outside or (s.reason or "").strip()):
        message = "Не удалось подтвердить, что вы в офисе"
    else:
        return
    raise HTTPException(status.HTTP_428_PRECONDITION_REQUIRED, {"message": message, "code": "presence", "check": c.as_dict(policy.mode)})


def _presence_info(db: Session, user: User, request: Request) -> dict:
    policy = get_policy(db)
    items = offices(db)
    active = policy.mode != "off" and bool(items)
    net = ip_office(client_ip(request), items) if active else None
    remote = None
    if active:
        a = remote_absence(db, user, _today(user))
        remote = REMOTE_KINDS[a.kind] if a else None
    return {
        "active": active,
        "mode": policy.mode,
        "network": {"id": net.id, "name": net.name} if net else None,
        "remote": remote,
        "geo": any(o.lat is not None for o in items),
        "offices": [{"id": o.id, "name": o.name} for o in items] if active else [],
        "work_start": policy.work_start,
        "verify_finish": bool(policy.verify_finish),
    }


@router.get("/timeman/today")
def today(request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    d = _current(db, user)
    return {**_state(d, _office_names(db)), "check": _presence_info(db, user, request)}


@router.post("/timeman/check")
def check(data: Signals, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Пробная проверка места — ничего не меняет, показывает, что видит сервер."""
    return _check(db, user, request, data).as_dict(get_policy(db).mode)


def _apply_presence(d: WorkDay, c: Check, s: Signals, policy: TimePolicy) -> None:
    if not c.active:
        return
    d.presence = c.presence
    d.presence_method = c.method
    d.office_id = c.office.id if c.office and c.presence == "office" else None
    if c.presence == "outside":
        if (s.reason or "").strip():
            d.reason_enc = enc(s.reason)
        d.review = "pending" if policy.mode == "strict" else None
    else:
        d.review = None


@router.post("/timeman/start")
def start_day(request: Request, data: Signals | None = None, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    data = data or Signals()
    d = _current(db, user)
    now = utcnow()
    if d and not d.ended_at:
        raise HTTPException(status.HTTP_409_CONFLICT, "Рабочий день уже идёт")
    policy = get_policy(db)
    c = _check(db, user, request, data)
    _need_outside_ok(c, data, policy)
    if d and d.day == _today(user):
        # «Продолжить рабочий день»: время после завершения считается перерывом.
        d.paused_seconds = (d.paused_seconds or 0) + int((now - aware(d.ended_at)).total_seconds())
        d.ended_at = None
        d.end_presence = None
        d.auto_closed = None
        # Подтверждённое присутствие не теряем, если продолжили день вне офиса.
        if c.active and not (d.presence == "office" and c.presence != "office"):
            _apply_presence(d, c, data, policy)
    else:
        d = WorkDay(user_id=user.id, day=_today(user), started_at=now)
        d.late_minutes = late_minutes(policy, now.astimezone(user_tz(user)))
        _apply_presence(d, c, data, policy)
        db.add(d)
        db.flush()
    _mark(db, d, "start", request, c)
    db.commit()
    return {**_state(d, _office_names(db)), "check": c.as_dict(policy.mode)}


@router.post("/timeman/verify")
def verify_day(data: Signals, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Подтвердить присутствие уже начатого дня: пришёл в офис и отсканировал QR на входе."""
    d = _current(db, user)
    if d is None or d.ended_at:
        raise HTTPException(status.HTTP_409_CONFLICT, "Рабочий день не начат")
    policy = get_policy(db)
    c = _check(db, user, request, data)
    if not c.active:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Проверка присутствия в компании выключена")
    _mark(db, d, "verify", request, c)
    if c.presence == "office":
        _apply_presence(d, c, data, policy)
    db.commit()
    return {**_state(d, _office_names(db)), "check": c.as_dict(policy.mode)}


@router.post("/timeman/pause")
def pause_day(request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    d = _current(db, user)
    if d is None or d.ended_at or d.paused_at:
        raise HTTPException(status.HTTP_409_CONFLICT, "Рабочий день не идёт")
    d.paused_at = utcnow()
    _mark(db, d, "pause", request)
    db.commit()
    return _state(d, _office_names(db))


@router.post("/timeman/resume")
def resume_day(request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    d = _current(db, user)
    if d is None or d.ended_at or not d.paused_at:
        raise HTTPException(status.HTTP_409_CONFLICT, "Перерыв не начат")
    d.paused_seconds = (d.paused_seconds or 0) + int((utcnow() - aware(d.paused_at)).total_seconds())
    d.paused_at = None
    _mark(db, d, "resume", request)
    db.commit()
    return _state(d, _office_names(db))


@router.post("/timeman/finish")
def finish_day(data: FinishIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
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
    policy = get_policy(db)
    # Завершить день можно всегда; место при уходе просто фиксируется в журнале.
    c = _check(db, user, request, data) if policy.verify_finish else None
    if c and c.active:
        d.end_presence = c.presence
    _mark(db, d, "finish", request, c)
    db.commit()
    return _state(d, _office_names(db))


# ---------- журнал дня, проверка руководителем ----------


def _day_for(db: Session, day_id: int, user: User) -> WorkDay:
    d = db.get(WorkDay, day_id)
    if d is None or (d.user_id != user.id and not is_admin(user)):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "День не найден")
    return d


@router.get("/timeman/days/{day_id}")
def day_detail(day_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    d = _day_for(db, day_id, user)
    items = offices(db)
    names = {o.id: o.name for o in items}
    admin = is_admin(user)
    # Сравнивать IP с сетью офиса есть смысл, только если сети вообще заданы.
    has_networks = any(o.networks for o in items)
    marks = db.execute(select(WorkMark).where(WorkMark.day_id == d.id).order_by(WorkMark.at, WorkMark.id)).scalars()
    reviewer = db.get(User, d.reviewed_by) if d.reviewed_by else None
    return {
        **_state(d, names),
        "user": mini_user(db.get(User, d.user_id)),
        "reviewed_by": mini_user(reviewer),
        "marks": [
            {
                "kind": m.kind,
                "at": iso(m.at),
                "presence": m.presence,
                "method": m.method,
                "office": names.get(m.office_id) if m.office_id else None,
                "distance_m": m.distance_m,
                "accuracy_m": m.accuracy_m,
                "device": m.device,
                # Руководителю: IP и был ли он офисным — QR, отсканированный не из офисной
                # сети, или геопозиция «в офисе» с домашнего IP заслуживают внимания.
                **({"ip": m.ip, "office_network": (ip_office(m.ip, items) is not None) if has_networks else None} if admin else {}),
            }
            for m in marks
        ],
    }


@router.post("/timeman/days/{day_id}/review")
def review_day(day_id: int, data: ReviewIn, request: Request, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    d = db.get(WorkDay, day_id)
    if d is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "День не найден")
    d.review = data.decision
    d.reviewed_by = admin.id
    audit(db, request, admin, f"timeman.{data.decision}", f"day {d.id} {d.day}")
    db.commit()
    return _state(d, _office_names(db))


@router.patch("/timeman/days/{day_id}")
def edit_day(day_id: int, data: DayEditIn, request: Request, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """Исправление времени руководителем (например, сотрудник забыл завершить день)."""
    d = db.get(WorkDay, day_id)
    if d is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "День не найден")
    start = aware(data.started_at) if data.started_at else aware(d.started_at)
    end = aware(data.ended_at) if data.ended_at else aware(d.ended_at)
    if end and end <= start:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Конец дня раньше начала")
    if end and end - start > timedelta(hours=24):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "День не может длиться больше суток")
    if end and end > utcnow() + timedelta(minutes=1):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Конец дня в будущем")
    d.started_at = start
    if data.ended_at:
        d.ended_at = end
        d.paused_at = None
    d.auto_closed = None
    if end:
        d.paused_seconds = min(d.paused_seconds or 0, int((end - start).total_seconds()))
    db.add(WorkMark(day_id=d.id, kind="edit", at=utcnow(), ip=client_ip(request), device=f"Исправил {admin.display_name}"[:80]))
    audit(db, request, admin, "timeman.edited", f"day {d.id} {d.day}")
    db.commit()
    return _state(d, _office_names(db))


# ---------- табель, команда, сводка ----------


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


def _totals(days: list[WorkDay]) -> dict:
    by_date: dict[str, str] = {}
    for d in days:
        # Если в один день были и офис, и удалёнка — считаем офис.
        p = d.presence or ""
        if by_date.get(d.day) != "office":
            by_date[d.day] = p
    return {
        "total_seconds": sum(_credited(d) for d in days),
        "days_worked": len(by_date),
        "office_days": sum(1 for p in by_date.values() if p == "office"),
        "remote_days": sum(1 for p in by_date.values() if p == "remote"),
        "outside_days": sum(1 for p in by_date.values() if p == "outside"),
        "late_days": len({d.day for d in days if d.late_minutes}),
        "late_minutes": sum(d.late_minutes or 0 for d in days),
        "pending": sum(1 for d in days if d.review == "pending"),
        "auto_closed": sum(1 for d in days if d.auto_closed),
    }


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
    days = list(db.execute(select(WorkDay).where(WorkDay.user_id == target.id, WorkDay.day >= first, WorkDay.day <= last).order_by(WorkDay.day, WorkDay.id)).scalars())
    names = _office_names(db)
    return {"user": mini_user(target), "month": label, "days": [_state(d, names) for d in days], **_totals(days)}


@router.get("/timeman/summary")
def summary(month: str | None = None, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """Сводный табель всех сотрудников за месяц — для руководителя и бухгалтерии."""
    label, first, last = _month_bounds(month, admin)
    people = list(db.execute(select(User).where(User.is_active.is_(True)).order_by(User.display_name)).scalars())
    by_user: dict[str, list[WorkDay]] = {}
    for d in db.execute(select(WorkDay).where(WorkDay.day >= first, WorkDay.day <= last).order_by(WorkDay.day)).scalars():
        by_user.setdefault(d.user_id, []).append(d)
    absences: dict[str, dict[str, int]] = {}
    for a in db.execute(select(Absence).where(Absence.start_date <= last, Absence.end_date >= first)).scalars():
        s, e = max(a.start_date, first), min(a.end_date, last)
        n = (date.fromisoformat(e) - date.fromisoformat(s)).days + 1
        bucket = absences.setdefault(a.user_id, {})
        bucket[a.kind] = bucket.get(a.kind, 0) + n
    y, m = (int(x) for x in label.split("-"))
    workdays = sum(1 for i in range(1, cal.monthrange(y, m)[1] + 1) if date(y, m, i).weekday() < 5)
    rows = [{"user": mini_user(p), **_totals(by_user.get(p.id, [])), "absences": absences.get(p.id, {})} for p in people]
    return {"month": label, "workdays": workdays, "rows": rows}


@router.get("/timeman/team")
def team(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Кто сейчас на работе: статус дня, где (офис/удалённо), опоздания и отсутствия."""
    admin = is_admin(user)
    policy = get_policy(db)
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
    names = _office_names(db)
    out = []
    dirty = False
    for p in people:
        d = days.get(p.id)
        if d and not d.ended_at:
            _settle(db, d, policy, p)
            dirty = dirty or bool(d.ended_at)
        if d and d.day != _today(p) and d.ended_at:
            d = None
        st = _state(d, names, private=False)
        a = absent.get(p.id)
        presence = st.get("presence")
        # Коллеги видят «в офисе / удалённо»; что день начат вне офиса — только руководитель.
        if presence == "outside" and not admin and p.id != user.id:
            presence = None
        out.append(
            {
                "user": mini_user(p),
                "day_id": st.get("id") if admin else None,
                "status": st["status"],
                "started_at": st.get("started_at"),
                "worked_seconds": st["worked_seconds"],
                "presence": presence,
                "method": st.get("presence_method") if admin else None,
                "office": st.get("office") if presence == "office" else None,
                "late_minutes": st.get("late_minutes"),
                "review": st.get("review") if admin else None,
                "auto_closed": st.get("auto_closed") if admin else None,
                "absence": {"kind": a.kind, "label": ABSENCE_LABEL[a.kind], "until": a.end_date} if a else None,
            }
        )
    if dirty:
        db.commit()
    return {
        "members": out,
        "working": sum(1 for r in out if r["status"] == "working"),
        "in_office": sum(1 for r in out if r["status"] in ("working", "paused") and r["presence"] == "office"),
        "late": sum(1 for r in out if r["late_minutes"]),
        "pending": sum(1 for r in out if r["review"] == "pending"),
        "absent": len(absent),
    }


# ---------- офисы и правила (администратор) ----------


def _office_dict(o: Office) -> dict:
    return {
        "id": o.id,
        "name": o.name,
        "address": o.address,
        "lat": o.lat,
        "lng": o.lng,
        "radius_m": o.radius_m,
        "networks": o.networks or "",
        "kiosk_key": o.kiosk_key,
    }


def _policy_dict(p: TimePolicy) -> dict:
    return {
        "mode": p.mode,
        "work_start": p.work_start,
        "grace_minutes": p.grace_minutes,
        "auto_close_hours": p.auto_close_hours,
        "verify_finish": bool(p.verify_finish),
    }


@router.get("/timeman/settings")
def get_settings(request: Request, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    p = get_policy(db)
    db.commit()
    return {"policy": _policy_dict(p), "offices": [_office_dict(o) for o in offices(db)], "my_ip": client_ip(request)}


@router.patch("/timeman/settings")
def update_settings(data: PolicyIn, request: Request, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    p = get_policy(db)
    changes = data.model_dump(exclude_unset=True)
    for k, v in changes.items():
        if k == "work_start" or v is not None:
            setattr(p, k, v)
    audit(db, request, admin, "timeman.policy", ", ".join(f"{k}={v}" for k, v in changes.items()))
    db.commit()
    return _policy_dict(p)


@router.post("/timeman/offices", status_code=201)
def create_office(data: OfficeIn, request: Request, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    if len(offices(db)) >= 50:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Не больше 50 офисов")
    o = Office(**data.model_dump(), qr_secret=new_secret(), kiosk_key=new_secret())
    db.add(o)
    audit(db, request, admin, "timeman.office_created", data.name)
    db.commit()
    return _office_dict(o)


@router.patch("/timeman/offices/{office_id}")
def update_office(office_id: int, data: OfficeIn, request: Request, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    o = db.get(Office, office_id)
    if o is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Офис не найден")
    for k, v in data.model_dump().items():
        setattr(o, k, v)
    audit(db, request, admin, "timeman.office_updated", o.name)
    db.commit()
    return _office_dict(o)


@router.post("/timeman/offices/{office_id}/rotate")
def rotate_office(office_id: int, request: Request, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """Новая ссылка киоска и новый секрет QR: старый экран перестаёт работать."""
    o = db.get(Office, office_id)
    if o is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Офис не найден")
    o.kiosk_key = new_secret()
    o.qr_secret = new_secret()
    audit(db, request, admin, "timeman.kiosk_rotated", o.name)
    db.commit()
    return _office_dict(o)


@router.delete("/timeman/offices/{office_id}", status_code=204)
def delete_office(office_id: int, request: Request, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    o = db.get(Office, office_id)
    if o is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Офис не найден")
    audit(db, request, admin, "timeman.office_deleted", o.name)
    db.delete(o)
    db.commit()


# ---------- киоск: экран у входа с меняющимся QR ----------


@router.get("/kiosk/{key}")
def kiosk(key: str, db: Session = Depends(get_db)):
    """Открыт без входа: ключ в ссылке знает только администратор и экран в офисе."""
    if len(key) < 16:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Киоск не найден")
    o = db.scalar(select(Office).where(Office.kiosk_key == key))
    if o is None or not secrets.compare_digest(o.kiosk_key, key):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Киоск не найден")
    code, left = qr_now(o)
    since = utcnow() - timedelta(hours=14)
    marks = list(
        db.execute(
            select(WorkMark, WorkDay.user_id)
            .join(WorkDay, WorkDay.id == WorkMark.day_id)
            .where(WorkMark.office_id == o.id, WorkMark.presence == "office", WorkMark.kind.in_(("start", "verify")), WorkMark.at >= since)
            .order_by(WorkMark.at.desc())
        )
    )
    seen: list[str] = []
    recent = []
    people = users_map(db, [uid for _, uid in marks])
    for m, uid in marks:
        if uid in seen or uid not in people:
            continue
        seen.append(uid)
        if len(recent) < 8:
            u = people[uid]
            recent.append({"id": u.id, "name": (u.display_name or "").split(" ")[0], "at": iso(m.at), "method": m.method})
    return {"office": {"name": o.name, "address": o.address}, "code": code, "expires_in": left, "period": QR_PERIOD, "here": len(seen), "recent": recent}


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
