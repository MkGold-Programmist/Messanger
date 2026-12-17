"""Application text is translated before inserting recipient or message data."""
import json
from pathlib import Path

LANGUAGES = ("ru", "en", "tg")
CATALOG = json.loads(Path(__file__).with_name("translations.json").read_text(encoding="utf-8"))


def language_for(request):
    profile = getattr(request.state, "language", None)
    if profile in LANGUAGES:
        return profile
    choices = []
    for item in request.headers.get("accept-language", "").split(","):
        tag, _, weight = item.strip().partition(";")
        code = tag.lower().split("-")[0]
        try:
            quality = float(weight.strip().removeprefix("q=")) if weight else 1
        except ValueError:
            continue
        if code in LANGUAGES and 0 < quality <= 1:
            choices.append((quality, code))
    return max(choices, key=lambda choice: choice[0])[1] if choices else "ru"


def tr(language, source, **values):
    template = CATALOG.get(source, {}).get(language or "ru", source)
    return template.format_map(values) if values else template


class Phrase(str):
    """Delay formatting application copy until a notification recipient is known."""

    def __new__(cls, template, **values):
        obj = super().__new__(cls, template.format_map(values))
        obj.template, obj.values = template, values
        return obj


def render(language, text):
    if isinstance(text, Phrase):
        return tr(language, text.template, **{k: render(language, v) for k, v in text.values.items()})
    return text
