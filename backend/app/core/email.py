# pyright: strict
"""Transactional email provider abstraction (console, mailpit, resend, brevo)."""

from __future__ import annotations

import asyncio
import html
import smtplib
from dataclasses import dataclass
from email.message import EmailMessage
from typing import Protocol

import httpx

from app.core.config import Settings, get_settings
from app.core.logging import get_logger

logger = get_logger(__name__)


@dataclass(frozen=True, slots=True)
class EmailContent:
    to: str
    subject: str
    text_body: str
    html_body: str


class EmailProvider(Protocol):
    """Protocol for transactional email providers."""

    async def send(self, message: EmailContent) -> None: ...


class ConsoleEmailProvider:
    """Logs email metadata without leaking sensitive tokens in structured logs."""

    async def send(self, message: EmailContent) -> None:
        logger.info(
            "Email sent (console provider)",
            extra={"to": message.to, "subject": message.subject},
        )


class MailpitEmailProvider:
    """Sends email via local SMTP (Mailpit) in a worker thread with retry."""

    def __init__(self, host: str, port: int, sender: str) -> None:
        self._host = host
        self._port = port
        self._sender = sender

    def _send_sync(self, message: EmailContent) -> None:
        mime = EmailMessage()
        mime["From"] = self._sender
        mime["To"] = message.to
        mime["Subject"] = message.subject
        mime.set_content(message.text_body)
        mime.add_alternative(message.html_body, subtype="html")
        with smtplib.SMTP(self._host, self._port, timeout=10) as smtp:
            smtp.send_message(mime)

    async def send(self, message: EmailContent) -> None:
        last_exc: Exception | None = None
        for attempt in range(1, 3):
            try:
                await asyncio.to_thread(self._send_sync, message)
                return
            except Exception as exc:
                last_exc = exc
                logger.warning(
                    "SMTP send attempt failed",
                    extra={"attempt": attempt, "to": message.to},
                )
                await asyncio.sleep(0.2 * attempt)
        if last_exc is not None:
            raise last_exc


class ResendEmailProvider:
    """Sends transactional email via Resend HTTP API."""

    def __init__(self, api_key: str, sender: str) -> None:
        self._api_key = api_key
        self._sender = sender

    async def send(self, message: EmailContent) -> None:
        if not self._api_key:
            raise RuntimeError("EMAIL_API_KEY is required when EMAIL_PROVIDER=resend")
        async with httpx.AsyncClient(timeout=10.0) as client:
            for attempt in range(1, 3):
                resp = await client.post(
                    "https://api.resend.com/emails",
                    headers={"Authorization": f"Bearer {self._api_key}"},
                    json={
                        "from": self._sender,
                        "to": [message.to],
                        "subject": message.subject,
                        "text": message.text_body,
                        "html": message.html_body,
                    },
                )
                if resp.status_code < 400:
                    return
                if resp.status_code < 500 or attempt == 2:
                    resp.raise_for_status()
                await asyncio.sleep(0.3 * attempt)


class BrevoEmailProvider:
    """Sends transactional email via Brevo HTTP API."""

    def __init__(self, api_key: str, sender: str) -> None:
        self._api_key = api_key
        self._sender = sender

    async def send(self, message: EmailContent) -> None:
        if not self._api_key:
            raise RuntimeError("EMAIL_API_KEY is required when EMAIL_PROVIDER=brevo")
        sender_email = self._sender
        sender_name = "House"
        if "<" in self._sender and ">" in self._sender:
            name_part, email_part = self._sender.split("<", 1)
            sender_name = name_part.strip() or "House"
            sender_email = email_part.rstrip(">").strip()
        async with httpx.AsyncClient(timeout=10.0) as client:
            for attempt in range(1, 3):
                resp = await client.post(
                    "https://api.brevo.com/v3/smtp/email",
                    headers={"api-key": self._api_key},
                    json={
                        "sender": {"name": sender_name, "email": sender_email},
                        "to": [{"email": message.to}],
                        "subject": message.subject,
                        "textContent": message.text_body,
                        "htmlContent": message.html_body,
                    },
                )
                if resp.status_code < 400:
                    return
                if resp.status_code < 500 or attempt == 2:
                    resp.raise_for_status()
                await asyncio.sleep(0.3 * attempt)


_provider_override: EmailProvider | None = None


def set_email_provider_override(provider: EmailProvider | None) -> None:
    """Override active email provider (for tests)."""
    global _provider_override
    _provider_override = provider


def get_email_provider(settings: Settings | None = None) -> EmailProvider:
    """Resolve active EmailProvider from configuration."""
    if _provider_override is not None:
        return _provider_override
    cfg = settings or get_settings()
    if cfg.email_provider == "mailpit":
        return MailpitEmailProvider(cfg.smtp_host, cfg.smtp_port, cfg.email_from)
    if cfg.email_provider == "resend":
        return ResendEmailProvider(cfg.email_api_key, cfg.email_from)
    if cfg.email_provider == "brevo":
        return BrevoEmailProvider(cfg.email_api_key, cfg.email_from)
    return ConsoleEmailProvider()


def build_password_reset_email(
    *, to_email: str, name: str, reset_url: str
) -> EmailContent:
    """Render HTML + plain-text password reset email."""
    safe_name = html.escape(name or "there")
    safe_url = html.escape(reset_url, quote=True)
    subject = "Reset your House password"
    text_body = (
        f"Hi {name or 'there'},\n\n"
        "We received a request to reset your House account password.\n"
        "Open the link below within 30 minutes to choose a new password:\n"
        f"{reset_url}\n\n"
        "If you did not request this, you can safely ignore this email.\n"
    )
    html_body = (
        "<!doctype html>\n"
        '<html lang="en">\n'
        '  <body style="font-family:Inter,system-ui,-apple-system,sans-serif;'
        'background:#F8FAFC;color:#0F172A;padding:24px;">\n'
        '    <div style="max-width:520px;margin:0 auto;background:#FFFFFF;'
        'border:1px solid #E2E8F0;border-radius:16px;padding:28px;">\n'
        '      <h1 style="margin:0 0 12px;font-size:20px;color:#0F172A;">'
        "Reset your House password</h1>\n"
        '      <p style="margin:0 0 16px;line-height:1.5;color:#334155;">\n'
        f"        Hi {safe_name}, we received a request to reset your password. "
        "This link expires in 30 minutes and can only be used once.\n"
        "      </p>\n"
        '      <p style="margin:24px 0;">\n'
        f'        <a href="{safe_url}" style="display:inline-block;'
        "background:#4F46E5;color:#FFFFFF;text-decoration:none;font-weight:600;"
        'padding:12px 20px;border-radius:10px;">\n'
        "          Reset Password\n"
        "        </a>\n"
        "      </p>\n"
        '      <p style="margin:0;font-size:13px;color:#64748B;'
        'word-break:break-all;">\n'
        f"        If the button does not work, copy and paste this link: {safe_url}\n"
        "      </p>\n"
        "    </div>\n"
        "  </body>\n"
        "</html>"
    )
    return EmailContent(
        to=to_email, subject=subject, text_body=text_body, html_body=html_body
    )


def build_password_changed_email(*, to_email: str, name: str) -> EmailContent:
    """Render HTML + plain-text password changed confirmation email."""
    safe_name = html.escape(name or "there")
    subject = "Your House password was changed"
    text_body = (
        f"Hi {name or 'there'},\n\n"
        "Your House account password was just changed.\n"
        "If this was not you, reset your password immediately.\n"
    )
    html_body = (
        "<!doctype html>\n"
        '<html lang="en">\n'
        '  <body style="font-family:Inter,system-ui,-apple-system,sans-serif;'
        'background:#F8FAFC;color:#0F172A;padding:24px;">\n'
        '    <div style="max-width:520px;margin:0 auto;background:#FFFFFF;'
        'border:1px solid #E2E8F0;border-radius:16px;padding:28px;">\n'
        '      <h1 style="margin:0 0 12px;font-size:20px;color:#0F172A;">'
        "Password updated</h1>\n"
        '      <p style="margin:0;line-height:1.5;color:#334155;">\n'
        f"        Hi {safe_name}, your House account password was recently changed. "
        "If you did not make this change, please reset your password immediately.\n"
        "      </p>\n"
        "    </div>\n"
        "  </body>\n"
        "</html>"
    )
    return EmailContent(
        to=to_email, subject=subject, text_body=text_body, html_body=html_body
    )
