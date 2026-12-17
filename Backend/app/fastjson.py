"""Быстрый JSON для самых частых ответов (лента сообщений, список чатов, /sync).

FastAPI для обычного dict сначала прогоняет весь ответ через jsonable_encoder
(~20% времени запроса на странице из 100 сообщений), а потом через json.dumps.
orjson сериализует dict/list/str/datetime сам и в разы быстрее, поэтому эти
маршруты возвращают уже готовый Response. Если в данных попадётся тип, который
orjson не знает, — откатываемся на стандартный путь FastAPI.
"""
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse, Response

try:
    import orjson
except ImportError:  # библиотека не установлена — работаем как раньше
    orjson = None

_OPTS = orjson.OPT_NON_STR_KEYS if orjson else 0


def fast_json(data, status_code: int = 200) -> Response:
    if orjson is not None:
        try:
            return Response(orjson.dumps(data, option=_OPTS), status_code=status_code, media_type="application/json")
        except TypeError:
            pass
    return JSONResponse(jsonable_encoder(data), status_code=status_code)
