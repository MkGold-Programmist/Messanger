from __future__ import annotations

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
    # Serverless (Vercel): соединения не переживают вызов, поэтому пул не держим.
    # prepare_threshold=None — иначе пулер в режиме transaction (Supabase :6543, Neon pooler) ломает prepared statements.
    return create_engine(url, poolclass=NullPool, pool_pre_ping=True, connect_args={"prepare_threshold": None})


engine = make_engine(settings.database_url)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)

_initialized = False


def init_db() -> None:
    global _initialized
    if _initialized:
        return
    from . import models  # noqa: F401  регистрируем модели

    Base.metadata.create_all(bind=engine)
    _add_missing_columns()
    _initialized = True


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


def get_db() -> Iterator[Session]:
    init_db()
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
