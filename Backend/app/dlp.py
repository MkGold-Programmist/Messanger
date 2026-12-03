"""DLP — защита от утечек: поиск чувствительных данных в тексте сообщения.

Те же правила работают в браузере (предупреждение до отправки) и на сервере
(блокировка по политике компании и запись в журнал аудита).
"""
from __future__ import annotations

import re

_CARD = re.compile(r"(?<!\d)(?:\d[ -]?){13,19}(?!\d)")
_ACCOUNT = re.compile(r"(?<!\d)\d{20}(?!\d)")
_IBAN = re.compile(r"\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b")
_PASSWORD = re.compile(r"(?:парол[ья]|password|passwd|pwd|pass)\s*[:=—-]\s*\S{4,}", re.IGNORECASE)
_SECRET = re.compile(
    r"\b(?:sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}|xox[abpr]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})"
)
_PRIVATE_KEY = re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----")
_PASSPORT = re.compile(r"паспорт\D{0,20}\d{2}\s?\d{2}\s?\d{6}", re.IGNORECASE)

LABELS = {
    "card": "номер банковской карты",
    "account": "номер банковского счёта",
    "iban": "IBAN",
    "password": "пароль",
    "secret": "ключ доступа или токен",
    "private_key": "закрытый ключ",
    "passport": "паспортные данные",
}


def _luhn(digits: str) -> bool:
    total, alt = 0, False
    for ch in reversed(digits):
        d = int(ch)
        if alt:
            d *= 2
            if d > 9:
                d -= 9
        total += d
        alt = not alt
    return total % 10 == 0


def scan(text: str | None) -> list[str]:
    """Типы найденных чувствительных данных (без самих значений)."""
    if not text:
        return []
    found: list[str] = []
    for m in _CARD.finditer(text):
        digits = re.sub(r"\D", "", m.group())
        if 13 <= len(digits) <= 19 and _luhn(digits):
            found.append("card")
            break
    if _ACCOUNT.search(text):
        found.append("account")
    if _IBAN.search(text):
        found.append("iban")
    if _PASSWORD.search(text):
        found.append("password")
    if _SECRET.search(text):
        found.append("secret")
    if _PRIVATE_KEY.search(text):
        found.append("private_key")
    if _PASSPORT.search(text):
        found.append("passport")
    return found
