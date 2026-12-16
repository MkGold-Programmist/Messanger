from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from .. import dlp, gifs, linkpreview, notify, realtime
from ..database import SessionLocal, get_db
from ..fastjson import fast_json
from ..deps import audit, check_enrollment, get_current_user, get_membership, get_workspace
import asyncio
import json

from ..models_work import Commitment
from ..models_extra import Call, MessageRevision, SavedGif, Sticker
from ..models import ONE_TO_ONE, Chat, ChatMember, ChatTopic, Checklist, Message, MessageDecision, MessageView, Poll, PollVote, Reaction, StoredFile, User, UserSession, Workspace, utcnow
from ..schemas import ChatSearchIn, ChecklistItemIn, ChecklistToggleIn, DecisionIn, MessageEdit, MessageIn, ReactionIn, RemindIn, VoteIn
from ..security import decrypt_text, encrypt_text
from ..services import (
    MENTION_ALL_RE,
    SPOILER_RE,
    special_preview,
    alive_filter,
    user_avatar,
    chat_members,
    is_e2e,
    is_muted,
    iso,
    load_messages_query,
    public_user,
    purge_expired,
    release_scheduled,
    add_system_message,
    checklist_items,
    serialize_messages,
    summarize_chats,
)

from . import commitments
from .bots import dispatch_outgoing, has_outgoing
from .calls import incoming_call
from .social import kick_digest

router = APIRouter(prefix="/api", tags=["messages"])

EDIT_WINDOW = timedelta(hours=48)
# Особые сообщения: кружок, геопозиция, контакт. Их нельзя редактировать, при пересылке тип сохраняется.
SPECIAL_KINDS = ("round", "location", "contact", "gif")
MAX_ROUND = 20 * 1024 * 1024


def _members(db: Session, chat_id: str) -> list[ChatMember]:
    return chat_members(db, [chat_id]).get(chat_id, [])


def resolve_sticker(db: Session, ref: str) -> tuple[str, str | None]:
    """Проверить стикер. Встроенный рисуется на клиенте, корпоративный — картинка из набора."""
    if ref.startswith("bastion/"):
        return ref, None
    st = db.get(Sticker, int(ref.split("/", 1)[1]))
    if st is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Стикер не найден")
    return ref, st.file_id


def is_saved_gif(db: Session, user_id: str, file_id: str) -> bool:
    return db.execute(select(SavedGif.id).where(SavedGif.user_id == user_id, SavedGif.file_id == file_id)).first() is not None


def _own_message(db: Session, message_id: int, user: User) -> tuple[Message, Chat, ChatMember]:
    msg = db.get(Message, message_id)
    if msg is None or msg.deleted_at:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Сообщение не найдено")
    chat, member = get_membership(db, msg.chat_id, user)
    return msg, chat, member


@router.post("/messages/{message_id}/agreement")
def mark_agreement(message_id: int, enabled: bool, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    msg, chat, member = _own_message(db, message_id, user)
    if (chat.type == "secret" or msg.is_confidential or msg.kind != "text" or msg.scheduled_at
            or (msg.expires_at and msg.expires_at <= utcnow())):
        raise HTTPException(404, "Сообщение недоступно")
    if msg.sender_id != user.id and member.role not in ("owner", "admin"):
        raise HTTPException(403, "Отметку может изменить автор или администратор чата")
    msg.updated_at = utcnow()
    msg.is_agreement = enabled
    db.commit()
    return {"is_agreement": enabled}


@router.get("/chats/{chat_id}/messages")
def list_messages(
    chat_id: str,
    before_id: int | None = Query(None),
    around_id: int | None = Query(None),
    limit: int = Query(50, ge=1, le=200),
    topic: int | None = Query(None, ge=0),  # тема группы; 0 — «Общее»
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    get_membership(db, chat_id, user)
    purge_expired(db)
    release_scheduled(db)
    q = load_messages_query().where(Message.chat_id == chat_id, alive_filter())
    if topic is not None:
        q = q.where(Message.topic_id.is_(None) if topic == 0 else Message.topic_id == topic)
    has_newer = False
    if around_id is not None:
        before_id = around_id + max(1, limit // 2)
        has_newer = db.scalar(select(q.where(Message.id >= before_id).exists()))
    if before_id is not None:
        q = q.where(Message.id < before_id)
    rows = list(db.execute(q.order_by(Message.id.desc()).limit(limit)).scalars())
    rows.reverse()
    return fast_json({
        "messages": serialize_messages(db, rows, user, _members(db, chat_id)),
        "has_more": len(rows) == limit,
        "has_newer": has_newer,
        "server_time": iso(utcnow()),
    })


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
        # Актуальные аватары участников: старые сообщения хранят ссылку на прежний аватар,
        # клиент подменяет её на свежую без перезагрузки.
        "avatars": {cm.user_id: user_avatar(cm.user) for cm in members if cm.user},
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
    # Повтор после обрыва связи: сообщение уже дошло — отдаём его, а не создаём второе.
    if data.client_id:
        dup = db.execute(
            load_messages_query().where(Message.chat_id == chat.id, Message.sender_id == user.id, Message.client_id == data.client_id)
        ).scalars().first()
        if dup is not None:
            return serialize_messages(db, [dup], user, _members(db, chat.id))[0]
    if chat.type not in ONE_TO_ONE and chat.only_admins_post and member.role not in ("owner", "admin"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "В этой группе пишут только администраторы")
    if chat.type == "channel" and member.role not in ("owner", "admin"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "В канале публикуют только администраторы")

    is_chat_admin = member.role in ("owner", "admin")
    # Медленный режим группы: участник пишет не чаще раза в N секунд (админов не касается).
    slow = chat.slow_mode_seconds or 0
    if slow and chat.type == "group" and not is_chat_admin and data.scheduled_at is None:
        last_at = db.scalar(
            select(func.max(Message.created_at)).where(
                Message.chat_id == chat.id, Message.sender_id == user.id, Message.scheduled_at.is_(None), Message.kind != "system"
            )
        )
        if last_at is not None:
            if last_at.tzinfo is None:
                last_at = last_at.replace(tzinfo=timezone.utc)
            wait = int((last_at + timedelta(seconds=slow) - utcnow()).total_seconds()) + 1
            if wait > 0:
                raise HTTPException(
                    status.HTTP_429_TOO_MANY_REQUESTS,
                    f"Медленный режим: следующее сообщение через {wait} с",
                    headers={"Retry-After": str(wait)},
                )

    # Антиспам и защита от зацикленных скриптов: не больше 30 сообщений за 10 секунд.
    burst = db.scalar(
        select(func.count(Message.id)).where(
            # Напоминания себе в «Избранное» (ref_message_id) — не спам и не считаются.
            Message.sender_id == user.id, Message.created_at > utcnow() - timedelta(seconds=10), Message.ref_message_id.is_(None)
        )
    ) or 0
    if burst >= 30:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Слишком много сообщений подряд. Подождите несколько секунд.")

    text = (data.text or "").strip() or None
    file_id = data.file_id
    sticker = None
    special = None
    forwarded_from = None
    is_confidential = data.is_confidential

    if data.forward_message_id is not None:
        src = db.get(Message, data.forward_message_id)
        if src is None or src.deleted_at:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Исходное сообщение не найдено")
        get_membership(db, src.chat_id, user)  # доступ к исходному чату
        if src.is_confidential:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Конфиденциальные сообщения нельзя пересылать")
        if is_e2e(decrypt_text(src.text_enc)) or chat.type == "secret":
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Сообщения секретных чатов нельзя пересылать")
        text = decrypt_text(src.text_enc)
        file_id = src.file_id
        sticker = src.sticker
        special = src.kind if src.kind in SPECIAL_KINDS else None
        forwarded_from = src.forwarded_from or (src.sender.display_name if src.sender else None)
        audit(db, request, user, "message.forwarded", f"{src.chat_id} → {chat.id}")
    elif data.sticker:
        sticker, file_id = resolve_sticker(db, data.sticker)
        text = None
    elif data.gif is not None:
        g = data.gif
        ws = get_workspace(db)
        if not (ws.gif_search_enabled and ws.gif_key_enc) or (ws.gif_provider or "klipy") != "klipy":
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Поиск GIF выключен администратором")
        if not gifs.klipy_media(g.url) or (g.preview and not gifs.klipy_media(g.preview)):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Можно отправить только GIF из каталога")
        special, file_id = "gif", None
        text = json.dumps({"url": g.url, "preview": g.preview, "w": g.w, "h": g.h, "title": (g.title or "")[:120] or None, "slug": g.slug}, ensure_ascii=False)
    elif data.location is not None:
        loc = data.location
        special, file_id = "location", None
        text = json.dumps(
            {"lat": round(loc.lat, 6), "lon": round(loc.lon, 6), "accuracy": round(loc.accuracy) if loc.accuracy else None, "title": (loc.title or "").strip() or None},
            ensure_ascii=False,
        )
    elif data.contact_user_id:
        person = db.get(User, data.contact_user_id)
        if person is None or not person.is_active:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Сотрудник не найден")
        special, file_id = "contact", None
        text = json.dumps({"user_id": person.id}, ensure_ascii=False)
    elif file_id:
        f = db.get(StoredFile, file_id)
        # Свой файл — или GIF из личной коллекции (его мог загрузить коллега).
        if f is None or (f.owner_id != user.id and not is_saved_gif(db, user.id, f.id)):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Файл не найден")
        if f.complete is False:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Файл ещё загружается")
        if data.media == "round":
            if not f.mime.startswith("video/") or f.size > MAX_ROUND:
                raise HTTPException(status.HTTP_400_BAD_REQUEST, "Кружок — это видео до 20 МБ")
            special, text = "round", None

    if not text and not file_id and not sticker:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Пустое сообщение")
    is_saved = chat.direct_key == f"{user.id}:{user.id}"
    if chat.type == "secret":
        # Сервер принимает в секретный чат только шифротекст — открытый текст сюда не попадёт.
        if not is_e2e(text) or file_id or sticker or data.poll or data.checklist or data.request_kind:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "В секретный чат можно отправлять только зашифрованный текст")
        if not chat.e2e_peer_key:
            raise HTTPException(status.HTTP_409_CONFLICT, "Собеседник ещё не открыл секретный чат на своём устройстве")
    elif is_e2e(text):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Некорректное сообщение")
    if data.request_kind and is_saved:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "В «Избранном» запрашивать визу не у кого")
    if data.poll and (not text or data.forward_message_id is not None):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "У опроса должен быть вопрос")
    if data.poll and data.request_kind:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Опрос нельзя совместить с визой")
    if data.checklist and (not text or data.poll or data.request_kind or data.forward_message_id is not None):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "У чек-листа должен быть заголовок, и его нельзя совместить с опросом или визой")

    # DLP: чувствительные данные в открытом (не секретном и не конфиденциальном) сообщении.
    findings = [] if (is_confidential or chat.type == "secret" or is_saved or special) else dlp.scan(text)
    if findings:
        mode = get_workspace(db).dlp_mode or "warn"
        labels = ", ".join(dlp.LABELS[f] for f in findings)
        if mode == "block":
            raise HTTPException(
                422,
                f"Политика компании: в сообщении {labels}. Отправьте его как конфиденциальное или в секретном чате.",
            )
        if mode == "warn":
            audit(db, request, user, "dlp.sent_anyway" if data.dlp_ack else "dlp.detected", f"{labels} · чат {chat.title or chat.id}")

    assignee_id = None
    if data.request_kind == "task":
        assignee_id = data.request_assignee_id
        if not assignee_id and chat.type in ONE_TO_ONE:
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
    parent = None
    quote = None
    if data.reply_to_id:
        parent = db.get(Message, data.reply_to_id)
        if parent and parent.chat_id != chat.id:
            # «Ответить лично»: ответ в другом чате на сообщение из чата, где я состою.
            src_member = db.execute(
                select(ChatMember.id).where(ChatMember.chat_id == parent.chat_id, ChatMember.user_id == user.id)
            ).first()
            src_chat = db.get(Chat, parent.chat_id)
            if not src_member or parent.deleted_at or parent.is_confidential or (src_chat and src_chat.type == "secret"):
                raise HTTPException(status.HTTP_400_BAD_REQUEST, "На это сообщение нельзя ответить лично")
            # Исходное сообщение увидят только те, кто и так состоит в его чате.
            src_users = set(db.scalars(select(ChatMember.user_id).where(ChatMember.chat_id == parent.chat_id)))
            if any(cm.user_id not in src_users for cm in chat.members):
                raise HTTPException(status.HTTP_400_BAD_REQUEST, "Собеседник не состоит в чате с исходным сообщением")
        if parent is not None:
            reply_to_id = parent.id
            if data.quote and data.quote.strip() and not parent.is_confidential:
                quote = data.quote.strip()
            if parent.chat_id != chat.id:
                parent = None  # счётчик ответов (тред) — только для своего чата

    # @all / @все — позвать всю группу. Разрешено админам группы и компании, чтобы не было спама.
    mention_all = bool(
        text
        and chat.type == "group"
        and (is_chat_admin or user.role in ("owner", "admin"))
        and MENTION_ALL_RE.search(text)
    )

    topic_id = None
    if chat.topics_enabled and chat.type == "group":
        topic_id = data.topic_id
        if topic_id is None and data.reply_to_id:
            src = db.get(Message, data.reply_to_id)
            topic_id = src.topic_id if src is not None and src.chat_id == chat.id else None
        if topic_id is not None:
            topic = db.get(ChatTopic, topic_id)
            if topic is None or topic.chat_id != chat.id:
                raise HTTPException(status.HTTP_404_NOT_FOUND, "Тема не найдена")
            if topic.closed and not is_chat_admin:
                raise HTTPException(status.HTTP_403_FORBIDDEN, "Тема закрыта: писать в неё могут только администраторы")

    msg = Message(
        chat_id=chat.id,
        sender_id=user.id,
        client_id=data.client_id,
        topic_id=topic_id,
        kind="poll" if data.poll else "checklist" if data.checklist else ("sticker" if sticker else (special or "text")),
        sticker=sticker,
        quote_enc=encrypt_text(quote) if quote else None,
        urgent=data.urgent,
        silent=data.silent and not data.urgent,
        mention_all=mention_all,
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
    if member.draft_enc:
        member.draft_enc = None  # отправили — черновик больше не нужен ни на одном устройстве
        member.draft_at = None
    db.flush()
    if data.poll:
        closes_at = data.poll.closes_at
        if closes_at is not None:
            closes_at = closes_at if closes_at.tzinfo else closes_at.replace(tzinfo=timezone.utc)
            if closes_at <= (scheduled_at or now) or closes_at > now + timedelta(days=365):
                raise HTTPException(422, "Некорректный срок завершения опроса")
        db.add(Poll(closes_at=closes_at, message_id=msg.id, options_enc=encrypt_text(json.dumps(data.poll.options, ensure_ascii=False)), multiple=data.poll.multiple, anonymous=data.poll.anonymous))
    if data.checklist:
        seen: set[str] = set()
        items = []
        for t in data.checklist.items:
            if t.lower() in seen:
                continue
            seen.add(t.lower())
            items.append({"id": len(items) + 1, "text": t, "by": None, "at": None, "added_by": None})
        db.add(Checklist(message_id=msg.id, items_enc=encrypt_text(json.dumps(items, ensure_ascii=False)), others_mark=data.checklist.others_mark, others_add=data.checklist.others_add))
    if scheduled_at:
        db.commit()
        msg = db.execute(load_messages_query().where(Message.id == msg.id)).scalar_one()
        return serialize_messages(db, [msg], user, _members(db, chat.id))[0]
    chat.last_activity_at = now
    if parent is not None:
        parent.updated_at = now  # у исходного сообщения вырос счётчик ответов — синхронизация его пришлёт
    member.last_read_id = max(member.last_read_id, msg.id)
    # Отправка чата из архива возвращает его в список.
    for cm in chat.members:
        if cm.is_archived and not is_muted(cm):
            cm.is_archived = False
    # «Договорённости»: обещание или просьба со сроком — запоминаем и напомним.
    commitments.capture(db, msg, chat, user, text, db.get(Message, reply_to_id) if reply_to_id else None)
    db.commit()
    msg = db.execute(load_messages_query().where(Message.id == msg.id)).scalar_one()
    # Push уходит после ответа клиенту — отправитель не ждёт push-сервисы.
    background.add_task(notify.deliver_message, SessionLocal, msg.id)
    if linkpreview.first_url(text) and linkpreview.wants_preview(msg, chat, get_workspace(db)):
        background.add_task(linkpreview.attach, SessionLocal, msg.id)
    if chat.type not in ONE_TO_ONE and has_outgoing(db, chat.id):
        background.add_task(dispatch_outgoing, msg.id)
    return serialize_messages(db, [msg], user, _members(db, chat.id))[0]


@router.get("/messages/{message_id}/thread")
def message_thread(message_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Обсуждение: исходное сообщение и все ответы на него (включая ответы на ответы)."""
    root = db.get(Message, message_id)
    if root is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Сообщение не найдено")
    chat, _ = get_membership(db, root.chat_id, user)
    ids, frontier = [root.id], [root.id]
    while frontier and len(ids) < 300:
        frontier = list(
            db.scalars(
                select(Message.id).where(Message.chat_id == chat.id, Message.reply_to_id.in_(frontier), alive_filter()).limit(300)
            )
        )
        ids.extend(frontier)
    msgs = list(db.execute(load_messages_query().where(Message.id.in_(ids)).order_by(Message.id)).scalars())
    return {"root_id": root.id, "messages": serialize_messages(db, msgs, user, _members(db, chat.id))}


@router.patch("/messages/{message_id}")
def edit_message(
    message_id: int, data: MessageEdit, background: BackgroundTasks, user: User = Depends(get_current_user), db: Session = Depends(get_db)
):
    msg, chat, _ = _own_message(db, message_id, user)
    if msg.sender_id != user.id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Можно редактировать только свои сообщения")
    if msg.forwarded_from:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Пересланные сообщения нельзя редактировать")
    if utcnow() - msg.created_at > EDIT_WINDOW:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Сообщение старше 48 часов нельзя изменить")
    if (chat.type == "secret") != is_e2e(data.text.strip()):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Некорректное сообщение")
    if msg.kind == "sticker":
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Стикер нельзя изменить")
    if msg.kind in SPECIAL_KINDS:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Это сообщение нельзя изменить")
    now = utcnow()
    new_text = data.text.strip()
    if decrypt_text(msg.text_enc) == new_text:
        msg = db.execute(load_messages_query().where(Message.id == msg.id)).scalar_one()
        return serialize_messages(db, [msg], user, _members(db, chat.id))[0]
    # История правок: сохраняем прежний текст. В секретных чатах — только шифротекст, как и само сообщение.
    db.add(MessageRevision(message_id=msg.id, text_enc=msg.text_enc, created_at=msg.edited_at or msg.created_at))
    old_url = linkpreview.first_url(decrypt_text(msg.text_enc))
    msg.text_enc = encrypt_text(new_text)
    msg.edited_at = now
    msg.updated_at = now
    new_url = linkpreview.first_url(new_text)
    if new_url != old_url:
        msg.link_preview_enc = None  # ссылка поменялась — старая карточка уже не о том
        msg.preview_file_id = None
    db.commit()
    if new_url and new_url != old_url and linkpreview.wants_preview(msg, chat, get_workspace(db)):
        background.add_task(linkpreview.attach, SessionLocal, msg.id)
    msg = db.execute(load_messages_query().where(Message.id == msg.id)).scalar_one()
    return serialize_messages(db, [msg], user, _members(db, chat.id))[0]


@router.get("/messages/{message_id}/history")
def message_history(message_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """История правок: все прежние версии текста, от старой к новой, и текущая."""
    msg, chat, _ = _own_message(db, message_id, user)
    if msg.is_confidential and msg.sender_id != user.id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "История конфиденциального сообщения недоступна")
    revs = list(db.execute(select(MessageRevision).where(MessageRevision.message_id == msg.id).order_by(MessageRevision.id)).scalars())
    items = [{"text": decrypt_text(r.text_enc), "at": iso(r.created_at), "current": False} for r in revs]
    items.append({"text": decrypt_text(msg.text_enc), "at": iso(msg.edited_at or msg.created_at), "current": True})
    return {"message_id": msg.id, "secret": chat.type == "secret", "versions": items}


@router.post("/messages/{message_id}/save", status_code=201)
def save_to_favorites(message_id: int, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Сохранить копию сообщения в «Избранное» со ссылкой на оригинал."""
    msg, chat, _ = _own_message(db, message_id, user)
    text = decrypt_text(msg.text_enc)
    if msg.is_confidential or chat.type == "secret" or is_e2e(text):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Конфиденциальные и секретные сообщения нельзя сохранить")
    if msg.kind in ("poll", "checklist"):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Опрос или чек-лист нельзя сохранить — сохраните ссылку на него")
    key = f"{user.id}:{user.id}"
    saved = db.execute(select(Chat).where(Chat.direct_key == key)).scalar_one_or_none()
    if saved is None:
        saved = Chat(type="direct", direct_key=key, created_by=user.id)
        db.add(saved)
        db.flush()
        db.add(ChatMember(chat_id=saved.id, user_id=user.id, role="member"))
    if saved.id == chat.id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Сообщение уже в «Избранном»")
    now = utcnow()
    copy = Message(
        chat_id=saved.id,
        sender_id=user.id,
        kind="sticker" if msg.sticker else (msg.kind if msg.kind in SPECIAL_KINDS else "text"),
        sticker=msg.sticker,
        text_enc=msg.text_enc,
        file_id=msg.file_id,
        forwarded_from=msg.forwarded_from or (msg.bot_name or (msg.sender.display_name if msg.sender else None)),
        ref_chat_id=chat.id,
        ref_message_id=msg.id,
        created_at=now,
        updated_at=now,
    )
    db.add(copy)
    db.flush()
    saved.last_activity_at = now
    me = db.execute(select(ChatMember).where(ChatMember.chat_id == saved.id, ChatMember.user_id == user.id)).scalar_one()
    me.last_read_id = max(me.last_read_id, copy.id)
    db.commit()
    return {"ok": True, "chat_id": saved.id, "message_id": copy.id}


@router.delete("/messages/{message_id}")
def delete_message(message_id: int, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    msg, chat, member = _own_message(db, message_id, user)
    is_moderator = chat.type not in ONE_TO_ONE and member.role in ("owner", "admin")
    if msg.sender_id != user.id and not is_moderator and user.role not in ("owner", "admin"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Нельзя удалить чужое сообщение")
    now = utcnow()
    msg.deleted_at = now
    msg.updated_at = now
    msg.text_enc = None
    commitments.forget(db, msg.id)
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
    # Serialize reaction changes for this message on PostgreSQL; unique index also
    # enforces the invariant for concurrent clients.
    if db.bind.dialect.name == "postgresql":
        db.execute(select(Message.id).where(Message.id == msg.id).with_for_update()).scalar_one()
    existing = db.execute(select(Reaction).where(Reaction.message_id == msg.id, Reaction.user_id == user.id)).scalar_one_or_none()
    if existing and existing.emoji == data.emoji:
        db.delete(existing)
    elif existing:
        existing.emoji = data.emoji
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
    background.add_task(notify.deliver_decision, SessionLocal, msg.id, user.id, data.decision)
    return serialize_messages(db, [msg], user, _members(db, chat.id))[0]


@router.get("/requests/pending")
def pending_requests(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Входящие «визы»: запросы во всех моих чатах, на которых я ещё не отметился."""
    release_scheduled(db)
    return pending_for(db, user)


def pending_for(db: Session, user: User, chats_by_id: dict | None = None) -> list[dict]:
    """Ждущие моей визы запросы. chats_by_id — уже посчитанный список чатов (из /sync), чтобы не считать его заново."""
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
    if not rows:
        return []
    ids = list({m.chat_id for m in rows})
    members = chat_members(db, ids)
    if chats_by_id is None:
        chats_by_id = {c["id"]: c for c in summarize_chats(db, user, ids, members=members)}
    # Сериализуем пачкой по чатам: раньше каждое сообщение тянуло свои реакции,
    # визы и ответы отдельными запросами — при 100 визах это сотни запросов на каждый /sync.
    by_chat: dict[str, list[Message]] = {}
    for m in rows:
        if m.chat_id in chats_by_id:
            by_chat.setdefault(m.chat_id, []).append(m)
    items: dict[int, dict] = {}
    for cid, msgs in by_chat.items():
        for item in serialize_messages(db, msgs, user, members.get(cid, [])):
            items[item["id"]] = item
    out = []
    for m in rows:
        chat = chats_by_id.get(m.chat_id)
        item = items.get(m.id)
        if not chat or item is None:
            continue
        if item["request"] and item["request"]["can_decide"]:
            out.append({**item, "chat_title": chat["title"], "chat_avatar": chat["avatar"], "chat_type": chat["type"]})
    return out


def change_version(db: Session, user_id: str) -> str:
    """Отпечаток всего, что видит пользователь: сообщения, прочтения, «печатает…», состав чатов."""
    # Один запрос с тремя подзапросами вместо трёх отдельных обращений к базе.
    mine = select(ChatMember.chat_id).where(ChatMember.user_id == user_id).scalar_subquery()
    row = db.execute(
        select(
            select(func.max(Message.updated_at)).where(Message.chat_id.in_(mine)).scalar_subquery(),
            select(func.max(ChatMember.updated_at)).where(ChatMember.chat_id.in_(mine)).scalar_subquery(),
            select(func.count(ChatMember.id)).where(ChatMember.user_id == user_id).scalar_subquery(),
            # Входящий звонок: появился или перестал звонить.
            select(func.max(Call.id)).where(Call.callee_id == user_id, Call.status == "ringing").scalar_subquery(),
        )
    ).one()
    return f"{row[0]}|{row[1]}|{row[2]}|{row[3]}"


def _sync_payload(user_id: str, session_id: str, chat_id: str | None, since: str | None) -> dict:
    with SessionLocal() as db:
        # За время long-poll сеанс могли завершить или включить обязательную 2FA.
        row = db.execute(
            select(User, Workspace.require_2fa)
            .join(UserSession, UserSession.user_id == User.id)
            .outerjoin(Workspace, Workspace.id == 1)
            .where(User.id == user_id, User.is_active.is_(True), UserSession.id == session_id,
                   UserSession.revoked_at.is_(None), UserSession.expires_at > utcnow())
        ).first()
        if not row:
            raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Сеанс завершён")
        user, required = row
        check_enrollment(user, required)
        purge_expired(db)
        release_scheduled(db)
        kick_digest()
        chats = summarize_chats(db, user)
        result = {"chats": chats, "pending": pending_for(db, user, {c["id"]: c for c in chats}), "chat": None}
        if chat_id and since:
            try:
                result["chat"] = chat_updates(chat_id=chat_id, since=since, user=user, db=db)
            except HTTPException as exc:
                if exc.status_code != 404:
                    raise
                result["chat"] = {"gone": True}
        result["call"] = incoming_call(db, user)
        result["version"] = change_version(db, user.id)
        result["server_time"] = iso(utcnow())
        if db.dirty:
            db.commit()  # сохраняем вычисленные один раз отпечатки аватаров, чтобы не считать их снова
        return result


def _current_version(user_id: str) -> str:
    with SessionLocal() as db:
        release_scheduled(db)
        return change_version(db, user_id)


@router.get("/sync")
async def sync(
    request: Request,
    chat_id: str | None = Query(None, description="Открытый чат — вернуть его изменения"),
    since: str | None = Query(None),
    known: str | None = Query(None, description="version из прошлого ответа"),
    wait: int = Query(0, ge=0, le=25, description="Сколько секунд ждать изменений (long-poll)"),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Синхронизация одним запросом: чаты, входящие визы и изменения открытого чата.

    С параметрами wait и known работает как long-poll: сервер отвечает, как только
    что-то изменилось (или по таймауту). Так новые сообщения приходят меньше чем
    за секунду без WebSocket, которых нет на Vercel.
    """
    user_id = user.id
    if wait and known:
        my_chats = set(db.scalars(select(ChatMember.chat_id).where(ChatMember.user_id == user_id)))
    db.commit()  # отпускаем соединение с базой на время ожидания
    if wait and known:
        loop = asyncio.get_running_loop()
        deadline = loop.time() + wait
        waiter = realtime.register(user_id, my_chats)
        try:
            # Сначала сверяемся с базой: изменения могли случиться между запросами.
            while await asyncio.to_thread(_current_version, user_id) == known:
                left = deadline - loop.time()
                if left <= 0 or await request.is_disconnected():
                    break
                # Ждём сигнала (NOTIFY или локальная шина). Если слушатель Postgres
                # исправен — база проверяется лишь раз в 3 с как страховка.
                step = 3.0 if realtime.listener_healthy() else 0.7
                try:
                    await asyncio.wait_for(waiter.event.wait(), timeout=min(step, left))
                except asyncio.TimeoutError:
                    pass
                waiter.event.clear()
        finally:
            realtime.unregister(waiter)
        if await request.is_disconnected():
            return Response(status_code=204)
    return fast_json(await asyncio.to_thread(_sync_payload, user_id, request.state.session.id, chat_id, since))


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
    members = chat_members(db, list(titles))
    by_chat: dict[str, list[Message]] = {}
    for m in rows:
        if m.chat_id in titles:
            by_chat.setdefault(m.chat_id, []).append(m)
    items = {it["id"]: it for cid, msgs in by_chat.items() for it in serialize_messages(db, msgs, user, members.get(cid, []))}
    out = []
    for m in rows:
        chat, item = titles.get(m.chat_id), items.get(m.id)
        if chat and item:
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


@router.post("/messages/{message_id}/remind", status_code=201)
def remind(message_id: int, data: RemindIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """«Напомнить»: копия сообщения придёт в «Избранное» в нужное время со ссылкой на оригинал."""
    msg, chat, _ = _own_message(db, message_id, user)
    text = decrypt_text(msg.text_enc)
    if msg.is_confidential or is_e2e(text):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Для конфиденциальных и секретных сообщений напоминание недоступно")
    at = data.at if data.at.tzinfo else data.at.replace(tzinfo=timezone.utc)
    if at <= utcnow() + timedelta(seconds=30) or at > utcnow() + timedelta(days=365):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Выберите время в будущем")
    saved = db.execute(select(Chat).where(Chat.direct_key == f"{user.id}:{user.id}")).scalar_one_or_none()
    if saved is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Не найдено «Избранное»")
    sender = msg.sender.display_name if msg.sender else "Сообщение"
    where = chat.title or (sender if chat.type in ONE_TO_ONE else "чат")
    note = f"🔔 Напоминание · {where}\n{text or (msg.file.name if msg.file else '')}"
    reminder = Message(
        chat_id=saved.id,
        sender_id=user.id,
        kind="text",
        text_enc=encrypt_text(note.strip()),
        file_id=msg.file_id,
        forwarded_from=sender,
        ref_chat_id=chat.id,
        ref_message_id=msg.id,
        scheduled_at=at,
        created_at=utcnow(),
        updated_at=utcnow(),
    )
    db.add(reminder)
    db.commit()
    return {"ok": True, "at": iso(at)}


@router.post("/messages/{message_id}/vote")
def vote(message_id: int, data: VoteIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Проголосовать в опросе (пустой список — отозвать голос)."""
    msg, chat, _ = _own_message(db, message_id, user)
    poll = db.execute(select(Poll).where(Poll.message_id == msg.id)).scalar_one_or_none()
    if poll is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Это не опрос")
    if poll.closed or (poll.closes_at is not None and poll.closes_at <= utcnow()):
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


def _checklist_for(db: Session, msg: Message) -> Checklist:
    q = select(Checklist).where(Checklist.message_id == msg.id)
    if db.bind.dialect.name == "postgresql":
        q = q.with_for_update()  # два человека отмечают одновременно — не теряем отметки
    cl = db.execute(q).scalar_one_or_none()
    if cl is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Это не чек-лист")
    return cl


@router.post("/messages/{message_id}/checklist/toggle")
def checklist_toggle(message_id: int, data: ChecklistToggleIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Отметить пункт чек-листа (или снять отметку). Видно, кто и когда отметил."""
    msg, chat, _ = _own_message(db, message_id, user)
    cl = _checklist_for(db, msg)
    if msg.sender_id != user.id and not cl.others_mark:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Отмечать пункты может только автор")
    items = checklist_items(cl)
    item = next((i for i in items if i.get("id") == data.item), None)
    if item is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Нет такого пункта")
    if item.get("by"):
        item["by"], item["at"] = None, None
    else:
        item["by"], item["at"] = user.id, iso(utcnow())
    cl.items_enc = encrypt_text(json.dumps(items, ensure_ascii=False))
    all_done = all(i.get("by") for i in items)
    if all_done and not cl.completed_at:
        cl.completed_at = utcnow()
        title = decrypt_text(msg.text_enc) or "Чек-лист"
        add_system_message(db, chat, f"✅ Чек-лист «{title[:80]}» выполнен")
    elif not all_done:
        cl.completed_at = None
    msg.updated_at = utcnow()
    db.commit()
    msg = db.execute(load_messages_query().where(Message.id == msg.id)).scalar_one()
    return serialize_messages(db, [msg], user, _members(db, chat.id))[0]


@router.post("/messages/{message_id}/checklist/items")
def checklist_add(message_id: int, data: ChecklistItemIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Добавить пункт в чек-лист (автор — всегда, остальные — если автор разрешил)."""
    msg, chat, _ = _own_message(db, message_id, user)
    cl = _checklist_for(db, msg)
    if msg.sender_id != user.id and not cl.others_add:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Добавлять пункты может только автор")
    text = data.text.strip()[:200]
    if not text:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Пустой пункт")
    items = checklist_items(cl)
    if len(items) >= 50:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "В чек-листе не больше 50 пунктов")
    if any(i.get("text", "").lower() == text.lower() for i in items):
        raise HTTPException(status.HTTP_409_CONFLICT, "Такой пункт уже есть")
    items.append({"id": max((i.get("id") or 0 for i in items), default=0) + 1, "text": text, "by": None, "at": None, "added_by": None if msg.sender_id == user.id else user.id})
    cl.items_enc = encrypt_text(json.dumps(items, ensure_ascii=False))
    cl.completed_at = None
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


# Строка поиска не должна попадать в адрес и стандартный журнал HTTP-запросов.
@router.post("/chats/{chat_id}/find")
def find_in_chat(
    chat_id: str,
    data: ChatSearchIn,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Поиск по одному чату. Время — полуинтервал [start, end) в часовом поясе клиента."""
    chat, _ = get_membership(db, chat_id, user)
    if chat.type == "secret":
        raise HTTPException(403, "Поиск в секретном чате недоступен")
    category = data.category
    if data.start and data.end and data.start >= data.end:
        raise HTTPException(422, "Неверный диапазон дат")
    now = utcnow()
    filters = [
        Message.chat_id == chat_id, Message.deleted_at.is_(None), Message.kind != "system",
        Message.is_confidential.is_(False), alive_filter(now),
    ]
    if data.sender_id:
        filters.append(Message.sender_id == data.sender_id)
    if data.start:
        filters.append(Message.created_at >= data.start)
    if data.end:
        filters.append(Message.created_at < data.end)
    if data.before_id:
        filters.append(Message.id < data.before_id)

    # Только поля для выдачи, без тела файлов, аватаров и полной модели сотрудника.
    stmt = (
        select(Message.id, Message.kind, Message.created_at, Message.text_enc, Message.bot_name,
               User.display_name, StoredFile.name.label("filename"))
        .outerjoin(User, User.id == Message.sender_id)
        .outerjoin(StoredFile, StoredFile.id == Message.file_id)
    )
    if category == "agreements":
        commitment = select(Commitment.id).where(Commitment.message_id == Message.id,
            Commitment.status != "dismissed",
            or_(Commitment.owner_id == user.id, Commitment.counterpart_id == user.id, Commitment.author_id == user.id)).exists()
        filters.append(or_(Message.is_agreement.is_(True), Message.request_kind.is_not(None), commitment))
    elif category == "files":
        filters.extend([Message.file_id.is_not(None), Message.kind != "sticker"])
    elif category == "media":
        filters.extend([Message.kind != "sticker", or_(StoredFile.mime.like("image/%"), StoredFile.mime.like("video/%"))])
    elif category == "audio":
        filters.append(StoredFile.mime.like("audio/%"))
    elif category in ("poll", "checklist"):
        filters.append(Message.kind == category)
    elif category == "replies":
        mine = select(Message.id).where(
            Message.chat_id == chat_id, Message.sender_id == user.id, Message.deleted_at.is_(None),
            Message.is_confidential.is_(False), alive_filter(now),
        ).correlate(None)
        filters.extend([Message.reply_to_id.in_(mine), Message.sender_id != user.id])
    elif category == "reacted":
        filters.append(select(Reaction.id).where(Reaction.message_id == Message.id, Reaction.user_id == user.id).exists())
    elif category == "popular":
        if chat.type not in ("group", "channel") or data.before_id:
            raise HTTPException(422, "Топ доступен в группах и каналах без пагинации")
        # Ограничиваем набор до агрегации: несколько эмодзи одного участника дают один голос.
        ranking = (
            select(Message.id, func.count(func.distinct(Reaction.user_id)).label("fans"))
            .join(Reaction, Reaction.message_id == Message.id)
            .where(*filters, Message.created_at >= now - timedelta(days=7))
            .group_by(Message.id)
            .subquery()
        )
        stmt = stmt.join(ranking, ranking.c.id == Message.id).add_columns(ranking.c.fans).order_by(ranking.c.fans.desc())

    term = data.q.strip().casefold()
    # Текст зашифрован. Читаем порциями, ограничивая работу за один запрос.
    batch = 5000 if term else 30
    stmt = stmt.where(*filters).order_by(Message.id.desc()).limit(batch + 1)
    messages = []
    previous = cursor = None
    with db.execute(stmt.execution_options(yield_per=128)) as rows:
        for index, row in enumerate(rows):
            if index == batch or len(messages) == 30:
                if category != "popular":
                    cursor = previous
                break
            previous = row.id
            text = decrypt_text(row.text_enc) or ""
            if is_e2e(text):
                continue
            label = "Стикер" if row.kind == "sticker" else special_preview(row.kind, text)
            preview = label or SPOILER_RE.sub("▒▒▒", text) or row.filename or "Вложение"
            if term and term not in f"{preview} {row.filename or ''}".casefold():
                continue
            messages.append({
                "id": row.id, "sender_name": row.bot_name or row.display_name,
                "text": preview, "created_at": iso(row.created_at),
                "fans": row.fans if category == "popular" else None,
            })
    return {"messages": messages, "before_id": cursor}


@router.get("/search")
def search(
    q: str = Query(..., min_length=1, max_length=100),
    chat_id: str | None = Query(None, description="Искать только в этом чате"),
    before_id: int | None = Query(None, gt=0, le=2**63-1),
    author: str | None = Query(None, max_length=64),
    start: datetime | None = None,
    end: datetime | None = None,
    kind: str | None = Query(None, pattern="^(text|poll|checklist)$"),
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
    cursor = previous = None
    if by_id:
        filters = [Message.chat_id.in_([cid for cid, chat in by_id.items() if chat["type"] != "secret"]),
                   Message.deleted_at.is_(None), Message.is_confidential.is_(False),
                   Message.kind.in_(["text", "poll", "checklist"]), alive_filter()]
        if before_id:
            filters.append(Message.id < before_id)
        if author:
            filters.append(func.lower(User.username) == author.lstrip("@").lower())
        if start:
            filters.append(Message.created_at >= start)
        if end:
            filters.append(Message.created_at < end)
        if kind:
            filters.append(Message.kind == kind)
        stmt = (select(Message.id, Message.chat_id, Message.text_enc, Message.created_at, Message.kind,
                       User.display_name, StoredFile.name.label("filename"))
                .outerjoin(User, User.id == Message.sender_id)
                .outerjoin(StoredFile, StoredFile.id == Message.file_id)
                .where(*filters).order_by(Message.id.desc()).limit(5001))
        with db.execute(stmt.execution_options(yield_per=128)) as rows:
            for index, row in enumerate(rows):
                if index == 5000 or len(found_messages) == 30:
                    cursor = previous
                    break
                previous = row.id
                text = decrypt_text(row.text_enc) or ""
                if is_e2e(text):
                    continue
                preview = SPOILER_RE.sub("▒▒▒", special_preview(row.kind, text) or text)
                if term in (preview + " " + (row.filename or "")).lower():
                    chat = by_id[row.chat_id]
                    found_messages.append({
                        "id": row.id, "chat_id": row.chat_id, "chat_title": chat["title"],
                        "chat_avatar": chat["avatar"], "sender_name": row.display_name,
                        "text": preview or row.filename, "created_at": iso(row.created_at),
                    })

    users = [public_user(u) for u in people if u.id != user.id] if chat_id is None else []
    return {"chats": found_chats, "users": users, "messages": found_messages, "before_id": cursor}
