from __future__ import annotations

import secrets
import uuid
from datetime import datetime, timezone

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    Index,
    TypeDecorator,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .database import Base


# Чаты «один на один»: обычный личный и секретный (со сквозным шифрованием).
ONE_TO_ONE = ("direct", "secret")


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def new_uuid() -> str:
    return str(uuid.uuid4())


def new_invite_code() -> str:
    return secrets.token_urlsafe(9).replace("-", "").replace("_", "")[:10].upper()


class TZDateTime(TypeDecorator):
    """DateTime, который всегда хранит и возвращает aware-UTC (SQLite теряет таймзону)."""

    impl = DateTime(timezone=True)
    cache_ok = True

    def process_bind_param(self, value, dialect):
        if isinstance(value, datetime):
            if value.tzinfo is None:
                value = value.replace(tzinfo=timezone.utc)
            value = value.astimezone(timezone.utc)
            if dialect.name == "sqlite":
                value = value.replace(tzinfo=None)
        return value

    def process_result_value(self, value, dialect):
        if isinstance(value, datetime):
            value = value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)
        return value


class Workspace(Base):
    """Компания. Один деплой = одна компания (данные никогда не смешиваются)."""

    __tablename__ = "workspace"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(120), default="Моя компания")
    invite_code: Mapped[str] = mapped_column(String(32), default=new_invite_code)
    registration_open: Mapped[bool] = mapped_column(Boolean, default=True)
    # «Защитный режим»: водяной знак с именем зрителя, размытие при потере фокуса, запрет копирования.
    secure_mode: Mapped[bool] = mapped_column(Boolean, default=True)
    allow_copy: Mapped[bool] = mapped_column(Boolean, default=False)
    allowed_email_domain: Mapped[str | None] = mapped_column(String(120), nullable=True)
    # Показывать текст сообщения в push-уведомлении (иначе — только «Новое сообщение»).
    push_previews: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=True)
    # Требовать двухэтапную проверку у всех сотрудников.
    require_2fa: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)
    # DLP: off — выключено, warn — предупреждать, block — запрещать без «конфиденциально».
    dlp_mode: Mapped[str | None] = mapped_column(String(8), nullable=True, default="warn")
    # ИИ-помощник (Claude) и поиск GIF во внешнем каталоге: данные уходят третьей стороне,
    # поэтому оба выключены по умолчанию и включаются только администратором.
    ai_enabled: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)
    ai_key_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    gif_search_enabled: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)
    gif_key_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Каталог GIF: klipy (по умолчанию) или giphy. Tenor закрыл API 30.06.2026.
    gif_provider: Mapped[str | None] = mapped_column(String(16), nullable=True, default="klipy")
    # Расшифровка голосовых средствами браузера (может обращаться к облаку производителя браузера).
    transcribe_enabled: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)
    # Тихие часы компании: ночью push приходят только «Срочно» и упоминаниям.
    quiet_enabled: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)
    quiet_start: Mapped[str | None] = mapped_column(String(5), nullable=True, default="22:00")
    quiet_end: Mapped[str | None] = mapped_column(String(5), nullable=True, default="08:00")
    quiet_weekends: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)
    quiet_tz: Mapped[str | None] = mapped_column(String(48), nullable=True, default="Europe/Moscow")
    # Предпросмотр ссылок: сервер сам открывает ссылку из сообщения (заголовок и картинка).
    link_previews: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=True)
    # Почта для восстановления пароля (SMTP). Пароль — зашифрован.
    smtp_host: Mapped[str | None] = mapped_column(String(120), nullable=True)
    smtp_port: Mapped[int | None] = mapped_column(Integer, nullable=True)
    smtp_user: Mapped[str | None] = mapped_column(String(160), nullable=True)
    smtp_password_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    smtp_from: Mapped[str | None] = mapped_column(String(160), nullable=True)
    app_url: Mapped[str | None] = mapped_column(String(200), nullable=True)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    username: Mapped[str] = mapped_column(String(32), unique=True, index=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    display_name: Mapped[str] = mapped_column(String(64))
    password_hash: Mapped[str] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(16), default="member")  # owner | admin | member
    position: Mapped[str | None] = mapped_column(String(80), nullable=True)
    department: Mapped[str | None] = mapped_column(String(80), nullable=True)
    bio: Mapped[str | None] = mapped_column(String(300), nullable=True)
    status_text: Mapped[str | None] = mapped_column(String(80), nullable=True)
    status_emoji: Mapped[str | None] = mapped_column(String(16), nullable=True)
    # Картинки лежат в базе как data:image/...;base64, но в JSON отдаются ссылкой /api/media/…
    # deferred — не тянуть сотни килобайт при каждом запросе списка пользователей.
    avatar: Mapped[str | None] = mapped_column(Text, nullable=True, deferred=True)
    avatar_v: Mapped[str | None] = mapped_column(String(16), nullable=True)  # "" — нет картинки
    language: Mapped[str | None] = mapped_column(String(2), nullable=True)
    theme: Mapped[str] = mapped_column(String(16), default="system")
    design: Mapped[str | None] = mapped_column(String(16), default="studio")
    message_font: Mapped[str | None] = mapped_column(String(16), default="system")
    message_size: Mapped[int | None] = mapped_column(Integer, default=15)
    accent: Mapped[str] = mapped_column(String(16), default="prism")
    wallpaper: Mapped[str] = mapped_column(String(32), default="silk")
    # Собственная картинка фона чата (data:image/jpeg;base64, сжата на клиенте).
    wallpaper_image: Mapped[str | None] = mapped_column(Text, nullable=True, deferred=True)
    wallpaper_v: Mapped[str | None] = mapped_column(String(16), nullable=True)
    show_last_seen: Mapped[bool] = mapped_column(Boolean, default=True)
    # Рабочее время: вне его push приходят только для срочного, упоминаний и адресованных вам виз.
    work_enabled: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)
    work_start: Mapped[str | None] = mapped_column(String(5), nullable=True)  # "09:00"
    work_end: Mapped[str | None] = mapped_column(String(5), nullable=True)  # "18:00"
    work_days: Mapped[str | None] = mapped_column(String(7), nullable=True)  # "12345" (пн=1)
    timezone: Mapped[str | None] = mapped_column(String(48), nullable=True)
    birthday: Mapped[str | None] = mapped_column(String(10), nullable=True)  # "1990-05-17"; год можно скрыть
    birthday_hide_year: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)
    hired_at: Mapped[str | None] = mapped_column(String(10), nullable=True)  # дата выхода на работу
    digest_enabled: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=True)
    digest_sent_on: Mapped[str | None] = mapped_column(String(10), nullable=True)  # день последней сводки
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    token_version: Mapped[int] = mapped_column(Integer, default=0)
    # Двухэтапная проверка (TOTP). Секрет хранится зашифрованным, резервные коды — хэшами.
    totp_secret: Mapped[str | None] = mapped_column(Text, nullable=True)
    totp_enabled: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)
    totp_last_step: Mapped[int | None] = mapped_column(Integer, nullable=True)
    backup_codes: Mapped[str | None] = mapped_column(Text, nullable=True)  # JSON-список sha256
    failed_logins: Mapped[int] = mapped_column(Integer, default=0)
    locked_until: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)
    last_seen_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


class Chat(Base):
    __tablename__ = "chats"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    type: Mapped[str] = mapped_column(String(16), default="direct")  # direct | secret | group | channel
    title: Mapped[str | None] = mapped_column(String(80), nullable=True)
    description: Mapped[str | None] = mapped_column(String(300), nullable=True)
    avatar: Mapped[str | None] = mapped_column(Text, nullable=True, deferred=True)
    avatar_v: Mapped[str | None] = mapped_column(String(16), nullable=True)
    # Для личных чатов: "<min_user_id>:<max_user_id>" — гарантирует один диалог на пару.
    direct_key: Mapped[str | None] = mapped_column(String(80), unique=True, nullable=True)
    created_by: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    # Таймер самоуничтожения новых сообщений (секунды). 0 — выключен.
    ttl_seconds: Mapped[int] = mapped_column(Integer, default=0)
    # Только админы группы могут писать (режим объявлений).
    only_admins_post: Mapped[bool] = mapped_column(Boolean, default=False)
    # Медленный режим: участник (не админ) может писать раз в N секунд.
    slow_mode_seconds: Mapped[int | None] = mapped_column(Integer, nullable=True, default=0)
    pinned_message_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Секретный чат: публичные ключи устройств участников (ECDH P-256, base64url).
    # Приватные ключи никогда не покидают устройства, сервер видит только шифротекст.
    e2e_init_key: Mapped[str | None] = mapped_column(String(120), nullable=True)
    e2e_peer_key: Mapped[str | None] = mapped_column(String(120), nullable=True)
    # Каждый новый сотрудник автоматически попадает в этот чат (например, «Новости компании»).
    auto_join: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)
    # Темы: в большой группе несколько обсуждений, как разделы форума.
    topics_enabled: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)
    last_activity_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow, index=True)

    members: Mapped[list["ChatMember"]] = relationship(back_populates="chat", cascade="all, delete-orphan")


class ChatMember(Base):
    __tablename__ = "chat_members"
    __table_args__ = (UniqueConstraint("chat_id", "user_id", name="uq_chat_member"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    chat_id: Mapped[str] = mapped_column(ForeignKey("chats.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    role: Mapped[str] = mapped_column(String(16), default="member")  # owner | admin | member
    last_read_id: Mapped[int] = mapped_column(Integer, default=0)
    typing_until: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)
    is_pinned: Mapped[bool] = mapped_column(Boolean, default=False)
    is_muted: Mapped[bool] = mapped_column(Boolean, default=False)
    # «Не беспокоить» на время: после этого момента уведомления снова включаются.
    muted_until: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    joined_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)
    # Черновик синхронизируется между устройствами (зашифрован, как и сообщения).
    draft_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    draft_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)
    # Меняется при любом обновлении строки (прочтение, «печатает…», настройки) —
    # по нему long-poll понимает, что пора разбудить клиентов.
    updated_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True, default=utcnow, onupdate=utcnow, index=True)

    chat: Mapped[Chat] = relationship(back_populates="members")
    user: Mapped[User] = relationship()


class StoredFile(Base):
    __tablename__ = "files"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(255))
    mime: Mapped[str] = mapped_column(String(120))
    size: Mapped[int] = mapped_column(Integer)
    # Содержимое (зашифровано Fernet). deferred: при выводе списка сообщений
    # нужны имя и размер, а не мегабайты содержимого.
    data: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
    # Большие файлы хранятся частями (FileChunk): parts > 1, complete — все части загружены.
    parts: Mapped[int | None] = mapped_column(Integer, nullable=True)
    complete: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=True)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


class Message(Base):
    __tablename__ = "messages"
    __table_args__ = (
        Index("uq_messages_client", "chat_id", "sender_id", "client_id", unique=True),
        # Latest send by this member for the group slow-mode check.
        Index("ix_messages_chat_sender_created", "chat_id", "sender_id", "created_at"),
        Index("ix_messages_chat_id_id", "chat_id", "id"),
        # Счётчик ответов (треды) и «Мои визы» — без них Postgres читал бы всю таблицу сообщений.
        Index("ix_messages_reply_to_id", "reply_to_id"),
        Index("ix_messages_sender_request", "sender_id", "request_kind"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    chat_id: Mapped[str] = mapped_column(ForeignKey("chats.id", ondelete="CASCADE"))
    sender_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    kind: Mapped[str] = mapped_column(String(16), default="text")  # text | system | poll | sticker | round | location | contact
    text_enc: Mapped[str | None] = mapped_column(Text, nullable=True)  # зашифрованный текст
    file_id: Mapped[str | None] = mapped_column(ForeignKey("files.id", ondelete="SET NULL"), nullable=True)
    reply_to_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    forwarded_from: Mapped[str | None] = mapped_column(String(64), nullable=True)
    is_confidential: Mapped[bool] = mapped_column(Boolean, default=False)
    # «Виза»: сообщение требует ознакомления (ack) или согласования (approve) от участников чата.
    request_kind: Mapped[str | None] = mapped_column(String(16), nullable=True)
    request_deadline: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)
    request_closed: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)
    # «Срочно»: пробивает рабочее время и выключенные уведомления.
    urgent: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)
    # Тихое сообщение — без push-уведомления.
    silent: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)
    # @all / @все от админа группы — упоминание каждого участника.
    mention_all: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)
    # Напоминание: ссылка на исходное сообщение (лежит в «Избранном»).
    ref_chat_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    ref_message_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Поручение: исполнитель (request_kind == "task").
    request_assignee_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    # Отложенная отправка: пока время не наступило, сообщение видит только автор.
    scheduled_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True, index=True)
    # Цитата фрагмента исходного сообщения (вместо всего текста в плашке ответа).
    quote_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Стикер: «bastion/<имя>» — встроенный набор, «pack/<id>» — корпоративный.
    sticker: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # Ключ отправки с устройства: повтор после обрыва связи не создаёт дубль.
    client_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    # Тема группы (ChatTopic); пусто — «Общее».
    topic_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Предпросмотр первой ссылки (зашифрованный JSON: адрес, заголовок, описание, картинка).
    link_preview_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    preview_file_id: Mapped[str | None] = mapped_column(String(36), nullable=True)  # картинка карточки ссылки
    # Сообщение от бота или входящего вебхука: имя показывается вместо отправителя.
    bot_name: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow, index=True)
    edited_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)
    deleted_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)
    expires_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True, index=True)

    file: Mapped[StoredFile | None] = relationship()
    sender: Mapped[User | None] = relationship()
    reactions: Mapped[list["Reaction"]] = relationship(cascade="all, delete-orphan")


class Reaction(Base):
    __tablename__ = "reactions"
    __table_args__ = (UniqueConstraint("message_id", "user_id", "emoji", name="uq_reaction"), Index("uq_reaction_user_message", "message_id", "user_id", unique=True),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    message_id: Mapped[int] = mapped_column(ForeignKey("messages.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    emoji: Mapped[str] = mapped_column(String(16))
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


class AuditLog(Base):
    """Журнал безопасности: входы, смена ролей, удаления, выдача ссылок на файлы и т.д."""

    __tablename__ = "audit_log"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    actor_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    actor_name: Mapped[str | None] = mapped_column(String(64), nullable=True)
    action: Mapped[str] = mapped_column(String(48), index=True)
    target: Mapped[str | None] = mapped_column(String(255), nullable=True)
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow, index=True)


class MessageView(Base):
    """Кто и когда раскрыл конфиденциальное сообщение («Только для глаз»)."""

    __tablename__ = "message_views"
    __table_args__ = (UniqueConstraint("message_id", "user_id", name="uq_message_view"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    message_id: Mapped[int] = mapped_column(ForeignKey("messages.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    viewed_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


class MessageDecision(Base):
    """Виза участника на сообщении: ознакомлен / согласовано / отклонено."""

    __tablename__ = "message_decisions"
    __table_args__ = (UniqueConstraint("message_id", "user_id", name="uq_message_decision"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    message_id: Mapped[int] = mapped_column(ForeignKey("messages.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    decision: Mapped[str] = mapped_column(String(16))  # ack | approved | rejected
    comment: Mapped[str | None] = mapped_column(String(300), nullable=True)
    decided_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


class ChatTopic(Base):
    """Тема в группе: отдельная ветка обсуждения со своей лентой."""

    __tablename__ = "chat_topics"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    chat_id: Mapped[str] = mapped_column(ForeignKey("chats.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(60))
    emoji: Mapped[str | None] = mapped_column(String(16), nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(36), nullable=True)
    closed: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


class Poll(Base):
    """Опрос, привязанный к сообщению (kind == "poll"). Вопрос — в тексте сообщения."""

    __tablename__ = "polls"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    message_id: Mapped[int] = mapped_column(ForeignKey("messages.id", ondelete="CASCADE"), unique=True, index=True)
    options_enc: Mapped[str] = mapped_column(Text)  # зашифрованный JSON-список вариантов
    multiple: Mapped[bool] = mapped_column(Boolean, default=False)
    anonymous: Mapped[bool] = mapped_column(Boolean, default=False)
    closed: Mapped[bool] = mapped_column(Boolean, default=False)
    closes_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)


class Checklist(Base):
    """Чек-лист, привязанный к сообщению (kind == "checklist"). Заголовок — в тексте сообщения.

    Пункты хранятся зашифрованным JSON: [{"id", "text", "by", "at", "added_by"}].
    """

    __tablename__ = "checklists"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    message_id: Mapped[int] = mapped_column(ForeignKey("messages.id", ondelete="CASCADE"), unique=True, index=True)
    items_enc: Mapped[str] = mapped_column(Text)
    others_mark: Mapped[bool] = mapped_column(Boolean, default=True)
    others_add: Mapped[bool] = mapped_column(Boolean, default=False)
    completed_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)


class PollVote(Base):
    __tablename__ = "poll_votes"
    __table_args__ = (UniqueConstraint("poll_id", "user_id", "option", name="uq_poll_vote"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    poll_id: Mapped[int] = mapped_column(ForeignKey("polls.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    option: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


class Meta(Base):
    """Служебные значения (отпечаток схемы для быстрого старта)."""

    __tablename__ = "bastion_meta"

    key: Mapped[str] = mapped_column(String(32), primary_key=True)
    value: Mapped[str] = mapped_column(String(255))


class PushSubscription(Base):
    """Подписка браузера/устройства на Web Push."""

    __tablename__ = "push_subscriptions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    endpoint: Mapped[str] = mapped_column(String(1024), unique=True)
    p256dh: Mapped[str] = mapped_column(String(255))
    auth: Mapped[str] = mapped_column(String(64))
    user_agent: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


class PasswordReset(Base):
    """Одноразовая ссылка восстановления пароля. В базе — только хэш токена."""

    __tablename__ = "password_resets"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    created_by: Mapped[str | None] = mapped_column(String(36), nullable=True)  # администратор, если ссылку выдал он
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(TZDateTime())
    used_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)


class UserSession(Base):
    """Сеанс входа на конкретном устройстве (как «Активные сеансы» в Telegram).

    Refresh-токен живёт в httpOnly-cookie и хранится здесь только в виде хэша.
    При каждом обновлении он меняется; повторное использование старого токена
    (признак кражи) немедленно завершает сеанс.
    """

    __tablename__ = "user_sessions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    refresh_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    prev_hash: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    rotated_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(String(255), nullable=True)
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)
    last_used_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(TZDateTime())
    revoked_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)


class FileChunk(Base):
    """Часть большого файла (≤ 3 МБ — лимит запроса Vercel 4,5 МБ). Каждая часть зашифрована."""

    __tablename__ = "file_chunks"
    __table_args__ = (UniqueConstraint("file_id", "idx", name="uq_file_chunk"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    file_id: Mapped[str] = mapped_column(ForeignKey("files.id", ondelete="CASCADE"), index=True)
    idx: Mapped[int] = mapped_column(Integer)
    size: Mapped[int] = mapped_column(Integer)
    data: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
