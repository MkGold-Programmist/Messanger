"""Настройки приложения. Всё берётся из переменных окружения (Vercel → Settings → Environment Variables)."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from urllib.parse import urlsplit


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
    return normalize_postgres_url(url)


def normalize_postgres_url(url: str) -> str:
    """Приводит любую строку Postgres к драйверу psycopg 3.

    Принимает postgres://, postgresql://, postgresql+psycopg2://, postgresql+psycopg://,
    а также строки пулера Supabase с параметром pgbouncer=true (psycopg его не понимает).
    """
    from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

    for prefix in ("postgres://", "postgresql://", "postgresql+psycopg2://", "postgresql+psycopg://"):
        if url.startswith(prefix):
            url = "postgresql+psycopg://" + url[len(prefix):]
            break
    else:
        return url
    parts = urlsplit(url)
    query = [(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True) if k.lower() not in {"pgbouncer", "connection_limit", "pool_timeout"}]
    return urlunsplit(parts._replace(query=urlencode(query)))


_DEV_SECRET = "dev-secret-change-me-please-0123456789"


@dataclass(frozen=True)
class Settings:
    database_url: str = field(default_factory=_database_url)
    secret_key: str = field(default_factory=lambda: os.getenv("SECRET_KEY") or _DEV_SECRET)
    # Отдельный ключ для шифрования сообщений и файлов в базе. Если не задан — выводится из SECRET_KEY.
    encryption_key: str = field(default_factory=lambda: os.getenv("ENCRYPTION_KEY", ""))
    # Access-токен живёт только в памяти вкладки и недолго; длинный — refresh в httpOnly-cookie.
    access_token_minutes: int = field(default_factory=lambda: int(os.getenv("ACCESS_TOKEN_MINUTES", "15")))
    refresh_days: int = field(default_factory=lambda: int(os.getenv("REFRESH_DAYS", "30")))
    file_link_minutes: int = field(default_factory=lambda: int(os.getenv("FILE_LINK_MINUTES", "60")))
    max_file_mb: float = field(default_factory=lambda: float(os.getenv("MAX_FILE_MB", "4")))
    # Большие файлы загружаются частями, поэтому лимит Vercel на запрос их не касается.
    max_upload_mb: float = field(default_factory=lambda: float(os.getenv("MAX_UPLOAD_MB", "50")))
    chunk_bytes: int = 3 * 1024 * 1024
    cors_origins: list[str] = field(default_factory=lambda: _cors_origins())
    # Код первичной настройки: если задан, первый (владелец) может зарегистрироваться только с ним.
    setup_code: str = field(default_factory=lambda: os.getenv("SETUP_CODE", ""))
    online_window_seconds: int = 60
    audit_retention_days: int = field(default_factory=lambda: int(os.getenv("AUDIT_RETENTION_DAYS", "365")))
    housekeeping_seconds: float = field(default_factory=lambda: float(os.getenv("HOUSEKEEPING_SECONDS", "8")))
    max_login_attempts: int = 5
    lock_minutes: int = 15
    debug: bool = field(default_factory=lambda: _bool("DEBUG", False))

    def __post_init__(self):
        if os.getenv("VERCEL") or not self.database_url.startswith("sqlite"):
            if self.secret_key.strip() == _DEV_SECRET or len(self.secret_key.strip().encode()) < 32:
                raise ValueError("Для Vercel и PostgreSQL задайте случайный SECRET_KEY длиной не менее 32 байт")


def _cors_origins() -> list[str]:
    """CORS_ORIGINS плюс собственный фронтенд (APP_URL): ему нужен прямой доступ к API,
    например чтобы сервер видел настоящий IP при проверке офисной сети."""
    origins = [o.strip().rstrip("/") for o in os.getenv("CORS_ORIGINS", "*").split(",") if o.strip()]
    app = urlsplit(os.getenv("APP_URL", "").strip())
    if "*" not in origins and app.scheme in ("http", "https") and app.netloc:
        own = f"{app.scheme}://{app.netloc}"
        if own not in origins:
            origins.append(own)
    return origins


settings = Settings()
