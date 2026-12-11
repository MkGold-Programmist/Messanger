"""«Договорённости»: мессенджер замечает в переписке обещания и просьбы со сроком.

Без внешних моделей и без отправки текста куда-либо: только правила русского языка,
поэтому работает мгновенно и не нарушает конфиденциальность. Распознаём:

* обещание — «пришлю отчёт завтра», «сделаю до пятницы», «беру на себя»;
* просьбу — «@Игорь, подготовь договор к среде», «пришлите, пожалуйста, счёт сегодня».

Срок разбираем в часовом поясе автора: «сегодня», «до конца дня», «завтра утром»,
«в пятницу», «к 15.03», «через 2 часа», «в 14:30», «на этой неделе», «срочно»…
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone, tzinfo

# Глаголы-обещания (1-е лицо, будущее) — по основам, чтобы покрыть формы и приставки.
PROMISE_STEMS = (
    "сделаю", "пришлю", "вышлю", "отправлю", "подготовлю", "проверю", "позвоню", "наберу", "напишу",
    "скину", "согласую", "посмотрю", "гляну", "исправлю", "поправлю", "внесу", "передам", "оплачу",
    "подпишу", "уточню", "свяжусь", "доделаю", "закончу", "допишу", "запущу", "выложу", "залью",
    "соберу", "организую", "забронирую", "закажу", "куплю", "договорюсь", "напомню", "обновлю",
    "добавлю", "настрою", "починю", "разберусь", "отвечу", "верну", "подумаю", "посчитаю", "сверю",
    "оформлю", "распечатаю", "занесу", "привезу", "покажу", "расскажу", "сообщу", "дам знать",
)
PROMISE_PHRASES = ("беру на себя", "я займусь", "займусь этим", "возьму на себя", "с меня ")

# Повелительное наклонение и вежливые просьбы.
REQUEST_STEMS = (
    "пришли", "вышли", "отправь", "сделай", "подготовь", "проверь", "позвони", "набери", "напиши",
    "скинь", "согласуй", "посмотри", "глянь", "исправь", "поправь", "внеси", "передай", "оплати",
    "подпиши", "уточни", "свяжись", "доделай", "закончи", "допиши", "запусти", "выложи", "залей",
    "собери", "организуй", "забронируй", "закажи", "купи", "договорись", "напомни", "обнови",
    "добавь", "настрой", "почини", "разберись", "ответь", "верни", "посчитай", "сверь", "оформи",
    "распечатай", "занеси", "привези", "покажи", "расскажи", "сообщи", "дай знать", "не забудь",
)
# «Мягкие» обещания («посмотрю», «подумаю») считаем договорённостью только со сроком.
SOFT_PROMISES = {"посмотрю", "гляну", "подумаю", "разберусь", "уточню"}
# «Пришли» — и «отправь», и «прибыли» («документы пришли»): повелительное — только в начале фразы или с «мне/нам».
AMBIGUOUS_REQUEST = re.compile(r"(?:^|[,:!—-]\s*|(?:пожалуйста|срочно|обязательно|быстро|плиз|тоже|ещё|еще),?\s+)пришлит?е?(?![\w])|пришлит?е?\s+(?:мне|нам|пожалуйста)")

REQUEST_PHRASES = ("прошу ", "просьба ", "нужно, чтобы ты", "нужно чтобы ты", "можешь ", "можете ", "сможешь ", "сможете ")

WEEKDAYS = {
    "понедельник": 0, "понедельника": 0, "понедельнику": 0, "пн": 0,
    "вторник": 1, "вторника": 1, "вторнику": 1, "вт": 1,
    "среду": 2, "среда": 2, "среды": 2, "среде": 2, "ср": 2,
    "четверг": 3, "четверга": 3, "четвергу": 3, "чт": 3,
    "пятницу": 4, "пятница": 4, "пятницы": 4, "пятнице": 4, "пт": 4,
    "субботу": 5, "суббота": 5, "субботы": 5, "субботе": 5, "сб": 5,
    "воскресенье": 6, "воскресенья": 6, "воскресенью": 6, "вс": 6,
}
MONTHS = {
    "января": 1, "февраля": 2, "марта": 3, "апреля": 4, "мая": 5, "июня": 6,
    "июля": 7, "августа": 8, "сентября": 9, "октября": 10, "ноября": 11, "декабря": 12,
}
END_OF_DAY = time(18, 0)
MORNING = time(10, 0)
LUNCH = time(13, 0)

_WORD = r"(?<![\w-]){}(?![\w-])"
_CLAUSE_SPLIT = re.compile(r"(?<=[.!?\n;])\s+")
_MENTION = re.compile(r"(?<![\w@])@([\w.\-]{2,40})")


@dataclass
class Detected:
    kind: str  # promise | request
    due_at: datetime | None  # UTC
    excerpt: str
    mention: str | None = None  # для просьбы — к кому обращаются (@ник)


def _alternation(stems) -> re.Pattern:
    """Одно скомпилированное выражение на весь список основ: в десятки раз быстрее цикла."""
    words = sorted((w for w in stems), key=len, reverse=True)
    body = "|".join(re.escape(w).replace("\\ ", r"\s+") for w in words)
    return re.compile(r"(?<![\w-])(" + body + r")(?:те|ка)?(?![\w-])")


_STEM_RE: dict[int, re.Pattern] = {}


def _has(text: str, stems) -> str | None:
    rx = _STEM_RE.get(id(stems))
    if rx is None:
        rx = _STEM_RE[id(stems)] = _alternation(stems)
    m = rx.search(text)
    return " ".join(m.group(1).split()) if m else None


def _at(day: date, t: time, tz: tzinfo) -> datetime:
    return datetime.combine(day, t, tzinfo=tz).astimezone(timezone.utc)


def _clock(text: str) -> time | None:
    m = re.search(r"(?<![\d.:])(\d{1,2}):(\d{2})(?![\d:])", text)
    if m:
        h, mi = int(m.group(1)), int(m.group(2))
        if h < 24 and mi < 60:
            return time(h, mi)
    m = re.search(r"(?:в|к|до)\s+(\d{1,2})\s*(?:час(?:а|ов)?|ч\b)", text)
    if m and int(m.group(1)) < 24:
        h = int(m.group(1))
        return time(h + 12 if h < 8 else h, 0)
    return None


def parse_due(text: str, now: datetime, tz: tzinfo) -> datetime | None:
    """Срок из фразы. Возвращает UTC или None, если срока нет."""
    t = text.lower().replace("ё", "е")
    local = now.astimezone(tz)
    today = local.date()
    clock = _clock(t)

    m = re.search(r"через\s+(\d{1,3}|полчаса|час|пару|несколько)\s*(минут\w*|час\w*|дн\w*|день|недел\w*)?", t)
    if m:
        n_raw, unit = m.group(1), m.group(2) or ""
        if n_raw == "полчаса":
            return (now + timedelta(minutes=30)).astimezone(timezone.utc)
        n = {"час": 1, "пару": 2, "несколько": 3}.get(n_raw)
        n = n if n is not None else int(n_raw)
        if n_raw == "час" and not unit:
            unit = "час"
        if unit.startswith("мин"):
            return (now + timedelta(minutes=n)).astimezone(timezone.utc)
        if unit.startswith("час"):
            return (now + timedelta(hours=n)).astimezone(timezone.utc)
        if unit.startswith("недел"):
            return _at(today + timedelta(weeks=n), clock or END_OF_DAY, tz)
        if unit.startswith("д"):
            return _at(today + timedelta(days=n), clock or END_OF_DAY, tz)

    if re.search(r"срочно|асап|asap|как можно скорее|прямо сейчас", t):
        return (now + timedelta(hours=2)).astimezone(timezone.utc)

    # Дата «15.03» / «15.03.2027» / «15 марта».
    day = None
    m = re.search(r"(?<![\d:])(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?(?![\d:])", t)
    if m:
        d, mo, y = int(m.group(1)), int(m.group(2)), m.group(3)
        year = (int(y) + (2000 if len(y) == 2 else 0)) if y else today.year
        try:
            day = date(year, mo, d)
            if not y and day < today:
                day = date(year + 1, mo, d)
        except ValueError:
            day = None
    if day is None:
        m = re.search(r"(?<!\d)(\d{1,2})\s+(" + "|".join(MONTHS) + r")", t)
        if m:
            try:
                day = date(today.year, MONTHS[m.group(2)], int(m.group(1)))
                if day < today:
                    day = date(today.year + 1, day.month, day.day)
            except ValueError:
                day = None
    if day is not None:
        return _at(day, clock or END_OF_DAY, tz)

    if re.search(_WORD.format("послезавтра"), t):
        return _at(today + timedelta(days=2), clock or END_OF_DAY, tz)
    if re.search(_WORD.format("завтра"), t):
        if clock is None and re.search(r"утр|с утра", t):
            clock = MORNING
        if clock is None and re.search(r"до обеда|перед обедом", t):
            clock = LUNCH
        return _at(today + timedelta(days=1), clock or END_OF_DAY, tz)

    m = re.search(r"(?:^|\s)(?:в|во|к|до|ко|на)\s+(?:эт\w+\s+|следующ\w+\s+)?(" + "|".join(sorted(WEEKDAYS, key=len, reverse=True)) + r")(?![\w])", t)
    if m:
        wd = WEEKDAYS[m.group(1)]
        ahead = (wd - today.weekday()) % 7 or 7
        if "следующ" in m.group(0) and ahead < 7:
            ahead += 7 if wd >= today.weekday() else 0
        return _at(today + timedelta(days=ahead), clock or END_OF_DAY, tz)

    if re.search(r"на этой неделе|до конца недели|к концу недели", t):
        friday = today + timedelta(days=(4 - today.weekday()) % 7)
        return _at(friday, END_OF_DAY, tz)
    if re.search(r"на следующей неделе|на неделе следующей", t):
        monday = today + timedelta(days=7 - today.weekday())
        return _at(monday, clock or MORNING, tz)
    if re.search(r"до конца месяца|к концу месяца", t):
        nxt = (today.replace(day=28) + timedelta(days=4)).replace(day=1)
        return _at(nxt - timedelta(days=1), END_OF_DAY, tz)

    if re.search(r"до обеда|перед обедом", t):
        return _at(today, clock or LUNCH, tz) if local.time() < LUNCH else _at(today + timedelta(days=1), LUNCH, tz)
    if re.search(r"сегодня|до вечера|к вечеру|до конца (?:рабочего )?дня|к концу дня|вечером", t) or clock is not None:
        due = _at(today, clock or END_OF_DAY, tz)
        if due <= now.astimezone(timezone.utc):
            if clock is not None and not re.search(r"сегодня", t):
                due = _at(today + timedelta(days=1), clock, tz)  # «в 10:00», а уже 15:00 — значит завтра
            elif clock is None:
                due = (now + timedelta(hours=2)).astimezone(timezone.utc)  # «сегодня», а рабочий день кончился
        return due
    return None


def _excerpt(text: str) -> str:
    one = " ".join(re.sub(r"(\*\*|__|~~|\|\||`)", "", text).split())
    return one if len(one) <= 160 else one[:157].rstrip() + "…"


def detect(text: str | None, now: datetime, tz: tzinfo, *, is_reply: bool = False, one_to_one: bool = False) -> Detected | None:
    """Ищет одну договорённость в сообщении (первую подходящую фразу)."""
    if not text or len(text) < 6 or len(text) > 2000 or text.lstrip().startswith(("{", "e2e:", ">")):
        return None
    for clause in _CLAUSE_SPLIT.split(text):
        low = " " + clause.lower().replace("ё", "е") + " "
        if "?" in clause and not re.search(r"можешь|можете|сможешь|сможете", low):
            continue  # вопрос «пришлёшь завтра?» — ещё не договорённость
        if re.search(r"(?<![\w])не\s+(?:смогу|успею|получится|буду)", low):
            continue
        due = parse_due(clause, now, tz)
        mention = _MENTION.search(clause)
        promise = _has(low, PROMISE_STEMS) or next((p for p in PROMISE_PHRASES if p in low), None)
        if promise in SOFT_PROMISES and not due:
            promise = None
        if promise and (due or is_reply or re.search(r"(?<![\w])я(?![\w])", low) or any(p in low for p in PROMISE_PHRASES)):
            if re.search(r"(?<![\w])не\s+" + re.escape(promise.split()[0]), low):
                continue  # «не пришлю»
            return Detected("promise", due, _excerpt(clause))
        request = _has(low, REQUEST_STEMS) or next((p for p in REQUEST_PHRASES if p in low), None)
        if request == "пришли" and not AMBIGUOUS_REQUEST.search(re.sub(r"\*\*|__|~~", "", _MENTION.sub("", low)).strip()):
            request = None
        if request and (mention or one_to_one) and (due or "пожалуйста" in low or "прошу" in low or "просьба" in low):
            bare = _MENTION.sub("", clause).strip(" ,:—-") or clause
            return Detected("request", due, _excerpt(bare[:1].upper() + bare[1:]), mention.group(1) if mention else None)
    return None
