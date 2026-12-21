"""Сериализация моделей в JSON и общая бизнес-логика."""
from __future__ import annotations

from bisect import bisect_left
from collections import defaultdict
import re
from datetime import datetime, timedelta, timezone

from sqlalchemy import and_, delete, func, or_, select
from sqlalchemy.orm import Session, joinedload, object_session, selectinload

from .config import settings
import json

from .models import ONE_TO_ONE, Chat, ChatMember, Checklist, Message, MessageDecision, Poll, PollVote, Reaction, StoredFile, User, Workspace, utcnow
from .security import decrypt_text, encrypt_text, media_digest, media_link, sign_file_link
from . import linkpreview

# @all / @все — упоминание всей группы.
MENTION_ALL_RE = re.compile(r"(?<![\w@])@(all|все|everyone)(?![\w.])", re.IGNORECASE)


def iso(dt: datetime | None) -> str | None:
    return dt.isoformat() if dt else None


def _version(obj, field: str, vfield: str) -> str:
    """Отпечаток картинки; для старых записей вычисляется один раз и сохраняется."""
    v = getattr(obj, vfield)
    if v is None:
        data = getattr(obj, field)
        v = media_digest(data) if data else ""
        setattr(obj, vfield, v)
    return v


def user_avatar(user: User | None) -> str | None:
    return media_link("u", user.id, _version(user, "avatar", "avatar_v")) if user else None


def chat_avatar(chat: Chat) -> str | None:
    return media_link("c", chat.id, _version(chat, "avatar", "avatar_v"))


def set_image(obj, field: str, vfield: str, data: str | None) -> None:
    setattr(obj, field, data or None)
    setattr(obj, vfield, media_digest(data) if data else "")


def is_online(user: User) -> bool:
    return bool(user.last_seen_at and utcnow() - user.last_seen_at < timedelta(seconds=settings.online_window_seconds))


def public_user(user: User | None) -> dict | None:
    if user is None:
        return None
    online = is_online(user)
    return {
        "id": user.id,
        "username": user.username,
        "display_name": user.display_name,
        "avatar": user_avatar(user),
        "role": user.role,
        "position": user.position,
        "department": user.department,
        "bio": user.bio,
        "status_text": user.status_text,
        "status_emoji": user.status_emoji,
        "is_active": user.is_active,
        "birthday": _public_birthday(user),
        "hired_at": user.hired_at,
        "online": online if user.show_last_seen else None,
        "last_seen_at": iso(user.last_seen_at) if user.show_last_seen else None,
        "last_seen_hidden": not user.show_last_seen,
        **availability(user),
    }


def _public_birthday(user: User) -> str | None:
    """«05-17» без года, если человек скрыл возраст, иначе полная дата."""
    if not user.birthday:
        return None
    return user.birthday[5:] if user.birthday_hide_year else user.birthday


def availability(user: User, at: datetime | None = None) -> dict:
    """Рабочее время сотрудника: away — сейчас не работает, back_at — когда вернётся."""
    if not user.work_enabled or not user.work_start or not user.work_end:
        return {"away": False, "back_at": None}
    from zoneinfo import ZoneInfo

    try:
        tz = ZoneInfo(user.timezone or "UTC")
    except Exception:  # noqa: BLE001
        tz = ZoneInfo("UTC")
    now = (at or utcnow()).astimezone(tz)
    days = set(user.work_days or "12345")
    sh, sm = map(int, user.work_start.split(":"))
    eh, em = map(int, user.work_end.split(":"))

    def working(t: datetime) -> bool:
        if str(t.isoweekday()) not in days:
            return False
        minutes = t.hour * 60 + t.minute
        return sh * 60 + sm <= minutes < eh * 60 + em

    if working(now):
        return {"away": False, "back_at": None}
    # Ближайшее начало рабочего дня (на неделю вперёд).
    for add in range(0, 8):
        day = (now + timedelta(days=add)).replace(hour=sh, minute=sm, second=0, microsecond=0)
        if day > now and str(day.isoweekday()) in days:
            return {"away": True, "back_at": iso(day.astimezone(timezone.utc))}
    return {"away": True, "back_at": None}


def quiet_now(ws: Workspace | None, at: datetime | None = None) -> bool:
    """Тихие часы компании: ночью (и, если выбрано, в выходные) push только срочным и упоминаниям."""
    if ws is None or not ws.quiet_enabled:
        return False
    from zoneinfo import ZoneInfo

    try:
        tz = ZoneInfo(ws.quiet_tz or "Europe/Moscow")
    except Exception:  # noqa: BLE001
        tz = ZoneInfo("UTC")
    now = (at or utcnow()).astimezone(tz)
    if ws.quiet_weekends and now.isoweekday() >= 6:
        return True
    try:
        sh, sm = map(int, (ws.quiet_start or "22:00").split(":"))
        eh, em = map(int, (ws.quiet_end or "08:00").split(":"))
    except ValueError:
        return False
    start, end, minutes = sh * 60 + sm, eh * 60 + em, now.hour * 60 + now.minute
    if start == end:
        return False
    return start <= minutes < end if start < end else (minutes >= start or minutes < end)


def me_user(user: User) -> dict:
    data = public_user(user) or {}
    data.update(
        email=user.email,
        language=user.language,
        theme=user.theme,
        accent=user.accent, design=user.design, message_font=user.message_font, message_size=user.message_size,
        wallpaper=user.wallpaper,
        totp_enabled=bool(user.totp_enabled),
        work_enabled=bool(user.work_enabled),
        work_start=user.work_start or "09:00",
        work_end=user.work_end or "18:00",
        work_days=user.work_days or "12345",
        timezone=user.timezone,
        birthday=user.birthday,
        birthday_hide_year=bool(user.birthday_hide_year),
        digest_enabled=user.digest_enabled is not False,
        wallpaper_image=media_link("w", user.id, _version(user, "wallpaper_image", "wallpaper_v")),
        show_last_seen=user.show_last_seen,
        online=True,
        created_at=iso(user.created_at),
    )
    return data


def workspace_dict(ws: Workspace, user: User | None = None) -> dict:
    data = {
        "name": ws.name,
        "secure_mode": ws.secure_mode,
        "allow_copy": ws.allow_copy,
        "registration_open": ws.registration_open,
        "allowed_email_domain": ws.allowed_email_domain,
        "push_previews": ws.push_previews is not False,
        "dlp_mode": ws.dlp_mode or "warn",
        "require_2fa": bool(ws.require_2fa),
        "ai_enabled": bool(ws.ai_enabled and ws.ai_key_enc),
        "gif_search_enabled": bool(ws.gif_search_enabled and ws.gif_key_enc),
        "gif_provider": ws.gif_provider or "klipy",
        "transcribe_enabled": bool(ws.transcribe_enabled),
        "link_previews": ws.link_previews is not False,
        "quiet": {
            "enabled": bool(ws.quiet_enabled),
            "start": ws.quiet_start or "22:00",
            "end": ws.quiet_end or "08:00",
            "weekends": bool(ws.quiet_weekends),
            "tz": ws.quiet_tz or "Europe/Moscow",
        },
    }
    if user is not None and user.role in ("owner", "admin") and (not ws.require_2fa or user.totp_enabled):
        data["invite_code"] = ws.invite_code
        data["ai_enabled_setting"] = bool(ws.ai_enabled)
        data["gif_search_setting"] = bool(ws.gif_search_enabled)
        data["ai_key_set"] = bool(ws.ai_key_enc)
        data["gif_key_set"] = bool(ws.gif_key_enc)
        import os

        env = bool(os.getenv("SMTP_HOST"))
        data["mail"] = {
            "from_env": env,
            "host": os.getenv("SMTP_HOST") if env else ws.smtp_host,
            "port": int(os.getenv("SMTP_PORT") or 0) or None if env else ws.smtp_port,
            "user": os.getenv("SMTP_USER") if env else ws.smtp_user,
            "sender": os.getenv("SMTP_FROM") if env else ws.smtp_from,
            "password_set": bool(os.getenv("SMTP_PASSWORD")) if env else bool(ws.smtp_password_enc),
            "app_url": os.getenv("APP_URL") or ws.app_url,
        }
    return data


def file_dict(f: StoredFile | None, viewer_id: str) -> dict | None:
    if f is None:
        return None
    return {
        "id": f.id,
        "name": f.name,
        "mime": f.mime,
        "size": f.size,
        "url": sign_file_link(f.id, viewer_id),
        "parts": f.parts or 1,  # > 1 — клиент скачивает части (?part=N) и собирает файл
    }


# ---------- сообщения ----------

# Фоновые чистки не нужны на каждом запросе: раз в несколько секунд на экземпляр достаточно.
_last_run: dict[str, float] = {}


def _due(name: str, force: bool) -> bool:
    import time

    now = time.monotonic()
    if not force and now - _last_run.get(name, -1e9) < settings.housekeeping_seconds:
        return False
    _last_run[name] = now
    return True


def purge_expired(db: Session, force: bool = False) -> None:
    """Самоуничтожение: окончательно удаляем истёкшие сообщения и их файлы."""
    if not _due("purge", force):
        return
    now = utcnow()
    # Журнал аудита хранится ограниченный срок (по умолчанию год), отозванные сеансы — 30 дней.
    from .models import AuditLog, UserSession

    db.execute(delete(AuditLog).where(AuditLog.created_at < now - timedelta(days=settings.audit_retention_days)))
    db.execute(delete(UserSession).where(UserSession.expires_at < now - timedelta(days=30)))
    # Брошенные загрузки больших файлов (не завершены за сутки) удаляем вместе с частями.
    db.execute(delete(StoredFile).where(StoredFile.complete.is_(False), StoredFile.created_at < now - timedelta(days=1)))
    expired = db.execute(select(Message.id, Message.file_id).where(Message.expires_at.is_not(None), Message.expires_at <= now)).all()
    if not expired:
        db.commit()
        return
    ids = [row[0] for row in expired]
    file_ids = [row[1] for row in expired if row[1]]
    db.execute(delete(Message).where(Message.id.in_(ids)))
    if file_ids:
        db.execute(delete(StoredFile).where(StoredFile.id.in_(file_ids)))
    db.commit()


def alive_filter(now: datetime | None = None):
    """Видимые всем сообщения: не истёкшие и не ждущие отложенной отправки."""
    now = now or utcnow()
    return and_(or_(Message.expires_at.is_(None), Message.expires_at > now), Message.scheduled_at.is_(None))


def release_scheduled(db: Session, force: bool = False) -> None:
    """Публикует отложенные сообщения, время которых наступило.

    Сообщение пересоздаётся с новым id, чтобы встать в ленту по времени отправки,
    а не по времени, когда его запланировали.
    """
    if not _due("release", force):
        return
    now = utcnow()
    due = list(db.execute(select(Message).where(Message.scheduled_at.is_not(None), Message.scheduled_at <= now).order_by(Message.scheduled_at, Message.id).with_for_update(skip_locked=True)).scalars())
    if not due:
        return
    released: list[Message] = []
    for old in due:
        chat = db.get(Chat, old.chat_id)
        fresh = Message(
            chat_id=old.chat_id,
            sender_id=old.sender_id,
            kind=old.kind,
            text_enc=old.text_enc,
            file_id=old.file_id,
            reply_to_id=old.reply_to_id,
            forwarded_from=old.forwarded_from,
            is_confidential=old.is_confidential,
            request_kind=old.request_kind,
            request_deadline=old.request_deadline,
            request_assignee_id=old.request_assignee_id,
            urgent=old.urgent,
            silent=old.silent,
            mention_all=old.mention_all,
            topic_id=old.topic_id,
            client_id=old.client_id,
            quote_enc=old.quote_enc,
            sticker=old.sticker,
            link_preview_enc=old.link_preview_enc,
            preview_file_id=old.preview_file_id,
            bot_name=old.bot_name,
            ref_chat_id=old.ref_chat_id,
            ref_message_id=old.ref_message_id,
            created_at=now,
            updated_at=now,
            expires_at=now + timedelta(seconds=chat.ttl_seconds) if chat and chat.ttl_seconds else None,
        )
        if old.client_id is not None:
            old.client_id = None
            db.flush()
        db.add(fresh)
        db.flush()
        poll = db.execute(select(Poll).where(Poll.message_id == old.id)).scalar_one_or_none()
        if poll:
            poll.message_id = fresh.id
            db.flush()
        cl = db.execute(select(Checklist).where(Checklist.message_id == old.id)).scalar_one_or_none()
        if cl:
            cl.message_id = fresh.id
            db.flush()
        db.delete(old)
        if chat:
            chat.last_activity_at = now
            sender = db.execute(select(ChatMember).where(ChatMember.chat_id == chat.id, ChatMember.user_id == old.sender_id)).scalar_one_or_none()
            if sender:
                sender.last_read_id = max(sender.last_read_id, fresh.id)
        released.append(fresh)
    db.commit()
    # Отложенное сообщение отправилось — уведомляем так же, как об обычном.
    from . import notify
    from .database import SessionLocal

    jobs = []
    for fresh in released:
        jobs += notify.message_jobs(db, fresh)
    notify.deliver(SessionLocal, jobs)


E2E_PREFIX = "e2e:v1:"


def is_e2e(text: str | None) -> bool:
    return bool(text) and text.startswith(E2E_PREFIX)


SPOILER_RE = re.compile(r"\|\|(.+?)\|\|", re.S)


def is_muted(cm: ChatMember) -> bool:
    """Уведомления выключены — навсегда или до времени muted_until."""
    return bool(cm.is_muted) and (cm.muted_until is None or cm.muted_until > utcnow())


def special_preview(kind: str, text: str | None) -> str | None:
    if kind == "round":
        return "⭕ Видеосообщение"
    if kind == "location":
        try:
            title = json.loads(text or "{}").get("title")
        except ValueError:
            title = None
        return f"📍 {title}" if title else "📍 Геопозиция"
    if kind == "contact":
        return "👤 Контакт"
    if kind == "gif":
        return "GIF"
    return None


def preview_text(msg: Message) -> str:
    if msg.deleted_at:
        return "Сообщение удалено"
    if msg.is_confidential:
        return "🔒 Конфиденциальное сообщение"
    if msg.kind == "sticker":
        return "Стикер"
    text = decrypt_text(msg.text_enc) or ""
    if is_e2e(text):
        return "🔒 Зашифрованное сообщение"
    special = special_preview(msg.kind, text)
    if special:
        if msg.kind == "contact":
            try:
                person = object_session(msg).get(User, json.loads(text).get("user_id"))
            except (ValueError, AttributeError):
                person = None
            return f"👤 {person.display_name}" if person else special
        return special
    text = SPOILER_RE.sub("▒▒▒", text)
    if msg.kind == "poll":
        return f"Опрос: {text}"
    if msg.kind == "checklist":
        return f"☑️ {text}"
    if msg.request_kind:
        label = {"approve": "Согласовать", "ack": "Ознакомиться", "task": "Поручение"}.get(msg.request_kind, "Виза")
        text = f"{label}: {text}"
    if msg.file is not None:
        mime = msg.file.mime
        if mime.startswith("audio/") and not text:
            return "🎤 Голосовое сообщение"
        icon = "🖼" if mime.startswith("image/") else ("🎬" if mime.startswith("video/") else "📎")
        return f"{icon} {text or msg.file.name}"
    return text


def serialize_messages(db: Session, messages: list[Message], viewer: User, members: list[ChatMember]) -> list[dict]:
    if not messages:
        return []
    ids = [m.id for m in messages]

    reactions: dict[int, dict[str, dict]] = defaultdict(dict)
    for r in db.execute(select(Reaction).where(Reaction.message_id.in_(ids)).order_by(Reaction.id)).scalars():
        bucket = reactions[r.message_id].setdefault(r.emoji, {"emoji": r.emoji, "count": 0, "mine": False, "user_ids": []})
        bucket["count"] += 1
        bucket["user_ids"].append(r.user_id)
        if r.user_id == viewer.id:
            bucket["mine"] = True

    # Карточки «Контакт»: профиль коллеги подставляем свежим (имя, должность, аватар).
    contacts: dict[int, dict] = {}
    contact_msgs = {m.id: m for m in messages if m.kind == "contact" and not m.deleted_at}
    if contact_msgs:
        wanted: dict[int, str] = {}
        for mid, m in contact_msgs.items():
            try:
                wanted[mid] = json.loads(decrypt_text(m.text_enc) or "{}").get("user_id")
            except ValueError:
                continue
        people = {u.id: u for u in db.execute(select(User).where(User.id.in_([v for v in wanted.values() if v]))).scalars()}
        for mid, uid in wanted.items():
            if uid in people:
                contacts[mid] = public_user(people[uid])

    decisions: dict[int, list[MessageDecision]] = defaultdict(list)
    request_ids = [m.id for m in messages if m.request_kind]
    if request_ids:
        for d in db.execute(select(MessageDecision).where(MessageDecision.message_id.in_(request_ids)).order_by(MessageDecision.decided_at)).scalars():
            decisions[d.message_id].append(d)
    names = {cm.user_id: cm.user for cm in members}

    polls: dict[int, Poll] = {}
    votes: dict[int, list[PollVote]] = defaultdict(list)
    poll_ids = [m.id for m in messages if m.kind == "poll"]
    if poll_ids:
        for p in db.execute(select(Poll).where(Poll.message_id.in_(poll_ids))).scalars():
            polls[p.message_id] = p
        if polls:
            for v in db.execute(select(PollVote).where(PollVote.poll_id.in_([p.id for p in polls.values()])).order_by(PollVote.id)).scalars():
                votes[v.poll_id].append(v)

    checklists: dict[int, Checklist] = {}
    cl_ids = [m.id for m in messages if m.kind == "checklist"]
    if cl_ids:
        for c in db.execute(select(Checklist).where(Checklist.message_id.in_(cl_ids))).scalars():
            checklists[c.message_id] = c

    reply_ids = {m.reply_to_id for m in messages if m.reply_to_id}
    replies: dict[int, Message] = {}
    if reply_ids:
        for r in db.execute(
            select(Message).options(selectinload(Message.sender), selectinload(Message.file)).where(Message.id.in_(reply_ids))
        ).scalars():
            replies[r.id] = r
    # Ответы «лично» ссылаются на сообщения из других чатов: показываем их только участникам тех чатов.
    local_ids = {m.chat_id for m in messages}
    foreign = {r.chat_id for r in replies.values() if r.chat_id not in local_ids}
    foreign_titles: dict[str, str] = {}
    if foreign:
        mine = set(db.scalars(select(ChatMember.chat_id).where(ChatMember.user_id == viewer.id, ChatMember.chat_id.in_(foreign))))
        for c in db.execute(select(Chat).where(Chat.id.in_(mine))).scalars():
            foreign_titles[c.id] = c.title or "Личный чат"

    # Сколько ответов у каждого сообщения — для «обсуждений» (тредов).
    reply_counts: dict[int, int] = dict(
        db.execute(
            select(Message.reply_to_id, func.count(Message.id))
            .where(Message.reply_to_id.in_(ids), Message.deleted_at.is_(None), Message.scheduled_at.is_(None), alive_filter())
            .group_by(Message.reply_to_id)
        ).all()
    )

    from .routers.commitments import briefs_for  # «Договорённости»: плашка под сообщением

    pacts = briefs_for(db, [m.id for m in messages if m.kind == "text" and not m.deleted_at and not m.scheduled_at], viewer)

    # One index per batch instead of scanning every member for each message.
    read_by = {cm.user_id: cm.last_read_id for cm in members}
    marks = sorted(read_by.values())
    out = []
    for m in messages:
        deleted = m.deleted_at is not None
        readers = 0
        if m.sender_id:
            readers = len(marks) - bisect_left(marks, m.id)
            if read_by.get(m.sender_id, 0) >= m.id:
                readers -= 1
        reply = None
        if m.reply_to_id:
            r = replies.get(m.reply_to_id)
            reply = {
                "id": m.reply_to_id,
                "sender_name": (r.sender.display_name if r and r.sender else "Сообщение"),
                "text": preview_text(r) if r else "Сообщение удалено",
                "quote": decrypt_text(m.quote_enc) if m.quote_enc and not deleted else None,
            }
            if r is not None and r.chat_id != m.chat_id:
                if r.chat_id in foreign_titles:
                    reply.update(chat_id=r.chat_id, chat_title=foreign_titles[r.chat_id])
                else:
                    reply.update(text="Сообщение из чата, где вас нет", quote=None, sender_name="Сообщение")
        out.append(
            {
                "id": m.id,
                "chat_id": m.chat_id,
                "kind": m.kind,
                "sender": (
                    {"id": m.sender.id, "display_name": m.sender.display_name, "avatar": user_avatar(m.sender), "username": m.sender.username}
                    if m.sender
                    else None
                ),
                "text": None if deleted else decrypt_text(m.text_enc),
                "file": None if deleted else file_dict(m.file, viewer.id),
                "reply_to": reply,
                "sticker": None if deleted else m.sticker,
                "contact": contacts.get(m.id),
                "bot_name": m.bot_name,
                "forwarded_from": m.forwarded_from,
                "is_confidential": m.is_confidential,
                "urgent": bool(m.urgent),
                "silent": bool(m.silent),
                "mention_all": bool(m.mention_all),
                "reply_count": reply_counts.get(m.id, 0),
                "ref": {"chat_id": m.ref_chat_id, "message_id": m.ref_message_id} if m.ref_message_id else None,
                "created_at": iso(m.created_at),
                "updated_at": iso(m.updated_at),
                "edited_at": iso(m.edited_at),
                "deleted": deleted,
                "expires_at": iso(m.expires_at),
                "reactions": [] if deleted else list(reactions.get(m.id, {}).values()),
                "read_count": readers,
                "request": None if deleted or not m.request_kind else request_dict(m, decisions.get(m.id, []), members, names, viewer),
                "poll": poll_dict(polls[m.id], votes.get(polls[m.id].id, []), names, viewer, m) if m.id in polls and not deleted else None,
                "checklist": checklist_dict(checklists[m.id], names, viewer, m) if m.id in checklists and not deleted else None,
                "commitment": pacts.get(m.id),
                "scheduled_at": iso(m.scheduled_at),
                "topic_id": m.topic_id,
                "link_preview": None if deleted else linkpreview.preview_dict(m, viewer.id),
            }
        )
    return out


def checklist_items(c: Checklist) -> list[dict]:
    try:
        items = json.loads(decrypt_text(c.items_enc) or "[]")
    except ValueError:
        items = []
    return items if isinstance(items, list) else []


def checklist_dict(c: Checklist, names: dict, viewer: User, m: Message) -> dict:
    author = viewer.id == m.sender_id

    def person(uid):
        u = names.get(uid)
        return {"id": u.id, "display_name": u.display_name, "avatar": user_avatar(u)} if u else None

    items = [
        {"id": it.get("id"), "text": it.get("text", ""), "done": bool(it.get("by")), "by": person(it.get("by")) if it.get("by") else None, "at": it.get("at"), "added_by": person(it.get("added_by")) if it.get("added_by") else None}
        for it in checklist_items(c)
    ]
    return {
        "items": items,
        "done": sum(1 for i in items if i["done"]),
        "total": len(items),
        "others_mark": c.others_mark,
        "others_add": c.others_add,
        "can_mark": author or c.others_mark,
        "can_add": (author or c.others_add) and len(items) < 50,
        "completed_at": iso(c.completed_at),
    }


def poll_dict(p: Poll, votes: list[PollVote], names: dict, viewer: User, m: Message) -> dict:
    try:
        options = json.loads(decrypt_text(p.options_enc) or "[]")
    except ValueError:
        options = []
    counts = [0] * len(options)
    voters: list[list[dict]] = [[] for _ in options]
    people = set()
    mine = []
    for v in votes:
        if 0 <= v.option < len(options):
            counts[v.option] += 1
            people.add(v.user_id)
            if v.user_id == viewer.id:
                mine.append(v.option)
            if not p.anonymous and v.user_id in names:
                u = names[v.user_id]
                voters[v.option].append({"id": u.id, "display_name": u.display_name, "avatar": user_avatar(u)})
    closed = p.closed or (p.closes_at is not None and p.closes_at <= utcnow())
    return {
        "closes_at": iso(p.closes_at),
        "options": [{"text": t, "count": c, "voters": voters[i]} for i, (t, c) in enumerate(zip(options, counts))],
        "total_voters": len(people),
        "my_votes": mine,
        "multiple": p.multiple,
        "anonymous": p.anonymous,
        "closed": closed,
        "can_close": viewer.id == m.sender_id and not closed,
    }


def request_dict(m: Message, decisions: list[MessageDecision], members: list[ChatMember], names: dict, viewer: User) -> dict:
    """Состояние «визы»: кто должен отметиться, кто уже отметился, итоговый статус."""
    if m.request_kind == "task":
        required = [m.request_assignee_id] if m.request_assignee_id else []
    else:
        required = [cm.user_id for cm in members if cm.user_id != m.sender_id]
    by_user = {d.user_id: d for d in decisions}
    items = []
    for d in decisions:
        u = names.get(d.user_id)
        items.append(
            {
                "user_id": d.user_id,
                "display_name": u.display_name if u else "Бывший участник",
                "avatar": user_avatar(u),
                "decision": d.decision,
                "comment": d.comment,
                "decided_at": iso(d.decided_at),
            }
        )
    waiting = [
        {"user_id": uid, "display_name": names[uid].display_name, "avatar": user_avatar(names[uid])}
        for uid in required
        if uid not in by_user and uid in names
    ]
    rejected = any(d.decision == "rejected" for d in decisions)
    done = not waiting
    if m.request_kind == "approve":
        status = "rejected" if rejected else ("approved" if done else "pending")
    else:
        status = "done" if done and required else "pending"
    overdue = bool(status == "pending" and m.request_deadline and m.request_deadline < utcnow())
    mine = by_user.get(viewer.id)
    return {
        "kind": m.request_kind,
        "deadline": iso(m.request_deadline),
        "status": status,
        "overdue": overdue,
        "required": len(required),
        "decisions": items,
        "waiting": waiting,
        "my_decision": mine.decision if mine else None,
        "assignee": (
            {"id": m.request_assignee_id, "display_name": names[m.request_assignee_id].display_name, "avatar": user_avatar(names[m.request_assignee_id])}
            if m.request_kind == "task" and m.request_assignee_id in names
            else None
        ),
        "can_decide": viewer.id in required and mine is None and status == "pending",
    }


def load_messages_query():
    return select(Message).options(selectinload(Message.sender), selectinload(Message.file))


def add_system_message(db: Session, chat: Chat, text: str) -> Message:
    now = utcnow()
    msg = Message(chat_id=chat.id, sender_id=None, kind="system", text_enc=encrypt_text(text), created_at=now, updated_at=now)
    chat.last_activity_at = now
    db.add(msg)
    return msg


# ---------- чаты ----------

def chat_members(db: Session, chat_ids: list[str]) -> dict[str, list[ChatMember]]:
    result: dict[str, list[ChatMember]] = defaultdict(list)
    if not chat_ids:
        return result
    rows = db.execute(
        select(ChatMember).options(selectinload(ChatMember.user)).where(ChatMember.chat_id.in_(chat_ids))
    ).scalars()
    for cm in rows:
        result[cm.chat_id].append(cm)
    return result


def summarize_chats(
    db: Session, user: User, chat_ids: list[str] | None = None, *,
    members: dict[str, list[ChatMember]] | None = None,
) -> list[dict]:
    now = utcnow()
    # Берём одну строку по индексу (chat_id, id) вместо группировки всей истории.
    latest = (
        select(Message.id).where(Message.chat_id == Chat.id, alive_filter(now))
        .order_by(Message.id.desc()).limit(1).correlate(Chat).scalar_subquery()
    )
    q = (
        select(Chat, ChatMember, Message)
        .join(ChatMember, ChatMember.chat_id == Chat.id)
        .outerjoin(Message, Message.id == latest)
        .options(joinedload(Message.sender).load_only(User.display_name, User.username, User.avatar_v),
                 joinedload(Message.file).load_only(StoredFile.name, StoredFile.mime))
        .where(ChatMember.user_id == user.id)
    )
    if chat_ids is not None:
        q = q.where(Chat.id.in_(chat_ids))
    rows = db.execute(q).all()
    if not rows:
        return []
    # Карточке чата нужны полные профили. В списке групп достаточно
    # статуса, имени и отметки о прочтении, без чужих черновиков и профилей.
    group_rows = defaultdict(list)
    if members is None:
        direct = [c.id for c, _, _ in rows if c.type in ONE_TO_ONE]
        members = chat_members(db, direct)
        groups = [c.id for c, _, _ in rows if c.type not in ONE_TO_ONE]
        if groups:
            for row in db.execute(
                select(ChatMember.chat_id, ChatMember.user_id, ChatMember.last_read_id,
                       ChatMember.typing_until, User.display_name, User.show_last_seen, User.last_seen_at)
                .join(User, User.id == ChatMember.user_id).where(ChatMember.chat_id.in_(groups))
            ):
                group_rows[row.chat_id].append(row)

    unread_filter = (
        Message.id > ChatMember.last_read_id,
        or_(Message.sender_id.is_(None), Message.sender_id != user.id),
        Message.kind != "system",
        Message.deleted_at.is_(None),
        alive_filter(now),
    )
    unread_ids = [chat.id for chat, me, last in rows if last and last.id > me.last_read_id]
    unread = dict(
        db.execute(
            select(Message.chat_id, func.count(Message.id))
            .join(ChatMember, and_(ChatMember.chat_id == Message.chat_id, ChatMember.user_id == user.id))
            .where(Message.chat_id.in_(unread_ids), *unread_filter)
            .group_by(Message.chat_id)
        ).all()
    ) if unread_ids else {}

    # @упоминания среди непрочитанного (тексты зашифрованы — проверяем после расшифровки).
    mention_re = re.compile(rf"(?<![\w@])@{re.escape(user.username)}(?![\w.])", re.IGNORECASE)
    mentions: dict[str, int] = defaultdict(int)
    if unread:
        candidates = (
            select(Message.chat_id, Message.text_enc, Message.mention_all)
            .join(ChatMember, and_(ChatMember.chat_id == Message.chat_id, ChatMember.user_id == user.id))
            .where(Message.chat_id.in_(list(unread)), *unread_filter, Message.text_enc.is_not(None))
        )
        # Для короткой очереди порядок не важен. Без глобальной сортировки
        # БД читает диапазоны по (chat_id, id), не перебирая старую историю.
        if sum(unread.values()) > 400:
            candidates = candidates.order_by(Message.id.desc())
        for chat_id, enc, mention_all in db.execute(candidates.limit(400)):
            if mention_all or mention_re.search(decrypt_text(enc) or ""):
                mentions[chat_id] += 1

    result = []
    for chat, me, last in rows:
        mems = group_rows.get(chat.id) or members.get(chat.id, [])
        peer = None
        if chat.type in ONE_TO_ONE:
            others = [cm.user for cm in mems if cm.user_id != user.id]
            peer = others[0] if others else user  # «Избранное» — чат с самим собой
        typing = []
        online_count = 0
        online_since = now - timedelta(seconds=settings.online_window_seconds)
        for cm in mems:
            profile = cm.user if isinstance(cm, ChatMember) else cm
            if profile.show_last_seen and profile.last_seen_at and profile.last_seen_at > online_since:
                online_count += 1
            if cm.user_id != user.id and cm.typing_until and cm.typing_until > now:
                typing.append(profile.display_name)
        last_dict = None
        if last is not None:
            others_read = [cm.last_read_id for cm in mems if cm.user_id != last.sender_id]
            last_dict = {
                "id": last.id,
                "text": preview_text(last),
                "kind": last.kind,
                "sender_id": last.sender_id,
                "sender_avatar": user_avatar(last.sender),
                "sender_username": last.sender.username if last.sender else None,
                "sender_name": last.sender.display_name if last.sender else None,
                "created_at": iso(last.created_at),
                "is_read": bool(others_read) and max(others_read) >= last.id,
            }
        is_saved = chat.type in ONE_TO_ONE and peer is not None and peer.id == user.id
        result.append(
            {
                "id": chat.id,
                "type": chat.type,
                "is_saved": is_saved,
                "title": ("Избранное" if is_saved else peer.display_name) if chat.type in ONE_TO_ONE else chat.title,
                "description": chat.description,
                "avatar": (user_avatar(peer) if peer and not is_saved else None) if chat.type in ONE_TO_ONE else chat_avatar(chat),
                "peer": public_user(peer) if peer and not is_saved else None,
                "members_count": len(mems),
                "online_count": online_count,
                "last_message": last_dict,
                "unread_count": int(unread.get(chat.id, 0)),
                "mentions": mentions.get(chat.id, 0),
                "last_read_id": me.last_read_id,
                "is_pinned": me.is_pinned,
                "is_muted": is_muted(me),
                "muted_until": iso(me.muted_until) if is_muted(me) else None,
                "is_archived": me.is_archived,
                "my_role": me.role,
                "draft": decrypt_text(me.draft_enc) if me.draft_enc else None,
                "draft_at": iso(me.draft_at),
                "ttl_seconds": chat.ttl_seconds,
                "only_admins_post": chat.only_admins_post,
                "slow_mode_seconds": chat.slow_mode_seconds or 0,
                "can_post": chat.type in ONE_TO_ONE or (not chat.only_admins_post and chat.type != "channel") or me.role in ("owner", "admin"),
                "auto_join": bool(chat.auto_join),
                "topics_enabled": bool(chat.topics_enabled) and chat.type == "group",
                "secret": (
                    {"initiator_id": chat.created_by, "init_key": chat.e2e_init_key, "peer_key": chat.e2e_peer_key}
                    if chat.type == "secret"
                    else None
                ),
                "typing": typing,
                "pinned_message_id": chat.pinned_message_id,
                "last_activity_at": iso(chat.last_activity_at),
                "created_at": iso(chat.created_at),
            }
        )
    result.sort(key=lambda c: (not c["is_pinned"], -(datetime.fromisoformat(c["last_activity_at"]).timestamp())))
    return result


def chat_details(db: Session, chat: Chat, viewer: User) -> dict:
    by_chat = chat_members(db, [chat.id])
    summary = summarize_chats(db, viewer, [chat.id], members=by_chat)[0]
    members = by_chat.get(chat.id, [])
    role_order = {"owner": 0, "admin": 1, "member": 2}
    summary["members"] = sorted(
        (
            {**public_user(cm.user), "chat_role": cm.role, "last_read_id": cm.last_read_id}
            for cm in members
        ),
        key=lambda u: (role_order.get(u["chat_role"], 3), not u["online"], u["display_name"].lower()),
    )
    pinned = None
    if chat.pinned_message_id:
        msg = db.execute(load_messages_query().where(Message.id == chat.pinned_message_id, Message.chat_id == chat.id, alive_filter())).scalar_one_or_none()
        if msg and not msg.deleted_at:
            pinned = {"id": msg.id, "text": preview_text(msg), "sender_name": msg.sender.display_name if msg.sender else None}
    summary["pinned"] = pinned
    # Когда этому участнику снова можно писать в медленном режиме.
    slow_until = None
    if chat.type == "group" and (chat.slow_mode_seconds or 0) and summary["my_role"] not in ("owner", "admin"):
        last_at = db.scalar(
            select(func.max(Message.created_at)).where(
                Message.chat_id == chat.id, Message.sender_id == viewer.id, Message.scheduled_at.is_(None), Message.kind != "system"
            )
        )
        if last_at is not None:
            if last_at.tzinfo is None:
                last_at = last_at.replace(tzinfo=timezone.utc)
            until = last_at + timedelta(seconds=chat.slow_mode_seconds)
            slow_until = iso(until) if until > utcnow() else None
    summary["slow_until"] = slow_until
    # Медиа и файлы чата — для вкладки «Файлы» в профиле чата.
    files = db.execute(
        load_messages_query()
        .where(Message.chat_id == chat.id, Message.file_id.is_not(None), Message.deleted_at.is_(None), Message.is_confidential.is_(False), alive_filter())
        .order_by(Message.id.desc())
        .limit(60)
    ).scalars()
    summary["files"] = [{**file_dict(m.file, viewer.id), "message_id": m.id, "created_at": iso(m.created_at)} for m in files if m.file]
    return summary
