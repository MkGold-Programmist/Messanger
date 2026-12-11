"""«Договорённости»: обещания и просьбы из переписки, которые не теряются.

Сообщение «пришлю отчёт завтра» само становится договорённостью со сроком: под ним появляется
плашка, автору придёт напоминание в «Избранное», а в разделе «Работа → Сегодня» видно,
что обещал я и чего жду от других. Закрыть можно одним нажатием — с ответом «✅ Готово» в чат.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from .. import commitments as detector
from ..database import get_db
from ..deps import get_current_user, get_membership, get_workspace
from ..models import ONE_TO_ONE, Chat, ChatMember, Message, User, utcnow
from ..models_work import Commitment, Task
from ..security import decrypt_text, encrypt_text
from ..services import is_e2e, iso
from ..work_common import mini_user, users_map

router = APIRouter(prefix="/api", tags=["commitments"])

REMIND_BEFORE = timedelta(hours=1)


def tz_of(db: Session, user: User):
    for name in (user.timezone, getattr(get_workspace(db), "quiet_tz", None), "Europe/Moscow"):
        if name:
            try:
                return ZoneInfo(name)
            except Exception:  # noqa: BLE001
                continue
    return timezone.utc


def _aware(dt: datetime | None) -> datetime | None:
    return None if dt is None else (dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc))


def _saved_chat(db: Session, user_id: str) -> Chat | None:
    return db.execute(select(Chat).where(Chat.direct_key == f"{user_id}:{user_id}")).scalar_one_or_none()


def _drop_reminder(db: Session, c: Commitment) -> None:
    if c.reminder_message_id:
        old = db.get(Message, c.reminder_message_id)
        if old is not None and old.scheduled_at is not None:
            db.delete(old)
    c.reminder_message_id = None


def _schedule_reminder(db: Session, c: Commitment, chat: Chat, names: dict[str, User]) -> None:
    """Напоминание автору в «Избранное»: за час до срока (обещание) или в срок (просьба)."""
    _drop_reminder(db, c)
    due = _aware(c.due_at)
    if due is None or c.status != "open" or not c.author_id:
        return
    now = utcnow()
    at = due - REMIND_BEFORE if c.kind == "promise" else due
    if at <= now + timedelta(seconds=30):
        at = due if due > now + timedelta(seconds=30) else None
    saved = _saved_chat(db, c.author_id)
    if at is None or saved is None:
        return
    text = decrypt_text(c.text_enc) or ""
    owner = names.get(c.owner_id)
    where = chat.title or "личный чат"
    if c.owner_id == c.author_id:
        head = "⏰ Вы обещали" if c.kind == "promise" else "⏰ Вас просили"
    else:
        head = f"⏳ Срок у {owner.display_name if owner else 'коллеги'}"
    reminder = Message(
        chat_id=saved.id,
        sender_id=c.author_id,
        kind="text",
        text_enc=encrypt_text(f"{head} · {where}\n«{text}»"),
        forwarded_from="Договорённости",
        ref_chat_id=c.chat_id,
        ref_message_id=c.message_id,
        scheduled_at=at,
        created_at=now,
        updated_at=now,
    )
    db.add(reminder)
    db.flush()
    c.reminder_message_id = reminder.id


def capture(db: Session, msg: Message, chat: Chat, user: User, text: str | None, parent: Message | None) -> Commitment | None:
    """Вызывается при отправке сообщения: ищет обещание или просьбу и запоминает её."""
    if not text or chat.type == "secret" or msg.is_confidential or msg.kind != "text" or msg.forwarded_from or is_e2e(text):
        return None
    if chat.direct_key == f"{user.id}:{user.id}" or chat.type == "channel":
        return None
    one_to_one = chat.type in ONE_TO_ONE
    found = detector.detect(text, utcnow(), tz_of(db, user), is_reply=parent is not None, one_to_one=one_to_one)
    if found is None:
        return None
    member_ids = [cm.user_id for cm in chat.members]
    peer = next((uid for uid in member_ids if uid != user.id), None) if one_to_one else None
    if found.kind == "promise":
        owner, counterpart = user.id, (parent.sender_id if parent is not None and parent.sender_id != user.id else peer)
    else:
        owner = peer
        if found.mention:
            hit = db.execute(
                select(User.id).where(User.username == found.mention.lower(), User.id.in_(member_ids), User.id != user.id)
            ).scalar_one_or_none()
            owner = hit or owner
        if owner is None:
            return None
        counterpart = user.id
    c = Commitment(
        chat_id=chat.id,
        message_id=msg.id,
        owner_id=owner,
        author_id=user.id,
        counterpart_id=counterpart,
        kind=found.kind,
        text_enc=encrypt_text(found.excerpt),
        due_at=found.due_at,
        status="open",
        auto=True,
        created_at=utcnow(),
    )
    db.add(c)
    db.flush()
    _schedule_reminder(db, c, chat, users_map(db, [owner]))
    return c


def forget(db: Session, message_id: int) -> None:
    """Сообщение удалено — его договорённость и напоминание тоже."""
    for c in db.execute(select(Commitment).where(Commitment.message_id == message_id, Commitment.status == "open")).scalars():
        c.status = "dismissed"
        _drop_reminder(db, c)


def briefs_for(db: Session, message_ids: list[int], viewer: User) -> dict[int, dict]:
    """Короткая плашка договорённости для ленты сообщений (одним запросом на всю страницу)."""
    if not message_ids:
        return {}
    rows = list(
        db.execute(select(Commitment).where(Commitment.message_id.in_(message_ids), Commitment.status != "dismissed")).scalars()
    )
    if not rows:
        return {}
    people = users_map(db, [r.owner_id for r in rows])
    out: dict[int, dict] = {}
    for c in rows:
        owner = people.get(c.owner_id)
        out[c.message_id] = {
            "id": c.id,
            "kind": c.kind,
            "status": c.status,
            "due_at": iso(c.due_at),
            "owner": {"id": owner.id, "display_name": owner.display_name} if owner else None,
            "mine": c.owner_id == viewer.id,
            "can_act": viewer.id in (c.owner_id, c.author_id, c.counterpart_id),
        }
    return out


def full(c: Commitment, people: dict[str, User], chats: dict[str, Chat], viewer: User) -> dict:
    chat = chats.get(c.chat_id)
    title = None
    if chat is not None:
        if chat.title:
            title = chat.title
        elif chat.type in ONE_TO_ONE:
            other = next((cm.user for cm in chat.members if cm.user_id != viewer.id), None)
            title = other.display_name if other else "Личный чат"
    due = _aware(c.due_at)
    return {
        "id": c.id,
        "kind": c.kind,
        "status": c.status,
        "text": decrypt_text(c.text_enc),
        "due_at": iso(c.due_at),
        "overdue": bool(due and c.status == "open" and due < utcnow()),
        "chat_id": c.chat_id,
        "chat_title": title,
        "message_id": c.message_id,
        "task_id": c.task_id,
        "owner": mini_user(people.get(c.owner_id)),
        "author": mini_user(people.get(c.author_id)),
        "counterpart": mini_user(people.get(c.counterpart_id)),
        "mine": c.owner_id == viewer.id,
        "created_at": iso(c.created_at),
        "done_at": iso(c.done_at),
    }


def _load(db: Session, cid: int, user: User) -> tuple[Commitment, Chat]:
    c = db.get(Commitment, cid)
    if c is None or user.id not in (c.owner_id, c.author_id, c.counterpart_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Договорённость не найдена")
    chat, _ = get_membership(db, c.chat_id, user)
    return c, chat


def _push_later(background: BackgroundTasks, message_id: int) -> None:
    from .. import notify
    from ..database import SessionLocal

    background.add_task(notify.deliver_message, SessionLocal, message_id)


def _touch(db: Session, c: Commitment) -> None:
    msg = db.get(Message, c.message_id)
    if msg is not None:
        msg.updated_at = utcnow()  # синхронизация разошлёт обновлённую плашку всем участникам


def _one(db: Session, c: Commitment, user: User) -> dict:
    people = users_map(db, [c.owner_id, c.author_id, c.counterpart_id])
    return full(c, people, {c.chat_id: db.get(Chat, c.chat_id)}, user)


@router.get("/commitments")
def list_commitments(
    scope: str = Query("open", pattern="^(open|done)$"),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Мои обещания и то, чего я жду от коллег."""
    mine_chats = select(ChatMember.chat_id).where(ChatMember.user_id == user.id)
    q = (
        select(Commitment)
        .join(Message, Message.id == Commitment.message_id)
        .where(
            or_(Commitment.owner_id == user.id, Commitment.counterpart_id == user.id, Commitment.author_id == user.id),
            Commitment.chat_id.in_(mine_chats),
            Message.deleted_at.is_(None),
        )
    )
    if scope == "open":
        q = q.where(Commitment.status == "open").order_by(Commitment.due_at.is_(None), Commitment.due_at, Commitment.id.desc()).limit(200)
    else:
        q = q.where(Commitment.status == "done").order_by(Commitment.done_at.desc()).limit(50)
    rows = list(db.execute(q).scalars())
    people = users_map(db, [i for c in rows for i in (c.owner_id, c.author_id, c.counterpart_id)])
    chats = {ch.id: ch for ch in db.execute(select(Chat).where(Chat.id.in_({c.chat_id for c in rows}))).scalars()} if rows else {}
    items = [full(c, people, chats, user) for c in rows]
    return {
        "mine": [i for i in items if i["mine"]],
        "waiting": [i for i in items if not i["mine"]],
    }


class DoneIn(BaseModel):
    reply: bool = False  # ответить в чат «✅ Готово»


@router.post("/commitments/{cid}/done")
def mark_done(cid: int, data: DoneIn, background: BackgroundTasks, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    c, chat = _load(db, cid, user)
    if c.status != "done":
        c.status, c.done_at = "done", utcnow()
        _drop_reminder(db, c)
        _touch(db, c)
        if data.reply and chat.type != "secret":
            now = utcnow()
            text = "✅ Готово" if c.owner_id == user.id else "✅ Принято, спасибо!"
            reply = Message(chat_id=chat.id, sender_id=user.id, kind="text", text_enc=encrypt_text(text), reply_to_id=c.message_id, created_at=now, updated_at=now)
            db.add(reply)
            db.flush()
            chat.last_activity_at = now
            _push_later(background, reply.id)
        if c.task_id:
            task = db.get(Task, c.task_id)
            if task is not None and task.status in ("new", "in_progress"):
                task.status, task.closed_at, task.updated_at = "done", utcnow(), utcnow()
    db.commit()
    return _one(db, c, user)


@router.post("/commitments/{cid}/reopen")
def reopen(cid: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    c, chat = _load(db, cid, user)
    c.status, c.done_at = "open", None
    _schedule_reminder(db, c, chat, users_map(db, [c.owner_id]))
    _touch(db, c)
    db.commit()
    return _one(db, c, user)


@router.post("/commitments/{cid}/dismiss")
def dismiss(cid: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """«Это не договорённость» — плашка исчезнет у всех."""
    c, _ = _load(db, cid, user)
    c.status = "dismissed"
    _drop_reminder(db, c)
    _touch(db, c)
    db.commit()
    return {"ok": True}


NUDGE_EVERY = timedelta(hours=4)


@router.post("/commitments/{cid}/nudge")
def nudge(cid: int, background: BackgroundTasks, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """«Пнуть»: вежливое напоминание исполнителю ответом на исходное сообщение (не чаще раза в 4 часа)."""
    c, chat = _load(db, cid, user)
    if c.owner_id == user.id or c.status != "open":
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Напомнить можно только о чужой открытой договорённости")
    if chat.type == "secret":
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "В секретном чате недоступно")
    recent = db.execute(
        select(Message.id).where(
            Message.chat_id == chat.id, Message.sender_id == user.id, Message.reply_to_id == c.message_id,
            Message.created_at > utcnow() - NUDGE_EVERY, Message.deleted_at.is_(None),
        )
    ).first()
    if recent:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Вы уже напоминали недавно — дайте коллеге время")
    owner = db.get(User, c.owner_id) if c.owner_id else None
    name = owner.username if owner else None
    due = _aware(c.due_at)
    when = ""
    if due is not None:
        local = due.astimezone(tz_of(db, user))
        when = f" (срок — {local:%d.%m %H:%M})" if due > utcnow() else " — срок уже прошёл"
    text = f"{'@' + name + ', ' if name and chat.type not in ONE_TO_ONE else ''}напоминаю про «{decrypt_text(c.text_enc)}»{when}. Как успехи? 🙌"
    now = utcnow()
    msg = Message(chat_id=chat.id, sender_id=user.id, kind="text", text_enc=encrypt_text(text), reply_to_id=c.message_id, created_at=now, updated_at=now)
    db.add(msg)
    chat.last_activity_at = now
    me = db.execute(select(ChatMember).where(ChatMember.chat_id == chat.id, ChatMember.user_id == user.id)).scalar_one_or_none()
    db.commit()
    if me is not None:
        me.last_read_id = max(me.last_read_id, msg.id)
        db.commit()
    _push_later(background, msg.id)
    return {"ok": True, "message_id": msg.id}


class DueIn(BaseModel):
    due_at: datetime | None = None


@router.post("/commitments/{cid}/due")
def set_due(cid: int, data: DueIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Перенести срок (или убрать его)."""
    c, chat = _load(db, cid, user)
    due = _aware(data.due_at)
    if due is not None and (due < utcnow() - timedelta(minutes=1) or due > utcnow() + timedelta(days=366)):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Выберите срок в будущем")
    c.due_at = due
    _schedule_reminder(db, c, chat, users_map(db, [c.owner_id]))
    _touch(db, c)
    db.commit()
    return _one(db, c, user)


@router.post("/commitments/{cid}/task", status_code=201)
def to_task(cid: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Превратить договорённость в задачу — со сроком, исполнителем и ссылкой на сообщение."""
    c, chat = _load(db, cid, user)
    if c.task_id and db.get(Task, c.task_id) is not None:
        return {"task_id": c.task_id, **_one(db, c, user)}
    text = decrypt_text(c.text_enc) or "Договорённость из чата"
    now = utcnow()
    task = Task(
        title_enc=encrypt_text(text[:200]),
        description_enc=encrypt_text(decrypt_text(db.get(Message, c.message_id).text_enc) or text),
        responsible_id=c.owner_id,
        creator_id=c.counterpart_id or user.id,
        deadline=c.due_at,
        source_chat_id=chat.id,
        source_message_id=c.message_id,
        seen_by_responsible=c.owner_id == user.id,
        created_at=now,
        updated_at=now,
    )
    db.add(task)
    db.flush()
    c.task_id = task.id
    _touch(db, c)
    db.commit()
    return {"task_id": task.id, **_one(db, c, user)}


class ManualIn(BaseModel):
    owner_id: str | None = None
    due_at: datetime | None = None
    text: str | None = Field(None, max_length=300)


@router.post("/messages/{message_id}/commitment", status_code=201)
def from_message(message_id: int, data: ManualIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """«Это договорённость» из меню сообщения — если автоматика не заметила."""
    msg = db.get(Message, message_id)
    if msg is None or msg.deleted_at or msg.scheduled_at is not None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Сообщение не найдено")
    chat, _ = get_membership(db, msg.chat_id, user)
    text = decrypt_text(msg.text_enc)
    if chat.type == "secret" or msg.is_confidential or is_e2e(text):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Для секретных и конфиденциальных сообщений недоступно")
    existing = db.execute(select(Commitment).where(Commitment.message_id == msg.id)).scalars().first()
    member_ids = {cm.user_id for cm in chat.members}
    owner_id = data.owner_id or msg.sender_id or user.id
    if owner_id not in member_ids:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Исполнитель должен быть участником чата")
    if existing is not None:
        c = existing
        c.status, c.owner_id = "open", owner_id
    else:
        c = Commitment(chat_id=chat.id, message_id=msg.id, created_at=utcnow(), auto=False)
        db.add(c)
    c.owner_id = owner_id
    c.author_id = user.id  # напоминание получит тот, кто отметил
    # Автор сообщения сам берёт на себя — обещание; иначе это просьба к исполнителю.
    c.kind = "promise" if owner_id == msg.sender_id else "request"
    if owner_id != user.id:
        c.counterpart_id = user.id
    elif msg.sender_id and msg.sender_id != user.id:
        c.counterpart_id = msg.sender_id
    else:
        c.counterpart_id = next((uid for uid in member_ids if uid != user.id), None) if chat.type in ONE_TO_ONE else None
    excerpt = (data.text or "").strip() or detector._excerpt(text or (msg.file.name if msg.file else "Сообщение"))
    c.text_enc = encrypt_text(excerpt)
    due = _aware(data.due_at)
    if due is None and text:
        due = detector.parse_due(text, utcnow(), tz_of(db, user))
    c.due_at = due
    db.flush()
    _schedule_reminder(db, c, chat, users_map(db, [owner_id]))
    msg.updated_at = utcnow()
    db.commit()
    return _one(db, c, user)


def counters(db: Session, user: User) -> dict:
    now = utcnow()
    from sqlalchemy import func

    base = (
        select(func.count(Commitment.id))
        .join(Message, Message.id == Commitment.message_id)
        .where(Commitment.owner_id == user.id, Commitment.status == "open", Message.deleted_at.is_(None))
    )
    overdue = db.scalar(base.where(Commitment.due_at.is_not(None), Commitment.due_at < now)) or 0
    soon = db.scalar(base.where(Commitment.due_at >= now, Commitment.due_at < now + timedelta(hours=24))) or 0
    return {"overdue": overdue, "soon": soon}
