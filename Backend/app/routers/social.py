"""Живая лента компании, база знаний, дни рождения, утренняя сводка и поиск по всему."""
from __future__ import annotations

from ..i18n import Phrase, tr

import threading
from collections import defaultdict
from datetime import date, datetime, timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import and_, delete, func, or_, select
from sqlalchemy.orm import Session

from .. import notify
from ..database import SessionLocal, get_db
from ..deps import get_current_user
from ..models import ChatMember, StoredFile, User, utcnow
from ..models_extra import FeedComment, FeedLike, FeedPost, FeedSeen, WikiPage, WikiRevision
from ..models_work import Contact, Deal, Event, EventAttendee, Task, TaskMember
from ..services import file_dict
from ..work_common import dec, enc, is_admin, iso, mini_user, user_tz, users_map

router = APIRouter(prefix="/api", tags=["social"])

THANKS_BADGES = ("🏆", "🚀", "💡", "🤝", "❤️", "⭐", "🔥", "🎯")


# ======================= Живая лента =======================


class PostIn(BaseModel):
    text: str = Field(min_length=1, max_length=6000)
    kind: str = Field(default="post", pattern="^(post|announce|thanks|celebrate)$")
    file_id: str | None = None
    thanks_to: list[str] = Field(default_factory=list, max_length=20)
    badge: str | None = Field(default=None, max_length=16)


class PostPatch(BaseModel):
    text: str | None = Field(default=None, min_length=1, max_length=6000)
    pinned: bool | None = None


class CommentIn(BaseModel):
    text: str = Field(min_length=1, max_length=2000)


def _post_dicts(db: Session, posts: list[FeedPost], viewer: User, all_comments: bool = False) -> list[dict]:
    if not posts:
        return []
    ids = [p.id for p in posts]
    likes: dict[int, list[str]] = defaultdict(list)
    for post_id, uid in db.execute(select(FeedLike.post_id, FeedLike.user_id).where(FeedLike.post_id.in_(ids)).order_by(FeedLike.id)).all():
        likes[post_id].append(uid)
    comments: dict[int, list[FeedComment]] = defaultdict(list)
    counts = dict(db.execute(select(FeedComment.post_id, func.count(FeedComment.id)).where(FeedComment.post_id.in_(ids)).group_by(FeedComment.post_id)).all())
    for c in db.execute(select(FeedComment).where(FeedComment.post_id.in_(ids)).order_by(FeedComment.id)).scalars():
        comments[c.post_id].append(c)
    files = {f.id: f for f in db.execute(select(StoredFile).where(StoredFile.id.in_([p.file_id for p in posts if p.file_id]))).scalars()}
    people_ids = {p.author_id for p in posts} | {u for lst in likes.values() for u in lst[-5:]} | {c.author_id for lst in comments.values() for c in lst}
    for p in posts:
        people_ids.update((p.thanks_to or "").split(",") if p.thanks_to else [])
    people = users_map(db, people_ids)
    out = []
    for p in posts:
        lst = comments.get(p.id, [])
        shown = lst if all_comments else lst[-3:]
        out.append(
            {
                "id": p.id,
                "kind": p.kind,
                "author": mini_user(people.get(p.author_id)),
                "text": dec(p.text_enc),
                "file": file_dict(files.get(p.file_id), viewer.id) if p.file_id else None,
                "thanks_to": [mini_user(people[u]) for u in (p.thanks_to or "").split(",") if u in people],
                "badge": p.badge,
                "pinned": p.pinned,
                "created_at": iso(p.created_at),
                "edited_at": iso(p.edited_at),
                "likes": len(likes.get(p.id, [])),
                "liked": viewer.id in likes.get(p.id, []),
                "likers": [mini_user(people[u]) for u in likes.get(p.id, [])[-5:] if u in people],
                "comments_count": counts.get(p.id, 0),
                "comments": [
                    {"id": c.id, "author": mini_user(people.get(c.author_id)), "text": dec(c.text_enc), "created_at": iso(c.created_at), "mine": c.author_id == viewer.id}
                    for c in shown
                ],
                "can_edit": p.author_id == viewer.id or is_admin(viewer),
            }
        )
    return out


def _post(db: Session, post_id: int) -> FeedPost:
    p = db.get(FeedPost, post_id)
    if p is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Публикация не найдена")
    return p


@router.get("/feed")
def feed(
    before: int | None = Query(None),
    kind: str | None = Query(None, pattern="^(post|announce|thanks|celebrate)$"),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    stmt = select(FeedPost)
    if kind:
        stmt = stmt.where(FeedPost.kind == kind)
    pinned: list[FeedPost] = []
    if before is None and not kind:
        pinned = list(db.execute(select(FeedPost).where(FeedPost.pinned.is_(True)).order_by(FeedPost.id.desc()).limit(3)).scalars())
        stmt = stmt.where(FeedPost.id.not_in([p.id for p in pinned])) if pinned else stmt
    if before:
        stmt = stmt.where(FeedPost.id < before)
    posts = list(db.execute(stmt.order_by(FeedPost.id.desc()).limit(20)).scalars())
    # Отмечаем ленту прочитанной до самого свежего поста.
    newest = max([p.id for p in posts + pinned], default=0)
    if before is None and newest:
        seen = db.get(FeedSeen, user.id)
        if seen is None:
            db.add(FeedSeen(user_id=user.id, last_post_id=newest))
        elif seen.last_post_id < newest:
            seen.last_post_id = newest
        db.commit()
    # Благодарности за месяц — «доска почёта».
    month_ago = utcnow() - timedelta(days=30)
    top: dict[str, int] = defaultdict(int)
    for (to,) in db.execute(select(FeedPost.thanks_to).where(FeedPost.kind == "thanks", FeedPost.created_at > month_ago)).all():
        for uid in (to or "").split(","):
            if uid:
                top[uid] += 1
    leaders = sorted(top.items(), key=lambda kv: -kv[1])[:5]
    people = users_map(db, [u for u, _ in leaders])
    return {
        "pinned": _post_dicts(db, pinned, user),
        "items": _post_dicts(db, posts, user),
        "has_more": len(posts) == 20,
        "leaders": [{"user": mini_user(people[u]), "count": n} for u, n in leaders if u in people],
    }


@router.get("/feed/unread")
def feed_unread(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    seen = db.get(FeedSeen, user.id)
    last = seen.last_post_id if seen else 0
    n = db.scalar(select(func.count(FeedPost.id)).where(FeedPost.id > last, or_(FeedPost.author_id.is_(None), FeedPost.author_id != user.id))) or 0
    from .stories import unseen_count

    return {"count": n, "stories": unseen_count(db, user)}


@router.post("/feed", status_code=201)
def create_post(data: PostIn, background: BackgroundTasks, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if data.kind == "announce" and not is_admin(user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Объявления публикуют администраторы")
    thanks = [u for u in dict.fromkeys(data.thanks_to) if u != user.id]
    if data.kind == "thanks":
        if not thanks:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Кого благодарим?")
        found = users_map(db, thanks)
        if len(found) != len(thanks) or not all(u.is_active for u in found.values()):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Сотрудник не найден")
    if data.file_id:
        f = db.get(StoredFile, data.file_id)
        if f is None or f.owner_id != user.id or f.complete is False:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Файл не найден")
    post = FeedPost(
        author_id=user.id,
        kind=data.kind,
        text_enc=enc(data.text),
        file_id=data.file_id,
        thanks_to=",".join(thanks) if data.kind in ("thanks", "celebrate") and thanks else None,
        badge=data.badge if data.badge in THANKS_BADGES else ("🏆" if data.kind == "thanks" else None),
        pinned=data.kind == "announce",
    )
    db.add(post)
    db.commit()
    targets: list[str] = []
    if data.kind == "announce":
        targets = list(db.scalars(select(User.id).where(User.is_active.is_(True), User.id != user.id)))
        title = Phrase("📣 Объявление · {name}", name=user.display_name)
    elif thanks:
        targets = thanks
        title = Phrase("{badge} {name} благодарит вас", badge=post.badge or "🏆", name=user.display_name) if data.kind == "thanks" else Phrase("🎉 {name} поздравляет вас", name=user.display_name)
    if targets:
        background.add_task(notify.deliver_simple, SessionLocal, targets, {"title": title, "body": data.text[:180], "tag": f"feed-{post.id}", "url": "/feed"})
    return _post_dicts(db, [post], user)[0]


@router.patch("/feed/{post_id}")
def update_post(post_id: int, data: PostPatch, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = _post(db, post_id)
    if data.pinned is not None:
        if not is_admin(user):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Закреплять может администратор")
        p.pinned = data.pinned
    if data.text is not None:
        if p.author_id != user.id:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Изменить может только автор")
        p.text_enc = enc(data.text)
        p.edited_at = utcnow()
    db.commit()
    return _post_dicts(db, [p], user, all_comments=True)[0]


@router.delete("/feed/{post_id}")
def delete_post(post_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = _post(db, post_id)
    if p.author_id != user.id and not is_admin(user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Удалить может автор или администратор")
    db.execute(delete(FeedLike).where(FeedLike.post_id == p.id))
    db.execute(delete(FeedComment).where(FeedComment.post_id == p.id))
    db.delete(p)
    db.commit()
    return {"ok": True}


@router.post("/feed/{post_id}/like")
def like_post(post_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = _post(db, post_id)
    row = db.execute(select(FeedLike).where(FeedLike.post_id == p.id, FeedLike.user_id == user.id)).scalar_one_or_none()
    if row:
        db.delete(row)
    else:
        db.add(FeedLike(post_id=p.id, user_id=user.id))
    db.commit()
    return _post_dicts(db, [p], user)[0]


@router.get("/feed/{post_id}")
def get_post(post_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return _post_dicts(db, [_post(db, post_id)], user, all_comments=True)[0]


@router.post("/feed/{post_id}/comments", status_code=201)
def comment_post(post_id: int, data: CommentIn, background: BackgroundTasks, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = _post(db, post_id)
    db.add(FeedComment(post_id=p.id, author_id=user.id, text_enc=enc(data.text)))
    db.commit()
    if p.author_id and p.author_id != user.id:
        background.add_task(
            notify.deliver_simple, SessionLocal, [p.author_id], {"title": Phrase("💬 {name} — комментарий", name=user.display_name), "body": data.text[:180], "tag": f"feed-{p.id}", "url": "/feed"}
        )
    return _post_dicts(db, [p], user, all_comments=True)[0]


@router.delete("/feed/comments/{comment_id}")
def delete_comment(comment_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    c = db.get(FeedComment, comment_id)
    if c is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Комментарий не найден")
    if c.author_id != user.id and not is_admin(user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Удалить может автор")
    p = _post(db, c.post_id)
    db.delete(c)
    db.commit()
    return _post_dicts(db, [p], user, all_comments=True)[0]


# ======================= База знаний =======================


class WikiIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    body: str | None = Field(default=None, max_length=100_000)
    parent_id: int | None = None
    icon: str | None = Field(default=None, max_length=16)
    open_edit: bool = True


class WikiPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    body: str | None = Field(default=None, max_length=100_000)
    parent_id: int | None = None
    icon: str | None = Field(default=None, max_length=16)
    open_edit: bool | None = None


def _wiki_can_edit(p: WikiPage, user: User) -> bool:
    return p.open_edit or p.created_by == user.id or is_admin(user)


def _wiki_brief(p: WikiPage) -> dict:
    return {"id": p.id, "parent_id": p.parent_id, "title": dec(p.title_enc), "icon": p.icon, "updated_at": iso(p.updated_at), "position": p.position}


def _wiki_full(db: Session, p: WikiPage, viewer: User) -> dict:
    people = users_map(db, [p.created_by, p.updated_by])
    revisions = db.scalar(select(func.count(WikiRevision.id)).where(WikiRevision.page_id == p.id)) or 0
    children = [_wiki_brief(c) for c in db.execute(select(WikiPage).where(WikiPage.parent_id == p.id).order_by(WikiPage.position, WikiPage.id)).scalars()]
    return {
        **_wiki_brief(p),
        "body": dec(p.body_enc) or "",
        "open_edit": p.open_edit,
        "can_edit": _wiki_can_edit(p, viewer),
        "can_delete": p.created_by == viewer.id or is_admin(viewer),
        "created_by": mini_user(people.get(p.created_by)),
        "updated_by": mini_user(people.get(p.updated_by)),
        "created_at": iso(p.created_at),
        "revisions": revisions,
        "children": children,
    }


def _wiki(db: Session, page_id: int) -> WikiPage:
    p = db.get(WikiPage, page_id)
    if p is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Страница не найдена")
    return p


def _check_parent(db: Session, page_id: int | None, parent_id: int | None) -> None:
    seen = set()
    cur = parent_id
    while cur is not None:
        if cur == page_id or cur in seen:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Страницу нельзя вложить саму в себя")
        seen.add(cur)
        parent = db.get(WikiPage, cur)
        if parent is None:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Раздел не найден")
        cur = parent.parent_id


@router.get("/wiki")
def wiki_tree(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return [_wiki_brief(p) for p in db.execute(select(WikiPage).order_by(WikiPage.position, WikiPage.id)).scalars()]


@router.get("/wiki/{page_id}")
def wiki_page(page_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return _wiki_full(db, _wiki(db, page_id), user)


@router.post("/wiki", status_code=201)
def wiki_create(data: WikiIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    _check_parent(db, None, data.parent_id)
    pos = (db.scalar(select(func.max(WikiPage.position)).where(WikiPage.parent_id == data.parent_id if data.parent_id else WikiPage.parent_id.is_(None))) or 0) + 1
    p = WikiPage(
        parent_id=data.parent_id,
        title_enc=enc(data.title),
        body_enc=enc(data.body),
        icon=(data.icon or "").strip() or None,
        open_edit=data.open_edit,
        position=pos,
        created_by=user.id,
        updated_by=user.id,
    )
    db.add(p)
    db.commit()
    return _wiki_full(db, p, user)


@router.patch("/wiki/{page_id}")
def wiki_update(page_id: int, data: WikiPatch, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = _wiki(db, page_id)
    if not _wiki_can_edit(p, user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Эту страницу редактирует только автор")
    changes = data.model_dump(exclude_unset=True)
    if "open_edit" in changes and p.created_by != user.id and not is_admin(user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Доступ меняет автор страницы")
    if "parent_id" in changes:
        _check_parent(db, p.id, data.parent_id)
        p.parent_id = data.parent_id
    if "title" in changes or "body" in changes:
        # Прежняя версия — в историю.
        db.add(WikiRevision(page_id=p.id, title_enc=p.title_enc, body_enc=p.body_enc, author_id=p.updated_by, created_at=p.updated_at))
        if data.title is not None:
            p.title_enc = enc(data.title)
        if "body" in changes:
            p.body_enc = enc(data.body)
    if "icon" in changes:
        p.icon = (data.icon or "").strip() or None
    if data.open_edit is not None:
        p.open_edit = data.open_edit
    p.updated_by = user.id
    p.updated_at = utcnow()
    db.commit()
    return _wiki_full(db, p, user)


@router.delete("/wiki/{page_id}")
def wiki_delete(page_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = _wiki(db, page_id)
    if p.created_by != user.id and not is_admin(user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Удалить может автор или администратор")
    # Вложенные страницы поднимаются на уровень выше, а не пропадают.
    for c in db.execute(select(WikiPage).where(WikiPage.parent_id == p.id)).scalars():
        c.parent_id = p.parent_id
    db.delete(p)
    db.commit()
    return {"ok": True}


@router.get("/wiki/{page_id}/history")
def wiki_history(page_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    p = _wiki(db, page_id)
    revs = list(db.execute(select(WikiRevision).where(WikiRevision.page_id == p.id).order_by(WikiRevision.id.desc()).limit(50)).scalars())
    people = users_map(db, [r.author_id for r in revs])
    return [{"id": r.id, "title": dec(r.title_enc), "body": dec(r.body_enc) or "", "author": mini_user(people.get(r.author_id)), "at": iso(r.created_at)} for r in revs]


# ======================= Дни рождения и годовщины =======================


def _next_date(md: str, today: date) -> date:
    m, d = int(md[:2]), int(md[3:5])
    for year in (today.year, today.year + 1):
        try:
            cand = date(year, m, d)
        except ValueError:  # 29 февраля в невисокосный год — празднуем 28-го
            cand = date(year, 2, 28)
        if cand >= today:
            return cand
    return date(today.year + 1, m, min(d, 28))


def celebrations(db: Session, viewer: User, days: int = 14) -> list[dict]:
    today = datetime.now(user_tz(viewer)).date()
    out = []
    for u in db.execute(select(User).where(User.is_active.is_(True), or_(User.birthday.is_not(None), User.hired_at.is_not(None)))).scalars():
        for kind, value in (("birthday", u.birthday), ("anniversary", u.hired_at)):
            if not value:
                continue
            when = _next_date(value[5:], today)
            delta = (when - today).days
            if delta > days:
                continue
            years = when.year - int(value[:4])
            if kind == "anniversary" and years < 1:
                continue
            out.append(
                {
                    "kind": kind,
                    "user": mini_user(u),
                    "date": when.isoformat(),
                    "in_days": delta,
                    "years": None if (kind == "birthday" and u.birthday_hide_year) else years,
                    "is_me": u.id == viewer.id,
                }
            )
    out.sort(key=lambda x: (x["in_days"], x["user"]["display_name"]))
    return out


@router.get("/people/celebrations")
def people_celebrations(days: int = Query(14, ge=0, le=60), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return celebrations(db, user, days)


# ======================= Утренняя сводка =======================

DIGEST_HOUR = 9


def build_digest(db: Session, user: User) -> dict:
    tz = user_tz(user)
    now_local = datetime.now(tz)
    day_start = now_local.replace(hour=0, minute=0, second=0, microsecond=0)
    day_end = day_start + timedelta(days=1)
    now = utcnow()
    open_ = Task.status.in_(("new", "in_progress", "review"))
    mine = or_(Task.responsible_id == user.id, Task.id.in_(select(TaskMember.task_id).where(TaskMember.user_id == user.id, TaskMember.role == "accomplice")))
    def brief(t: Task) -> dict:
        return {"id": t.id, "title": dec(t.title_enc), "deadline": iso(t.deadline), "status": t.status, "high_priority": t.high_priority}

    today_tasks = list(db.execute(select(Task).where(mine, open_, Task.deadline >= day_start, Task.deadline < day_end).order_by(Task.deadline).limit(20)).scalars())
    overdue = list(db.execute(select(Task).where(mine, open_, Task.deadline < now).order_by(Task.deadline).limit(20)).scalars())
    today_ids = {t.id for t in today_tasks}
    meetings = list(
        db.execute(
            select(Event, EventAttendee.status)
            .outerjoin(EventAttendee, and_(EventAttendee.event_id == Event.id, EventAttendee.user_id == user.id))
            .where(
                or_(Event.organizer_id == user.id, and_(EventAttendee.id.is_not(None), EventAttendee.status != "declined")),
                Event.cancelled.is_(False),
                Event.starts_at < day_end,
                Event.ends_at > day_start,
            )
            .order_by(Event.starts_at)
            .limit(20)
        ).all()
    )
    review = db.scalar(select(func.count(Task.id)).where(Task.creator_id == user.id, Task.status == "review")) or 0
    deals = db.scalar(select(func.count(Deal.id)).where(Deal.responsible_id == user.id, Deal.stage.in_(("new", "prep", "invoice", "work", "final")))) or 0
    unread_chats = 0
    from ..services import summarize_chats

    for c in summarize_chats(db, user):
        if c["unread_count"] and not c["is_muted"] and not c["is_archived"]:
            unread_chats += 1
    hour = now_local.hour
    greeting = "Доброе утро" if 5 <= hour < 12 else "Добрый день" if hour < 18 else "Добрый вечер"
    return {
        "date": day_start.date().isoformat(),
        "greeting": f"{greeting}, {user.display_name.split()[0]}!",
        "tasks_today": [brief(t) for t in today_tasks],
        "overdue": [brief(t) for t in overdue if t.id not in today_ids],
        "meetings": [
            {"id": e.id, "title": dec(e.title_enc), "starts_at": iso(e.starts_at), "ends_at": iso(e.ends_at), "status": st or "organizer"}
            for e, st in meetings
        ],
        "review": review,
        "open_deals": deals,
        "unread_chats": unread_chats,
        "celebrations": [c for c in celebrations(db, user, 0) if not c["is_me"]],
        "my_celebration": next((c for c in celebrations(db, user, 0) if c["is_me"]), None),
        "seen": user.digest_sent_on == day_start.date().isoformat(),
        "enabled": user.digest_enabled is not False,
        "due": now_local.hour >= DIGEST_HOUR,
    }


@router.get("/digest")
def get_digest(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return build_digest(db, user)


@router.post("/digest/seen")
def digest_seen(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    user.digest_sent_on = datetime.now(user_tz(user)).date().isoformat()
    db.commit()
    return {"ok": True}


def _digest_text(d: dict, language="ru") -> str:
    parts = []
    if d["meetings"]:
        parts.append(tr(language, "встреч: {count}", count=len(d["meetings"])))
    if d["tasks_today"]:
        parts.append(tr(language, "задач на сегодня: {count}", count=len(d["tasks_today"])))
    if d["overdue"]:
        parts.append(tr(language, "просрочено: {count}", count=len(d["overdue"])))
    if d["celebrations"]:
        names = ", ".join(c["user"]["display_name"] for c in d["celebrations"][:2])
        parts.append(f"🎂 {names}")
    return tr(language, "Сегодня {items}", items=", ".join(parts)) if parts else tr(language, "Сегодня ничего срочного — хорошего дня!")


_digest_lock = threading.Lock()
_digest_last = 0.0


def run_digest_push(force: bool = False) -> int:
    """Разослать push «Утренняя сводка» тем, у кого уже 9:00, а сводки сегодня не было.

    Cron на бесплатном Vercel недоступен, поэтому рассылку запускает любой запрос
    синхронизации — не чаще раза в 5 минут на экземпляр.
    """
    import time

    global _digest_last
    if not force and time.monotonic() - _digest_last < 300:
        return 0
    with _digest_lock:
        if not force and time.monotonic() - _digest_last < 300:
            return 0
        _digest_last = time.monotonic()
    sent = 0
    with SessionLocal() as db:
        for u in db.execute(select(User).where(User.is_active.is_(True), or_(User.digest_enabled.is_(None), User.digest_enabled.is_(True)))).scalars():
            now_local = datetime.now(user_tz(u))
            today = now_local.date().isoformat()
            if u.digest_sent_on == today or not (DIGEST_HOUR <= now_local.hour < 12):
                continue
            if u.work_days and str(now_local.isoweekday()) not in u.work_days:
                continue
            d = build_digest(db, u)
            u.digest_sent_on = today
            db.commit()
            notify.deliver_simple(SessionLocal, [u.id], {"title": f"☀️ {tr(u.language, d['greeting'])}", "body": _digest_text(d, u.language), "tag": "digest", "url": "/?digest=1"})
            sent += 1
    return sent


def kick_digest() -> None:
    import time

    if time.monotonic() - _digest_last < 300:
        return
    threading.Thread(target=lambda: _safe(run_digest_push), name="bastion-digest", daemon=True).start()


def _safe(fn) -> None:
    try:
        fn()
    except Exception:  # noqa: BLE001 — фоновая рассылка не должна ронять запросы
        import logging

        logging.getLogger("bastion.digest").exception("digest failed")


# ======================= Поиск по всему =======================


@router.get("/search/work")
def search_work(q: str = Query(..., min_length=1, max_length=100), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Задачи, сделки, клиенты, встречи, база знаний и лента. Тексты зашифрованы — фильтруем после расшифровки."""
    term = q.strip().lower()

    def hit(*values) -> bool:
        return any(term in (v or "").lower() for v in values)

    my_chats = select(ChatMember.chat_id).where(ChatMember.user_id == user.id)
    task_q = select(Task)
    if not is_admin(user):
        task_q = task_q.where(
            or_(
                Task.responsible_id == user.id,
                Task.creator_id == user.id,
                Task.id.in_(select(TaskMember.task_id).where(TaskMember.user_id == user.id)),
                Task.project_chat_id.in_(my_chats),
            )
        )
    tasks = []
    for t in db.execute(task_q.order_by(Task.updated_at.desc()).limit(1500)).scalars():
        title = dec(t.title_enc)
        if hit(title, dec(t.description_enc)):
            tasks.append({"id": t.id, "title": title, "status": t.status, "deadline": iso(t.deadline)})
            if len(tasks) >= 8:
                break

    deals = []
    for d in db.execute(select(Deal).order_by(Deal.id.desc()).limit(1500)).scalars():
        title = dec(d.title_enc)
        if hit(title):
            deals.append({"id": d.id, "title": title, "stage": d.stage, "amount": (d.amount_cents or 0) / 100, "currency": d.currency})
            if len(deals) >= 8:
                break

    contacts = []
    for c in db.execute(select(Contact).order_by(Contact.id.desc()).limit(1500)).scalars():
        name, company = dec(c.name_enc), dec(c.company_enc)
        if hit(name, company, dec(c.email_enc), dec(c.phone_enc)):
            contacts.append({"id": c.id, "name": name, "company": company})
            if len(contacts) >= 8:
                break

    ev_q = select(Event).where(Event.cancelled.is_(False))
    if not is_admin(user):
        ev_q = ev_q.where(or_(Event.organizer_id == user.id, Event.id.in_(select(EventAttendee.event_id).where(EventAttendee.user_id == user.id))))
    events = []
    for e in db.execute(ev_q.order_by(Event.starts_at.desc()).limit(1500)).scalars():
        title = dec(e.title_enc)
        if hit(title, dec(e.description_enc), dec(e.location_enc)):
            events.append({"id": e.id, "title": title, "starts_at": iso(e.starts_at)})
            if len(events) >= 8:
                break

    wiki = []
    for p in db.execute(select(WikiPage).order_by(WikiPage.updated_at.desc()).limit(1000)).scalars():
        title, body = dec(p.title_enc), dec(p.body_enc) or ""
        if hit(title, body):
            idx = body.lower().find(term)
            snippet = body[max(0, idx - 40): idx + 80] if idx >= 0 else body[:100]
            wiki.append({"id": p.id, "title": title, "icon": p.icon, "snippet": snippet})
            if len(wiki) >= 8:
                break

    posts = []
    for p in db.execute(select(FeedPost).order_by(FeedPost.id.desc()).limit(1000)).scalars():
        text = dec(p.text_enc) or ""
        if hit(text):
            posts.append({"id": p.id, "kind": p.kind, "text": text[:160], "created_at": iso(p.created_at)})
            if len(posts) >= 5:
                break

    return {"tasks": tasks, "deals": deals, "contacts": contacts, "events": events, "wiki": wiki, "posts": posts}
