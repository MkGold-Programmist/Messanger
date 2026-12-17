"""Истории компании: короткие новости, фото и видео, которые сами исчезают.

Как в Telegram, только для команды: кружки над лентой, просмотр на весь экран,
реакции и список тех, кто посмотрел (его видит автор). Тексты зашифрованы, как везде.
"""
from __future__ import annotations

from ..i18n import Phrase

import time
from collections import defaultdict
from datetime import timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from .. import notify
from ..database import SessionLocal, get_db
from ..deps import get_current_user
from ..models import Message, StoredFile, User, utcnow
from ..models_extra import FeedPost, Story, StoryView
from ..services import file_dict
from ..work_common import dec, enc, is_admin, iso, mini_user, users_map

router = APIRouter(prefix="/api/stories", tags=["stories"])

BACKGROUNDS = ("ember", "sunset", "ocean", "mint", "violet", "night", "gold", "rose", "ink", "jade", "copper", "iris", "bluehour", "berry")
REACTIONS = ("❤️", "🔥", "👏", "😂", "😮", "🎉", "👍", "🙏")
DURATIONS = (6, 12, 24, 48, 168)  # часов
MAX_ACTIVE = 30  # одновременно живых историй у одного автора
KEEP_EXPIRED = timedelta(days=2)  # после окончания ещё два дня держим — для статистики автора


class StoryIn(BaseModel):
    kind: str = Field(default="text", pattern="^(text|photo|video)$")
    text: str | None = Field(default=None, max_length=700)
    file_id: str | None = None
    bg: str | None = Field(default=None, max_length=24)
    hours: int = 24
    important: bool = False


class ReactionIn(BaseModel):
    emoji: str | None = Field(default=None, max_length=16)


def _alive(now):
    return Story.expires_at > now


_last_cleanup = 0.0


def _cleanup(db: Session) -> None:
    """Удаляет давно истёкшие истории вместе с их файлами (если файл больше нигде не нужен)."""
    global _last_cleanup
    if time.monotonic() - _last_cleanup < 600:
        return
    _last_cleanup = time.monotonic()
    old = list(db.execute(select(Story).where(Story.expires_at < utcnow() - KEEP_EXPIRED).limit(200)).scalars())
    if not old:
        return
    file_ids = {s.file_id for s in old if s.file_id}
    ids = [s.id for s in old]
    db.execute(delete(StoryView).where(StoryView.story_id.in_(ids)))
    db.execute(delete(Story).where(Story.id.in_(ids)))
    _drop_files(db, file_ids)
    db.commit()


def _drop_files(db: Session, file_ids: set[str]) -> None:
    for fid in file_ids:
        used = (
            db.execute(select(Message.id).where((Message.file_id == fid) | (Message.preview_file_id == fid)).limit(1)).first()
            or db.execute(select(FeedPost.id).where(FeedPost.file_id == fid).limit(1)).first()
            or db.execute(select(Story.id).where(Story.file_id == fid).limit(1)).first()
        )
        if not used:
            f = db.get(StoredFile, fid)
            if f is not None:
                db.delete(f)


def _story(db: Session, story_id: int) -> Story:
    s = db.get(Story, story_id)
    if s is None or s.expires_at <= utcnow():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "История уже исчезла")
    return s


def _dicts(db: Session, stories: list[Story], viewer: User) -> list[dict]:
    if not stories:
        return []
    ids = [s.id for s in stories]
    mine = {v.story_id: v for v in db.execute(select(StoryView).where(StoryView.story_id.in_(ids), StoryView.user_id == viewer.id)).scalars()}
    # Статистику видят автор и администраторы.
    stat_ids = [s.id for s in stories if s.author_id == viewer.id or is_admin(viewer)]
    views: dict[int, int] = defaultdict(int)
    reactions: dict[int, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    if stat_ids:
        for sid, emoji in db.execute(select(StoryView.story_id, StoryView.reaction).where(StoryView.story_id.in_(stat_ids))).all():
            views[sid] += 1
            if emoji:
                reactions[sid][emoji] += 1
    files = {f.id: f for f in db.execute(select(StoredFile).where(StoredFile.id.in_([s.file_id for s in stories if s.file_id]))).scalars()}
    out = []
    for s in stories:
        own = s.author_id == viewer.id
        d = {
            "id": s.id,
            "kind": s.kind,
            "text": dec(s.text_enc),
            "bg": s.bg,
            "file": file_dict(files.get(s.file_id), viewer.id) if s.file_id else None,
            "important": bool(s.important),
            "created_at": iso(s.created_at),
            "expires_at": iso(s.expires_at),
            "seen": own or s.id in mine,
            "reaction": mine[s.id].reaction if s.id in mine else None,
            "mine": own,
            "can_delete": own or is_admin(viewer),
        }
        if s.id in stat_ids:
            d["stats"] = {"views": views.get(s.id, 0), "reactions": dict(sorted(reactions.get(s.id, {}).items(), key=lambda kv: -kv[1]))}
        out.append(d)
    return out


@router.get("")
def list_stories(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Живые истории, сгруппированные по авторам: сначала мои, потом непросмотренные
    (важные — первыми), потом просмотренные."""
    _cleanup(db)
    now = utcnow()
    rows = list(db.execute(select(Story).where(_alive(now)).order_by(Story.id)).scalars())
    people = users_map(db, {s.author_id for s in rows})
    rows = [s for s in rows if s.author_id in people and (people[s.author_id].is_active or s.author_id == user.id)]
    items = _dicts(db, rows, user)
    groups: dict[str, dict] = {}
    for s, d in zip(rows, items):
        g = groups.setdefault(s.author_id, {"author": mini_user(people[s.author_id]), "stories": [], "unseen": 0, "important": False, "latest_at": None})
        g["stories"].append(d)
        g["unseen"] += 0 if d["seen"] else 1
        g["important"] = g["important"] or (d["important"] and not d["seen"])
        g["latest_at"] = d["created_at"]
    me = groups.pop(user.id, None)
    rest = sorted(groups.values(), key=lambda g: g["latest_at"] or "", reverse=True)
    rest.sort(key=lambda g: (g["unseen"] == 0, not g["important"]))  # устойчивая сортировка сохраняет «свежие выше»
    return {
        "mine": me,
        "groups": rest,
        "unseen": sum(g["unseen"] for g in rest),
        "backgrounds": BACKGROUNDS,
        "reactions": REACTIONS,
        "durations": DURATIONS,
    }


def unseen_count(db: Session, user: User) -> int:
    seen = select(StoryView.story_id).where(StoryView.user_id == user.id)
    return (
        db.scalar(
            select(func.count(Story.id))
            .join(User, User.id == Story.author_id)
            .where(_alive(utcnow()), Story.author_id != user.id, User.is_active.is_(True), Story.id.not_in(seen))
        )
        or 0
    )


@router.post("", status_code=201)
def create_story(data: StoryIn, background: BackgroundTasks, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    text = (data.text or "").strip() or None
    if data.kind == "text":
        if not text:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Напишите текст истории")
        if data.file_id:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "К текстовой истории файл не прикладывается")
    else:
        if not data.file_id:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Добавьте фото или видео")
        f = db.get(StoredFile, data.file_id)
        if f is None or f.owner_id != user.id or f.complete is False:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Файл не найден")
        want = "image/" if data.kind == "photo" else "video/"
        if not f.mime.startswith(want):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Это не фото" if data.kind == "photo" else "Это не видео")
    if data.hours not in DURATIONS:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Недопустимый срок показа")
    if data.important and not is_admin(user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Важные истории публикуют администраторы")
    now = utcnow()
    active = db.scalar(select(func.count(Story.id)).where(Story.author_id == user.id, _alive(now))) or 0
    if active >= MAX_ACTIVE:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, Phrase("Одновременно можно держать до {value} историй", value=MAX_ACTIVE))
    burst = db.scalar(select(func.count(Story.id)).where(Story.author_id == user.id, Story.created_at > now - timedelta(minutes=1))) or 0
    if burst >= 10:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Слишком часто. Подождите минуту.")
    story = Story(
        author_id=user.id,
        kind=data.kind,
        text_enc=enc(text),
        file_id=data.file_id if data.kind != "text" else None,
        bg=data.bg if data.bg in BACKGROUNDS else (BACKGROUNDS[0] if data.kind == "text" else None),
        important=data.important,
        created_at=now,
        expires_at=now + timedelta(hours=data.hours),
    )
    db.add(story)
    db.commit()
    if story.important:
        targets = list(db.scalars(select(User.id).where(User.is_active.is_(True), User.id != user.id)))
        if targets:
            background.add_task(
                notify.deliver_simple,
                SessionLocal,
                targets,
                {"title": Phrase("📣 Важная история · {name}", name=user.display_name), "body": (text[:180] if text else Phrase("Откройте, чтобы посмотреть")), "tag": f"story-{story.id}", "url": f"/feed?story={user.id}"},
            )
    return _dicts(db, [story], user)[0]


@router.post("/{story_id}/view")
def view_story(story_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    s = _story(db, story_id)
    if s.author_id != user.id and db.execute(select(StoryView.id).where(StoryView.story_id == s.id, StoryView.user_id == user.id)).first() is None:
        db.add(StoryView(story_id=s.id, user_id=user.id))
        try:
            db.commit()
        except Exception:  # одновременный просмотр с двух вкладок — запись уже есть
            db.rollback()
    return {"ok": True}


@router.post("/{story_id}/react")
def react_story(story_id: int, data: ReactionIn, background: BackgroundTasks, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    s = _story(db, story_id)
    if s.author_id == user.id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "На свою историю реакцию не ставят")
    if data.emoji is not None and data.emoji not in REACTIONS:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Такой реакции нет")
    v = db.execute(select(StoryView).where(StoryView.story_id == s.id, StoryView.user_id == user.id)).scalar_one_or_none()
    before = v.reaction if v else None
    if v is None:
        v = StoryView(story_id=s.id, user_id=user.id)
        db.add(v)
    v.reaction = data.emoji
    v.reacted_at = utcnow() if data.emoji else None
    db.commit()
    if data.emoji and data.emoji != before:
        background.add_task(
            notify.deliver_simple,
            SessionLocal,
            [s.author_id],
            {"title": f"{data.emoji} {user.display_name}", "body": Phrase("отреагировал(а) на вашу историю"), "tag": f"story-react-{s.id}", "url": "/feed?story=me"},
        )
    return _dicts(db, [s], user)[0]


@router.get("/{story_id}/viewers")
def story_viewers(story_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    s = db.get(Story, story_id)
    if s is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "История не найдена")
    if s.author_id != user.id and not is_admin(user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Список просмотров видит автор")
    rows = list(db.execute(select(StoryView).where(StoryView.story_id == s.id)).scalars())
    # Сначала те, кто отреагировал, потом — свежие просмотры.
    rows.sort(key=lambda v: (v.reaction is None, -(v.reacted_at or v.viewed_at).timestamp()))
    people = users_map(db, {v.user_id for v in rows})
    return {
        "views": len(rows),
        "items": [
            {"user": mini_user(people[v.user_id]), "reaction": v.reaction, "viewed_at": iso(v.viewed_at)} for v in rows if v.user_id in people
        ],
    }


@router.delete("/{story_id}")
def delete_story(story_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    s = db.get(Story, story_id)
    if s is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "История не найдена")
    if s.author_id != user.id and not is_admin(user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Удалить может автор или администратор")
    fid = s.file_id
    db.execute(delete(StoryView).where(StoryView.story_id == s.id))
    db.delete(s)
    db.flush()
    if fid:
        _drop_files(db, {fid})
    db.commit()
    return {"ok": True}

