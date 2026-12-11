"""Распознавание договорённостей: обещания, просьбы и сроки на русском."""
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

import pytest

from app.commitments import detect, parse_due

TZ = ZoneInfo("Europe/Moscow")
NOW = datetime(2026, 12, 10, 9, 0, tzinfo=timezone.utc)  # четверг, 12:00 по Москве


def local(dt):
    return dt.astimezone(TZ).strftime("%d.%m %H:%M")


@pytest.mark.parametrize(
    "text, kind, due",
    [
        ("Пришлю отчёт завтра", "promise", "11.12 18:00"),
        ("Сделаю до пятницы", "promise", "11.12 18:00"),
        ("Окей, гляну через 2 часа", "promise", "10.12 14:00"),
        ("Позвоню в 10:00", "promise", "11.12 10:00"),
        ("Сделаю к 15.03", "promise", "15.03 18:00"),
        ("Отправлю 20 декабря", "promise", "20.12 18:00"),
        ("я напишу клиенту на следующей неделе", "promise", "14.12 10:00"),
        ("Беру на себя", "promise", None),
        ("Пришлю отчёт завтра до обеда", "promise", "11.12 13:00"),
    ],
)
def test_promises(text, kind, due):
    d = detect(text, NOW, TZ)
    assert d is not None and d.kind == kind
    assert (local(d.due_at) if d.due_at else None) == due


def test_requests_need_addressee():
    d = detect("@igor подготовь договор к среде", NOW, TZ)
    assert d.kind == "request" and d.mention == "igor" and local(d.due_at) == "16.12 18:00"
    assert detect("Пришлите, пожалуйста, счёт сегодня", NOW, TZ, one_to_one=True).kind == "request"
    assert detect("Пришлите, пожалуйста, счёт сегодня", NOW, TZ) is None  # в группе без @ — непонятно кому


@pytest.mark.parametrize("text", ["Документы пришли сегодня", "Я посмотрю, что можно сделать", "Пришлёшь завтра?", "Не смогу прислать завтра", "Привет, как дела", "Посмотрим", "не пришлю сегодня"])
def test_not_commitments(text):
    assert detect(text, NOW, TZ) is None


def test_today_after_hours_moves_forward():
    late = datetime(2026, 12, 10, 17, 0, tzinfo=timezone.utc)  # 20:00 МСК
    assert parse_due("сделаю сегодня", late, TZ) > late
    assert local(parse_due("скину в 10:00", late, TZ)) == "11.12 10:00"


def test_excerpt_drops_markdown():
    assert detect("**Срочно** пришли ~~черновик~~ отчёт", NOW, TZ, one_to_one=True).excerpt == "Срочно пришли черновик отчёт"


def test_send_imperative_still_works():
    assert detect("Пришли, пожалуйста, счёт сегодня", NOW, TZ, one_to_one=True).kind == "request"
    assert detect("@igor пришли мне счёт завтра", NOW, TZ).kind == "request"
    assert detect("Документы пришли сегодня", NOW, TZ, one_to_one=True) is None
    assert detect("Гляну завтра утром", NOW, TZ).kind == "promise"
