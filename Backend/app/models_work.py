"""Рабочие модули в духе Bitrix24: задачи, CRM, календарь, учёт рабочего времени.

Все свободные тексты (названия, описания, комментарии, контакты клиентов) хранятся
зашифрованными, как и сообщения: дамп базы без ключа ничего не раскрывает.
"""
from __future__ import annotations

from datetime import datetime

from sqlalchemy import BigInteger, Boolean, Float, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from .database import Base
from .models import TZDateTime, utcnow

# ---------- Задачи ----------

TASK_STATUSES = ("new", "in_progress", "review", "done", "deferred")


class Task(Base):
    __tablename__ = "tasks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    title_enc: Mapped[str] = mapped_column(Text)
    description_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(16), default="new", index=True)
    high_priority: Mapped[bool] = mapped_column(Boolean, default=False)
    deadline: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True, index=True)
    creator_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    responsible_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    # Проект — групповой чат: задачи проекта видят и обсуждают его участники.
    project_chat_id: Mapped[str | None] = mapped_column(ForeignKey("chats.id", ondelete="SET NULL"), nullable=True, index=True)
    # Задача, созданная из сообщения, помнит, откуда она.
    source_chat_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    source_message_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    deal_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    # Контроль результата: «Завершить» у исполнителя отправляет задачу постановщику на проверку.
    require_review: Mapped[bool] = mapped_column(Boolean, default=False)
    seen_by_responsible: Mapped[bool] = mapped_column(Boolean, default=False)
    time_spent: Mapped[int] = mapped_column(Integer, default=0)  # секунды
    timer_started_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)
    timer_user_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    estimate_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)
    closed_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow, index=True)


class TaskMember(Base):
    """Соисполнители и наблюдатели задачи."""

    __tablename__ = "task_members"
    __table_args__ = (UniqueConstraint("task_id", "user_id", "role", name="uq_task_member"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    role: Mapped[str] = mapped_column(String(16))  # accomplice | auditor


class TaskCheck(Base):
    __tablename__ = "task_checklist"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    text_enc: Mapped[str] = mapped_column(Text)
    done: Mapped[bool] = mapped_column(Boolean, default=False)
    position: Mapped[int] = mapped_column(Integer, default=0)


class TaskComment(Base):
    """Лента задачи: комментарии участников и системные записи (смена статуса, срока…)."""

    __tablename__ = "task_comments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id", ondelete="CASCADE"), index=True)
    author_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    kind: Mapped[str] = mapped_column(String(16), default="comment")  # comment | system
    text_enc: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


# ---------- CRM ----------

DEAL_STAGES = ("new", "prep", "invoice", "work", "final", "won", "lost")


class Contact(Base):
    """Клиент: человек и/или компания."""

    __tablename__ = "crm_contacts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name_enc: Mapped[str] = mapped_column(Text)
    company_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    position_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    phone_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    email_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    notes_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    owner_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


class Deal(Base):
    __tablename__ = "crm_deals"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    title_enc: Mapped[str] = mapped_column(Text)
    amount_cents: Mapped[int] = mapped_column(BigInteger, default=0)
    currency: Mapped[str] = mapped_column(String(3), default="RUB")
    stage: Mapped[str] = mapped_column(String(16), default="new", index=True)
    responsible_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    contact_id: Mapped[int | None] = mapped_column(ForeignKey("crm_contacts.id", ondelete="SET NULL"), nullable=True, index=True)
    source: Mapped[str | None] = mapped_column(String(32), nullable=True)
    close_date: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)
    lost_reason_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(36), nullable=True)
    stage_changed_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)
    closed_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


class DealActivity(Base):
    """История сделки: создание, смена стадии, заметки, звонки, встречи, задачи."""

    __tablename__ = "crm_activities"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    deal_id: Mapped[int] = mapped_column(ForeignKey("crm_deals.id", ondelete="CASCADE"), index=True)
    author_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    kind: Mapped[str] = mapped_column(String(16), default="note")  # note | call | meeting | email | stage | created | task
    text_enc: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


# ---------- Календарь ----------


class Event(Base):
    __tablename__ = "events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    title_enc: Mapped[str] = mapped_column(Text)
    description_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    location_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    starts_at: Mapped[datetime] = mapped_column(TZDateTime(), index=True)
    ends_at: Mapped[datetime] = mapped_column(TZDateTime(), index=True)
    all_day: Mapped[bool] = mapped_column(Boolean, default=False)
    color: Mapped[str] = mapped_column(String(16), default="red")
    organizer_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    chat_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    deal_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    cancelled: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


class EventAttendee(Base):
    __tablename__ = "event_attendees"
    __table_args__ = (UniqueConstraint("event_id", "user_id", name="uq_event_attendee"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    event_id: Mapped[int] = mapped_column(ForeignKey("events.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    status: Mapped[str] = mapped_column(String(12), default="pending")  # pending | accepted | declined | maybe
    responded_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)


# ---------- Рабочий день и отсутствия ----------


class WorkDay(Base):
    """Рабочий день сотрудника: начало, перерывы, завершение и короткий отчёт."""

    __tablename__ = "work_days"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    day: Mapped[str] = mapped_column(String(10), index=True)  # YYYY-MM-DD в часовом поясе сотрудника
    started_at: Mapped[datetime] = mapped_column(TZDateTime())
    ended_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)
    paused_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)
    paused_seconds: Mapped[int] = mapped_column(Integer, default=0)
    report_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Присутствие: office — подтверждено (Wi-Fi/геозона/QR), remote — по графику (удалёнка,
    # командировка), outside — не подтверждено. Координаты не храним — только итог проверки.
    presence: Mapped[str | None] = mapped_column(String(12), nullable=True)
    presence_method: Mapped[str | None] = mapped_column(String(12), nullable=True)
    office_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    end_presence: Mapped[str | None] = mapped_column(String(12), nullable=True)
    late_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Причина работы вне офиса и решение руководителя: pending | approved | rejected.
    reason_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    review: Mapped[str | None] = mapped_column(String(10), nullable=True)
    reviewed_by: Mapped[str | None] = mapped_column(String(36), nullable=True)
    # День, который забыли завершить, закрывается автоматически по последней активности.
    auto_closed: Mapped[bool | None] = mapped_column(Boolean, nullable=True)


class WorkMark(Base):
    """Журнал отметок дня: кто, когда и чем подтвердил присутствие. Только итог проверки
    (метод, расстояние до офиса, точность) — без координат сотрудника."""

    __tablename__ = "work_marks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    day_id: Mapped[int] = mapped_column(ForeignKey("work_days.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(10))  # start | pause | resume | finish | verify | auto
    at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)
    presence: Mapped[str | None] = mapped_column(String(12), nullable=True)
    method: Mapped[str | None] = mapped_column(String(12), nullable=True)  # wifi | geo | qr | remote | none
    office_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    distance_m: Mapped[int | None] = mapped_column(Integer, nullable=True)
    accuracy_m: Mapped[int | None] = mapped_column(Integer, nullable=True)
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    device: Mapped[str | None] = mapped_column(String(80), nullable=True)


class Office(Base):
    """Офис компании: геозона, сети (публичные IP офисного Wi-Fi) и QR-киоск на входе."""

    __tablename__ = "offices"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(80))
    address: Mapped[str | None] = mapped_column(String(200), nullable=True)
    lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    lng: Mapped[float | None] = mapped_column(Float, nullable=True)
    radius_m: Mapped[int] = mapped_column(Integer, default=150)
    networks: Mapped[str | None] = mapped_column(Text, nullable=True)  # IP или CIDR, по одному в строке
    qr_secret: Mapped[str] = mapped_column(String(64))
    kiosk_key: Mapped[str] = mapped_column(String(64), index=True)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


class TimePolicy(Base):
    """Правила учёта времени компании (одна строка)."""

    __tablename__ = "time_policy"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # off — без проверки; soft — отмечать, где начат день; strict — вне офиса только с причиной.
    mode: Mapped[str] = mapped_column(String(8), default="soft")
    work_start: Mapped[str | None] = mapped_column(String(5), nullable=True, default="09:00")
    grace_minutes: Mapped[int] = mapped_column(Integer, default=10)
    # Через сколько часов незавершённый день закрывается сам.
    auto_close_hours: Mapped[int] = mapped_column(Integer, default=14)
    # Проверять место и при завершении дня (ушёл ли из офиса раньше — видно в журнале).
    verify_finish: Mapped[bool] = mapped_column(Boolean, default=True)


ABSENCE_KINDS = ("vacation", "sick", "trip", "dayoff", "remote")


class Absence(Base):
    __tablename__ = "absences"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(12))
    start_date: Mapped[str] = mapped_column(String(10), index=True)
    end_date: Mapped[str] = mapped_column(String(10), index=True)
    comment_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


# ---------- Договорённости ----------

class Commitment(Base):
    """Обещание («пришлю завтра») или просьба («@Игорь, подготовь к пятнице») из переписки.

    owner — кто должен сделать, author — кто написал сообщение. Для обещания это один человек,
    для просьбы — адресат и автор просьбы. Текст фрагмента хранится зашифрованным, как и сообщения.
    """
    __tablename__ = "commitments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    chat_id: Mapped[str] = mapped_column(ForeignKey("chats.id", ondelete="CASCADE"), index=True)
    message_id: Mapped[int] = mapped_column(ForeignKey("messages.id", ondelete="CASCADE"), index=True)
    owner_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    author_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    # Кто ждёт результата: автор просьбы или тот, кому пообещали (ответ на его сообщение / личный чат).
    counterpart_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    kind: Mapped[str] = mapped_column(String(16), default="promise")  # promise | request
    text_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    due_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True, index=True)
    status: Mapped[str] = mapped_column(String(16), default="open", index=True)  # open | done | dismissed
    auto: Mapped[bool | None] = mapped_column(Boolean, nullable=True, default=True)
    task_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    reminder_message_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)
    done_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)


class PersonalPlanItem(Base):
    __tablename__ = "personal_plan_items"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    text_enc: Mapped[str] = mapped_column(Text)
    done: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(TZDateTime(), default=utcnow)


class WorkRoutine(Base):
    """Personal recurring task rule. Materialized only for its authenticated owner."""
    __tablename__ = "work_routines"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    title_enc: Mapped[str] = mapped_column(Text)
    interval_days: Mapped[int] = mapped_column(Integer)
    next_at: Mapped[datetime] = mapped_column(TZDateTime(), index=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class FlowTemplate(Base):
    __tablename__ = "flow_templates"
    id: Mapped[int] = mapped_column(primary_key=True)
    chat_id: Mapped[str] = mapped_column(ForeignKey("chats.id", ondelete="CASCADE"), index=True)
    name_enc: Mapped[str] = mapped_column(Text)
    approvers: Mapped[str] = mapped_column(Text)
    action: Mapped[str] = mapped_column(String(16))


class FlowRun(Base):
    __tablename__ = "flow_runs"
    id: Mapped[int] = mapped_column(primary_key=True)
    template_id: Mapped[int] = mapped_column(ForeignKey("flow_templates.id", ondelete="CASCADE"), index=True)
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    text_enc: Mapped[str] = mapped_column(Text)
    step: Mapped[int] = mapped_column(default=0)
    state: Mapped[str] = mapped_column(String(16), default="pending")
    starts_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)
    ends_at: Mapped[datetime | None] = mapped_column(TZDateTime(), nullable=True)
    message_id: Mapped[int | None] = mapped_column(ForeignKey("messages.id", ondelete="SET NULL"))
    task_id: Mapped[int | None] = mapped_column(ForeignKey("tasks.id", ondelete="SET NULL"))
    event_id: Mapped[int | None] = mapped_column(ForeignKey("events.id", ondelete="SET NULL"))
    history_enc: Mapped[str] = mapped_column(Text)
