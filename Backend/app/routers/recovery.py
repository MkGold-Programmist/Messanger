"""Восстановление пароля: письмо со ссылкой, одноразовый токен, запасной путь через администратора.

Безопасность:
• ответ на «Забыли пароль?» всегда одинаковый — по нему нельзя узнать, есть ли такой сотрудник;
• письмо уходит в фоне, после ответа: время ответа тоже ничего не выдаёт;
• в базе хранится только SHA-256 токена; ссылка одноразовая и живёт 30 минут;
• после смены пароля все сеансы и access-токены закрываются, приходит письмо «пароль изменён»;
• адрес сайта в письме берётся из настроек, а не из заголовков запроса (защита от подмены домена).
"""
from __future__ import annotations

import hashlib
import logging
import secrets
from datetime import timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session

from .. import mailer
from ..database import get_db
from ..deps import audit, client_ip, get_workspace, require_admin
from ..models import AuditLog, PasswordReset, User, UserSession, utcnow
from ..schemas import ForgotIn, ResetIn
from ..security import password_problem, hash_password
from ..services import iso

router = APIRouter(prefix="/api", tags=["recovery"])
log = logging.getLogger("compwork.recovery")

LINK_MINUTES = 30
ADMIN_LINK_HOURS = 24
PER_USER_HOUR = 3
PER_IP_HOUR = 10


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _new_reset(db: Session, user: User, request: Request, *, minutes: int, created_by: str | None = None) -> str:
    token = secrets.token_urlsafe(32)
    now = utcnow()
    db.add(PasswordReset(user_id=user.id, token_hash=_hash(token), created_by=created_by, ip=client_ip(request), created_at=now, expires_at=now + timedelta(minutes=minutes)))
    return token


def _send_safely(cfg: mailer.MailConfig, to: str, subject: str, text: str, html: str, company: str) -> None:
    try:
        mailer.send(cfg, to, subject, text, html, company)
    except mailer.MailError as exc:  # письмо не ушло — пользователь увидит то же сообщение, админ — в журнале сервера
        log.warning("password mail to %s failed: %s", to.split("@")[-1], exc)


def email_enabled(db: Session) -> bool:
    ws = get_workspace(db)
    cfg = mailer.config(ws)
    return cfg is not None and cfg.app_url is not None


@router.post("/auth/forgot")
def forgot(data: ForgotIn, request: Request, background: BackgroundTasks, db: Session = Depends(get_db)):
    ws = get_workspace(db)
    cfg = mailer.config(ws)
    enabled = cfg is not None and cfg.app_url is not None
    ip = client_ip(request)
    if ip:
        recent = db.scalar(
            select(func.count(AuditLog.id)).where(AuditLog.ip == ip, AuditLog.action == "auth.reset_requested", AuditLog.created_at > utcnow() - timedelta(hours=1))
        ) or 0
        if recent >= PER_IP_HOUR:
            raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Слишком много запросов. Попробуйте через час.")
    ident = data.email.strip().lower().lstrip("@")
    user = db.execute(select(User).where(or_(User.email == ident, User.username == ident))).scalar_one_or_none()
    audit(db, request, user, "auth.reset_requested", ident[:120])
    if enabled and user is not None and user.is_active:
        sent_recently = db.scalar(
            select(func.count(PasswordReset.id)).where(PasswordReset.user_id == user.id, PasswordReset.created_at > utcnow() - timedelta(hours=1))
        ) or 0
        if sent_recently < PER_USER_HOUR:
            token = _new_reset(db, user, request, minutes=LINK_MINUTES)
            subject, text, html = mailer.reset_email(ws.name, user.display_name, f"{cfg.app_url}/reset?token={token}", LINK_MINUTES, user.language)
            background.add_task(_send_safely, cfg, user.email, subject, text, html, ws.name)
    db.commit()
    # Одинаковый ответ для существующих и несуществующих адресов.
    return {"ok": True, "email_enabled": enabled}


def _valid_reset(db: Session, token: str) -> tuple[PasswordReset, User]:
    bad = HTTPException(status.HTTP_400_BAD_REQUEST, "Ссылка недействительна или устарела. Запросите новую.")
    row = db.execute(select(PasswordReset).where(PasswordReset.token_hash == _hash(token))).scalar_one_or_none()
    if row is None or row.used_at is not None or row.expires_at <= utcnow():
        raise bad
    user = db.get(User, row.user_id)
    if user is None or not user.is_active:
        raise bad
    return row, user


@router.get("/auth/reset/check")
def check_reset(token: str = Query(min_length=20, max_length=200), db: Session = Depends(get_db)):
    row, user = _valid_reset(db, token)
    # Имя — чтобы человек видел, чей пароль меняет; почту показываем частично.
    name, _, domain = user.email.partition("@")
    masked = (name[:2] + "•" * max(1, len(name) - 2)) + "@" + domain
    return {"display_name": user.display_name, "email": masked, "expires_at": iso(row.expires_at)}


@router.post("/auth/reset")
def reset_password(data: ResetIn, request: Request, background: BackgroundTasks, db: Session = Depends(get_db)):
    row, user = _valid_reset(db, data.token)
    if data.password.strip() != data.password or len(set(data.password)) < 4:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Пароль слишком простой")
    weak = password_problem(data.password, user.username, user.email, user.display_name)
    if weak:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, weak)
    now = utcnow()
    user.password_hash = hash_password(data.password)
    user.token_version += 1  # все выданные access-токены перестают работать сразу
    user.failed_logins = 0
    user.locked_until = None
    db.execute(update(UserSession).where(UserSession.user_id == user.id, UserSession.revoked_at.is_(None)).values(revoked_at=now))
    db.execute(update(PasswordReset).where(PasswordReset.user_id == user.id, PasswordReset.used_at.is_(None)).values(used_at=now))
    audit(db, request, user, "auth.password_reset", user.username)
    db.commit()
    ws = get_workspace(db)
    cfg = mailer.config(ws)
    if cfg is not None:
        subject, text, html = mailer.changed_email(ws.name, user.display_name, client_ip(request), user.language)
        background.add_task(_send_safely, cfg, user.email, subject, text, html, ws.name)
    return {"ok": True, "username": user.username}


# ---------- администратор ----------


@router.post("/admin/users/{user_id}/reset-link")
def admin_reset_link(user_id: str, request: Request, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    """Запасной путь, если почта не настроена: ссылку выдаёт администратор (лично, в мессенджере)."""
    target = db.get(User, user_id)
    if target is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Пользователь не найден")
    if target.id == admin.id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Свой пароль меняйте в настройках")
    if target.role == "owner" or (target.role == "admin" and admin.role != "owner"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Недостаточно прав")
    if not target.is_active:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Сначала разблокируйте сотрудника")
    token = _new_reset(db, target, request, minutes=ADMIN_LINK_HOURS * 60, created_by=admin.id)
    audit(db, request, admin, "admin.reset_link", target.username)
    db.commit()
    base = mailer.app_url(get_workspace(db))
    path = f"/reset?token={token}"
    return {"path": path, "link": f"{base}{path}" if base else None, "hours": ADMIN_LINK_HOURS}


@router.post("/admin/mail/test")
def test_mail(request: Request, admin: User = Depends(require_admin), db: Session = Depends(get_db)):
    ws = get_workspace(db)
    cfg = mailer.config(ws)
    if cfg is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Укажите сервер SMTP и адрес отправителя")
    subject, text, html = mailer.test_email(ws.name, admin.language)
    try:
        mailer.send(cfg, admin.email, subject, text, html, ws.name)
    except mailer.MailError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, str(exc)) from exc
    audit(db, request, admin, "admin.mail_test", cfg.host)
    db.commit()
    return {"ok": True, "to": admin.email, "app_url_set": cfg.app_url is not None}
