"""Настройки приложения. Всё берётся из переменных окружения (Vercel → Settings → Environment Variables)."""
from __future__ import annotations

import os
from dataclasses import dataclass, field


def _bool(name: str, default: bool) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _database_url() -> str:
    url = os.getenv("DATABASE_URL") or os.getenv("POSTGRES_URL") or ""
    if not url:
        # Локальная разработка. На Vercel файловая система временная — там нужен Postgres.
        base = "/tmp" if os.getenv("VERCEL") else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        return f"sqlite:///{os.path.join(base, 'messenger.db')}"
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    return url


@dataclass(frozen=True)
class Settings:
    database_url: str = field(default_factory=_database_url)
    secret_key: str = field(default_factory=lambda: os.getenv("SECRET_KEY", "dev-secret-change-me-please-0123456789"))
    # Отдельный ключ для шифрования сообщений и файлов в базе. Если не задан — выводится из SECRET_KEY.
    encryption_key: str = field(default_factory=lambda: os.getenv("ENCRYPTION_KEY", ""))
    access_token_minutes: int = field(default_factory=lambda: int(os.getenv("ACCESS_TOKEN_MINUTES", str(60 * 24 * 7))))
    file_link_minutes: int = field(default_factory=lambda: int(os.getenv("FILE_LINK_MINUTES", "60")))
    max_file_mb: float = field(default_factory=lambda: float(os.getenv("MAX_FILE_MB", "4")))
    cors_origins: list[str] = field(
        default_factory=lambda: [o.strip() for o in os.getenv("CORS_ORIGINS", "*").split(",") if o.strip()]
    )
    # Код первичной настройки: если задан, первый (владелец) может зарегистрироваться только с ним.
    setup_code: str = field(default_factory=lambda: os.getenv("SETUP_CODE", ""))
    online_window_seconds: int = 60
    max_login_attempts: int = 5
    lock_minutes: int = 15
    debug: bool = field(default_factory=lambda: _bool("DEBUG", False))


settings = Settings()
