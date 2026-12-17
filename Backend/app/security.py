"""Пароли, токены, шифрование данных в базе и подписанные ссылки на файлы."""
from __future__ import annotations

import base64
import hashlib
import hmac
import time
from datetime import datetime, timedelta, timezone
from functools import lru_cache

import bcrypt
import jwt
from cryptography.fernet import Fernet, InvalidToken

from .config import settings

ALGORITHM = "HS256"


# ---------- пароли ----------

def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8")[:72], bcrypt.gensalt(rounds=12)).decode()


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode("utf-8")[:72], password_hash.encode())
    except ValueError:
        return False


# ---------- JWT ----------

def create_access_token(user_id: str, token_version: int, session_id: str) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user_id,
        "ver": token_version,
        "sid": session_id,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=settings.access_token_minutes)).timestamp()),
        "typ": "access",
    }
    return jwt.encode(payload, settings.secret_key, algorithm=ALGORITHM)


def decode_access_token(token: str) -> dict | None:
    try:
        payload = jwt.decode(token, settings.secret_key, algorithms=[ALGORITHM])
    except jwt.PyJWTError:
        return None
    if payload.get("typ") != "access":
        return None
    return payload


# ---------- шифрование «at rest» ----------

@lru_cache
def _fernet() -> Fernet:
    raw = settings.encryption_key
    if raw:
        try:
            return Fernet(raw.encode())
        except (ValueError, TypeError):
            pass  # не Fernet-ключ: выведем ключ из строки
    material = (raw or settings.secret_key).encode()
    key = base64.urlsafe_b64encode(hashlib.sha256(b"messenger-at-rest:" + material).digest())
    return Fernet(key)


def encrypt_text(value: str | None) -> str | None:
    if value is None:
        return None
    return _fernet().encrypt(value.encode("utf-8")).decode()


def decrypt_text(value: str | None) -> str | None:
    if value is None:
        return None
    try:
        return _fernet().decrypt(value.encode()).decode("utf-8")
    except InvalidToken:
        return "⚠ Не удалось расшифровать сообщение"


def encrypt_bytes(value: bytes) -> bytes:
    return _fernet().encrypt(value)


def decrypt_bytes(value: bytes) -> bytes:
    return _fernet().decrypt(value)


# ---------- подписанные ссылки на файлы ----------
# <img src> не умеет отправлять заголовок Authorization, поэтому файлы отдаются
# по короткоживущей ссылке, подписанной HMAC и привязанной к конкретному пользователю.

def _file_sig(file_id: str, user_id: str, expires: int) -> str:
    msg = f"{file_id}:{user_id}:{expires}".encode()
    digest = hmac.new(settings.secret_key.encode(), msg, hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest[:18]).decode().rstrip("=")


def sign_file_link(file_id: str, user_id: str) -> str:
    # Округляем срок, чтобы ссылка была стабильной между запросами (кэш браузера).
    window = settings.file_link_minutes * 60
    expires = (int(time.time()) // window + 2) * window
    return f"/api/files/{file_id}?u={user_id}&e={expires}&s={_file_sig(file_id, user_id, expires)}"


def verify_file_link(file_id: str, user_id: str, expires: int, sig: str) -> bool:
    if expires < int(time.time()):
        return False
    return hmac.compare_digest(_file_sig(file_id, user_id, expires), sig)


# ---------- ссылки на аватары и фоны ----------
# Ссылка неизменна, пока не сменилась картинка (v — отпечаток), поэтому браузер
# кэширует её навсегда, а список чатов весит килобайты вместо мегабайт.

def media_digest(data: str) -> str:
    probe = f"{len(data)}:{data[:4096]}:{data[-4096:]}".encode()
    return hashlib.blake2b(probe, digest_size=6).hexdigest()


def _media_sig(kind: str, obj_id: str, version: str) -> str:
    digest = hmac.new(settings.secret_key.encode(), f"media:{kind}:{obj_id}:{version}".encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest[:12]).decode().rstrip("=")


def media_link(kind: str, obj_id: str, version: str | None) -> str | None:
    if not version:
        return None
    return f"/api/media/{kind}/{obj_id}?v={version}&s={_media_sig(kind, obj_id, version)}"


def verify_media_link(kind: str, obj_id: str, version: str, sig: str) -> bool:
    return hmac.compare_digest(_media_sig(kind, obj_id, version), sig)


def new_refresh_token() -> tuple[str, str]:
    """(токен для cookie, его sha256 для базы)."""
    import secrets

    token = secrets.token_urlsafe(48)
    return token, hash_refresh_token(token)


def hash_refresh_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def create_mfa_token(user_id: str) -> str:
    """Короткий билет «пароль верный, ждём код» — без доступа к API."""
    now = datetime.now(timezone.utc)
    payload = {"sub": user_id, "typ": "mfa", "iat": int(now.timestamp()), "exp": int((now + timedelta(minutes=5)).timestamp())}
    return jwt.encode(payload, settings.secret_key, algorithm=ALGORITHM)


def decode_mfa_token(token: str) -> str | None:
    try:
        payload = jwt.decode(token, settings.secret_key, algorithms=[ALGORITHM])
    except jwt.PyJWTError:
        return None
    return payload.get("sub") if payload.get("typ") == "mfa" else None


# Ответ прямо из push-уведомления: ключ привязан к сотруднику, чату и сообщению и живёт 3 дня.
REPLY_TTL = 3 * 24 * 3600


def _reply_sig(user_id: str, chat_id: str, message_id: int, expires: int) -> str:
    msg = f"push-reply:{user_id}:{chat_id}:{message_id}:{expires}".encode()
    return base64.urlsafe_b64encode(hmac.new(settings.secret_key.encode(), msg, hashlib.sha256).digest()).decode().rstrip("=")


def sign_reply_token(user_id: str, chat_id: str, message_id: int) -> str:
    expires = int(time.time()) + REPLY_TTL
    return f"{user_id}.{chat_id}.{message_id}.{expires}.{_reply_sig(user_id, chat_id, message_id, expires)}"


def verify_reply_token(token: str) -> tuple[str, str, int] | None:
    try:
        user_id, chat_id, message_id, expires, sig = token.split(".")
        mid, exp = int(message_id), int(expires)
    except ValueError:
        return None
    if exp < time.time() or not hmac.compare_digest(_reply_sig(user_id, chat_id, mid, exp), sig):
        return None
    return user_id, chat_id, mid


# ---------- вход без утечки по времени ----------
# Если логина нет, всё равно тратим время на bcrypt — иначе по скорости ответа
# можно перебором выяснить, какие логины существуют.

@lru_cache
def _dummy_hash() -> str:
    return hash_password("timing-equalizer-not-a-real-password")


def burn_password_check(password: str) -> None:
    verify_password(password, _dummy_hash())


# ---------- политика паролей ----------
# Самые частые пароли из утечек (длиной от 8 символов) + «клавиатурные» и русские варианты.
_COMMON = {
    "password", "password1", "password12", "password123", "password1234", "passw0rd", "p@ssw0rd", "p@ssword",
    "12345678", "123456789", "1234567890", "0123456789", "87654321", "11111111", "00000000", "12341234",
    "123123123", "123321123", "11223344", "1q2w3e4r", "1q2w3e4r5t", "q1w2e3r4", "1qaz2wsx", "zaq12wsx",
    "qwerty12", "qwerty123", "qwerty1234", "qwertyui", "qwertyuiop", "asdfghjk", "asdfghjkl", "zxcvbnm1",
    "qazwsxedc", "iloveyou", "sunshine", "princess", "football", "baseball", "superman", "trustno1",
    "letmein1", "welcome1", "welcome123", "admin123", "administrator", "changeme", "default1", "abc12345",
    "abcd1234", "monkey12", "dragon12", "master12", "computer", "internet", "michael1", "jennifer",
    "йцукенгш", "йцукенгшщз", "пароль123", "пароль12", "парольпароль", "qwerty2024", "qwerty2025", "qwerty2026",
}


def password_problem(password: str, *hints: str | None) -> str | None:
    """Почему пароль слабый (текст для пользователя) или None, если всё в порядке."""
    pw = password or ""
    low = pw.lower()
    if len(pw) < 8:
        return "Пароль должен быть не короче 8 символов"
    if low in _COMMON or low.rstrip("!.1") in _COMMON:
        return "Этот пароль слишком распространён и есть в базах утечек — придумайте другой"
    if len(set(low)) <= 2:
        return "Пароль из одного-двух повторяющихся символов легко подобрать"
    if low.isdigit() and len(pw) < 12:
        return "Пароль только из цифр должен быть не короче 12 символов — или добавьте буквы"
    for hint in hints:
        h = (hint or "").lower().split("@")[0].strip()
        if len(h) >= 4 and h in low:
            return "Пароль не должен содержать ваш логин, имя или почту"
    return None


# ---------- «Это не я»: ссылка из оповещения о новом входе ----------
NOT_ME_TTL = 7 * 24 * 3600


def _not_me_sig(user_id: str, session_id: str, expires: int) -> str:
    msg = f"not-me:{user_id}:{session_id}:{expires}".encode()
    return base64.urlsafe_b64encode(hmac.new(settings.secret_key.encode(), msg, hashlib.sha256).digest()[:24]).decode().rstrip("=")


def sign_not_me(user_id: str, session_id: str) -> str:
    expires = int(time.time()) + NOT_ME_TTL
    return f"{user_id}.{session_id}.{expires}.{_not_me_sig(user_id, session_id, expires)}"


def verify_not_me(token: str) -> tuple[str, str] | None:
    try:
        user_id, session_id, expires, sig = token.split(".")
        exp = int(expires)
    except ValueError:
        return None
    if exp < time.time() or not hmac.compare_digest(_not_me_sig(user_id, session_id, exp), sig):
        return None
    return user_id, session_id
