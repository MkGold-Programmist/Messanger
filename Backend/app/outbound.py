"""Исходящие HTTP-запросы к внешним сервисам (без лишних зависимостей).

Защита от SSRF: только https, только публичные адреса, без перенаправлений на
внутренние хосты, ограничение размера ответа и таймаут.
"""
from __future__ import annotations

import ipaddress
import json
import socket
import urllib.error
import urllib.parse
import urllib.request

MAX_BODY = 10 * 1024 * 1024


class OutboundError(Exception):
    pass


def check_public_https(url: str) -> str:
    try:
        parts = urllib.parse.urlsplit(url)
    except ValueError as exc:
        raise OutboundError("Некорректный адрес") from exc
    if parts.scheme != "https" or not parts.hostname:
        raise OutboundError("Нужен адрес https://")
    try:
        infos = socket.getaddrinfo(parts.hostname, parts.port or 443, proto=socket.IPPROTO_TCP)
    except socket.gaierror as exc:
        raise OutboundError("Адрес не найден") from exc
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if not ip.is_global:
            raise OutboundError("Внутренние адреса запрещены")
    return url


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):  # noqa: ANN002, ANN003
        return None


_opener = urllib.request.build_opener(_NoRedirect)


def request(
    url: str,
    *,
    method: str = "GET",
    body: bytes | None = None,
    headers: dict | None = None,
    timeout: float = 10.0,
    max_bytes: int = MAX_BODY,
    check_host: bool = True,
    truncate: bool = False,
) -> tuple[int, bytes, dict]:
    if check_host:
        check_public_https(url)
    req = urllib.request.Request(url, data=body, method=method, headers={"User-Agent": "CompWork/2.0", **(headers or {})})
    try:
        with _opener.open(req, timeout=timeout) as resp:
            data = resp.read(max_bytes + 1)
            if len(data) > max_bytes:
                if truncate:
                    return resp.status, data[:max_bytes], dict(resp.headers)
                raise OutboundError("Ответ слишком большой")
            return resp.status, data, dict(resp.headers)
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read(64 * 1024), dict(exc.headers or {})
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise OutboundError(f"Сервис недоступен: {getattr(exc, 'reason', exc)}") from exc


def get_json(url: str, **kw) -> dict:
    status, data, _ = request(url, **kw)
    if status >= 400:
        raise OutboundError(f"Сервис ответил {status}")
    try:
        return json.loads(data or b"{}")
    except ValueError as exc:
        raise OutboundError("Некорректный ответ сервиса") from exc
