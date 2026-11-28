import hashlib
import hmac
import json
import os
from typing import Any, Optional

import httpx
from fastapi import HTTPException

RAZORPAY_API_BASE = "https://api.razorpay.com/v1"


def get_razorpay_config() -> dict[str, Any]:
    key_id = (os.environ.get("RAZORPAY_KEY_ID") or "").strip()
    key_secret = (os.environ.get("RAZORPAY_KEY_SECRET") or "").strip()
    webhook_secret = (os.environ.get("RAZORPAY_WEBHOOK_SECRET") or "").strip()

    if key_id.startswith("rzp_live_"):
        return {
            "enabled": False,
            "live_key_blocked": True,
            "key_id": None,
            "key_secret": None,
            "webhook_secret": None,
            "webhook_configured": False,
            "mode": "blocked_live_key",
            "notice": (
                "Live Razorpay keys (rzp_live_*) are blocked in Phase 7. "
                "Configure a Razorpay Test Mode key (rzp_test_*) in server environment secrets."
            ),
        }

    configured = bool(key_id and key_secret)
    if configured and not key_id.startswith("rzp_test_"):
        return {
            "enabled": False,
            "live_key_blocked": True,
            "key_id": None,
            "key_secret": None,
            "webhook_secret": None,
            "webhook_configured": False,
            "mode": "invalid_key_prefix",
            "notice": (
                "RAZORPAY_KEY_ID must be a Razorpay Test Mode key starting with 'rzp_test_'. "
                "Simulated Test Mode remains active until valid test credentials are configured."
            ),
        }

    return {
        "enabled": configured,
        "live_key_blocked": False,
        "key_id": key_id if configured else None,
        "key_secret": key_secret if configured else None,
        "webhook_secret": webhook_secret or None,
        "webhook_configured": bool(webhook_secret),
        "mode": "razorpay_test" if configured else "simulated_test_mode",
        "notice": (
            "Razorpay Test Mode is active. Payments use Razorpay sandbox test credentials with server-side HMAC verification."
            if configured
            else "Razorpay Test Mode credentials (RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET) are not configured on the server; built-in Simulated Test Mode checkout is active."
        ),
    }


def is_simulated_payments_allowed() -> bool:
    override = (os.environ.get("PARK_ALLOW_SIMULATED_PAYMENTS") or "").strip().lower()
    if override in {"1", "true", "yes"}:
        return True
    if override in {"0", "false", "no"}:
        return False
    env_name = (
        os.environ.get("ENVIRONMENT")
        or os.environ.get("APP_ENV")
        or os.environ.get("NODE_ENV")
        or "development"
    ).strip().lower()
    return env_name != "production"


def require_razorpay_credentials() -> tuple[str, str]:
    cfg = get_razorpay_config()
    if cfg["live_key_blocked"]:
        raise HTTPException(status_code=503, detail=cfg["notice"])
    if not cfg["enabled"] or not cfg["key_id"] or not cfg["key_secret"]:
        raise HTTPException(
            status_code=503,
            detail="Razorpay Test Mode is not configured. Set RAZORPAY_KEY_ID (rzp_test_*) and RAZORPAY_KEY_SECRET on the server.",
        )
    return str(cfg["key_id"]), str(cfg["key_secret"])


def verify_checkout_signature(
    *,
    order_id: str,
    payment_id: str,
    signature: str,
    key_secret: str,
) -> bool:
    if not order_id or not payment_id or not signature or not key_secret:
        return False
    message = f"{order_id}|{payment_id}".encode("utf-8")
    expected = hmac.new(key_secret.encode("utf-8"), message, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature.strip())


def verify_webhook_signature(
    *,
    raw_body: bytes,
    signature: str,
    webhook_secret: str,
) -> bool:
    if not raw_body or not signature or not webhook_secret:
        return False
    expected = hmac.new(webhook_secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature.strip())


def _extract_razorpay_error(resp: httpx.Response, fallback: str) -> str:
    try:
        data = resp.json()
        err = data.get("error") if isinstance(data, dict) else None
        if isinstance(err, dict):
            desc = err.get("description") or err.get("reason") or err.get("code")
            if desc:
                return f"Razorpay API error: {desc}"
    except Exception:
        pass
    return fallback


def create_razorpay_order(
    *,
    amount_paise: int,
    currency: str,
    receipt: str,
    notes: dict[str, Any],
) -> dict[str, Any]:
    key_id, key_secret = require_razorpay_credentials()
    payload = {
        "amount": int(amount_paise),
        "currency": currency,
        "receipt": receipt[:40],
        "payment_capture": 1,
        "notes": {str(k): str(v)[:250] for k, v in notes.items()},
    }
    try:
        with httpx.Client(timeout=15.0) as client:
            resp = client.post(
                f"{RAZORPAY_API_BASE}/orders",
                auth=(key_id, key_secret),
                json=payload,
            )
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Unable to reach Razorpay Orders API: {exc}",
        ) from exc

    if resp.status_code not in (200, 201):
        raise HTTPException(
            status_code=502,
            detail=_extract_razorpay_error(
                resp,
                f"Razorpay order creation failed (HTTP {resp.status_code}).",
            ),
        )
    data = resp.json()
    if not isinstance(data, dict) or not data.get("id"):
        raise HTTPException(status_code=502, detail="Razorpay returned an invalid order response.")
    return data


def fetch_razorpay_payment(payment_id: str) -> Optional[dict[str, Any]]:
    key_id, key_secret = require_razorpay_credentials()
    try:
        with httpx.Client(timeout=12.0) as client:
            resp = client.get(
                f"{RAZORPAY_API_BASE}/payments/{payment_id}",
                auth=(key_id, key_secret),
            )
    except httpx.HTTPError:
        return None
    if resp.status_code != 200:
        return None
    data = resp.json()
    return data if isinstance(data, dict) else None


def refund_razorpay_payment(
    *,
    payment_id: str,
    amount_paise: int,
    notes: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    key_id, key_secret = require_razorpay_credentials()
    payload: dict[str, Any] = {
        "amount": int(amount_paise),
        "speed": "normal",
    }
    if notes:
        payload["notes"] = {str(k): str(v)[:250] for k, v in notes.items()}

    try:
        with httpx.Client(timeout=15.0) as client:
            resp = client.post(
                f"{RAZORPAY_API_BASE}/payments/{payment_id}/refund",
                auth=(key_id, key_secret),
                json=payload,
            )
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Unable to reach Razorpay Refunds API: {exc}",
        ) from exc

    if resp.status_code not in (200, 201):
        raise HTTPException(
            status_code=502,
            detail=_extract_razorpay_error(
                resp,
                f"Razorpay refund request failed (HTTP {resp.status_code}).",
            ),
        )
    data = resp.json()
    if not isinstance(data, dict) or not data.get("id"):
        raise HTTPException(status_code=502, detail="Razorpay returned an invalid refund response.")
    return data


def sanitize_gateway_payload(payload: Optional[dict[str, Any]]) -> Optional[str]:
    if not payload:
        return None
    safe: dict[str, Any] = {}
    for key in (
        "id",
        "entity",
        "order_id",
        "payment_id",
        "refund_id",
        "status",
        "method",
        "amount",
        "currency",
        "vpa",
        "bank",
        "wallet",
        "email",
        "contact",
        "receipt",
        "error_code",
        "error_description",
    ):
        if key in payload and payload[key] is not None:
            safe[key] = payload[key]
    card = payload.get("card")
    if isinstance(card, dict):
        safe["card_network"] = card.get("network")
        safe["card_last4"] = card.get("last4")
        safe["card_type"] = card.get("type")
    return json.dumps(safe)
