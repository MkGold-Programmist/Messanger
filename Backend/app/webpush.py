"""Web Push без внешних библиотек: шифрование RFC 8291 (aes128gcm) и подпись VAPID (RFC 8292).

Содержимое уведомления шифруется ключами конкретного браузера, поэтому
push-сервис (Google, Mozilla, Apple) не может прочитать текст.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import struct
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from functools import lru_cache
from urllib.parse import urlsplit

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers.aead import AESGCM


def b64u(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def unb64u(data: str) -> bytes:
    return base64.urlsafe_b64decode(data + "=" * (-len(data) % 4))


# ---------- VAPID ----------

@lru_cache
def vapid_private_key() -> ec.EllipticCurvePrivateKey | None:
    raw = os.getenv("VAPID_PRIVATE_KEY", "").strip()
    if not raw:
        return None
    if "BEGIN" in raw:
        return serialization.load_pem_private_key(raw.encode(), password=None)
    return ec.derive_private_key(int.from_bytes(unb64u(raw), "big"), ec.SECP256R1())


def vapid_public_key() -> str | None:
    key = vapid_private_key()
    if key is None:
        return None
    return b64u(key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint))


def generate_vapid_keys() -> tuple[str, str]:
    """(приватный, публичный) в base64url — для переменных окружения."""
    key = ec.generate_private_key(ec.SECP256R1())
    private = b64u(key.private_numbers().private_value.to_bytes(32, "big"))
    public = b64u(key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint))
    return private, public


def _vapid_header(endpoint: str) -> str:
    parts = urlsplit(endpoint)
    claims = {
        "aud": f"{parts.scheme}://{parts.netloc}",
        "exp": int(time.time()) + 12 * 3600,
        "sub": os.getenv("VAPID_SUBJECT", "mailto:admin@bastion.local"),
    }
    token = jwt.encode(claims, vapid_private_key(), algorithm="ES256")
    return f"vapid t={token}, k={vapid_public_key()}"


# ---------- шифрование aes128gcm ----------

def _hkdf_expand(prk: bytes, info: bytes, length: int) -> bytes:
    return hmac.new(prk, info + b"\x01", hashlib.sha256).digest()[:length]


def encrypt(payload: bytes, p256dh: str, auth: str, _private: ec.EllipticCurvePrivateKey | None = None, _salt: bytes | None = None) -> bytes:
    """_private и _salt задаются только в тестах (вектор из RFC 8291, приложение A)."""
    ua_public = unb64u(p256dh)
    auth_secret = unb64u(auth)
    as_private = _private or ec.generate_private_key(ec.SECP256R1())
    as_public = as_private.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    ua_key = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), ua_public)
    shared = as_private.exchange(ec.ECDH(), ua_key)

    prk_key = hmac.new(auth_secret, shared, hashlib.sha256).digest()
    ikm = _hkdf_expand(prk_key, b"WebPush: info\x00" + ua_public + as_public, 32)
    salt = _salt or os.urandom(16)
    prk = hmac.new(salt, ikm, hashlib.sha256).digest()
    cek = _hkdf_expand(prk, b"Content-Encoding: aes128gcm\x00", 16)
    nonce = _hkdf_expand(prk, b"Content-Encoding: nonce\x00", 12)

    ciphertext = AESGCM(cek).encrypt(nonce, payload + b"\x02", None)
    header = salt + struct.pack("!L", 4096) + bytes([len(as_public)]) + as_public
    return header + ciphertext


# ---------- отправка ----------

@dataclass
class Target:
    endpoint: str
    p256dh: str
    auth: str


def send_one(target: Target, data: dict, ttl: int = 86400) -> int:
    """Возвращает HTTP-статус push-сервиса (0 — сетевая ошибка)."""
    try:
        body = encrypt(json.dumps(data, ensure_ascii=False).encode(), target.p256dh, target.auth)
    except ValueError:
        # Некорректный ключ делает непригодной только одну подписку.
        return 410
    req = urllib.request.Request(
        target.endpoint,
        data=body,
        method="POST",
        headers={
            "Content-Encoding": "aes128gcm",
            "Content-Type": "application/octet-stream",
            "TTL": str(ttl),
            "Urgency": "high",
            "Authorization": _vapid_header(target.endpoint),
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=6) as resp:
            return resp.status
    except urllib.error.HTTPError as exc:
        return exc.code
    except (urllib.error.URLError, TimeoutError, OSError):
        return 0


def send_many(jobs: list[tuple[Target, dict]]) -> list[int]:
    if not jobs or vapid_private_key() is None:
        return []
    with ThreadPoolExecutor(max_workers=min(8, len(jobs))) as pool:
        return list(pool.map(lambda j: send_one(*j), jobs))
