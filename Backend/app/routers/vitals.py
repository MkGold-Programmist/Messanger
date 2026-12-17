"""Скорость приложения у сотрудников (Core Web Vitals + свои замеры).

Браузер присылает замеры пачкой (библиотека web-vitals): LCP — как быстро
показался экран, INP — как быстро интерфейс отвечает на нажатия, CLS — «прыгает»
ли вёрстка, плюс свои: MENU — открытие меню сообщения, CHAT — открытие чата.
Администратор видит 75-й перцентиль по телефонам и компьютерам и самые медленные
элементы — это и есть среда, по которой понятно, что оптимизировать дальше.
Человек в замерах не хранится — только тип устройства и раздел.
"""
from __future__ import annotations

import random
from datetime import timedelta

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_current_user, require_admin
from ..models import User, utcnow
from ..models_extra import PerfSample

router = APIRouter(prefix="/api", tags=["vitals"])

# Пороги Google (good / poor) и наши для своих замеров, в мс (CLS — без единиц).
THRESHOLDS = {
    "LCP": (2500, 4000),
    "INP": (200, 500),
    "CLS": (0.1, 0.25),
    "FCP": (1800, 3000),
    "TTFB": (800, 1800),
    "MENU": (100, 300),
    "CHAT": (500, 1500),
}
LIMITS = {"CLS": 10.0}
DEVICES = {"phone", "tablet", "desktop"}
KEEP_DAYS = 30


class Sample(BaseModel):
    metric: str = Field(max_length=8)
    value: float = Field(ge=0)
    device: str = Field(max_length=8)
    route: str = Field("", max_length=32)
    target: str | None = Field(None, max_length=120)
    conn: str | None = Field(None, max_length=8)


class Batch(BaseModel):
    samples: list[Sample] = Field(max_length=30)


@router.post("/metrics/vitals", status_code=204)
def collect(body: Batch, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = []
    for s in body.samples:
        if s.metric not in THRESHOLDS or s.device not in DEVICES:
            continue
        if s.value > LIMITS.get(s.metric, 120_000):  # явный мусор (вкладка спала и т.п.)
            continue
        rows.append(PerfSample(metric=s.metric, value=round(s.value, 4), device=s.device, route=s.route, target=s.target or None, conn=s.conn or None))
    if rows:
        db.add_all(rows)
        if random.random() < 0.02:  # изредка чистим старое
            db.execute(delete(PerfSample).where(PerfSample.created_at < utcnow() - timedelta(days=KEEP_DAYS)))
        db.commit()


def _p75(values: list[float]) -> float:
    v = sorted(values)
    return v[min(len(v) - 1, int(round(0.75 * (len(v) - 1))))]


def _rating(metric: str, value: float) -> str:
    good, poor = THRESHOLDS[metric]
    return "good" if value <= good else "poor" if value > poor else "needs"


@router.get("/admin/vitals")
def summary(days: int = Query(7, ge=1, le=KEEP_DAYS), _: User = Depends(require_admin), db: Session = Depends(get_db)):
    since = utcnow() - timedelta(days=days)
    rows = db.execute(
        select(PerfSample.metric, PerfSample.value, PerfSample.device, PerfSample.route, PerfSample.target)
        .where(PerfSample.created_at >= since)
        .order_by(PerfSample.id.desc())
        .limit(50_000)
    ).all()
    groups: dict[tuple[str, str], list[float]] = {}
    targets: dict[str, list[float]] = {}
    routes: dict[str, list[float]] = {}
    for metric, value, device, route, target in rows:
        groups.setdefault((metric, device), []).append(value)
        if metric == "INP":
            routes.setdefault(route or "/", []).append(value)
            if target and value > THRESHOLDS["INP"][0]:
                targets.setdefault(target, []).append(value)
    metrics = []
    for (metric, device), vals in sorted(groups.items()):
        p75 = _p75(vals)
        good = sum(1 for v in vals if _rating(metric, v) == "good")
        metrics.append({"metric": metric, "device": device, "count": len(vals), "p75": round(p75, 3), "rating": _rating(metric, p75), "good_share": round(good / len(vals), 3)})
    slow = sorted(({"target": t, "count": len(v), "p75": round(_p75(v))} for t, v in targets.items()), key=lambda x: (-x["count"], -x["p75"]))[:10]
    by_route = sorted(({"route": r, "count": len(v), "p75": round(_p75(v))} for r, v in routes.items()), key=lambda x: -x["p75"])[:10]
    return {"days": days, "total": len(rows), "thresholds": THRESHOLDS, "metrics": metrics, "slow_targets": slow, "routes": by_route}
