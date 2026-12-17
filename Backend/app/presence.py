"""Проверка присутствия в офисе.

Ни один сигнал из браузера не доказывает присутствие на 100 %, поэтому их несколько,
от сильного к слабому:

* qr   — одноразовый код с экрана-киоска на входе (меняется каждые 20 с, живёт ~1 мин);
* wifi — запрос пришёл с публичного IP офисной сети (подделать можно только VPN в офис);
* geo  — геопозиция устройства внутри геозоны офиса с учётом точности.

Координаты сотрудника не сохраняются: в журнал пишется только итог — метод,
расстояние до ближайшего офиса и точность.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import ipaddress
import math
import secrets
import time
from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import User
from .models_work import Absence, Office, TimePolicy

QR_PERIOD = 20  # секунд на один код
QR_WINDOWS = 3  # сколько предыдущих кодов ещё принимаем (≈ 1 минута на скан)
MAX_GEO_ACCURACY = 1000  # хуже — геопозиции не верим вовсе
GEO_SLACK = 100  # максимальная поправка на погрешность GPS, м
REMOTE_KINDS = {"remote": "Удалённо по графику", "trip": "Командировка"}


def new_secret() -> str:
    return secrets.token_urlsafe(24)


def get_policy(db: Session) -> TimePolicy:
    p = db.get(TimePolicy, 1)
    if p is None:
        p = TimePolicy(id=1, mode="soft", work_start="09:00", grace_minutes=10, auto_close_hours=14, verify_finish=True)
        db.add(p)
        db.flush()
    return p


def offices(db: Session) -> list[Office]:
    return list(db.execute(select(Office).order_by(Office.id)).scalars())


# ---------- сеть ----------


def parse_networks(text: str | None) -> list[ipaddress._BaseNetwork]:
    out = []
    for raw in (text or "").replace(",", "\n").splitlines():
        line = raw.split("#")[0].strip()
        if not line:
            continue
        try:
            out.append(ipaddress.ip_network(line, strict=False))
        except ValueError:
            continue
    return out


def validate_networks(text: str | None) -> str | None:
    lines = []
    for raw in (text or "").replace(",", "\n").splitlines():
        line = raw.split("#")[0].strip()
        if not line:
            continue
        try:
            net = ipaddress.ip_network(line, strict=False)
        except ValueError:
            raise ValueError(f"«{line}» — не IP-адрес и не сеть (пример: 203.0.113.7 или 203.0.113.0/24)") from None
        if net.prefixlen < (16 if net.version == 4 else 32):
            raise ValueError(f"Сеть {line} слишком широкая — укажите адрес офиса точнее")
        lines.append(str(net) if net.num_addresses > 1 else str(net.network_address))
    if len(lines) > 50:
        raise ValueError("Не больше 50 сетей на офис")
    return "\n".join(lines) or None


def ip_office(ip: str | None, items: list[Office]) -> Office | None:
    if not ip:
        return None
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return None
    for o in items:
        if any(addr.version == n.version and addr in n for n in parse_networks(o.networks)):
            return o
    return None


# ---------- геозона ----------


def distance_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def nearest(lat: float, lng: float, items: list[Office]) -> tuple[Office | None, float | None]:
    best, best_d = None, None
    for o in items:
        if o.lat is None or o.lng is None:
            continue
        d = distance_m(lat, lng, o.lat, o.lng)
        if best_d is None or d < best_d:
            best, best_d = o, d
    return best, best_d


# ---------- QR-киоск ----------


def _code(o: Office, window: int) -> str:
    mac = hmac.new(o.qr_secret.encode(), f"{o.id}:{window}".encode(), hashlib.sha256).digest()
    return base64.b32encode(mac[:10]).decode().rstrip("=")


def qr_now(o: Office, now: float | None = None) -> tuple[str, int]:
    """Текущий код киоска и сколько секунд он ещё будет на экране."""
    now = time.time() if now is None else now
    window = int(now // QR_PERIOD)
    return f"{o.id}.{_code(o, window)}", QR_PERIOD - int(now % QR_PERIOD)


def qr_office(value: str | None, items: list[Office], now: float | None = None) -> Office | None:
    if not value or "." not in value:
        return None
    oid, _, code = value.partition(".")
    o = next((x for x in items if str(x.id) == oid), None)
    if o is None:
        return None
    now = time.time() if now is None else now
    window = int(now // QR_PERIOD)
    if any(hmac.compare_digest(code.upper(), _code(o, window - i)) for i in range(QR_WINDOWS + 1)):
        return o
    return None


# ---------- итог ----------


@dataclass
class Check:
    active: bool  # проверка включена и в компании есть хотя бы один офис
    presence: str | None = None  # office | remote | outside
    method: str | None = None  # qr | wifi | geo | remote | none
    office: Office | None = None
    distance: int | None = None
    accuracy: int | None = None
    note: str | None = None
    problems: list[str] = field(default_factory=list)

    def as_dict(self, mode: str) -> dict:
        return {
            "active": self.active,
            "mode": mode,
            "presence": self.presence,
            "method": self.method,
            "office": {"id": self.office.id, "name": self.office.name} if self.office else None,
            "distance_m": self.distance,
            "accuracy_m": self.accuracy,
            "note": self.note,
            "problems": self.problems,
        }


def remote_absence(db: Session, user: User, today: str) -> Absence | None:
    return db.scalar(
        select(Absence).where(
            Absence.user_id == user.id,
            Absence.kind.in_(tuple(REMOTE_KINDS)),
            Absence.start_date <= today,
            Absence.end_date >= today,
        )
    )


def evaluate(
    db: Session,
    user: User,
    *,
    ip: str | None,
    today: str,
    lat: float | None = None,
    lng: float | None = None,
    accuracy: float | None = None,
    qr: str | None = None,
) -> Check:
    policy = get_policy(db)
    items = offices(db)
    if policy.mode == "off" or not items:
        return Check(active=False)

    problems: list[str] = []
    if qr:
        o = qr_office(qr, items)
        if o:
            return Check(True, "office", "qr", o, note=f"QR-код на входе «{o.name}»")
        problems.append("QR-код устарел или не от нашего офиса — отсканируйте его ещё раз")

    o = ip_office(ip, items)
    if o:
        return Check(True, "office", "wifi", o, note=f"Сеть офиса «{o.name}»", problems=problems)

    dist = acc = None
    near = None
    if lat is not None and lng is not None:
        near, d = nearest(lat, lng, items)
        acc = round(accuracy) if accuracy is not None else None
        if near is None:
            problems.append("У офисов не задана геозона")
        elif acc is not None and acc > MAX_GEO_ACCURACY:
            dist = round(d)
            problems.append(f"Геопозиция слишком неточная (±{acc} м) — выйдите к окну или включите GPS")
        else:
            dist = round(d)
            if d <= near.radius_m + min(acc or 0, GEO_SLACK):
                return Check(True, "office", "geo", near, dist, acc, note=f"{dist} м от «{near.name}»", problems=problems)
            problems.append(f"Вы в {_human_distance(dist)} от «{near.name}»")

    absence = remote_absence(db, user, today)
    if absence:
        return Check(True, "remote", "remote", None, dist, acc, note=REMOTE_KINDS[absence.kind], problems=problems)

    if lat is None and not qr:
        problems.append("Нет сети офиса и геопозиции")
    return Check(True, "outside", "none", near, dist, acc, problems=problems)


def _human_distance(m: int) -> str:
    return f"{m} м" if m < 1000 else f"{m / 1000:.1f} км".replace(".", ",")


def late_minutes(policy: TimePolicy, local_dt) -> int | None:
    """Минуты опоздания относительно начала смены (только в будни)."""
    if not policy.work_start or local_dt.weekday() >= 5:
        return None
    try:
        h, m = (int(x) for x in policy.work_start.split(":"))
    except ValueError:
        return None
    start = local_dt.replace(hour=h, minute=m, second=0, microsecond=0)
    late = int((local_dt - start).total_seconds() // 60)
    return late if late > (policy.grace_minutes or 0) else None


def valid_time(v: str | None) -> str | None:
    if v in (None, ""):
        return None
    try:
        h, m = (int(x) for x in v.split(":"))
        if 0 <= h < 24 and 0 <= m < 60:
            return f"{h:02d}:{m:02d}"
    except ValueError:
        pass
    raise ValueError("Время в формате ЧЧ:ММ")
