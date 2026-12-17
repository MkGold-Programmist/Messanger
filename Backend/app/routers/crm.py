"""CRM: сделки по стадиям воронки, клиенты, история работы и аналитика."""
from __future__ import annotations

from ..i18n import Phrase

from collections import defaultdict
from datetime import datetime, timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import notify
from ..database import SessionLocal, get_db
from ..deps import get_current_user
from ..models import User, utcnow
from ..models_work import DEAL_STAGES, Contact, Deal, DealActivity, Task
from ..work_common import active_user, aware, dec, enc, is_admin, iso, mini_user, users_map

router = APIRouter(prefix="/api/crm", tags=["crm"])

STAGE_LABEL = {
    "new": "Новая",
    "prep": "Подготовка документов",
    "invoice": "Счёт выставлен",
    "work": "В работе",
    "final": "Финальный счёт",
    "won": "Сделка успешна",
    "lost": "Сделка провалена",
}
OPEN_STAGES = DEAL_STAGES[:5]


class ContactIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    company: str | None = Field(default=None, max_length=160)
    position: str | None = Field(default=None, max_length=120)
    phone: str | None = Field(default=None, max_length=40)
    email: str | None = Field(default=None, max_length=160)
    notes: str | None = Field(default=None, max_length=2000)


class ContactPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    company: str | None = Field(default=None, max_length=160)
    position: str | None = Field(default=None, max_length=120)
    phone: str | None = Field(default=None, max_length=40)
    email: str | None = Field(default=None, max_length=160)
    notes: str | None = Field(default=None, max_length=2000)


class DealIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    amount: float = Field(default=0, ge=0, le=1e13)
    currency: str = Field(default="RUB", pattern="^(RUB|USD|EUR|KZT|UZS|TJS|BYN|CNY)$")
    stage: str = Field(default="new", pattern="^(new|prep|invoice|work|final)$")
    responsible_id: str | None = None
    contact_id: int | None = None
    contact: ContactIn | None = None
    source: str | None = Field(default=None, max_length=32)
    close_date: datetime | None = None
    comment: str | None = Field(default=None, max_length=2000)


class DealPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    amount: float | None = Field(default=None, ge=0, le=1e13)
    currency: str | None = Field(default=None, pattern="^(RUB|USD|EUR|KZT|UZS|TJS|BYN|CNY)$")
    stage: str | None = Field(default=None, pattern="^(new|prep|invoice|work|final|won|lost)$")
    responsible_id: str | None = None
    contact_id: int | None = None
    source: str | None = Field(default=None, max_length=32)
    close_date: datetime | None = None
    lost_reason: str | None = Field(default=None, max_length=500)


class ActivityIn(BaseModel):
    kind: str = Field(default="note", pattern="^(note|call|meeting|email)$")
    text: str = Field(min_length=1, max_length=4000)


ACTIVITY_PREFIX = {"call": "📞 Звонок", "meeting": "🤝 Встреча", "email": "✉️ Письмо"}


def contact_dict(c: Contact | None, deals: int | None = None) -> dict | None:
    if c is None:
        return None
    out = {
        "id": c.id,
        "name": dec(c.name_enc),
        "company": dec(c.company_enc),
        "position": dec(c.position_enc),
        "phone": dec(c.phone_enc),
        "email": dec(c.email_enc),
        "notes": dec(c.notes_enc),
        "created_at": iso(c.created_at),
    }
    if deals is not None:
        out["deals_count"] = deals
    return out


def _can_edit(deal: Deal, user: User) -> bool:
    return is_admin(user) or user.id in (deal.responsible_id, deal.created_by)


def deal_dict(deal: Deal, people: dict[str, User], contacts: dict[int, Contact], viewer: User) -> dict:
    now = utcnow()
    close = aware(deal.close_date)
    return {
        "id": deal.id,
        "title": dec(deal.title_enc),
        "amount": deal.amount_cents / 100,
        "currency": deal.currency,
        "stage": deal.stage,
        "stage_label": STAGE_LABEL[deal.stage],
        "responsible": mini_user(people.get(deal.responsible_id)),
        "contact": contact_dict(contacts.get(deal.contact_id)) if deal.contact_id else None,
        "source": deal.source,
        "close_date": iso(close),
        "overdue": bool(close and close < now and deal.stage in OPEN_STAGES),
        "lost_reason": dec(deal.lost_reason_enc),
        "days_in_stage": max(0, (now - aware(deal.stage_changed_at)).days),
        "created_at": iso(deal.created_at),
        "closed_at": iso(deal.closed_at),
        "can_edit": _can_edit(deal, viewer),
    }


def serialize_deals(db: Session, deals: list[Deal], viewer: User) -> list[dict]:
    people = users_map(db, [d.responsible_id for d in deals])
    cids = {d.contact_id for d in deals if d.contact_id}
    contacts = {c.id: c for c in db.execute(select(Contact).where(Contact.id.in_(cids))).scalars()} if cids else {}
    return [deal_dict(d, people, contacts, viewer) for d in deals]


def _deal(db: Session, deal_id: int) -> Deal:
    deal = db.get(Deal, deal_id)
    if deal is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Сделка не найдена")
    return deal


def full_deal(db: Session, deal: Deal, viewer: User) -> dict:
    data = serialize_deals(db, [deal], viewer)[0]
    acts = list(db.execute(select(DealActivity).where(DealActivity.deal_id == deal.id).order_by(DealActivity.id.desc()).limit(200)).scalars())
    authors = users_map(db, [a.author_id for a in acts])
    data["activities"] = [
        {"id": a.id, "kind": a.kind, "text": dec(a.text_enc), "author": mini_user(authors.get(a.author_id)), "created_at": iso(a.created_at)} for a in acts
    ]
    data["tasks_open"] = db.scalar(select(func.count(Task.id)).where(Task.deal_id == deal.id, Task.status.in_(("new", "in_progress", "review")))) or 0
    return data


def _log(db: Session, deal: Deal, user: User | None, kind: str, text: str) -> None:
    db.add(DealActivity(deal_id=deal.id, author_id=user.id if user else None, kind=kind, text_enc=enc(text)))
    deal.updated_at = utcnow()


def _new_contact(db: Session, data: ContactIn, user: User) -> Contact:
    c = Contact(
        name_enc=enc(data.name),
        company_enc=enc(data.company),
        position_enc=enc(data.position),
        phone_enc=enc(data.phone),
        email_enc=enc(data.email),
        notes_enc=enc(data.notes),
        owner_id=user.id,
    )
    db.add(c)
    db.flush()
    return c


# ---------- сделки ----------


@router.get("/deals")
def list_deals(
    mine: bool = False,
    include_closed: bool = True,
    contact_id: int | None = None,
    q: str | None = Query(default=None, max_length=100),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    stmt = select(Deal)
    if mine:
        stmt = stmt.where(Deal.responsible_id == user.id)
    if contact_id is not None:
        stmt = stmt.where(Deal.contact_id == contact_id)
    if not include_closed:
        stmt = stmt.where(Deal.stage.in_(OPEN_STAGES))
    deals = list(db.execute(stmt.order_by(Deal.updated_at.desc()).limit(1000)).scalars())
    out = serialize_deals(db, deals, user)
    if q:
        n = q.lower()
        out = [d for d in out if n in (d["title"] or "").lower() or (d["contact"] and n in f"{d['contact']['name']} {d['contact']['company'] or ''}".lower())]
    return out


@router.post("/deals", status_code=201)
def create_deal(data: DealIn, background: BackgroundTasks, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    responsible = active_user(db, data.responsible_id or user.id, "Ответственный")
    contact_id = None
    if data.contact is not None:
        contact_id = _new_contact(db, data.contact, user).id
    elif data.contact_id is not None:
        if db.get(Contact, data.contact_id) is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Клиент не найден")
        contact_id = data.contact_id
    now = utcnow()
    deal = Deal(
        title_enc=enc(data.title),
        amount_cents=round(data.amount * 100),
        currency=data.currency,
        stage=data.stage,
        responsible_id=responsible.id,
        contact_id=contact_id,
        source=data.source,
        close_date=aware(data.close_date),
        created_by=user.id,
        stage_changed_at=now,
        created_at=now,
        updated_at=now,
    )
    db.add(deal)
    db.flush()
    _log(db, deal, user, "created", f"{user.display_name} создал(а) сделку")
    if data.comment:
        _log(db, deal, user, "note", data.comment)
    db.commit()
    if responsible.id != user.id:
        background.add_task(
            notify.deliver_simple, SessionLocal, [responsible.id],
            {"title": Phrase("💼 Вам передана сделка"), "body": f"{user.display_name}: {data.title}"[:180], "tag": f"deal-{deal.id}", "url": f"/crm/{deal.id}"},
        )
    return full_deal(db, deal, user)


@router.get("/deals/{deal_id}")
def get_deal(deal_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return full_deal(db, _deal(db, deal_id), user)


@router.patch("/deals/{deal_id}")
def update_deal(deal_id: int, data: DealPatch, background: BackgroundTasks, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    deal = _deal(db, deal_id)
    if not _can_edit(deal, user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Менять сделку может ответственный")
    changes = data.model_dump(exclude_unset=True)
    now = utcnow()
    if data.title:
        deal.title_enc = enc(data.title)
    if data.amount is not None and round(data.amount * 100) != deal.amount_cents:
        old = deal.amount_cents / 100
        deal.amount_cents = round(data.amount * 100)
        _log(db, deal, user, "stage", f"Сумма: {old:,.0f} → {data.amount:,.0f} {deal.currency}".replace(",", " "))
    if data.currency:
        deal.currency = data.currency
    if "source" in changes:
        deal.source = data.source
    if "close_date" in changes:
        deal.close_date = aware(data.close_date)
    if "contact_id" in changes:
        if data.contact_id is not None and db.get(Contact, data.contact_id) is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Клиент не найден")
        deal.contact_id = data.contact_id
    if data.responsible_id and data.responsible_id != deal.responsible_id:
        new = active_user(db, data.responsible_id, "Ответственный")
        deal.responsible_id = new.id
        _log(db, deal, user, "stage", f"Ответственный: {new.display_name}")
        if new.id != user.id:
            background.add_task(
                notify.deliver_simple, SessionLocal, [new.id],
                {"title": Phrase("💼 Вам передана сделка"), "body": dec(deal.title_enc)[:180], "tag": f"deal-{deal.id}", "url": f"/crm/{deal.id}"},
            )
    if data.stage and data.stage != deal.stage:
        if data.stage == "lost" and not (data.lost_reason or "").strip():
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Укажите причину провала сделки")
        _log(db, deal, user, "stage", f"{STAGE_LABEL[deal.stage]} → {STAGE_LABEL[data.stage]}")
        deal.stage = data.stage
        deal.stage_changed_at = now
        deal.closed_at = now if data.stage in ("won", "lost") else None
        if data.stage == "lost":
            deal.lost_reason_enc = enc(data.lost_reason)
    deal.updated_at = now
    db.commit()
    return full_deal(db, deal, user)


@router.delete("/deals/{deal_id}", status_code=204)
def delete_deal(deal_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    deal = _deal(db, deal_id)
    if not (is_admin(user) or user.id == deal.created_by):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Удалить сделку может автор или администратор")
    db.delete(deal)
    db.commit()


@router.post("/deals/{deal_id}/activities", status_code=201)
def add_activity(deal_id: int, data: ActivityIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    deal = _deal(db, deal_id)
    _log(db, deal, user, data.kind, data.text)
    db.commit()
    return full_deal(db, deal, user)


# ---------- клиенты ----------


@router.get("/contacts")
def list_contacts(q: str | None = Query(default=None, max_length=100), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    contacts = list(db.execute(select(Contact).order_by(Contact.id.desc()).limit(2000)).scalars())
    counts = dict(db.execute(select(Deal.contact_id, func.count(Deal.id)).where(Deal.contact_id.is_not(None)).group_by(Deal.contact_id)).all())
    out = [contact_dict(c, counts.get(c.id, 0)) for c in contacts]
    if q:
        n = q.lower()
        out = [c for c in out if n in " ".join(filter(None, (c["name"], c["company"], c["phone"], c["email"]))).lower()]
    return out


@router.post("/contacts", status_code=201)
def create_contact(data: ContactIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    c = _new_contact(db, data, user)
    db.commit()
    return contact_dict(c, 0)


@router.patch("/contacts/{contact_id}")
def update_contact(contact_id: int, data: ContactPatch, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    c = db.get(Contact, contact_id)
    if c is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Клиент не найден")
    for field, value in data.model_dump(exclude_unset=True).items():
        if field == "name" and not value:
            continue
        setattr(c, f"{field}_enc", enc(value))
    db.commit()
    return contact_dict(c, db.scalar(select(func.count(Deal.id)).where(Deal.contact_id == c.id)) or 0)


@router.delete("/contacts/{contact_id}", status_code=204)
def delete_contact(contact_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    c = db.get(Contact, contact_id)
    if c is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Клиент не найден")
    if not (is_admin(user) or user.id == c.owner_id):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Удалить клиента может автор или администратор")
    db.delete(c)
    db.commit()


# ---------- аналитика ----------


@router.get("/stats")
def crm_stats(days: int = Query(default=30, ge=1, le=366), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Воронка, выигрыш за период, конверсия и рейтинг менеджеров."""
    since = utcnow() - timedelta(days=days)
    deals = list(db.execute(select(Deal)).scalars())
    funnel = {s: {"stage": s, "label": STAGE_LABEL[s], "count": 0, "sum": 0.0} for s in DEAL_STAGES}
    for d in deals:
        if d.currency == "RUB":
            funnel[d.stage]["sum"] += d.amount_cents / 100
        funnel[d.stage]["count"] += 1
    closed = [d for d in deals if d.closed_at and aware(d.closed_at) >= since]
    won = [d for d in closed if d.stage == "won"]
    lost = [d for d in closed if d.stage == "lost"]
    managers: dict[str, dict] = defaultdict(lambda: {"won_sum": 0.0, "won": 0, "open": 0})
    for d in deals:
        if not d.responsible_id:
            continue
        if d in won:
            managers[d.responsible_id]["won_sum"] += d.amount_cents / 100
            managers[d.responsible_id]["won"] += 1
        if d.stage in OPEN_STAGES:
            managers[d.responsible_id]["open"] += 1
    people = users_map(db, managers.keys())
    top = sorted(
        ({"user": mini_user(people.get(uid)), **v} for uid, v in managers.items() if uid in people),
        key=lambda r: (-r["won_sum"], -r["won"]),
    )[:10]
    open_deals = [d for d in deals if d.stage in OPEN_STAGES]
    return {
        "days": days,
        "funnel": list(funnel.values()),
        "open_count": len(open_deals),
        "open_sum": sum(d.amount_cents for d in open_deals if d.currency == "RUB") / 100,
        "won_count": len(won),
        "won_sum": sum(d.amount_cents for d in won if d.currency == "RUB") / 100,
        "lost_count": len(lost),
        "conversion": round(len(won) / len(closed) * 100) if closed else None,
        "avg_won": round(sum(d.amount_cents for d in won) / len(won) / 100) if won else None,
        "managers": top,
    }
