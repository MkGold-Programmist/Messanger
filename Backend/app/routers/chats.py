from __future__ import annotations

from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from ..database import get_db
from ..fastjson import fast_json
from ..deps import audit, get_current_user, get_membership
from ..models import ONE_TO_ONE, Chat, ChatMember, Message, User, utcnow
from ..schemas import ChatPrefs, ChatUpdate, DirectChatIn, GroupChatIn, DraftIn, MemberRoleIn, MembersIn, PinIn, ReadAllIn, ReadIn, SecretAcceptIn, SecretChatIn
from ..security import decrypt_text, encrypt_text
from ..services import add_system_message, chat_details, purge_expired, release_scheduled, set_image, summarize_chats

router = APIRouter(prefix="/api/chats", tags=["chats"])


def _ttl_label(seconds: int) -> str:
    if seconds <= 0:
        return "выключил(а) автоудаление сообщений"
    units = [(86400, "дн."), (3600, "ч."), (60, "мин."), (1, "сек.")]
    for size, label in units:
        if seconds % size == 0:
            return f"включил(а) автоудаление: {seconds // size} {label}"
    return f"включил(а) автоудаление: {seconds} сек."


def _require_chat_admin(chat: Chat, member: ChatMember) -> None:
    if chat.type not in ONE_TO_ONE and member.role not in ("owner", "admin"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Только администраторы группы могут это сделать")


def _active_users(db: Session, ids: list[str]) -> list[User]:
    if not ids:
        return []
    return list(db.execute(select(User).where(User.id.in_(set(ids)), User.is_active.is_(True))).scalars())


SLOW_MODE_OPTIONS = (0, 10, 30, 60, 300, 900, 3600)


def _slow_label(seconds: int) -> str:
    return {10: "10 секунд", 30: "30 секунд", 60: "минуту", 300: "5 минут", 900: "15 минут", 3600: "час"}.get(seconds, f"{seconds} с")


@router.get("")
def list_chats(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    purge_expired(db)
    release_scheduled(db)
    return fast_json(summarize_chats(db, user))


@router.post("/read-all")
def read_all(data: ReadAllIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """«Прочитать все»: во всех чатах (или в чатах папки) счётчики обнуляются."""
    q = select(ChatMember).where(ChatMember.user_id == user.id)
    if data.chat_ids is not None:
        q = q.where(ChatMember.chat_id.in_(data.chat_ids))
    members = list(db.execute(q).scalars())
    if not members:
        return {"updated": 0}
    last = dict(
        db.execute(
            select(Message.chat_id, func.max(Message.id))
            .where(Message.chat_id.in_([m.chat_id for m in members]), Message.scheduled_at.is_(None))
            .group_by(Message.chat_id)
        ).all()
    )
    updated = 0
    for m in members:
        top = last.get(m.chat_id) or 0
        if top > m.last_read_id:
            m.last_read_id = top
            updated += 1
    db.commit()
    return {"updated": updated}


@router.post("/direct", status_code=201)
def open_direct(data: DirectChatIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    peer = db.get(User, data.user_id)
    if peer is None or not peer.is_active:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Пользователь не найден")
    a, b = sorted([user.id, peer.id])
    key = f"{a}:{b}"
    chat = db.execute(select(Chat).where(Chat.direct_key == key)).scalar_one_or_none()
    if chat is None:
        chat = Chat(type="direct", direct_key=key, created_by=user.id)
        db.add(chat)
        db.flush()
        db.add(ChatMember(chat_id=chat.id, user_id=user.id, role="member"))
        if peer.id != user.id:
            db.add(ChatMember(chat_id=chat.id, user_id=peer.id, role="member"))
        db.commit()
    return chat_details(db, chat, user)


@router.post("/secret", status_code=201)
def create_secret(data: SecretChatIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Секретный чат: сообщения шифруются на устройствах, сервер хранит только шифротекст."""
    peer = db.get(User, data.user_id)
    if peer is None or not peer.is_active or peer.id == user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Пользователь не найден")
    chat = Chat(type="secret", created_by=user.id, e2e_init_key=data.public_key)
    db.add(chat)
    db.flush()
    db.add(ChatMember(chat_id=chat.id, user_id=user.id, role="owner"))
    db.add(ChatMember(chat_id=chat.id, user_id=peer.id, role="member"))
    add_system_message(db, chat, f"{user.display_name} создал(а) секретный чат. Сообщения видны только на ваших двух устройствах.")
    audit(db, request, user, "chat.secret_created", peer.username)
    db.commit()
    return chat_details(db, chat, user)


@router.post("/{chat_id}/secret/accept")
def accept_secret(chat_id: str, data: SecretAcceptIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Собеседник подключает ключ своего устройства. Повторно сменить ключ нельзя."""
    chat, _ = get_membership(db, chat_id, user)
    if chat.type != "secret":
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Это не секретный чат")
    if chat.created_by == user.id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Ключ создателя уже задан")
    if chat.e2e_peer_key and chat.e2e_peer_key != data.public_key:
        raise HTTPException(status.HTTP_409_CONFLICT, "Секретный чат уже открыт на другом вашем устройстве")
    if not chat.e2e_peer_key:
        chat.e2e_peer_key = data.public_key
        add_system_message(db, chat, f"{user.display_name} подключился(ась). Ключи согласованы — можно переписываться.")
        db.commit()
    return chat_details(db, chat, user)


@router.post("/group", status_code=201)
def create_group(data: GroupChatIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if data.auto_join and user.role not in ("owner", "admin"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Общекорпоративные чаты создают администраторы компании")
    is_channel = data.kind == "channel"
    chat = Chat(
        type=data.kind,
        title=data.title.strip(),
        description=(data.description or "").strip() or None,
        created_by=user.id,
        only_admins_post=is_channel,
        auto_join=data.auto_join,
    )
    set_image(chat, "avatar", "avatar_v", data.avatar if not (data.avatar or "").startswith("/api/") else None)
    db.add(chat)
    db.flush()
    db.add(ChatMember(chat_id=chat.id, user_id=user.id, role="owner"))
    ids = [i for i in data.member_ids if i != user.id]
    if data.auto_join:
        ids = [u for (u,) in db.execute(select(User.id).where(User.is_active.is_(True), User.id != user.id)).all()]
    for member in _active_users(db, ids):
        db.add(ChatMember(chat_id=chat.id, user_id=member.id, role="member"))
    add_system_message(db, chat, f"{user.display_name} создал(а) {'канал' if is_channel else 'группу'} «{chat.title}»")
    audit(db, request, user, "chat.group_created", chat.title)
    db.commit()
    return chat_details(db, chat, user)


@router.get("/{chat_id}")
def get_chat(chat_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    chat, _ = get_membership(db, chat_id, user)
    return chat_details(db, chat, user)


@router.patch("/{chat_id}")
def update_chat(chat_id: str, data: ChatUpdate, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    chat, member = get_membership(db, chat_id, user)
    changes = data.model_dump(exclude_unset=True)
    group_only = {"title", "description", "avatar", "only_admins_post", "auto_join", "slow_mode_seconds", "topics_enabled"}
    if chat.type in ONE_TO_ONE and group_only & changes.keys():
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Эти настройки доступны только для групп")
    _require_chat_admin(chat, member)

    if "title" in changes and changes["title"] and changes["title"].strip() != chat.title:
        chat.title = changes["title"].strip()
        add_system_message(db, chat, f"{user.display_name} переименовал(а) {'канал' if chat.type == 'channel' else 'группу'} в «{chat.title}»")
    if "description" in changes:
        chat.description = (changes["description"] or "").strip() or None
    if "avatar" in changes and not (changes["avatar"] or "").startswith("/api/media/"):
        set_image(chat, "avatar", "avatar_v", changes["avatar"])
    if "only_admins_post" in changes and changes["only_admins_post"] is not None and chat.type == "group":
        chat.only_admins_post = changes["only_admins_post"]
    if "auto_join" in changes and changes["auto_join"] is not None:
        if user.role not in ("owner", "admin"):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Это может сделать только администратор компании")
        chat.auto_join = changes["auto_join"]
        if chat.auto_join:
            existing = {cm.user_id for cm in chat.members}
            for u in db.execute(select(User).where(User.is_active.is_(True))).scalars():
                if u.id not in existing:
                    db.add(ChatMember(chat_id=chat.id, user_id=u.id, role="member"))
    if changes.get("topics_enabled") is not None and chat.type == "group" and bool(chat.topics_enabled) != changes["topics_enabled"]:
        chat.topics_enabled = changes["topics_enabled"]
        add_system_message(db, chat, f"{user.display_name} {'включил(а)' if chat.topics_enabled else 'выключил(а)'} темы в группе")
    if "slow_mode_seconds" in changes and changes["slow_mode_seconds"] is not None and chat.type == "group":
        seconds = changes["slow_mode_seconds"]
        if seconds not in SLOW_MODE_OPTIONS:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Недопустимый интервал медленного режима")
        if seconds != (chat.slow_mode_seconds or 0):
            chat.slow_mode_seconds = seconds
            label = f"включил(а) медленный режим: одно сообщение в {_slow_label(seconds)}" if seconds else "выключил(а) медленный режим"
            add_system_message(db, chat, f"{user.display_name} {label}")
    if "ttl_seconds" in changes and changes["ttl_seconds"] is not None and changes["ttl_seconds"] != chat.ttl_seconds:
        chat.ttl_seconds = changes["ttl_seconds"]
        add_system_message(db, chat, f"{user.display_name} {_ttl_label(chat.ttl_seconds)}")
    db.commit()
    return chat_details(db, chat, user)


@router.delete("/{chat_id}", status_code=204)
def delete_chat(chat_id: str, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Удалить чат для всех. Группу — только владелец, личный — любой из участников."""
    chat, member = get_membership(db, chat_id, user)
    if chat.type not in ONE_TO_ONE and member.role != "owner":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Удалить группу может только её владелец")
    if chat.direct_key == f"{user.id}:{user.id}":
        # «Избранное» не удаляем — только очищаем.
        db.execute(delete(Message).where(Message.chat_id == chat.id))
    else:
        audit(db, request, user, "chat.deleted", chat.title or chat.id)
        db.delete(chat)
    db.commit()


@router.patch("/{chat_id}/prefs")
def update_prefs(chat_id: str, data: ChatPrefs, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    _, member = get_membership(db, chat_id, user)
    changes = data.model_dump(exclude_unset=True)
    mute_for = changes.pop("mute_for", None)
    for key, value in changes.items():
        if value is not None:
            setattr(member, key, value)
    if "is_muted" in changes and changes["is_muted"] is not None:
        member.muted_until = None
    if mute_for is not None:
        member.is_muted = mute_for != 0
        member.muted_until = utcnow() + timedelta(seconds=mute_for) if mute_for > 0 else None
    db.commit()
    return summarize_chats(db, user, [chat_id])[0]


@router.post("/{chat_id}/members")
def add_members(chat_id: str, data: MembersIn, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    chat, member = get_membership(db, chat_id, user)
    if chat.type in ONE_TO_ONE:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Добавлять участников можно только в группу")
    _require_chat_admin(chat, member)
    existing = {cm.user_id for cm in chat.members}
    added = []
    for u in _active_users(db, data.user_ids):
        if u.id not in existing:
            db.add(ChatMember(chat_id=chat.id, user_id=u.id, role="member", last_read_id=0))
            added.append(u.display_name)
    if added:
        add_system_message(db, chat, f"{user.display_name} добавил(а): {', '.join(added)}")
        audit(db, request, user, "chat.members_added", f"{chat.title}: {', '.join(added)}")
    db.commit()
    return chat_details(db, chat, user)


@router.delete("/{chat_id}/members/{user_id}")
def remove_member(chat_id: str, user_id: str, request: Request, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    chat, member = get_membership(db, chat_id, user)
    if chat.type in ONE_TO_ONE:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Это доступно только в группах")
    target = db.execute(select(ChatMember).where(ChatMember.chat_id == chat.id, ChatMember.user_id == user_id)).scalar_one_or_none()
    if target is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Участник не найден")
    leaving = user_id == user.id
    if not leaving:
        _require_chat_admin(chat, member)
        if target.role == "owner" or (target.role == "admin" and member.role != "owner"):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Недостаточно прав, чтобы исключить этого участника")
    target_user = db.get(User, user_id)
    name = target_user.display_name if target_user else "Участник"

    if leaving and target.role == "owner":
        # Передаём владение самому «старшему» участнику, иначе группа удаляется.
        heirs = sorted((cm for cm in chat.members if cm.user_id != user.id), key=lambda cm: (cm.role != "admin", cm.joined_at))
        if heirs:
            heirs[0].role = "owner"
        else:
            db.delete(chat)
            db.commit()
            return {"ok": True}

    db.delete(target)
    add_system_message(db, chat, f"{name} покинул(а) группу" if leaving else f"{user.display_name} исключил(а) {name}")
    if not leaving:
        audit(db, request, user, "chat.member_removed", f"{chat.title}: {name}")
    db.commit()
    return {"ok": True}


@router.patch("/{chat_id}/members/{user_id}")
def set_member_role(chat_id: str, user_id: str, data: MemberRoleIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    chat, member = get_membership(db, chat_id, user)
    if chat.type in ONE_TO_ONE or member.role != "owner":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Назначать администраторов может только владелец группы")
    target = db.execute(select(ChatMember).where(ChatMember.chat_id == chat.id, ChatMember.user_id == user_id)).scalar_one_or_none()
    if target is None or target.role == "owner":
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Нельзя изменить роль этого участника")
    target.role = data.role
    db.commit()
    return chat_details(db, chat, user)


@router.post("/{chat_id}/read")
def mark_read(chat_id: str, data: ReadIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    _, member = get_membership(db, chat_id, user)
    if data.message_id > member.last_read_id:
        member.last_read_id = data.message_id
        db.commit()
    return {"last_read_id": member.last_read_id}


@router.post("/{chat_id}/unread")
def mark_unread(chat_id: str, data: ReadIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """«Отметить непрочитанным»: чат снова покажет счётчик, начиная с выбранного сообщения."""
    _, member = get_membership(db, chat_id, user)
    member.last_read_id = max(0, min(member.last_read_id, data.message_id - 1))
    db.commit()
    return {"last_read_id": member.last_read_id}


@router.put("/{chat_id}/draft")
def save_draft(chat_id: str, data: DraftIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Черновик хранится на сервере (зашифрованным) и появляется на всех устройствах."""
    chat, member = get_membership(db, chat_id, user)
    text = (data.text or "").strip()
    if chat.type == "secret":
        text = ""  # открытый текст секретного чата не покидает устройство
    if text:
        # Запоздалое сохранение черновика (запрос ушёл до отправки, а дошёл после) не должно
        # вернуть в поле ввода только что отправленный текст.
        last = db.execute(
            select(Message)
            .where(Message.chat_id == chat.id, Message.sender_id == user.id, Message.deleted_at.is_(None), Message.created_at > utcnow() - timedelta(minutes=2))
            .order_by(Message.id.desc())
            .limit(1)
        ).scalar_one_or_none()
        if last is not None and (decrypt_text(last.text_enc) or "").strip() == text:
            text = ""
    new = encrypt_text(text) if text else None
    if (decrypt_text(member.draft_enc) if member.draft_enc else "") != text:
        member.draft_enc = new
        member.draft_at = utcnow() if text else None
        db.commit()
    return {"ok": True}


@router.post("/{chat_id}/typing")
def typing(chat_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    _, member = get_membership(db, chat_id, user)
    member.typing_until = utcnow() + timedelta(seconds=6)
    db.commit()
    return {"ok": True}


@router.post("/{chat_id}/pin")
def pin_message(chat_id: str, data: PinIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    chat, member = get_membership(db, chat_id, user)
    _require_chat_admin(chat, member)
    if data.message_id is not None:
        msg = db.get(Message, data.message_id)
        if msg is None or msg.chat_id != chat.id or msg.deleted_at:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Сообщение не найдено")
        add_system_message(db, chat, f"{user.display_name} закрепил(а) сообщение")
    chat.pinned_message_id = data.message_id
    db.commit()
    return chat_details(db, chat, user)
