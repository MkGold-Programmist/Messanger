"""Кому и что отправить push-уведомлением."""
from __future__ import annotations

import re

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from .i18n import tr, render
from . import webpush
from .models import ONE_TO_ONE, Chat, ChatMember, Message, PushSubscription, User, Workspace
from .security import decrypt_text, sign_reply_token
from .services import user_avatar, SPOILER_RE, availability, is_muted, preview_text, quiet_now

MENTION_RE = re.compile(r"@([a-zA-Z0-9_.]{3,32})")
Job = tuple[webpush.Target, dict]


def _targets(db: Session, user_ids: list[str]) -> dict[str, list[webpush.Target]]:
    out: dict[str, list[webpush.Target]] = {}
    if not user_ids:
        return out
    for sub in db.execute(select(PushSubscription).where(PushSubscription.user_id.in_(user_ids))).scalars():
        out.setdefault(sub.user_id, []).append(webpush.Target(sub.endpoint, sub.p256dh, sub.auth))
    return out


def message_jobs(db: Session, msg: Message) -> list[Job]:
    """Уведомления о новом сообщении всем участникам, кроме автора.

    Выключенные уведомления чата (mute) соблюдаются, но @упоминание и
    адресованная вам виза/поручение приходят всё равно.
    """
    if webpush.vapid_private_key() is None or msg.kind == "system":
        return []
    if msg.silent and not msg.ref_message_id:
        return []  # «Отправить без звука» — сообщение придёт, но не будет тревожить
    chat = db.get(Chat, msg.chat_id)
    sender = db.get(User, msg.sender_id) if msg.sender_id else None
    if chat is None:
        return []
    members = list(db.execute(select(ChatMember).where(ChatMember.chat_id == chat.id)).scalars())
    text = decrypt_text(msg.text_enc) or ""
    mentioned = set() if text.startswith("e2e:v1:") else {m.lower() for m in MENTION_RE.findall(text)}
    usernames = dict(db.execute(select(User.id, User.username).where(User.id.in_([m.user_id for m in members]))).all())

    # Напоминание в «Избранном» адресовано самому автору.
    if msg.ref_message_id and chat.direct_key == f"{msg.sender_id}:{msg.sender_id}":
        targets = _targets(db, [msg.sender_id])
        body = re.sub(r"\*\*|~~|```|`", "", text)[:180]
        language = sender.language if sender and sender.language else "ru"
        data = {"lang": language, "title": tr(language, "🔔 Напоминание"), "body": body, "tag": f"remind-{msg.id}", "url": f"/c/{msg.ref_chat_id}", "chat_id": chat.id, "message_id": msg.id}
        return [(t, data) for t in targets.get(msg.sender_id, [])]

    people = {u.id: u for u in db.execute(select(User).where(User.id.in_([m.user_id for m in members]))).scalars()}
    ws = db.get(Workspace, 1)
    quiet = quiet_now(ws)
    recipients = []
    for cm in members:
        if cm.user_id == msg.sender_id:
            continue
        person = people.get(cm.user_id)
        # Вне рабочего времени тревожим только срочным, упоминанием или адресованным запросом.
        if person and availability(person)["away"] and not msg.urgent and not (
            usernames.get(cm.user_id, "").lower() in mentioned or msg.request_assignee_id == cm.user_id or msg.mention_all
        ):
            continue
        personal = usernames.get(cm.user_id, "").lower() in mentioned or msg.request_assignee_id == cm.user_id
        # Тихие часы компании: ночью будим только срочным и личным обращением.
        if quiet and not msg.urgent and not personal:
            continue
        addressed = bool(msg.mention_all) or (usernames.get(cm.user_id, "").lower() in mentioned) or (
            msg.request_kind == "task" and msg.request_assignee_id == cm.user_id
        ) or (msg.request_kind in ("approve", "ack"))
        if is_muted(cm) and not addressed and not msg.urgent:
            continue
        recipients.append(cm.user_id)
    targets = _targets(db, recipients)
    if not targets:
        return []

    previews = ws is None or ws.push_previews is not False
    who = sender.display_name if sender else (msg.bot_name or "CompWork")
    handle = f"@{sender.username}" if sender else ""
    author = f"{who} · {handle}" if handle else who
    media_preview = preview_text(msg) if msg.kind in ("round", "location", "contact", "gif") and previews and not msg.is_confidential else None
    jobs: list[Job] = []
    for uid, subs in targets.items():
        language = people[uid].language or "ru"
        if text.startswith("e2e:v1:"):
            body = tr(language, "🔒 Новое секретное сообщение")
        elif msg.is_confidential:
            body = tr(language, "🔒 Конфиденциальное сообщение")
        elif not previews:
            body = tr(language, "Новое сообщение")
        elif msg.kind == "poll":
            body = tr(language, "📊 Опрос: {text}", text=text)
        elif msg.kind == "checklist":
            body = tr(language, "☑️ Чек-лист: {text}", text=text)
        elif msg.kind == "sticker":
            body = tr(language, "Стикер")
        elif msg.kind in ("round", "location", "contact", "gif"):
            body = tr(language, media_preview)
        elif msg.file_id and not text:
            body = tr(language, "🎤 Голосовое сообщение") if msg.file and msg.file.mime.startswith("audio/") else f"📎 {msg.file.name if msg.file else tr(language, 'Файл')}"
        else:
            body = SPOILER_RE.sub("▒▒▒", text)
        if msg.request_kind:
            label = {"approve": "Нужна ваша виза", "ack": "Ознакомьтесь", "task": "Вам поручение"}[msg.request_kind]
            body = f"{tr(language, label)}: {body}"
        if chat.type not in ONE_TO_ONE:
            body = f"{author}: {body}"
        body = re.sub(r"\*\*|~~|```|`", "", body)[:180]

        title = author if chat.type in ONE_TO_ONE else chat.title or tr(language, "Чат")
        if msg.urgent:
            title = tr(language, "⚡ Срочно · {title}", title=title)
        if usernames.get(uid, "").lower() in mentioned:
            title = tr(language, "{title} · упомянули вас", title=title)
        data = {"title": title, "body": body, "lang": language, "avatar": user_avatar(sender),
                "tag": chat.id, "url": f"/c/{chat.id}", "chat_id": chat.id, "message_id": msg.id}
        # Ответить можно прямо из уведомления (кроме секретных чатов и каналов).
        if chat.type not in ("secret", "channel"):
            data["reply"] = sign_reply_token(uid, chat.id, msg.id)
        jobs += [(t, data) for t in subs]
    return jobs


def decision_jobs(db: Session, msg: Message, actor: User, decision: str) -> list[Job]:
    """Автору визы/поручения — о решении."""
    if webpush.vapid_private_key() is None or not msg.sender_id or msg.sender_id == actor.id:
        return []
    labels = {"ack": "ознакомился(ась)", "approved": "согласовал(а) ✅", "rejected": "отклонил(а) ❌", "done": "выполнил(а) поручение ✅"}
    text = (decrypt_text(msg.text_enc) or "")[:80]
    recipient = db.get(User, msg.sender_id)
    language = recipient.language if recipient and recipient.language else "ru"
    data = {"lang": language, "title": f"{actor.display_name} {tr(language, labels.get(decision, decision))}", "body": text, "tag": f"visa-{msg.id}", "url": f"/c/{msg.chat_id}", "chat_id": msg.chat_id, "message_id": msg.id}
    return [(t, data) for t in _targets(db, [msg.sender_id]).get(msg.sender_id, [])]


def deliver(db_factory, jobs: list[Job]) -> None:
    """Отправка (вызывается после ответа клиенту). Мёртвые подписки удаляются."""
    if not jobs:
        return
    statuses = webpush.send_many(jobs)
    dead = [job[0].endpoint for job, status in zip(jobs, statuses) if status in (404, 410)]
    if dead:
        with db_factory() as db:
            db.execute(delete(PushSubscription).where(PushSubscription.endpoint.in_(dead)))
            db.commit()


def deliver_message(db_factory, message_id: int) -> None:
    """Расчёт получателей и отправка — целиком после ответа отправителю."""
    if webpush.vapid_private_key() is None:
        return
    with db_factory() as db:
        msg = db.get(Message, message_id)
        jobs = message_jobs(db, msg) if msg else []
    deliver(db_factory, jobs)


def deliver_decision(db_factory, message_id: int, actor_id: str, decision: str) -> None:
    if webpush.vapid_private_key() is None:
        return
    with db_factory() as db:
        msg, actor = db.get(Message, message_id), db.get(User, actor_id)
        jobs = decision_jobs(db, msg, actor, decision) if msg and actor else []
    deliver(db_factory, jobs)


def deliver_simple(db_factory, user_ids: list[str], data: dict) -> None:
    """Уведомление нескольким сотрудникам (задачи, встречи, сделки)."""
    if webpush.vapid_private_key() is None or not user_ids:
        return
    with db_factory() as db:
        targets = _targets(db, list(dict.fromkeys(user_ids)))
        if not targets:
            return
        languages = db.execute(select(User.id, User.language).where(User.id.in_(targets))).all()
    jobs = []
    for uid, preferred in languages:
        language = preferred or "ru"
        payload = {**data, "lang": language, "title": render(language, data["title"]), "body": render(language, data["body"])}
        jobs.extend((target, payload) for target in targets[uid])
    deliver(db_factory, jobs)
