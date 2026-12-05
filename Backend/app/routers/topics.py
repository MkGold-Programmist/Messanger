"""Темы в группах: несколько обсуждений в одном чате, как разделы форума."""
from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import and_, case, func, or_, select, update
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_current_user, get_membership
from ..models import Chat, ChatMember, ChatTopic, Message, User, utcnow
from ..services import add_system_message, alive_filter, iso

router = APIRouter(prefix="/api", tags=["topics"])


class TopicIn(BaseModel):
    title: str = Field(min_length=1, max_length=60)
    emoji: str | None = Field(default=None, max_length=16)


class TopicPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=60)
    emoji: str | None = Field(default=None, max_length=16)
    closed: bool | None = None


def _group_with_topics(db: Session, chat_id: str, user: User) -> tuple[Chat, ChatMember]:
    chat, member = get_membership(db, chat_id, user)
    if chat.type != "group" or not chat.topics_enabled:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "В этом чате темы выключены")
    return chat, member


def _is_admin(member: ChatMember) -> bool:
    return member.role in ("owner", "admin")


def topic_list(db: Session, chat: Chat, member: ChatMember) -> list[dict]:
    topics = list(db.execute(select(ChatTopic).where(ChatTopic.chat_id == chat.id).order_by(ChatTopic.id)).scalars())
    # Сколько сообщений, последняя активность и непрочитанные — одним запросом на все темы.
    rows = db.execute(
        select(
            Message.topic_id,
            func.count(Message.id),
            func.max(Message.created_at),
            func.sum(case((and_(Message.id > member.last_read_id, or_(Message.sender_id.is_(None), Message.sender_id != member.user_id)), 1), else_=0)),
        )
        .where(Message.chat_id == chat.id, Message.kind != "system", Message.scheduled_at.is_(None), alive_filter())
        .group_by(Message.topic_id)
    ).all()
    stats = {r[0]: (r[1], r[2], int(r[3] or 0)) for r in rows}

    def item(t: ChatTopic | None) -> dict:
        count, last, unread = stats.get(t.id if t else None, (0, None, 0))
        return {
            "id": t.id if t else 0,
            "title": t.title if t else "Общее",
            "emoji": (t.emoji if t else None) or ("💬" if t is None else "#"),
            "closed": bool(t.closed) if t else False,
            "general": t is None,
            "count": count,
            "unread": unread,
            "last_at": iso(last),
            "can_manage": _is_admin(member) or (t is not None and t.created_by == member.user_id),
        }

    out = [item(None)] + [item(t) for t in topics]
    # Свежие обсуждения выше; «Общее» всегда первое.
    out[1:] = sorted(out[1:], key=lambda x: (x["closed"], -(datetime.fromisoformat(x["last_at"]).timestamp() if x["last_at"] else 0)))
    return out


@router.get("/chats/{chat_id}/topics")
def list_topics(chat_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    chat, member = _group_with_topics(db, chat_id, user)
    return {"topics": topic_list(db, chat, member)}


@router.post("/chats/{chat_id}/topics", status_code=201)
def create_topic(chat_id: str, data: TopicIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    chat, member = _group_with_topics(db, chat_id, user)
    if chat.only_admins_post and not _is_admin(member):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Темы создают администраторы группы")
    title = data.title.strip()
    if not title:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Укажите название темы")
    if db.scalar(select(func.count(ChatTopic.id)).where(ChatTopic.chat_id == chat.id)) >= 100:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "В группе уже 100 тем")
    topic = ChatTopic(chat_id=chat.id, title=title, emoji=(data.emoji or "").strip() or None, created_by=user.id, created_at=utcnow())
    db.add(topic)
    add_system_message(db, chat, f"{user.display_name} создал(а) тему «{title}»")
    db.commit()
    return {"topics": topic_list(db, chat, member), "id": topic.id}


@router.patch("/chats/{chat_id}/topics/{topic_id}")
def update_topic(chat_id: str, topic_id: int, data: TopicPatch, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    chat, member = _group_with_topics(db, chat_id, user)
    topic = db.get(ChatTopic, topic_id)
    if topic is None or topic.chat_id != chat.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Тема не найдена")
    if not (_is_admin(member) or topic.created_by == user.id):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Менять тему может её автор или администратор")
    changes = data.model_dump(exclude_unset=True)
    if changes.get("title"):
        topic.title = changes["title"].strip() or topic.title
    if "emoji" in changes:
        topic.emoji = (changes["emoji"] or "").strip() or None
    if changes.get("closed") is not None and changes["closed"] != topic.closed:
        topic.closed = changes["closed"]
        add_system_message(db, chat, f"{user.display_name} {'закрыл(а)' if topic.closed else 'открыл(а)'} тему «{topic.title}»")
    db.commit()
    return {"topics": topic_list(db, chat, member)}


@router.delete("/chats/{chat_id}/topics/{topic_id}")
def delete_topic(chat_id: str, topic_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    chat, member = _group_with_topics(db, chat_id, user)
    if not _is_admin(member):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Удалять темы могут администраторы группы")
    topic = db.get(ChatTopic, topic_id)
    if topic is None or topic.chat_id != chat.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Тема не найдена")
    # Сообщения не пропадают — переезжают в «Общее».
    now = utcnow()
    db.execute(update(Message).where(Message.chat_id == chat.id, Message.topic_id == topic.id).values(topic_id=None, updated_at=now))
    add_system_message(db, chat, f"{user.display_name} удалил(а) тему «{topic.title}» — сообщения перенесены в «Общее»")
    db.delete(topic)
    db.commit()
    return {"topics": topic_list(db, chat, member)}
