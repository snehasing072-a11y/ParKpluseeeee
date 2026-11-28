from datetime import datetime, timezone
from email.message import EmailMessage
from email.utils import formataddr
import html
import json
import os
from pathlib import Path
import smtplib
import ssl
from typing import Optional
from urllib.parse import quote

from backend.security import is_production_environment, logger

_DOTENV_LOADED = False


def _load_local_dotenv_once() -> None:
    global _DOTENV_LOADED
    if _DOTENV_LOADED:
        return
    _DOTENV_LOADED = True
    env_path = Path(__file__).resolve().parent.parent / ".env"
    if not env_path.is_file():
        return
    try:
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            if key.startswith("export "):
                key = key[7:].strip()
            if not key or not key.replace("_", "").isalnum():
                continue
            val = val.strip()
            if len(val) >= 2 and val[0] == val[-1] and val[0] in {"'", '"'}:
                val = val[1:-1]
            os.environ.setdefault(key, val)
    except OSError:
        pass


_load_local_dotenv_once()


def get_email_verification_ttl_minutes() -> int:
    raw = (os.environ.get("EMAIL_VERIFICATION_TTL_MINUTES") or "").strip()
    if not raw:
        return 60
    try:
        val = int(raw)
        return max(5, min(1440, val))
    except ValueError:
        return 60


def _build_verification_url(raw_token: str, app_base_url: Optional[str] = None) -> str:
    configured = (os.environ.get("APP_URL") or "").strip().rstrip("/")
    base = configured or (app_base_url or "").strip().rstrip("/") or "http://localhost:3000"
    return f"{base}/verify-email?token={quote(raw_token, safe='')}"


def _write_non_prod_outbox_record(
    *,
    to_email: str,
    user_name: str,
    role: str,
    verification_url: str,
    raw_token: str,
    ttl_minutes: int,
    subject: str,
) -> Optional[dict]:
    if is_production_environment():
        return None
    outbox_dir_raw = (os.environ.get("PARK_EMAIL_OUTBOX_DIR") or "").strip()
    if not outbox_dir_raw:
        return None
    base_dir = Path(outbox_dir_raw).resolve()
    base_dir.mkdir(parents=True, exist_ok=True)
    safe_name = f"verify_{int(datetime.now(timezone.utc).timestamp() * 1000)}_{os.getpid()}.json"
    target = (base_dir / safe_name).resolve()
    if not str(target).startswith(str(base_dir) + os.sep):
        raise ValueError("Invalid outbox file path.")
    payload = {
        "to": to_email,
        "name": user_name,
        "role": role,
        "subject": subject,
        "verification_url": verification_url,
        "token": raw_token,
        "expires_in_minutes": ttl_minutes,
        "sent_at": datetime.now(timezone.utc).isoformat(),
    }
    target.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return {
        "sent": True,
        "provider": "outbox_capture",
        "error": None,
    }


def send_verification_email(
    *,
    to_email: str,
    user_name: str,
    role: str,
    raw_token: str,
    ttl_minutes: int,
    app_base_url: Optional[str] = None,
) -> dict:
    """
    Send an account email verification link via configured SMTP.
    Never logs raw verification tokens and never fakes delivery on failure.
    """
    _load_local_dotenv_once()
    verification_url = _build_verification_url(raw_token, app_base_url=app_base_url)
    role_label = "Parking Owner" if role == "owner" else "Driver"
    subject = "Verify your ParkPulse account email"

    smtp_host = (os.environ.get("SMTP_HOST") or "").strip()
    smtp_user = (os.environ.get("SMTP_USERNAME") or os.environ.get("SMTP_USER") or "").strip()
    smtp_password = os.environ.get("SMTP_PASSWORD") or ""
    smtp_from = (os.environ.get("SMTP_FROM_EMAIL") or "").strip() or smtp_user or "no-reply@parkpulse.local"
    smtp_from_name = (
        (os.environ.get("SMTP_FROM_NAME") or "ParkPulse")
        .replace("\r", "")
        .replace("\n", "")
        .strip()
    )
    smtp_use_tls = (os.environ.get("SMTP_USE_TLS") or "true").strip().lower() not in {"0", "false", "no"}

    try:
        port_raw = (os.environ.get("SMTP_PORT") or "587").strip()
        smtp_port = int(port_raw) if port_raw else 587
    except ValueError:
        smtp_port = 587

    if not smtp_host:
        captured = _write_non_prod_outbox_record(
            to_email=to_email,
            user_name=user_name,
            role=role,
            verification_url=verification_url,
            raw_token=raw_token,
            ttl_minutes=ttl_minutes,
            subject=subject,
        )
        if captured is not None:
            return captured
        return {
            "sent": False,
            "provider": "unconfigured",
            "error": (
                "Email delivery is not configured on this server "
                "(set SMTP_HOST, SMTP_USERNAME, SMTP_PASSWORD, and SMTP_FROM_EMAIL)."
            ),
        }

    plain_body = (
        f"Hello {user_name},\n\n"
        f"Welcome to ParkPulse! Verify your email address to activate your {role_label} account "
        f"before reserving parking or listing facilities.\n\n"
        f"Verification link (expires in {ttl_minutes} minutes):\n"
        f"{verification_url}\n\n"
        f"If you did not create a ParkPulse account, you can safely ignore this email.\n"
    )
    safe_name = html.escape(user_name)
    safe_role = html.escape(role_label)
    safe_url = html.escape(verification_url, quote=True)
    html_body = (
        "<html><body style=\"font-family:sans-serif;color:#101828;line-height:1.5;\">"
        "<h2 style=\"color:#101828;\">Verify your ParkPulse email</h2>"
        f"<p>Hello {safe_name},</p>"
        f"<p>Please verify your email address to unlock full <strong>{safe_role}</strong> capabilities on ParkPulse.</p>"
        f"<p style=\"margin:20px 0;\"><a href=\"{safe_url}\" "
        "style=\"background:#101828;color:#ffffff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600;\">"
        "Verify Email Address</a></p>"
        f"<p style=\"font-size:13px;color:#475467;\">This single-use link expires in {ttl_minutes} minutes.</p>"
        "</body></html>"
    )

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = formataddr((smtp_from_name, smtp_from)) if smtp_from_name else smtp_from
    msg["To"] = to_email
    msg.set_content(plain_body)
    msg.add_alternative(html_body, subtype="html")

    try:
        context = ssl.create_default_context()
        if smtp_port == 465 and smtp_use_tls:
            with smtplib.SMTP_SSL(smtp_host, smtp_port, timeout=12, context=context) as server:
                if smtp_user and smtp_password:
                    server.login(smtp_user, smtp_password)
                server.send_message(msg)
        else:
            with smtplib.SMTP(smtp_host, smtp_port, timeout=12) as server:
                if smtp_use_tls:
                    server.starttls(context=context)
                if smtp_user and smtp_password:
                    server.login(smtp_user, smtp_password)
                server.send_message(msg)
        logger.info("verification_email_sent provider=smtp role=%s", role)
        return {
            "sent": True,
            "provider": "smtp",
            "error": None,
        }
    except smtplib.SMTPAuthenticationError:
        logger.warning("verification_email_failed provider=smtp error_type=SMTPAuthenticationError")
        return {
            "sent": False,
            "provider": "smtp",
            "error": "SMTP authentication failed. Check SMTP_USERNAME/SMTP_USER and SMTP_PASSWORD.",
        }
    except Exception as exc:
        logger.warning("verification_email_failed provider=smtp error_type=%s", type(exc).__name__)
        return {
            "sent": False,
            "provider": "smtp",
            "error": f"SMTP email delivery failed ({type(exc).__name__}). Verify SMTP_HOST, SMTP_PORT, and TLS settings.",
        }
