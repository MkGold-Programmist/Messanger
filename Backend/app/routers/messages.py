from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from .. import notify
from ..database import SessionLocal, get_db
from ..deps import audit, get_current_user, get_membership
import json

from ..models import Chat, ChatMember, Message, MessageDecision, MessageView, Poll, PollVote, Reaction, StoredFile, User, utcnow
from ..schemas import DecisionIn, MessageEdit, MessageIn, ReactionIn, VoteIn
from ..security import decrypt_text, encrypt_text
from ..services import (
    alive_filter,
    chat_members,
    iso,
    load_messages_query,
    public_user,
    purge_expired,
    release_scheduled,
    serialize_messages,
    summarize_chats,
)

router = APIRouter(prefix="/api", tags=["messages"])

EDIT_WINDOW = timedelta(hours=48)


def _members(db: Session, chat_id: str) -> list[ChatMember]:
    return chat_members(db, [chat_id]).get(chat_id, [])


def _own_message(db: Session, message_id: int, user: User) -> tuple[Message, Chat, ChatMember]:
    msg = db.get(Message, message_id)
    if msg is None or msg.deleted_at:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Сообщение не найдено")
    chat, member = get_membership(db, msg.chat_id, user)
    return msg, chat, member


@router.get("/chats/{chat_id}/messages")
def list_messages(
    chat_id: str,
    before_id: int | None = Query(None),
    around_id: int | None = Query(None),
    limit: int = Query(50, ge=1, le=200),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    get_membership(db, chat_id, user)
    purge_expired(db)
    release_scheduled(db)
    q = load_messages_query().where(Message.chat_id == chat_id, alive_filter())
    if around_id is not None:
        before_id = around_id + limit // 2
    if before_id is not None:
        q = q.where(Message.id < before_id)
    rows = list(db.execute(q.order_by(Message.id.desc()).limit(limit)).scalars())
    rows.reverse()
    return {
        "messages": serialize_messages(db, rows, user, _members(db, chat_id)),
        "has_more": len(rows) == limit,
        "server_time": iso(utcnow()),
    }


@router.get("/chats/{chat_id}/updates")
def chat_updates(
    chat_id: str,
    since: str = Query(..., description="ISO-время последней синхронизации"),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Опрос изменений (Vercel serverless не держит WebSocket). Новые/изменённые сообщения, прочтения, «печатает…»."""
    chat, _ = get_membership(db, chat_id, user)
    release_scheduled(db)
    try:
        since_dt = datetime.fromisoformat(since.replace("Z", "+00:00"))
    except ValueError:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Некорректный параметр since")
    if since_dt.tzinfo is None:
        since_dt = since_dt.replace(tzinfo=timezone.utc)
    now = utcnow()
    # Небольшой запас перекрывает гонки между транзакциями.
    rows = list(
        db.execute(
            load_messages_query()
            .where(Message.chat_id == chat_id, Message.updated_at > since_dt - timedelta(seconds=2), alive_filter(now))
            .order_by(Message.id)
            .limit(300)
        ).scalars()
    )
    members = _members(db, chat_id)
    return {
        "messages": serialize_messages(db, rows, user, members),
        "read_state": {cm.user_id: cm.last_read_id for cm in members},
        "typing": [cm.user.display_name for cm in members if cm.user_id != user.id and cm.typing_until and cm.typing_until > now],
        "pinned_message_id": chat.pinned_message_id,
        "server_time": iso(now),
    }


@router.post("/chats/{chat_id}/messages", status_code=201)
def send_message(
    chat_id: str,
    data: MessageIn,
    request: Request,
    background: BackgroundTasks,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    chat, member = get_membership(db, chat_id, user)
    if chat.type != "direct" and chat.only_admins_post and member.role not in ("owner", "admin"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "В этой группе пишут только администраторы")
    if chat.type == "channel" and member.role not in ("owner", "admin"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "В канале публикуют только администраторы")

    text = (data.text or "").strip() or None
    file_id = data.file_id
    forwarded_from = None
    is_confidential = data.is_confidential

    if data.forward_message_id is not None:
        src = db.get(Message, data.forward_message_id)
        if src is None or src.deleted_at:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Исходное сообщение не найдено")
        get_membership(db, src.chat_id, user)  # доступ к исходному чату
        if src.is_confidential:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Конфиденциальные сообщения нельзя пересылать")
        text = decrypt_text(src.text_enc)
        file_id = src.file_id
        forwarded_from = src.forwarded_from or (src.sender.display_name if src.sender else None)
        audit(db, request, user, "message.forwarded", f"{src.chat_id} → {chat.id}")
    elif file_id:
        f = db.get(StoredFile, file_id)
        if f is None or f.owner_id != user.id:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Файл не найден")

    if not text and not file_id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Пустое сообщение")
    is_saved = chat.direct_key == f"{user.id}:{user.id}"
    if data.request_kind and is_saved:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "В «Избранном» запрашивать визу не у кого")
    if data.poll and (not text or data.forward_message_id is not None):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "У опроса должен быть вопрос")
    if data.poll and data.request_kind:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Опрос нельзя совместить с визой")

    assignee_id = None
    if data.request_kind == "task":
        assignee_id = data.request_assignee_id
        if not assignee_id and chat.type == "direct":
            assignee_id = next((cm.user_id for cm in chat.members if cm.user_id != user.id), None)
        if not assignee_id or assignee_id == user.id or not any(cm.user_id == assignee_id for cm in chat.members):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Исполнитель должен быть участником чата")

    now = utcnow()
    scheduled_at = None
    if data.scheduled_at is not None:
        scheduled_at = data.scheduled_at if data.scheduled_at.tzinfo else data.scheduled_at.replace(tzinfo=timezone.utc)
        if scheduled_at <= now + timedelta(seconds=20):
            scheduled_at = None  # время уже наступило — отправляем сразу
        elif scheduled_at > now + timedelta(days=365):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Отложить можно не больше чем на год")

    reply_to_id = None
    if data.reply_to_id:
        parent = db.get(Message, data.reply_to_id)
        if parent and parent.chat_id == chat.id:
            reply_to_id = parent.id

    msg = Message(
        chat_id=chat.id,
        sender_id=user.id,
        kind="poll" if data.poll else "text",
        request_assignee_id=assignee_id,
        scheduled_at=scheduled_at,
        text_enc=encrypt_text(text),
        file_id=file_id,
        reply_to_id=reply_to_id,
        forwarded_from=forwarded_from,
        is_confidential=is_confidential,
        request_kind=data.request_kind if data.forward_message_id is None else None,
        request_deadline=(
            (data.request_deadline if data.request_deadline.tzinfo else data.request_deadline.replace(tzinfo=timezone.utc))
            if data.request_kind and data.request_deadline
            else None
        ),
        created_at=now,
        updated_at=now,
        expires_at=now + timedelta(seconds=chat.ttl_seconds) if chat.ttl_seconds and not scheduled_at else None,
    )
    db.add(msg)
    member.typing_until = None
    db.flush()
    if data.poll:
        db.add(Poll(message_id=msg.id, options_enc=encrypt_text(json.dumps(data.poll.options, ensure_ascii=False)), multiple=data.poll.multiple, anonymous=data.poll.anonymous))
    if scheduled_at:
        db.commit()
        msg = db.execute(load_messages_query().where(Message.id == msg.id)).scalar_one()
        return serialize_messages(db, [msg], user, _members(db, chat.id))[0]
    chat.last_activity_at = now
    member.last_read_id = max(member.last_read_id, msg.id)
    # Отправка чата из архива возвращает его в список.
    for cm in chat.members:
        if cm.is_archived and not cm.is_muted:
            cm.is_archived = False
    db.commit()
    msg = db.execute(load_messages_query().where(Message.id == msg.id)).scalar_one()
    # Push уходит после ответа клиенту — отправитель не ждёт push-сервисы.
    background.add_task(notify.deliver, SessionLocal, notify.message_jobs(db, msg))
    return serialize_messages(db, [msg], user, _members(db, chat.id))[0]


@router.patch("/messages/{message_id}")
def edit_message(message_id: int, data: MessageEdit, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    msg, chat, _ = _own_message(db, message_id, user)
    if msg.sender_id != user.id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Можно редактировать только свои сообщения")
    if msg.forwarded_from:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Пересланные сообщения нельзя редактировать")
    if utcnow() - msg.created_at > EDIT_WINDOW:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Сообщение старше 48 часов нельзя изменить")
    now = utcnow()
    msg.text_enc = encrypt_text(data.text.strip())
    msg.edited_at = now
    msg.updated_at = now
    db.commit()
    msg = db.execute(load_messages_query().where(Message.id == msg.id)).scalar_one()
    return serialize_messages(db, [msg], user, _members(db, chat.id))[0]


@router.delete("/messages/{message_id}")
def delete_message(message_id: int, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    msg, chat, member = _own_message(db, message_id, user)
    is_moderator = chat.type != "direct" and member.role in ("owner", "admin")
    if msg.sender_id != user.id and not is_moderator and user.role not in ("owner", "admin"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Нельзя удалить чужое сообщение")
    now = utcnow()
    msg.deleted_at = now
    msg.updated_at = now
    msg.text_enc = None
    if msg.file_id:
        f = db.get(StoredFile, msg.file_id)
        still_used = db.execute(select(Message.id).where(Message.file_id == msg.file_id, Message.id != msg.id, Message.deleted_at.is_(None))).first()
        msg.file_id = None
        if f is not None and not still_used:
            db.delete(f)
    if chat.pinned_message_id == msg.id:
        chat.pinned_message_id = None
    if msg.sender_id != user.id:
        audit(db, request, user, "message.deleted_by_moderator", f"chat {chat.id} msg {msg.id}")
    db.commit()
    return {"ok": True}


@router.post("/messages/{message_id}/reactions")
def toggle_reaction(message_id: int, data: ReactionIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    msg, chat, _ = _own_message(db, message_id, user)
    existing = db.execute(select(Reaction).where(Reaction.message_id == msg.id, Reaction.user_id == user.id, Reaction.emoji == data.emoji)).scalar_one_or_none()
    if existing:
        db.delete(existing)
    else:
        db.add(Reaction(message_id=msg.id, user_id=user.id, emoji=data.emoji))
    msg.updated_at = utcnow()
    db.commit()
    msg = db.execute(load_messages_query().where(Message.id == msg.id)).scalar_one()
    return serialize_messages(db, [msg], user, _members(db, chat.id))[0]


@router.post("/messages/{message_id}/decision")
def decide(
    message_id: int,
    data: DecisionIn,
    request: Request,
    background: BackgroundTasks,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Поставить визу: «Ознакомлен» на запросе ознакомления, «Согласовано»/«Отклонено» на запросе согласования."""
    msg, chat, _ = _own_message(db, message_id, user)
    if not msg.request_kind:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Это сообщение не требует визы")
    if msg.sender_id == user.id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Нельзя визировать собственный запрос")
    allowed = {"ack": {"ack"}, "approve": {"approved", "rejected"}, "task": {"done"}}[msg.request_kind]
    if msg.request_kind == "task" and msg.request_assignee_id != user.id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Отметить поручение может только исполнитель")
    if data.decision not in allowed:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Недопустимое решение для этого запроса")
    if data.decision == "rejected" and not (data.comment or "").strip():
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Укажите причину отказа")
    exists = db.execute(select(MessageDecision).where(MessageDecision.message_id == msg.id, MessageDecision.user_id == user.id)).scalar_one_or_none()
    if exists:
        raise HTTPException(status.HTTP_409_CONFLICT, "Вы уже поставили визу")
    db.add(MessageDecision(message_id=msg.id, user_id=user.id, decision=data.decision, comment=(data.comment or "").strip() or None))
    msg.updated_at = utcnow()
    labels = {"ack": "ознакомлен(а)", "approved": "согласовал(а)", "rejected": "отклонил(а)", "done": "выполнил(а) поручение"}
    audit(db, request, user, f"visa.{data.decision}", f"{labels[data.decision]} · чат {chat.title or chat.id} · msg {msg.id}")
    db.commit()
    msg = db.execute(load_messages_query().where(Message.id == msg.id)).scalar_one()
    background.add_task(notify.deliver, SessionLocal, notify.decision_jobs(db, msg, user, data.decision))
    return serialize_messages(db, [msg], user, _members(db, chat.id))[0]


@router.get("/requests/pending")
def pending_requests(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Входящие «визы»: запросы во всех моих чатах, на которых я ещё не отметился."""
    release_scheduled(db)
    my_chats = select(ChatMember.chat_id).where(ChatMember.user_id == user.id)
    decided = select(MessageDecision.message_id).where(MessageDecision.user_id == user.id)
    rows = list(
        db.execute(
            load_messages_query()
            .where(
                Message.chat_id.in_(my_chats),
                Message.request_kind.is_not(None),
                Message.deleted_at.is_(None),
                or_(Message.sender_id.is_(None), Message.sender_id != user.id),
                Message.id.not_in(decided),
                alive_filter(),
            )
            .order_by(Message.id.desc())
            .limit(100)
        ).scalars()
    )
    titles = {c["id"]: c for c in summarize_chats(db, user, list({m.chat_id for m in rows}))} if rows else {}
    out = []
    for m in rows:
        chat = titles.get(m.chat_id)
        if not chat:
            continue
        item = serialize_messages(db, [m], user, _members(db, m.chat_id))[0]
        if item["request"] and item["request"]["can_decide"]:
            out.append({**item, "chat_title": chat["title"], "chat_avatar": chat["avatar"], "chat_type": chat["type"]})
    return out


@router.get("/sync")
def sync(
    chat_id: str | None = Query(None, description="Открытый чат — вернуть его изменения"),
    since: str | None = Query(None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Один запрос вместо трёх: список чатов, входящие визы и изменения открытого чата."""
    purge_expired(db)
    release_scheduled(db)
    result = {"chats": summarize_chats(db, user), "pending": pending_requests(user=user, db=db), "chat": None}
    if chat_id and since:
        try:
            result["chat"] = chat_updates(chat_id=chat_id, since=since, user=user, db=db)
        except HTTPException as exc:
            if exc.status_code != 404:
                raise
            result["chat"] = {"gone": True}
    result["server_time"] = iso(utcnow())
    return result


@router.get("/requests/outgoing")
def outgoing_requests(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Мои запросы виз и поручения — со статусами, чтобы видеть, кто ещё не отметился."""
    rows = list(
        db.execute(
            load_messages_query()
            .where(Message.sender_id == user.id, Message.request_kind.is_not(None), Message.deleted_at.is_(None), alive_filter())
            .order_by(Message.id.desc())
            .limit(100)
        ).scalars()
    )
    if not rows:
        return []
    titles = {c["id"]: c for c in summarize_chats(db, user, list({m.chat_id for m in rows}))}
    out = []
    for m in rows:
        chat = titles.get(m.chat_id)
        if chat:
            item = serialize_messages(db, [m], user, _members(db, m.chat_id))[0]
            out.append({**item, "chat_title": chat["title"], "chat_avatar": chat["avatar"], "chat_type": chat["type"]})
    return out


@router.get("/chats/{chat_id}/scheduled")
def scheduled_messages(chat_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Мои отложенные сообщения в чате."""
    get_membership(db, chat_id, user)
    release_scheduled(db)
    rows = list(
        db.execute(
            load_messages_query()
            .where(Message.chat_id == chat_id, Message.sender_id == user.id, Message.scheduled_at.is_not(None))
            .order_by(Message.scheduled_at)
        ).scalars()
    )
    return serialize_messages(db, rows, user, _members(db, chat_id))


@router.post("/messages/{message_id}/send-now")
def send_now(message_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    msg = db.get(Message, message_id)
    if msg is None or msg.sender_id != user.id or msg.scheduled_at is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Отложенное сообщение не найдено")
    msg.scheduled_at = utcnow() - timedelta(seconds=1)
    db.commit()
    release_scheduled(db, force=True)
    return {"ok": True}


@router.post("/messages/{message_id}/vote")
def vote(message_id: int, data: VoteIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Проголосовать в опросе (пустой список — отозвать голос)."""
    msg, chat, _ = _own_message(db, message_id, user)
    poll = db.execute(select(Poll).where(Poll.message_id == msg.id)).scalar_one_or_none()
    if poll is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Это не опрос")
    if poll.closed:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Опрос завершён")
    count = len(json.loads(decrypt_text(poll.options_enc) or "[]"))
    chosen = sorted(set(data.options))
    if any(i < 0 or i >= count for i in chosen):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Нет такого варианта")
    if len(chosen) > 1 and not poll.multiple:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "В этом опросе можно выбрать только один вариант")
    for v in db.execute(select(PollVote).where(PollVote.poll_id == poll.id, PollVote.user_id == user.id)).scalars():
        db.delete(v)
    db.flush()
    for i in chosen:
        db.add(PollVote(poll_id=poll.id, user_id=user.id, option=i))
    msg.updated_at = utcnow()
    db.commit()
    msg = db.execute(load_messages_query().where(Message.id == msg.id)).scalar_one()
    return serialize_messages(db, [msg], user, _members(db, chat.id))[0]


@router.post("/messages/{message_id}/poll/close")
def close_poll(message_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    msg, chat, member = _own_message(db, message_id, user)
    poll = db.execute(select(Poll).where(Poll.message_id == msg.id)).scalar_one_or_none()
    if poll is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Это не опрос")
    if msg.sender_id != user.id and member.role not in ("owner", "admin"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Завершить опрос может только автор")
    poll.closed = True
    msg.updated_at = utcnow()
    db.commit()
    msg = db.execute(load_messages_query().where(Message.id == msg.id)).scalar_one()
    return serialize_messages(db, [msg], user, _members(db, chat.id))[0]


@router.post("/messages/{message_id}/reveal")
def reveal_confidential(message_id: int, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Фиксирует, что пользователь открыл конфиденциальное сообщение (отправитель видит кто и когда)."""
    msg, chat, _ = _own_message(db, message_id, user)
    if not msg.is_confidential:
        return {"ok": True}
    if msg.sender_id != user.id:
        seen = db.execute(select(MessageView).where(MessageView.message_id == msg.id, MessageView.user_id == user.id)).scalar_one_or_none()
        if seen is None:
            db.add(MessageView(message_id=msg.id, user_id=user.id))
            audit(db, request, user, "message.confidential_opened", f"chat {chat.id} msg {msg.id}")
            db.commit()
    return {"ok": True}


@router.get("/messages/{message_id}/views")
def message_views(message_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Кто прочитал сообщение (и кто открыл, если оно конфиденциальное)."""
    msg, chat, _ = _own_message(db, message_id, user)
    members = _members(db, chat.id)
    opened = {
        v.user_id: iso(v.viewed_at)
        for v in db.execute(select(MessageView).where(MessageView.message_id == msg.id)).scalars()
    }
    readers, pending = [], []
    for cm in members:
        if cm.user_id == msg.sender_id:
            continue
        entry = {**public_user(cm.user), "opened_at": opened.get(cm.user_id)}
        (readers if cm.last_read_id >= msg.id else pending).append(entry)
    return {"read": readers, "unread": pending, "is_confidential": msg.is_confidential}


@router.get("/search")
def search(
    q: str = Query(..., min_length=1, max_length=100),
    chat_id: str | None = Query(None, description="Искать только в этом чате"),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Глобальный поиск: чаты, сотрудники и сообщения. Тексты зашифрованы, поэтому ищем после расшифровки."""
    term = q.strip().lower()
    chats = summarize_chats(db, user)
    found_chats = [c for c in chats if term in (c["title"] or "").lower()][:10]
    by_id = {c["id"]: c for c in chats}

    like = f"%{term.lstrip('@')}%"
    people = db.execute(
        select(User)
        .where(User.is_active.is_(True), or_(User.username.ilike(like), User.display_name.ilike(like), User.department.ilike(like), User.position.ilike(like)))
        .limit(10)
    ).scalars()

    if chat_id is not None:
        if chat_id not in by_id:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Чат не найден")
        by_id = {chat_id: by_id[chat_id]}
        found_chats = []

    found_messages = []
    if by_id:
        rows = db.execute(
            load_messages_query()
            .where(Message.chat_id.in_(list(by_id)), Message.deleted_at.is_(None), Message.is_confidential.is_(False), Message.kind.in_(["text", "poll"]), alive_filter())
            .order_by(Message.id.desc())
            .limit(5000)
        ).scalars()
        for m in rows:
            text = decrypt_text(m.text_enc) or ""
            haystack = (text + " " + (m.file.name if m.file else "")).lower()
            if term in haystack:
                found_messages.append(
                    {
                        "id": m.id,
                        "chat_id": m.chat_id,
                        "chat_title": by_id[m.chat_id]["title"],
                        "chat_avatar": by_id[m.chat_id]["avatar"],
                        "sender_name": m.sender.display_name if m.sender else None,
                        "text": text or (m.file.name if m.file else ""),
                        "created_at": iso(m.created_at),
                    }
                )
                if len(found_messages) >= 30:
                    break

    users = [public_user(u) for u in people if u.id != user.id] if chat_id is None else []
    return {"chats": found_chats, "users": users, "messages": found_messages}
