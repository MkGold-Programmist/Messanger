from __future__ import annotations

import hashlib
import os
from collections.abc import Iterator

from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.pool import NullPool

from .config import settings


class Base(DeclarativeBase):
    pass


def make_engine(url: str):
    if url.startswith("sqlite"):
        engine = create_engine(url, connect_args={"check_same_thread": False})

        @event.listens_for(engine, "connect")
        def _sqlite_pragmas(dbapi_connection, _record):  # pragma: no cover - инфраструктура
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.execute("PRAGMA journal_mode=WAL")
            cursor.close()

        return engine
    # Vercel Fluid переиспользует экземпляр функции между запросами, поэтому держим
    # маленький пул: новое TLS-соединение с Postgres стоит 100–300 мс на каждый запрос.
    # pool_recycle — пулеры (Supabase/Neon) сами закрывают простаивающие соединения.
    # prepare_threshold=None — иначе пулер в режиме transaction ломает prepared statements.
    if os.getenv("DB_NULLPOOL") == "1":
        return create_engine(url, poolclass=NullPool, connect_args={"prepare_threshold": None})
    return create_engine(
        url,
        pool_size=3,
        max_overflow=4,
        pool_recycle=240,
        pool_pre_ping=True,
        pool_timeout=10,
        connect_args={"prepare_threshold": None, "connect_timeout": 10},
    )


engine = make_engine(settings.database_url)

if os.getenv("VERCEL"):
    # Для диагностики задержек: только хост и регион функции, без логина и пароля.
    print(f"[bastion] db_host={engine.url.host} function_region={os.getenv('VERCEL_REGION', '?')}", flush=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)

_initialized = False


def init_db() -> None:
    global _initialized
    if _initialized:
        return
    from . import models, models_extra, models_work  # noqa: F401  регистрируем модели

    # Быстрый старт: схема описывается отпечатком (таблицы + колонки). Если в базе
    # записан тот же отпечаток, пропускаем create_all и инспекцию — это одна
    # строка вместо десятков служебных запросов на каждом «холодном» старте.
    from sqlalchemy import text

    fingerprint = schema_fingerprint()
    try:
        with engine.connect() as conn:
            row = conn.execute(text("SELECT value FROM bastion_meta WHERE key = 'schema'")).first()
        if row and row[0] == fingerprint:
            _initialized = True
            return
    except Exception:  # noqa: BLE001 — таблицы ещё нет
        pass

    Base.metadata.create_all(bind=engine)
    _add_missing_columns()
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM bastion_meta WHERE key = 'schema'"))
        conn.execute(text("INSERT INTO bastion_meta (key, value) VALUES ('schema', :v)"), {"v": fingerprint})
    _initialized = True


def schema_fingerprint() -> str:
    parts = [
        f"{t.name}:{','.join(sorted(c.name for c in t.columns))}:{','.join(sorted(i.name for i in t.indexes if i.name))}"
        for t in sorted(Base.metadata.sorted_tables, key=lambda t: t.name)
    ]
    return hashlib.sha256("|".join(parts).encode()).hexdigest()[:32]


def _add_missing_columns() -> None:
    """Мини-миграция: create_all не добавляет новые колонки в уже существующие таблицы.

    Новые поля моделей всегда nullable, поэтому их можно безопасно добавить через ALTER TABLE.
    """
    from sqlalchemy import inspect, text

    inspector = inspect(engine)
    existing_tables = set(inspector.get_table_names())
    with engine.begin() as conn:
        for table in Base.metadata.sorted_tables:
            if table.name not in existing_tables:
                continue
            present = {c["name"] for c in inspector.get_columns(table.name)}
            for column in table.columns:
                if column.name in present or not column.nullable:
                    continue
                ddl_type = column.type.compile(dialect=engine.dialect)
                conn.execute(text(f'ALTER TABLE "{table.name}" ADD COLUMN "{column.name}" {ddl_type}'))
    # Retain the newest reaction per participant before enforcing the unique index.
    if 'reactions' in existing_tables:
        with engine.begin() as conn:
            if not any(i['name'] == 'uq_reaction_user_message' for i in inspect(conn).get_indexes('reactions')):
                conn.execute(text('DELETE FROM reactions WHERE id NOT IN (SELECT MAX(id) FROM reactions GROUP BY message_id, user_id)'))
    # Новые индексы в уже существующих таблицах (create_all их тоже не создаёт).
    with engine.begin() as conn:
        for table in Base.metadata.sorted_tables:
            if table.name not in existing_tables:
                continue
            if table.name == "messages" and not any(i["name"] == "uq_messages_client" for i in inspect(conn).get_indexes("messages")):
                # Preserve duplicate historical rows and their references. Retries resolve to the oldest.
                conn.execute(text("""
                    UPDATE messages SET client_id = NULL WHERE id IN (
                        SELECT id FROM (
                            SELECT id, ROW_NUMBER() OVER (
                                PARTITION BY chat_id, sender_id, client_id ORDER BY id
                            ) AS ordinal FROM messages WHERE client_id IS NOT NULL
                        ) ranked WHERE ordinal > 1
                    )
                """))
            have = {i["name"] for i in inspect(conn).get_indexes(table.name)}
            for index in table.indexes:
                if index.name and index.name not in have:
                    index.create(bind=conn, checkfirst=True)


def get_db() -> Iterator[Session]:
    init_db()
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
