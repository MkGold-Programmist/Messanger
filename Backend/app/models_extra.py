"""Дополнительные модули: история правок, стикеры и GIF, быстрые ответы,
живая лента, база знаний, боты и вебхуки, звонки.

Свободные тексты, как и везде, хранятся зашифрованными.
"""
from __future__ import annotations

from datetime import datetime

from sqlalchemy import Boolean, Float, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from .database import Base
from .models import TZDateTime, new_uuid, utcnow


# ---------- Сообщения ----------


class MessageRevision(Base):
    """Прежняя версия текста — сохраняется при каждой правке."""

    __tablename__ = "message_revisions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    message_id: Mapped[int] = mapped_column(ForeignKey("messages.id", ondelete="CASCADE"), index=True)
    text_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)  # когда этот текст появился


# ---------- Стикеры и GIF ----------


class StickerPack(Base):
    """Корпоративный набор стикеров: загружает администратор, видят все сотрудники."""

    __tablename__ = "sticker_packs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    title: Mapped[str] = mapped_column(String(64))
    created_by: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


class Sticker(Base):
    __tablename__ = "stickers"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    pack_id: Mapped[int] = mapped_column(ForeignKey("sticker_packs.id", ondelete="CASCADE"), index=True)
    file_id: Mapped[str] = mapped_column(ForeignKey("files.id", ondelete="CASCADE"))
    emoji: Mapped[str | None] = mapped_column(String(16), nullable=True)
    position: Mapped[int] = mapped_column(Integer, default=0)


class FavoriteSticker(Base):
    __tablename__ = "favorite_stickers"
    __table_args__ = (UniqueConstraint("user_id", "ref", name="uq_fav_sticker"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    ref: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


class SavedGif(Base):
    __tablename__ = "saved_gifs"
    __table_args__ = (UniqueConstraint("user_id", "file_id", name="uq_saved_gif"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    file_id: Mapped[str] = mapped_column(ForeignKey("files.id", ondelete="CASCADE"))
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


# ---------- Свои папки чатов ----------


class ChatFolder(Base):
    """Папка в списке чатов, как в Telegram: свой набор чатов и/или правила (все личные, все группы…)."""

    __tablename__ = "chat_folders"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(32))
    emoji: Mapped[str | None] = mapped_column(String(16), nullable=True)
    chat_ids: Mapped[str] = mapped_column(Text, default="[]")  # JSON-список id чатов
    include: Mapped[str | None] = mapped_column(String(64), nullable=True)  # «direct,group,channel,unread»
    position: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


# ---------- Быстрые ответы ----------


class QuickReply(Base):
    """Шаблон ответа: «/привет» в поле ввода. owner_id пустой — шаблон компании (создаёт админ)."""

    __tablename__ = "quick_replies"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    owner_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    shortcut: Mapped[str] = mapped_column(String(32))
    text_enc: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


# ---------- Живая лента ----------

POST_KINDS = ("post", "announce", "thanks", "celebrate")


class FeedPost(Base):
    __tablename__ = "feed_posts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    author_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    kind: Mapped[str] = mapped_column(String(16), default="post")
    text_enc: Mapped[str] = mapped_column(Text)
    file_id: Mapped[str | None] = mapped_column(ForeignKey("files.id", ondelete="SET NULL"), nullable=True)
    # Благодарность: кому (через запятую id сотрудников) и какой значок.
    thanks_to: Mapped[str | None] = mapped_column(String(400), nullable=True)
    badge: Mapped[str | None] = mapped_column(String(16), nullable=True)
    pinned: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow, index=True)
    edited_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)


class FeedLike(Base):
    __tablename__ = "feed_likes"
    __table_args__ = (UniqueConstraint("post_id", "user_id", name="uq_feed_like"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    post_id: Mapped[int] = mapped_column(ForeignKey("feed_posts.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


class FeedComment(Base):
    __tablename__ = "feed_comments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    post_id: Mapped[int] = mapped_column(ForeignKey("feed_posts.id", ondelete="CASCADE"), index=True)
    author_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    text_enc: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


class FeedSeen(Base):
    """До какого поста человек дочитал ленту — для счётчика в меню."""

    __tablename__ = "feed_seen"

    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    last_post_id: Mapped[int] = mapped_column(Integer, default=0)


# ---------- Истории компании ----------


class Story(Base):
    """История: фото, короткое видео или текст на цветном фоне. Видна всем сотрудникам,
    сама исчезает через сутки (или через выбранный срок)."""

    __tablename__ = "stories"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    author_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(8), default="text")  # text | photo | video
    text_enc: Mapped[str | None] = mapped_column(Text, nullable=True)  # текст карточки или подпись
    file_id: Mapped[str | None] = mapped_column(ForeignKey("files.id", ondelete="SET NULL"), nullable=True)
    bg: Mapped[str | None] = mapped_column(String(24), nullable=True)  # фон текстовой истории
    important: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=False)  # от руководства — в начале ряда
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(TZDateTime(), index=True)


class StoryView(Base):
    """Кто посмотрел историю и какой реакцией ответил."""

    __tablename__ = "story_views"
    __table_args__ = (UniqueConstraint("story_id", "user_id", name="uq_story_view"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    story_id: Mapped[int] = mapped_column(ForeignKey("stories.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    reaction: Mapped[str | None] = mapped_column(String(16), nullable=True)
    viewed_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)
    reacted_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)


# ---------- База знаний ----------


class WikiPage(Base):
    __tablename__ = "wiki_pages"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    parent_id: Mapped[int | None] = mapped_column(ForeignKey("wiki_pages.id", ondelete="SET NULL"), nullable=True, index=True)
    title_enc: Mapped[str] = mapped_column(Text)
    body_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    icon: Mapped[str | None] = mapped_column(String(16), nullable=True)
    position: Mapped[int] = mapped_column(Integer, default=0)
    # Редактировать может автор, админы и — если открыто — все сотрудники.
    open_edit: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    updated_by: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow, index=True)


class WikiRevision(Base):
    __tablename__ = "wiki_revisions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    page_id: Mapped[int] = mapped_column(ForeignKey("wiki_pages.id", ondelete="CASCADE"), index=True)
    title_enc: Mapped[str] = mapped_column(Text)
    body_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    author_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


# ---------- Боты и вебхуки ----------


class Bot(Base):
    """Интеграция с внешней системой.

    Входящий вебхук: POST /api/hooks/<token> публикует сообщение в чат от имени бота.
    Исходящий вебхук: новые сообщения чата отправляются на outgoing_url (с подписью HMAC),
    а ответ {"text": "…"} публикуется ботом в тот же чат.
    """

    __tablename__ = "bots"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    name: Mapped[str] = mapped_column(String(64))
    chat_id: Mapped[str] = mapped_column(ForeignKey("chats.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    token_hint: Mapped[str] = mapped_column(String(8))
    secret_enc: Mapped[str] = mapped_column(Text)  # ключ подписи исходящих запросов
    outgoing_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)
    last_used_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)
    last_error: Mapped[str | None] = mapped_column(String(200), nullable=True)


# ---------- Звонки (WebRTC) ----------


class Call(Base):
    __tablename__ = "calls"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_uuid)
    chat_id: Mapped[str] = mapped_column(ForeignKey("chats.id", ondelete="CASCADE"), index=True)
    caller_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    callee_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    video: Mapped[bool] = mapped_column(Boolean, default=False)
    status: Mapped[str] = mapped_column(String(12), default="ringing")  # ringing | active | ended | missed | declined
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)
    answered_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)
    ended_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)


class CallSignal(Base):
    """Сигнальные сообщения WebRTC (offer/answer/ICE). Сам звук и видео идут напрямую между участниками."""

    __tablename__ = "call_signals"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    call_id: Mapped[str] = mapped_column(ForeignKey("calls.id", ondelete="CASCADE"), index=True)
    to_user: Mapped[str] = mapped_column(String(36), index=True)
    kind: Mapped[str] = mapped_column(String(12))  # offer | answer | ice | renegotiate
    payload: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


# ---------- Скорость приложения (web-vitals) ----------


class PerfSample(Base):
    """Замер скорости интерфейса у сотрудника: без привязки к человеку — только устройство и экран."""

    __tablename__ = "perf_samples"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    metric: Mapped[str] = mapped_column(String(8), index=True)  # LCP | INP | CLS | FCP | TTFB | MENU | CHAT
    value: Mapped[float] = mapped_column(Float)
    device: Mapped[str] = mapped_column(String(8))  # phone | tablet | desktop
    route: Mapped[str] = mapped_column(String(32), default="")
    target: Mapped[str | None] = mapped_column(String(120), nullable=True)  # элемент медленного нажатия (INP)
    conn: Mapped[str | None] = mapped_column(String(8), nullable=True)  # 4g, 3g…
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow, index=True)


class WebhookReceipt(Base):
    """Durable idempotency key committed together with the posted message."""
    __tablename__ = "webhook_receipts"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)
