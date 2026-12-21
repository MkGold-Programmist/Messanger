"""CompWork — корпоративный мессенджер. FastAPI-бэкенд."""
from __future__ import annotations

import os
import time

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from starlette.exceptions import HTTPException
from starlette.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse

from .config import settings
from .i18n import Phrase, language_for, render, tr
from . import realtime  # noqa: F401  регистрирует события мгновенного пробуждения
from .routers import admin, ai, auth, bots, calendar, calls, chats, commitments, crm, work, extras, files, flows, media, messages, push, recovery, social, stories, tasks, timeman, topics, users, vitals

_PROD = bool(os.getenv("VERCEL")) and not settings.debug

app = FastAPI(
    title="CompWork Messenger API",
    version="2.0.0",
    description="Закрытый мессенджер для компаний: личные чаты, группы, шифрование данных в базе, журнал аудита.",
    # На проде схема API не публикуется: меньше подсказок для автоматических сканеров.
    docs_url=None if _PROD else "/api/docs",
    redoc_url=None,
    openapi_url=None if _PROD else "/api/openapi.json",
    # Встроенная телеметрия FastAPI падает на старой версии OpenTelemetry из среды Vercel
    # (get_logger() с лишними аргументами → 500 на каждый запрос). Нам она не нужна.
    telemetry={"tracing": False, "metrics": False, "logs": False},
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=False,  # для запросов с cookie используется прокси того же origin
    allow_methods=["*"],
    allow_headers=["*"],
    max_age=600,
)


app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=5)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    started = time.perf_counter()
    response = await call_next(request)
    # Server-Timing видно во вкладке Network браузера — удобно ловить медленные запросы.
    response.headers["Server-Timing"] = f"app;dur={(time.perf_counter() - started) * 1000:.0f}"
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()")
    response.headers.setdefault("Cross-Origin-Opener-Policy", "same-origin")
    if "content-security-policy" not in response.headers and response.headers.get("content-type", "").startswith("application/json"):
        # Ответ API — это данные, а не страница: даже открытый напрямую, он ничего не выполнит.
        response.headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'"
    if request.url.path in ("/", "/api") or (
        request.url.path.startswith("/api/") and not request.url.path.startswith(("/api/files/", "/api/media/"))
    ):
        response.headers.setdefault("Cache-Control", "no-store")
    return response


_ERROR_CODES = {
    "Ссылка недействительна или устарела. Запросите новую.": "invalid_reset_link",
    "Вход устарел. Введите пароль ещё раз.": "login_expired",
}


@app.exception_handler(HTTPException)
async def http_error(request: Request, exc: HTTPException):
    language = language_for(request)
    detail = exc.detail
    content = {}
    if isinstance(detail, Phrase):
        detail = render(language, detail)
    elif isinstance(detail, str):
        if detail in _ERROR_CODES:
            content["code"] = _ERROR_CODES[detail]
        detail = tr(language, detail)
    elif isinstance(detail, dict) and isinstance(detail.get("message"), str):
        detail = {**detail, "message": tr(language, detail["message"])}
    return JSONResponse({"detail": detail, **content}, status_code=exc.status_code, headers=exc.headers)


@app.exception_handler(RequestValidationError)
async def validation_handler(request: Request, exc: RequestValidationError):
    # Отдаём понятное сообщение для интерфейса вместо сырого списка ошибок.
    first = exc.errors()[0] if exc.errors() else {}
    msg = str(first.get("msg", "Некорректные данные")).removeprefix("Value error, ")
    kind = first.get("type")
    language = language_for(request)
    ctx = first.get("ctx", {})
    if kind == "value_error":
        msg = tr(language, msg)
    elif kind in ("string_too_short", "string_too_long"):
        short = kind == "string_too_short"
        msg = tr(language, "Минимальная длина: {n}" if short else "Максимальная длина: {n}", n=ctx.get("min_length" if short else "max_length"))
    else:
        msg = tr(language, "Обязательное поле" if kind == "missing" else "Недопустимое значение")
    field = ".".join(str(p) for p in first.get("loc", [])[1:])
    return JSONResponse(status_code=422, content={"detail": msg, "field": field})


@app.get("/")
@app.get("/api")
@app.get("/api/health")
def health():
    """Проверка живости + доступности базы (без раскрытия адреса и пароля)."""
    from sqlalchemy import text

    from .database import engine, init_db

    db_status = "ok"
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        init_db()
    except Exception as exc:  # noqa: BLE001 — нужен понятный ответ, а не 500
        db_status = f"error: {type(exc).__name__}"
    # Канал мгновенной доставки: listen — сигналы Postgres работают, fallback — частая проверка базы.
    realtime.ensure_listener()
    live = "listen" if realtime.listener_healthy() else ("fallback" if engine.dialect.name == "postgresql" else "local")
    return {
        "status": "ok" if db_status == "ok" else "degraded",
        "database": db_status,
        "dialect": engine.dialect.name,
        "realtime": live,
        "service": "bastion-messenger",
        "version": app.version,
    }


@app.get("/api/ready")
def readiness():
    report = health()
    return JSONResponse(report, status_code=200 if report["status"] == "ok" else 503)


for module in (flows, auth, users, chats, messages, files, media, push, admin, tasks, crm, commitments, work, calendar, timeman, extras, social, stories, bots, calls, ai, topics, recovery, vitals):
    app.include_router(module.router)
