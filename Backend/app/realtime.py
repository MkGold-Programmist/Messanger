"""Мгновенное пробуждение long-poll запросов.

Как это работает:
1. Любая запись, затрагивающая чат (сообщение, реакция, прочтение, «печатает…»,
   состав участников), отслеживается событиями SQLAlchemy. В той же транзакции
   выполняется pg_notify('bastion', 'c:<chat_id>,…') — Postgres разошлёт сигнал
   ровно в момент COMMIT (и не разошлёт при откате).
2. В каждом экземпляре функции один фоновый поток держит прямое соединение с
   базой и слушает канал (LISTEN). Получив сигнал, он будит ждущие запросы
   этого экземпляра.
3. Плюс локальная шина: если отправитель и получатель попали в один экземпляр,
   пробуждение происходит без базы вообще.
Проверка «отпечатка» базы остаётся только страховкой (раз в несколько секунд).
"""
from __future__ import annotations

import asyncio
import logging
import os
import threading
import time
from dataclasses import dataclass, field

from sqlalchemy import event, text
from sqlalchemy.orm import Session

log = logging.getLogger("bastion.realtime")
CHANNEL = "bastion"


@dataclass(eq=False)
class Waiter:
    user_id: str
    chats: set[str]
    loop: asyncio.AbstractEventLoop
    event: asyncio.Event = field(default_factory=asyncio.Event)


_waiters: set[Waiter] = set()
_lock = threading.Lock()


def register(user_id: str, chats: set[str]) -> Waiter:
    w = Waiter(user_id=user_id, chats=chats, loop=asyncio.get_running_loop())
    with _lock:
        _waiters.add(w)
    ensure_listener()
    return w


def unregister(w: Waiter) -> None:
    with _lock:
        _waiters.discard(w)


def publish(chat_ids: set[str], user_ids: set[str]) -> None:
    """Разбудить ждущих в этом экземпляре (потокобезопасно)."""
    if not chat_ids and not user_ids:
        return
    with _lock:
        targets = [w for w in _waiters if w.user_id in user_ids or (w.chats & chat_ids)]
    for w in targets:
        try:
            w.loop.call_soon_threadsafe(w.event.set)
        except RuntimeError:
            pass  # цикл уже закрыт — запрос завершился


def _parse(payload: str) -> tuple[set[str], set[str]]:
    chats, users = set(), set()
    for part in payload.split(","):
        if part.startswith("c:"):
            chats.add(part[2:])
        elif part.startswith("u:"):
            users.add(part[2:])
    return chats, users


# ---------- сбор изменений из сессии SQLAlchemy ----------

def _collect(session: Session) -> tuple[set[str], set[str]]:
    from .models import Chat, ChatMember, Message
    from .models_extra import Call, CallSignal

    chats: set[str] = session.info.setdefault("rt_chats", set())
    users: set[str] = session.info.setdefault("rt_users", set())
    for obj in list(session.new) + list(session.dirty) + list(session.deleted):
        if isinstance(obj, Message):
            chats.add(obj.chat_id)
        elif isinstance(obj, ChatMember):
            chats.add(obj.chat_id)
            if obj in session.new or obj in session.deleted:
                users.add(obj.user_id)  # человек вступил/вышел — его список чатов изменился
        elif isinstance(obj, Chat):
            chats.add(obj.id)
        elif isinstance(obj, Call):
            users.update((obj.caller_id, obj.callee_id))  # звонок начался/ответили/завершён
        elif isinstance(obj, CallSignal):
            users.add(obj.to_user)
    return chats, users


@event.listens_for(Session, "before_flush")
def _before_flush(session, _ctx, _instances):
    _collect(session)


@event.listens_for(Session, "after_flush")
def _after_flush(session, _ctx):
    chats = session.info.get("rt_chats") or set()
    users = session.info.get("rt_users") or set()
    sent = session.info.setdefault("rt_sent", set())
    fresh = [f"c:{c}" for c in chats if f"c:{c}" not in sent] + [f"u:{u}" for u in users if f"u:{u}" not in sent]
    if not fresh or session.get_bind().dialect.name != "postgresql":
        return
    sent.update(fresh)
    # Сигнал уходит вместе с COMMIT; при откате не уйдёт. Payload ограничен 8000 байт.
    batch, size = [], 0
    for item in fresh:
        if size + len(item) > 7000:
            session.connection().execute(text("SELECT pg_notify(:ch, :p)"), {"ch": CHANNEL, "p": ",".join(batch)})
            batch, size = [], 0
        batch.append(item)
        size += len(item) + 1
    if batch:
        session.connection().execute(text("SELECT pg_notify(:ch, :p)"), {"ch": CHANNEL, "p": ",".join(batch)})


@event.listens_for(Session, "after_commit")
def _after_commit(session):
    chats = session.info.pop("rt_chats", set())
    users = session.info.pop("rt_users", set())
    session.info.pop("rt_sent", None)
    publish(chats, users)  # локальная шина: мгновенно, без базы


@event.listens_for(Session, "after_rollback")
def _after_rollback(session):
    for key in ("rt_chats", "rt_users", "rt_sent"):
        session.info.pop(key, None)


# ---------- слушатель Postgres (один поток на экземпляр) ----------

_listener: threading.Thread | None = None
_listener_ok_at = 0.0


def listener_healthy() -> bool:
    return time.monotonic() - _listener_ok_at < 12


def _direct_url() -> str | None:
    from .config import settings

    url = os.getenv("DATABASE_URL_DIRECT") or settings.database_url
    if not url.startswith("postgresql"):
        return None
    # LISTEN не работает через пулер в режиме транзакций (PgBouncer), нужен прямой хост.
    # У Neon прямой хост — тот же адрес без суффикса «-pooler».
    url = url.replace("-pooler.", ".")
    return url.replace("postgresql+psycopg://", "postgresql://")


def _listen_forever(url: str) -> None:
    global _listener_ok_at
    import psycopg

    delay = 1.0
    while True:
        try:
            with psycopg.connect(url, autocommit=True, connect_timeout=10) as conn:
                conn.execute(f"LISTEN {CHANNEL}")
                _listener_ok_at = time.monotonic()
                delay = 1.0
                while True:
                    for note in conn.notifies(timeout=5.0):
                        chats, users = _parse(note.payload)
                        publish(chats, users)
                    _listener_ok_at = time.monotonic()
                    conn.execute("SELECT 1")  # заодно проверяем, что соединение живо
        except Exception as exc:  # noqa: BLE001 — переподключаемся при любой ошибке
            log.warning("realtime listener reconnect: %s", exc)
            time.sleep(delay)
            delay = min(delay * 2, 30)


def ensure_listener() -> None:
    global _listener
    if _listener is not None and _listener.is_alive():
        return
    url = _direct_url()
    if not url:
        return
    with _lock:
        if _listener is not None and _listener.is_alive():
            return
        _listener = threading.Thread(target=_listen_forever, args=(url,), name="bastion-listen", daemon=True)
        _listener.start()
