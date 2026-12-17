"""Задачи и проекты — как в Bitrix24, но связаны с перепиской.

Роли: постановщик, ответственный, соисполнители, наблюдатели. Статусы:
new (ждёт выполнения) → in_progress → review (на контроле у постановщика) → done;
deferred — отложена. Каждое действие пишется в ленту задачи.
"""
from __future__ import annotations

from ..i18n import Phrase

from collections import defaultdict
from datetime import datetime, timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import case, func, or_, select
from sqlalchemy.orm import Session

from .. import notify
from ..database import SessionLocal, get_db
from ..deps import get_current_user
from ..models import ChatMember, Message, User, utcnow
from ..models_work import Deal, DealActivity, Event, EventAttendee, Task, TaskCheck, TaskComment, TaskMember
from ..work_common import active_user, aware, dec, enc, is_admin, iso, mini_user, users_map
from .commitments import counters as commitment_counters

router = APIRouter(prefix="/api", tags=["tasks"])

STATUS_LABEL = {"new": "Ждёт выполнения", "in_progress": "Выполняется", "review": "Ждёт контроля", "done": "Завершена", "deferred": "Отложена"}


class CheckIn(BaseModel):
    text: str = Field(min_length=1, max_length=300)


class TaskIn(BaseModel):
    title: str = Field(min_length=1, max_length=250)
    description: str | None = Field(default=None, max_length=8000)
    responsible_id: str
    accomplice_ids: list[str] = Field(default_factory=list, max_length=30)
    auditor_ids: list[str] = Field(default_factory=list, max_length=30)
    deadline: datetime | None = None
    high_priority: bool = False
    require_review: bool = False
    project_chat_id: str | None = None
    source_message_id: int | None = None
    deal_id: int | None = None
    estimate_minutes: int | None = Field(default=None, ge=0, le=100000)
    checklist: list[str] = Field(default_factory=list, max_length=100)


class TaskPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=250)
    description: str | None = Field(default=None, max_length=8000)
    responsible_id: str | None = None
    accomplice_ids: list[str] | None = Field(default=None, max_length=30)
    auditor_ids: list[str] | None = Field(default=None, max_length=30)
    deadline: datetime | None = None
    clear_deadline: bool = False
    high_priority: bool | None = None
    require_review: bool | None = None
    estimate_minutes: int | None = Field(default=None, ge=0, le=100000)


class StatusIn(BaseModel):
    action: str = Field(pattern="^(start|pause|complete|approve|return|defer|renew)$")
    comment: str | None = Field(default=None, max_length=2000)


class CommentIn(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


class CheckPatch(BaseModel):
    text: str | None = Field(default=None, min_length=1, max_length=300)
    done: bool | None = None


class TimerIn(BaseModel):
    action: str = Field(pattern="^(start|stop)$")


# ---------- доступ ----------


def _members(db: Session, task_ids: list[int]) -> dict[int, dict[str, list[str]]]:
    out: dict[int, dict[str, list[str]]] = defaultdict(lambda: {"accomplice": [], "auditor": []})
    if task_ids:
        for m in db.execute(select(TaskMember).where(TaskMember.task_id.in_(task_ids))).scalars():
            out[m.task_id][m.role].append(m.user_id)
    return out


def _my_project_chats(db: Session, user: User) -> set[str]:
    return set(db.scalars(select(ChatMember.chat_id).where(ChatMember.user_id == user.id)))


def _can_view(db: Session, task: Task, user: User, members: dict | None = None) -> bool:
    if is_admin(user) or user.id in (task.creator_id, task.responsible_id):
        return True
    m = members if members is not None else _members(db, [task.id])[task.id]
    if user.id in m["accomplice"] or user.id in m["auditor"]:
        return True
    return bool(task.project_chat_id and db.scalar(select(ChatMember.id).where(ChatMember.chat_id == task.project_chat_id, ChatMember.user_id == user.id)))


def _get(db: Session, task_id: int, user: User) -> tuple[Task, dict]:
    task = db.get(Task, task_id)
    if task is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Задача не найдена")
    members = _members(db, [task.id])[task.id]
    if not _can_view(db, task, user, members):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Задача не найдена")
    return task, members


def _is_doer(task: Task, members: dict, user: User) -> bool:
    return user.id == task.responsible_id or user.id in members["accomplice"]


def _can_edit(task: Task, user: User) -> bool:
    return is_admin(user) or user.id == task.creator_id


def _log(db: Session, task: Task, text: str, author: User | None = None) -> None:
    db.add(TaskComment(task_id=task.id, author_id=author.id if author else None, kind="system", text_enc=enc(text)))
    task.updated_at = utcnow()


def _participants(task: Task, members: dict) -> list[str]:
    ids = [task.creator_id, task.responsible_id, *members["accomplice"], *members["auditor"]]
    return [i for i in dict.fromkeys(ids) if i]


def _push(background: BackgroundTasks, user_ids, actor: User, title: str, body: str, task: Task) -> None:
    ids = [i for i in user_ids if i and i != actor.id]
    if ids:
        background.add_task(
            notify.deliver_simple, SessionLocal, ids, {"title": title, "body": body[:180], "tag": f"task-{task.id}", "url": f"/tasks/{task.id}"}
        )


# ---------- сериализация ----------


def _elapsed(task: Task) -> int:
    extra = 0
    if task.timer_started_at:
        extra = int((utcnow() - aware(task.timer_started_at)).total_seconds())
    return (task.time_spent or 0) + max(0, extra)


def task_dict(task: Task, members: dict, people: dict[str, User], viewer: User, checks: tuple[int, int], comments: int) -> dict:
    now = utcnow()
    deadline = aware(task.deadline)
    doer = _is_doer(task, members, viewer)
    return {
        "id": task.id,
        "title": dec(task.title_enc),
        "status": task.status,
        "status_label": STATUS_LABEL.get(task.status, task.status),
        "high_priority": task.high_priority,
        "deadline": iso(deadline),
        "overdue": bool(deadline and deadline < now and task.status not in ("done", "deferred")),
        "creator": mini_user(people.get(task.creator_id)),
        "responsible": mini_user(people.get(task.responsible_id)),
        "accomplices": [mini_user(people[i]) for i in members["accomplice"] if i in people],
        "auditors": [mini_user(people[i]) for i in members["auditor"] if i in people],
        "project_chat_id": task.project_chat_id,
        "source": {"chat_id": task.source_chat_id, "message_id": task.source_message_id} if task.source_message_id else None,
        "deal_id": task.deal_id,
        "require_review": task.require_review,
        "is_new": task.status == "new" and not task.seen_by_responsible and viewer.id == task.responsible_id,
        "time_spent": _elapsed(task),
        "timer_running": bool(task.timer_started_at),
        "timer_mine": task.timer_user_id == viewer.id and bool(task.timer_started_at),
        "estimate_minutes": task.estimate_minutes,
        "checklist_total": checks[0],
        "checklist_done": checks[1],
        "comments_count": comments,
        "created_at": iso(task.created_at),
        "updated_at": iso(task.updated_at),
        "closed_at": iso(task.closed_at),
        "my_roles": [
            r
            for r, ok in (
                ("creator", viewer.id == task.creator_id),
                ("responsible", viewer.id == task.responsible_id),
                ("accomplice", viewer.id in members["accomplice"]),
                ("auditor", viewer.id in members["auditor"]),
            )
            if ok
        ],
        "can": {
            "edit": _can_edit(task, viewer),
            "start": doer and task.status in ("new", "deferred"),
            "pause": doer and task.status == "in_progress",
            "complete": (doer or _can_edit(task, viewer)) and task.status in ("new", "in_progress"),
            "approve": _can_edit(task, viewer) and task.status == "review",
            "defer": (doer or _can_edit(task, viewer)) and task.status in ("new", "in_progress"),
            "renew": (doer or _can_edit(task, viewer)) and task.status in ("done", "deferred"),
            "delete": _can_edit(task, viewer),
        },
    }


def serialize_tasks(db: Session, tasks: list[Task], viewer: User) -> list[dict]:
    ids = [t.id for t in tasks]
    members = _members(db, ids)
    people = users_map(db, [i for t in tasks for i in (t.creator_id, t.responsible_id)] + [u for m in members.values() for r in m.values() for u in r])
    checks: dict[int, tuple[int, int]] = {}
    comments: dict[int, int] = {}
    if ids:
        for tid, total, done in db.execute(
            select(TaskCheck.task_id, func.count(TaskCheck.id), func.sum(case((TaskCheck.done.is_(True), 1), else_=0)))
            .where(TaskCheck.task_id.in_(ids))
            .group_by(TaskCheck.task_id)
        ).all():
            checks[tid] = (total, int(done or 0))
        comments = dict(
            db.execute(
                select(TaskComment.task_id, func.count(TaskComment.id)).where(TaskComment.task_id.in_(ids), TaskComment.kind == "comment").group_by(TaskComment.task_id)
            ).all()
        )
    return [task_dict(t, members[t.id], people, viewer, checks.get(t.id, (0, 0)), comments.get(t.id, 0)) for t in tasks]


def full_task(db: Session, task: Task, viewer: User) -> dict:
    data = serialize_tasks(db, [task], viewer)[0]
    data["description"] = dec(task.description_enc)
    data["checklist"] = [
        {"id": c.id, "text": dec(c.text_enc), "done": c.done}
        for c in db.execute(select(TaskCheck).where(TaskCheck.task_id == task.id).order_by(TaskCheck.position, TaskCheck.id)).scalars()
    ]
    rows = list(db.execute(select(TaskComment).where(TaskComment.task_id == task.id).order_by(TaskComment.id)).scalars())
    authors = users_map(db, [c.author_id for c in rows])
    data["feed"] = [
        {"id": c.id, "kind": c.kind, "text": dec(c.text_enc), "author": mini_user(authors.get(c.author_id)), "created_at": iso(c.created_at)}
        for c in rows
    ]
    return data


# ---------- список и создание ----------


@router.get("/tasks")
def list_tasks(
    scope: str = Query(default="mine", pattern="^(mine|doing|helping|created|watching|all|project)$"),
    project_chat_id: str | None = None,
    deal_id: int | None = None,
    include_done: bool = True,
    q: str | None = Query(default=None, max_length=100),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    mine_ids = select(TaskMember.task_id).where(TaskMember.user_id == user.id)
    stmt = select(Task)
    if scope == "doing":
        stmt = stmt.where(Task.responsible_id == user.id)
    elif scope == "helping":
        stmt = stmt.where(Task.id.in_(mine_ids.where(TaskMember.role == "accomplice")))
    elif scope == "created":
        stmt = stmt.where(Task.creator_id == user.id)
    elif scope == "watching":
        stmt = stmt.where(Task.id.in_(mine_ids.where(TaskMember.role == "auditor")))
    elif scope == "project":
        if not project_chat_id or project_chat_id not in _my_project_chats(db, user):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Проект не найден")
        stmt = stmt.where(Task.project_chat_id == project_chat_id)
    elif scope == "all" and is_admin(user):
        pass
    else:
        stmt = stmt.where(
            or_(
                Task.responsible_id == user.id,
                Task.creator_id == user.id,
                Task.id.in_(mine_ids),
                Task.project_chat_id.in_(select(ChatMember.chat_id).where(ChatMember.user_id == user.id)),
            )
        )
    if deal_id is not None:
        stmt = stmt.where(Task.deal_id == deal_id)
    if not include_done:
        stmt = stmt.where(Task.status != "done")
    tasks = list(db.execute(stmt.order_by(Task.updated_at.desc()).limit(500)).scalars())
    out = serialize_tasks(db, tasks, user)
    if q:
        needle = q.lower()
        out = [t for t in out if needle in (t["title"] or "").lower()]
    return out


@router.post("/tasks", status_code=201)
def create_task(data: TaskIn, background: BackgroundTasks, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    responsible = active_user(db, data.responsible_id, "Ответственный")
    accomplices = [active_user(db, i).id for i in dict.fromkeys(data.accomplice_ids) if i != responsible.id]
    auditors = [active_user(db, i).id for i in dict.fromkeys(data.auditor_ids) if i not in accomplices]
    source_chat = None
    source_text = None
    if data.source_message_id is not None:
        msg = db.get(Message, data.source_message_id)
        if msg is None or msg.deleted_at or not db.scalar(select(ChatMember.id).where(ChatMember.chat_id == msg.chat_id, ChatMember.user_id == user.id)):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Сообщение не найдено")
        source_chat = msg.chat_id
        source_text = dec(msg.text_enc)
    if data.project_chat_id and data.project_chat_id not in _my_project_chats(db, user):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Проект не найден")
    if data.deal_id is not None and db.get(Deal, data.deal_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Сделка не найдена")
    now = utcnow()
    description = data.description
    if source_text and not description:
        description = source_text
    task = Task(
        title_enc=enc(data.title),
        description_enc=enc(description),
        responsible_id=responsible.id,
        creator_id=user.id,
        deadline=aware(data.deadline),
        high_priority=data.high_priority,
        require_review=data.require_review and responsible.id != user.id,
        project_chat_id=data.project_chat_id,
        source_chat_id=source_chat,
        source_message_id=data.source_message_id if source_chat else None,
        deal_id=data.deal_id,
        estimate_minutes=data.estimate_minutes,
        seen_by_responsible=responsible.id == user.id,
        created_at=now,
        updated_at=now,
    )
    db.add(task)
    db.flush()
    for uid in accomplices:
        db.add(TaskMember(task_id=task.id, user_id=uid, role="accomplice"))
    for uid in auditors:
        db.add(TaskMember(task_id=task.id, user_id=uid, role="auditor"))
    for i, text in enumerate(t for t in data.checklist if t.strip()):
        db.add(TaskCheck(task_id=task.id, text_enc=enc(text[:300]), position=i))
    _log(db, task, f"{user.display_name} создал(а) задачу")
    if data.deal_id is not None:
        db.add(DealActivity(deal_id=data.deal_id, author_id=user.id, kind="task", text_enc=enc(f"Задача: {data.title}")))
    db.commit()
    _push(background, [responsible.id, *accomplices], user, Phrase("📋 Новая задача"), f"{user.display_name}: {data.title}", task)
    return full_task(db, task, user)


@router.get("/tasks/{task_id}")
def get_task(task_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    task, _ = _get(db, task_id, user)
    if user.id == task.responsible_id and not task.seen_by_responsible:
        task.seen_by_responsible = True
        db.commit()
    return full_task(db, task, user)


@router.patch("/tasks/{task_id}")
def update_task(task_id: int, data: TaskPatch, background: BackgroundTasks, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    task, members = _get(db, task_id, user)
    changes = data.model_dump(exclude_unset=True)
    doer = _is_doer(task, members, user)
    owner = _can_edit(task, user)
    # Исполнитель может уточнить описание; остальное (срок, люди, приоритет) — только постановщик.
    if not owner and (not doer or set(changes) - {"description"}):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Изменить задачу может постановщик")
    if "title" in changes and data.title:
        task.title_enc = enc(data.title)
    if "description" in changes:
        task.description_enc = enc(data.description)
    if data.clear_deadline:
        task.deadline = None
        _log(db, task, f"{user.display_name} убрал(а) крайний срок", user)
    elif "deadline" in changes and data.deadline:
        task.deadline = aware(data.deadline)
        _log(db, task, f"{user.display_name} изменил(а) крайний срок", user)
    if data.high_priority is not None:
        task.high_priority = data.high_priority
    if data.require_review is not None:
        task.require_review = data.require_review
    if "estimate_minutes" in changes:
        task.estimate_minutes = data.estimate_minutes
    notify_ids: list[str] = []
    if data.responsible_id and data.responsible_id != task.responsible_id:
        new = active_user(db, data.responsible_id, "Ответственный")
        task.responsible_id = new.id
        task.seen_by_responsible = new.id == user.id
        _log(db, task, f"{user.display_name} назначил(а) ответственным: {new.display_name}", user)
        notify_ids.append(new.id)
    for role, ids in (("accomplice", data.accomplice_ids), ("auditor", data.auditor_ids)):
        if ids is None:
            continue
        wanted = [active_user(db, i).id for i in dict.fromkeys(ids) if i != task.responsible_id]
        current = set(members[role])
        for m in db.execute(select(TaskMember).where(TaskMember.task_id == task.id, TaskMember.role == role)).scalars():
            if m.user_id not in wanted:
                db.delete(m)
        for uid in wanted:
            if uid not in current:
                db.add(TaskMember(task_id=task.id, user_id=uid, role=role))
                if role == "accomplice":
                    notify_ids.append(uid)
    task.updated_at = utcnow()
    db.commit()
    if notify_ids:
        _push(background, notify_ids, user, Phrase("📋 Вам поручена задача"), f"{user.display_name}: {dec(task.title_enc)}", task)
    return full_task(db, task, user)


@router.delete("/tasks/{task_id}", status_code=204)
def delete_task(task_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    task, _ = _get(db, task_id, user)
    if not _can_edit(task, user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Удалить задачу может постановщик")
    db.delete(task)
    db.commit()


def _stop_timer(task: Task) -> None:
    if task.timer_started_at:
        task.time_spent = _elapsed(task)
        task.timer_started_at = None
        task.timer_user_id = None


@router.post("/tasks/{task_id}/status")
def change_status(task_id: int, data: StatusIn, background: BackgroundTasks, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    task, members = _get(db, task_id, user)
    can = task_dict(task, members, {}, user, (0, 0), 0)["can"]
    action = data.action
    if not can.get(action if action != "return" else "approve"):
        raise HTTPException(status.HTTP_409_CONFLICT, "Сейчас это действие недоступно")
    now = utcnow()
    title = dec(task.title_enc)
    who = user.display_name
    note = f": «{data.comment.strip()}»" if data.comment and data.comment.strip() else ""
    if action == "start":
        task.status = "in_progress"
        task.started_at = task.started_at or now
        _log(db, task, f"{who} начал(а) выполнение", user)
    elif action == "pause":
        task.status = "new"
        _stop_timer(task)
        _log(db, task, f"{who} приостановил(а) задачу", user)
    elif action == "complete":
        _stop_timer(task)
        if task.require_review and user.id != task.creator_id:
            task.status = "review"
            _log(db, task, f"{who} завершил(а) задачу и отправил(а) на контроль{note}", user)
            _push(background, [task.creator_id], user, Phrase("✅ Задача ждёт вашей проверки"), f"{who}: {title}", task)
        else:
            task.status = "done"
            task.closed_at = now
            _log(db, task, f"{who} завершил(а) задачу{note}", user)
            _push(background, [task.creator_id], user, Phrase("✅ Задача выполнена"), f"{who}: {title}", task)
    elif action == "approve":
        task.status = "done"
        task.closed_at = now
        _log(db, task, f"{who} принял(а) работу{note}", user)
        _push(background, [task.responsible_id, *members["accomplice"]], user, Phrase("👍 Работа принята"), title, task)
    elif action == "return":
        task.status = "in_progress"
        _log(db, task, f"{who} вернул(а) задачу на доработку{note}", user)
        _push(background, [task.responsible_id, *members["accomplice"]], user, Phrase("↩️ Задача возвращена на доработку"), f"{title}{note}", task)
    elif action == "defer":
        task.status = "deferred"
        _stop_timer(task)
        _log(db, task, f"{who} отложил(а) задачу{note}", user)
    elif action == "renew":
        task.status = "new"
        task.closed_at = None
        _log(db, task, f"{who} возобновил(а) задачу", user)
    task.updated_at = now
    db.commit()
    return full_task(db, task, user)


@router.post("/tasks/{task_id}/comments", status_code=201)
def add_comment(task_id: int, data: CommentIn, background: BackgroundTasks, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    task, members = _get(db, task_id, user)
    db.add(TaskComment(task_id=task.id, author_id=user.id, kind="comment", text_enc=enc(data.text)))
    task.updated_at = utcnow()
    db.commit()
    _push(background, _participants(task, members), user, f"💬 {dec(task.title_enc)}"[:80], f"{user.display_name}: {data.text}", task)
    return full_task(db, task, user)


@router.post("/tasks/{task_id}/checklist", status_code=201)
def add_check(task_id: int, data: CheckIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    task, members = _get(db, task_id, user)
    if not (_can_edit(task, user) or _is_doer(task, members, user)):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Нет доступа")
    pos = db.scalar(select(func.max(TaskCheck.position)).where(TaskCheck.task_id == task.id)) or 0
    db.add(TaskCheck(task_id=task.id, text_enc=enc(data.text), position=pos + 1))
    task.updated_at = utcnow()
    db.commit()
    return full_task(db, task, user)


@router.patch("/tasks/{task_id}/checklist/{check_id}")
def update_check(task_id: int, check_id: int, data: CheckPatch, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    task, members = _get(db, task_id, user)
    item = db.get(TaskCheck, check_id)
    if item is None or item.task_id != task.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Пункт не найден")
    if not (_can_edit(task, user) or _is_doer(task, members, user)):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Нет доступа")
    if data.text:
        item.text_enc = enc(data.text)
    if data.done is not None:
        item.done = data.done
    task.updated_at = utcnow()
    db.commit()
    return full_task(db, task, user)


@router.delete("/tasks/{task_id}/checklist/{check_id}")
def delete_check(task_id: int, check_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    task, members = _get(db, task_id, user)
    item = db.get(TaskCheck, check_id)
    if item is None or item.task_id != task.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Пункт не найден")
    if not (_can_edit(task, user) or _is_doer(task, members, user)):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Нет доступа")
    db.delete(item)
    db.commit()
    return full_task(db, task, user)


@router.post("/tasks/{task_id}/timer")
def task_timer(task_id: int, data: TimerIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Учёт времени по задаче: «Начать» / «Стоп». Одновременно идёт только один таймер сотрудника."""
    task, members = _get(db, task_id, user)
    if not _is_doer(task, members, user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Время учитывают исполнители")
    if data.action == "start":
        for other in db.execute(select(Task).where(Task.timer_user_id == user.id, Task.timer_started_at.is_not(None), Task.id != task.id)).scalars():
            _stop_timer(other)
        if task.timer_started_at and task.timer_user_id != user.id:
            raise HTTPException(status.HTTP_409_CONFLICT, "Таймер уже запущен другим исполнителем")
        if not task.timer_started_at:
            task.timer_started_at = utcnow()
            task.timer_user_id = user.id
        if task.status in ("new", "deferred"):
            task.status = "in_progress"
            task.started_at = task.started_at or utcnow()
            _log(db, task, f"{user.display_name} начал(а) выполнение", user)
    else:
        _stop_timer(task)
    task.updated_at = utcnow()
    db.commit()
    return full_task(db, task, user)


# ---------- счётчики для меню ----------


@router.get("/work/counters")
def work_counters(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Числа на значках меню: что требует внимания прямо сейчас."""
    now = utcnow()
    mine = or_(Task.responsible_id == user.id, Task.id.in_(select(TaskMember.task_id).where(TaskMember.user_id == user.id, TaskMember.role == "accomplice")))
    open_ = Task.status.in_(("new", "in_progress"))
    overdue = db.scalar(select(func.count(Task.id)).where(mine, open_, Task.deadline.is_not(None), Task.deadline < now)) or 0
    fresh = db.scalar(select(func.count(Task.id)).where(Task.responsible_id == user.id, Task.status == "new", Task.seen_by_responsible.is_(False))) or 0
    review = db.scalar(select(func.count(Task.id)).where(Task.creator_id == user.id, Task.status == "review")) or 0
    active = db.scalar(select(func.count(Task.id)).where(mine, Task.status.in_(("new", "in_progress", "review")))) or 0
    invites = db.scalar(
        select(func.count(EventAttendee.id))
        .join(Event, Event.id == EventAttendee.event_id)
        .where(EventAttendee.user_id == user.id, EventAttendee.status == "pending", Event.cancelled.is_(False), Event.ends_at > now)
    ) or 0
    soon = db.execute(
        select(Event)
        .join(EventAttendee, EventAttendee.event_id == Event.id)
        .where(EventAttendee.user_id == user.id, EventAttendee.status != "declined", Event.cancelled.is_(False), Event.starts_at > now, Event.starts_at < now + timedelta(minutes=60))
        .order_by(Event.starts_at)
        .limit(1)
    ).scalar_one_or_none()
    return {
        "tasks": {"overdue": overdue, "new": fresh, "review": review, "total": overdue + fresh + review, "active": active},
        "commitments": commitment_counters(db, user),
        "calendar": {"invites": invites, "next": {"id": soon.id, "title": dec(soon.title_enc), "starts_at": iso(soon.starts_at)} if soon else None},
    }
