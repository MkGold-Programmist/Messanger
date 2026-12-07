"""Отправка писем (восстановление пароля) через обычный SMTP любого почтового сервиса.

Настройки — в «Защите» (администратор) или в переменных окружения, которые важнее:
SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM, APP_URL.
Пароль почты хранится в базе зашифрованным и никогда не возвращается в ответах.
"""
from __future__ import annotations

import os
import smtplib
import ssl
from dataclasses import dataclass
from email.message import EmailMessage
from email.utils import formataddr, make_msgid
from html import escape

from .models import Workspace
from .security import decrypt_text


class MailError(Exception):
    pass


@dataclass
class MailConfig:
    host: str
    port: int
    user: str | None
    password: str | None
    sender: str
    app_url: str | None


def config(ws: Workspace | None) -> MailConfig | None:
    host = os.getenv("SMTP_HOST") or (ws.smtp_host if ws else None)
    if not host:
        return None
    port = int(os.getenv("SMTP_PORT") or (ws.smtp_port if ws and ws.smtp_port else 0) or 587)
    user = os.getenv("SMTP_USER") or (ws.smtp_user if ws else None)
    password = os.getenv("SMTP_PASSWORD") or (decrypt_text(ws.smtp_password_enc) if ws and ws.smtp_password_enc else None)
    sender = os.getenv("SMTP_FROM") or (ws.smtp_from if ws else None) or user
    if not sender:
        return None
    return MailConfig(host=host.strip(), port=port, user=user, password=password, sender=sender.strip(), app_url=app_url(ws))


def app_url(ws: Workspace | None) -> str | None:
    """Адрес сайта для ссылок в письмах. Берём только из настроек — не из заголовков запроса,
    иначе злоумышленник подставил бы свой домен и получил бы ссылку жертвы."""
    url = (os.getenv("APP_URL") or (ws.app_url if ws else None) or "").strip().rstrip("/")
    return url if url.startswith("https://") or url.startswith("http://localhost") or url.startswith("http://127.0.0.1") else None


def send(cfg: MailConfig, to: str, subject: str, text: str, html: str, company: str = "CompWork") -> None:
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = formataddr((company, cfg.sender)) if "<" not in cfg.sender else cfg.sender
    msg["To"] = to
    msg["Message-ID"] = make_msgid(domain=cfg.sender.split("@")[-1].strip(">") or None)
    msg.set_content(text)
    msg.add_alternative(html, subtype="html")
    ctx = ssl.create_default_context()
    try:
        if cfg.port == 465:
            with smtplib.SMTP_SSL(cfg.host, cfg.port, timeout=15, context=ctx) as s:
                if cfg.user:
                    s.login(cfg.user, cfg.password or "")
                s.send_message(msg)
        else:
            with smtplib.SMTP(cfg.host, cfg.port, timeout=15) as s:
                s.ehlo()
                if s.has_extn("starttls"):
                    s.starttls(context=ctx)
                    s.ehlo()
                if cfg.user:
                    s.login(cfg.user, cfg.password or "")
                s.send_message(msg)
    except smtplib.SMTPAuthenticationError as exc:
        raise MailError("Почтовый сервер не принял логин или пароль. Для Яндекса, Mail.ru и Gmail нужен «пароль приложения».") from exc
    except (smtplib.SMTPException, OSError) as exc:
        raise MailError(f"Не удалось отправить письмо: {exc}") from exc


def _layout(company: str, title: str, body_html: str, button: tuple[str, str] | None, footer: str) -> str:
    btn = ""
    if button:
        label, href = button
        btn = (
            f'<tr><td style="padding:8px 0 24px"><a href="{escape(href)}" '
            'style="display:inline-block;background:#d71f2b;color:#ffffff;text-decoration:none;font-weight:700;'
            f'font-size:15px;padding:14px 26px;border-radius:12px">{escape(label)}</a></td></tr>'
            f'<tr><td style="font-size:12px;color:#8a8a93;padding-bottom:20px;word-break:break-all">Кнопка не работает? Скопируйте ссылку: {escape(href)}</td></tr>'
        )
    return f"""<!doctype html><html lang="ru"><body style="margin:0;background:#f4f4f6;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#17171a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f6;padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:20px;padding:32px">
<tr><td style="padding-bottom:24px"><span style="display:inline-block;width:40px;height:40px;border-radius:12px;background:#d71f2b;color:#fff;font-weight:800;font-size:18px;line-height:40px;text-align:center">C</span>
<span style="font-weight:800;font-size:18px;vertical-align:middle;margin-left:10px">Comp<span style="color:#d71f2b">Work</span></span></td></tr>
<tr><td style="font-size:22px;font-weight:800;padding-bottom:12px">{escape(title)}</td></tr>
<tr><td style="font-size:15px;line-height:1.55;padding-bottom:20px">{body_html}</td></tr>
{btn}
<tr><td style="font-size:12px;line-height:1.5;color:#8a8a93;border-top:1px solid #ececf0;padding-top:16px">{escape(footer)}<br>{escape(company)} · защищённый мессенджер компании</td></tr>
</table></td></tr></table></body></html>"""


def reset_email(company: str, name: str, link: str, minutes: int) -> tuple[str, str, str]:
    subject = f"Восстановление пароля — {company}"
    text = (
        f"Здравствуйте, {name}!\n\nКто-то (надеемся, вы) запросил восстановление пароля в {company}.\n"
        f"Чтобы задать новый пароль, откройте ссылку (действует {minutes} минут, сработает один раз):\n{link}\n\n"
        "Если вы не запрашивали восстановление — просто проигнорируйте это письмо, пароль не изменится."
    )
    html = _layout(
        company,
        "Восстановление пароля",
        f"Здравствуйте, {escape(name)}!<br><br>Кто-то (надеемся, вы) запросил восстановление пароля. "
        f"Нажмите кнопку, чтобы задать новый. Ссылка действует <b>{minutes} минут</b> и сработает один раз.",
        ("Задать новый пароль", link),
        "Если вы не запрашивали восстановление — просто проигнорируйте письмо: пароль не изменится.",
    )
    return subject, text, html


def changed_email(company: str, name: str, ip: str | None) -> tuple[str, str, str]:
    where = f" (адрес {ip})" if ip else ""
    subject = f"Пароль изменён — {company}"
    text = f"Здравствуйте, {name}!\n\nПароль вашей учётной записи только что изменён{where}. Все устройства вышли из аккаунта.\nЕсли это были не вы — срочно сообщите администратору."
    html = _layout(
        company,
        "Пароль изменён",
        f"Здравствуйте, {escape(name)}!<br><br>Пароль вашей учётной записи только что изменён{escape(where)}. "
        "Все устройства вышли из аккаунта — войдите заново с новым паролем.",
        None,
        "Если это были не вы — срочно сообщите администратору компании.",
    )
    return subject, text, html


def new_login_email(company: str, name: str, device: str, ip: str | None, link: str) -> tuple[str, str, str]:
    where = f" · IP {ip}" if ip else ""
    subject = f"Новый вход в аккаунт — {company}"
    text = (
        f"Здравствуйте, {name}!\n\nВ ваш аккаунт только что вошли: {device}{where}.\n"
        f"Если это были вы — ничего делать не нужно.\nЕсли нет — откройте ссылку, и мы сразу завершим этот сеанс:\n{link}\n\n"
        "После этого смените пароль и включите двухфакторную защиту."
    )
    html = _layout(
        company,
        "Новый вход в аккаунт",
        f"Здравствуйте, {escape(name)}!<br><br>В ваш аккаунт только что вошли: <b>{escape(device + where)}</b>.<br>"
        "Если это были вы — ничего делать не нужно.",
        ("Это не я — завершить сеанс", link),
        "После завершения сеанса смените пароль и включите двухфакторную защиту.",
    )
    return subject, text, html


def test_email(company: str) -> tuple[str, str, str]:
    subject = f"Проверка почты — {company}"
    text = "Почта настроена: письма для восстановления пароля будут доходить."
    html = _layout(company, "Почта работает ✅", "Письма для восстановления пароля будут приходить с этого адреса.", None, "Это проверочное письмо из «Защиты».")
    return subject, text, html
