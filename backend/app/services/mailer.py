"""Outgoing email over SMTP, configured by the SMTP_* settings."""
import asyncio
import smtplib
import ssl
from email.message import EmailMessage

from app.config import settings

SMTP_TIMEOUT_SECONDS = 20


def sender_address() -> str:
    return settings.SMTP_FROM or settings.SMTP_USER


def email_enabled() -> bool:
    return bool(settings.SMTP_HOST and sender_address())


def build_message(
    to: str,
    subject: str,
    text: str,
    html: str | None = None,
    headers: dict[str, str] | None = None,
) -> EmailMessage:
    msg = EmailMessage()
    msg["From"] = sender_address()
    msg["To"] = to
    msg["Subject"] = subject
    for name, value in (headers or {}).items():
        msg[name] = value
    msg.set_content(text)
    if html is not None:
        msg.add_alternative(html, subtype="html")
    return msg


def _send_blocking(msg: EmailMessage) -> None:
    context = ssl.create_default_context()
    if settings.SMTP_TLS == "ssl":
        conn = smtplib.SMTP_SSL(
            settings.SMTP_HOST, settings.SMTP_PORT,
            timeout=SMTP_TIMEOUT_SECONDS, context=context,
        )
    else:
        conn = smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=SMTP_TIMEOUT_SECONDS)
    with conn:
        if settings.SMTP_TLS == "starttls":
            conn.starttls(context=context)
        if settings.SMTP_USER:
            conn.login(settings.SMTP_USER, settings.SMTP_PASSWORD.get_secret_value())
        conn.send_message(msg)


async def send_message(msg: EmailMessage) -> None:
    """Send `msg`; raises whatever smtplib / the socket raised on failure."""
    # smtplib is blocking; a slow relay must not stall the event loop.
    await asyncio.to_thread(_send_blocking, msg)
