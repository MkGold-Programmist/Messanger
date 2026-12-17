"""Входные модели запросов (валидация)."""
from __future__ import annotations

import re
from datetime import datetime

from typing import Annotated, Literal

from pydantic import AfterValidator, AwareDatetime, BaseModel, Field, field_validator

USERNAME_RE = re.compile(r"^[a-zA-Z0-9_.]{3,32}$")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
MAX_AVATAR_CHARS = 400_000  # ≈ 300 КБ картинки в base64


def _check_avatar(value: str | None) -> str | None:
    if value in (None, ""):
        return value
    if value.startswith("/api/media/"):
        return value  # клиент вернул текущую ссылку — картинка не меняется
    if not value.startswith("data:image/"):
        raise ValueError("Аватар должен быть изображением")
    if len(value) > MAX_AVATAR_CHARS:
        raise ValueError("Аватар слишком большой (максимум ~300 КБ)")
    return value


Avatar = Annotated[str | None, AfterValidator(_check_avatar)]


class RegisterIn(BaseModel):
    username: str
    email: str
    password: str = Field(min_length=8, max_length=128)
    display_name: str = Field(min_length=1, max_length=64)
    invite_code: str | None = None
    workspace_name: str | None = Field(default=None, max_length=120)
    setup_code: str | None = None

    @field_validator("username")
    @classmethod
    def _username(cls, v: str) -> str:
        v = v.strip().lstrip("@")
        if not USERNAME_RE.match(v):
            raise ValueError("Имя пользователя: 3–32 символа, латиница, цифры, «_» и «.»")
        return v.lower()

    @field_validator("email")
    @classmethod
    def _email(cls, v: str) -> str:
        v = v.strip().lower()
        if not EMAIL_RE.match(v):
            raise ValueError("Некорректный email")
        return v

    @field_validator("display_name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Укажите имя")
        return v


class LoginIn(BaseModel):
    login: str = Field(min_length=1, max_length=255)
    password: str = Field(min_length=1, max_length=128)


class ForgotIn(BaseModel):
    email: str = Field(min_length=3, max_length=255)


class NotMeIn(BaseModel):
    token: str = Field(min_length=20, max_length=300)


class ResetIn(BaseModel):
    token: str = Field(min_length=20, max_length=200)
    password: str = Field(min_length=8, max_length=128)


class ChangePasswordIn(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=128)


class ProfileUpdate(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=64)
    username: str | None = None
    email: str | None = None
    position: str | None = Field(default=None, max_length=80)
    department: str | None = Field(default=None, max_length=80)
    bio: str | None = Field(default=None, max_length=300)
    status_text: str | None = Field(default=None, max_length=80)
    status_emoji: str | None = Field(default=None, max_length=16)
    avatar: Avatar = None
    language: Literal["ru", "en", "tg"] | None = None
    theme: str | None = Field(default=None, pattern="^(light|dark|system)$")
    design: Literal["studio","space","study","office","terminal","garden","ocean","paper","gallery","amber","mono","alpine","atelier","noir","fjord","iris"] | None = None
    message_font: Literal["system","serif","mono","human","editorial","compact","golos"] | None = None
    message_size: int | None = Field(default=None, ge=13, le=22)
    accent: str | None = Field(default=None, max_length=16)
    wallpaper: str | None = Field(default=None, max_length=32)
    show_last_seen: bool | None = None
    work_enabled: bool | None = None
    work_start: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    work_end: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    work_days: str | None = Field(default=None, pattern=r"^[1-7]{0,7}$")
    timezone: str | None = Field(default=None, max_length=48)
    birthday: str | None = Field(default=None, pattern=r"^(\d{4}-\d{2}-\d{2})?$")
    birthday_hide_year: bool | None = None
    hired_at: str | None = Field(default=None, pattern=r"^(\d{4}-\d{2}-\d{2})?$")
    digest_enabled: bool | None = None

    @field_validator("birthday", "hired_at")
    @classmethod
    def _date(cls, v: str | None) -> str | None:
        if not v:
            return v
        from datetime import date

        try:
            d = date.fromisoformat(v)
        except ValueError as exc:
            raise ValueError("Некорректная дата") from exc
        if d.year < 1900 or d > date.today():
            raise ValueError("Некорректная дата")
        return v

    @field_validator("timezone")
    @classmethod
    def _tz(cls, v: str | None) -> str | None:
        if v in (None, ""):
            return v
        from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

        try:
            ZoneInfo(v)
        except (ZoneInfoNotFoundError, ValueError):
            raise ValueError("Неизвестный часовой пояс")
        return v
    wallpaper_image: str | None = None

    @field_validator("wallpaper_image")
    @classmethod
    def _wallpaper(cls, v: str | None) -> str | None:
        if v in (None, ""):
            return v
        if v.startswith("/api/media/"):
            return v
        if not v.startswith("data:image/"):
            raise ValueError("Фон должен быть изображением")
        if len(v) > 900_000:
            raise ValueError("Картинка фона слишком большая (максимум ~650 КБ)")
        return v

    @field_validator("username")
    @classmethod
    def _username(cls, v: str | None) -> str | None:
        if v is None:
            return v
        v = v.strip().lstrip("@")
        if not USERNAME_RE.match(v):
            raise ValueError("Имя пользователя: 3–32 символа, латиница, цифры, «_» и «.»")
        return v.lower()

    @field_validator("email")
    @classmethod
    def _email(cls, v: str | None) -> str | None:
        if v is None:
            return v
        v = v.strip().lower()
        if not EMAIL_RE.match(v):
            raise ValueError("Некорректный email")
        return v


class DirectChatIn(BaseModel):
    user_id: str


class GroupChatIn(BaseModel):
    kind: str = Field(default="group", pattern="^(group|channel)$")
    auto_join: bool = False
    title: str = Field(min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=300)
    avatar: Avatar = None
    member_ids: list[str] = Field(default_factory=list, max_length=500)


class ChatUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=300)
    avatar: Avatar = None
    ttl_seconds: int | None = Field(default=None, ge=0, le=60 * 60 * 24 * 30)
    only_admins_post: bool | None = None
    auto_join: bool | None = None
    slow_mode_seconds: int | None = Field(default=None, ge=0, le=3600)
    topics_enabled: bool | None = None


class ChatPrefs(BaseModel):
    is_pinned: bool | None = None
    is_muted: bool | None = None
    is_archived: bool | None = None
    # «Не беспокоить» на время, в секундах. 0 — включить уведомления, -1 — навсегда.
    mute_for: int | None = Field(default=None, ge=-1, le=366 * 86400)


class MembersIn(BaseModel):
    user_ids: list[str] = Field(min_length=1, max_length=500)


class MemberRoleIn(BaseModel):
    role: str = Field(pattern="^(admin|member)$")


class ReadIn(BaseModel):
    message_id: int = Field(ge=0)


class DraftIn(BaseModel):
    text: str | None = Field(default=None, max_length=8000)


class PinIn(BaseModel):
    message_id: int | None = None


class ChatSearchIn(BaseModel):
    q: str = Field(default="", max_length=100)
    category: Literal["all", "files", "media", "audio", "poll", "checklist", "replies", "reacted", "popular"] = "all"
    sender_id: str | None = Field(default=None, max_length=36)
    start: AwareDatetime | None = None
    end: AwareDatetime | None = None
    before_id: int | None = Field(default=None, gt=0, le=2**63 - 1)


class MessageIn(BaseModel):
    text: str | None = Field(default=None, max_length=8000)
    file_id: str | None = None
    reply_to_id: int | None = None
    forward_message_id: int | None = None
    is_confidential: bool = False
    request_kind: str | None = Field(default=None, pattern="^(ack|approve|task)$")
    request_deadline: datetime | None = None
    request_assignee_id: str | None = None
    scheduled_at: datetime | None = None
    poll: "PollIn | None" = None
    checklist: "ChecklistIn | None" = None
    urgent: bool = False
    silent: bool = False
    dlp_ack: bool = False  # пользователь видел предупреждение DLP и всё равно отправляет
    quote: str | None = Field(default=None, max_length=600)  # фрагмент исходного сообщения
    sticker: str | None = Field(default=None, max_length=64, pattern=r"^(bastion/[a-z0-9_-]{1,40}|pack/\d{1,10})$")
    media: str | None = Field(default=None, pattern="^round$")  # «кружок» — видеосообщение
    gif: "GifLinkIn | None" = None  # GIF из каталога Klipy — по ссылке на их CDN
    location: "LocationIn | None" = None
    contact_user_id: str | None = Field(default=None, max_length=36)
    client_id: str | None = Field(default=None, max_length=40, pattern=r"^[A-Za-z0-9_-]{8,40}$")
    topic_id: int | None = None


class GifLinkIn(BaseModel):
    url: str = Field(max_length=500)
    preview: str | None = Field(default=None, max_length=500)
    w: int = Field(default=1, ge=1, le=4000)
    h: int = Field(default=1, ge=1, le=4000)
    title: str | None = Field(default=None, max_length=120)
    slug: str | None = Field(default=None, max_length=120)


class LocationIn(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    accuracy: float | None = Field(default=None, ge=0, le=100000)
    title: str | None = Field(default=None, max_length=120)


class FolderIn(BaseModel):
    title: str = Field(min_length=1, max_length=32)
    emoji: str | None = Field(default=None, max_length=16)
    chat_ids: list[str] = Field(default_factory=list, max_length=500)
    include: list[str] = Field(default_factory=list, max_length=4)

    @field_validator("include")
    @classmethod
    def _include(cls, v: list[str]) -> list[str]:
        allowed = ("direct", "group", "channel", "unread")
        return [x for x in dict.fromkeys(v) if x in allowed]


class FolderOrderIn(BaseModel):
    ids: list[int] = Field(max_length=50)


class ReadAllIn(BaseModel):
    chat_ids: list[str] | None = Field(default=None, max_length=1000)  # None — все чаты


class MessageEdit(BaseModel):
    text: str = Field(min_length=1, max_length=8000)


class ReactionIn(BaseModel):
    emoji: str = Field(min_length=1, max_length=16)


class AdminUserUpdate(BaseModel):
    role: str | None = Field(default=None, pattern="^(admin|member)$")
    hired_at: str | None = Field(default=None, pattern=r"^(\d{4}-\d{2}-\d{2})?$")
    is_active: bool | None = None
    position: str | None = Field(default=None, max_length=80)
    department: str | None = Field(default=None, max_length=80)


class WorkspaceUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    registration_open: bool | None = None
    secure_mode: bool | None = None
    allow_copy: bool | None = None
    allowed_email_domain: str | None = Field(default=None, max_length=120)
    push_previews: bool | None = None
    dlp_mode: str | None = Field(default=None, pattern="^(off|warn|block)$")
    require_2fa: bool | None = None
    ai_enabled: bool | None = None
    ai_key: str | None = Field(default=None, max_length=300)  # пустая строка — удалить ключ
    gif_search_enabled: bool | None = None
    gif_key: str | None = Field(default=None, max_length=200)
    gif_provider: str | None = Field(default=None, pattern="^(klipy|giphy)$")
    transcribe_enabled: bool | None = None
    quiet_enabled: bool | None = None
    quiet_start: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    quiet_end: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    quiet_weekends: bool | None = None
    quiet_tz: str | None = Field(default=None, max_length=48)
    link_previews: bool | None = None
    smtp_host: str | None = Field(default=None, max_length=120)
    smtp_port: int | None = Field(default=None, ge=1, le=65535)
    smtp_user: str | None = Field(default=None, max_length=160)
    smtp_password: str | None = Field(default=None, max_length=300)  # пустая строка — удалить
    smtp_from: str | None = Field(default=None, max_length=160)
    app_url: str | None = Field(default=None, max_length=200)


class DecisionIn(BaseModel):
    decision: str = Field(pattern="^(ack|approved|rejected|done)$")
    comment: str | None = Field(default=None, max_length=300)


class ChecklistIn(BaseModel):
    items: list[str] = Field(min_length=1, max_length=50)
    others_mark: bool = True
    others_add: bool = False

    @field_validator("items")
    @classmethod
    def _items(cls, v: list[str]) -> list[str]:
        clean = [i.strip()[:200] for i in v if i and i.strip()]
        if not clean:
            raise ValueError("Добавьте хотя бы один пункт")
        return clean


class ChecklistItemIn(BaseModel):
    text: str = Field(min_length=1, max_length=200)


class ChecklistToggleIn(BaseModel):
    item: int


class PollIn(BaseModel):
    closes_at: datetime | None = None
    options: list[str] = Field(min_length=2, max_length=10)
    multiple: bool = False
    anonymous: bool = False

    @field_validator("options")
    @classmethod
    def _options(cls, v: list[str]) -> list[str]:
        clean = [o.strip()[:100] for o in v if o and o.strip()]
        if len(clean) < 2:
            raise ValueError("Нужно минимум два варианта ответа")
        if len(set(o.lower() for o in clean)) != len(clean):
            raise ValueError("Варианты ответа не должны повторяться")
        return clean


class VoteIn(BaseModel):
    options: list[int] = Field(default_factory=list, max_length=10)


MessageIn.model_rebuild()


E2E_KEY = Field(min_length=80, max_length=120, pattern=r"^[A-Za-z0-9_-]+$")


class SecretChatIn(BaseModel):
    user_id: str
    public_key: str = E2E_KEY


class SecretAcceptIn(BaseModel):
    public_key: str = E2E_KEY


class RemindIn(BaseModel):
    at: datetime


class MfaLoginIn(BaseModel):
    mfa_token: str = Field(min_length=10, max_length=2000)
    code: str = Field(min_length=6, max_length=12)


class CodeIn(BaseModel):
    code: str = Field(min_length=6, max_length=12)


class Disable2faIn(BaseModel):
    password: str = Field(min_length=1, max_length=128)
    code: str = Field(min_length=6, max_length=12)
