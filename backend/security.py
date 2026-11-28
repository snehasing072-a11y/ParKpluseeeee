import logging
import os
import re
import threading
import time
import uuid
from collections import defaultdict, deque
from typing import Optional

from fastapi import Request

logger = logging.getLogger("parkpulse.security")
access_logger = logging.getLogger("parkpulse.access")

if not logging.getLogger().handlers:
    logging.basicConfig(
        level=os.environ.get("PARK_LOG_LEVEL", "INFO").upper(),
        format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
    )

_SAFE_REQ_ID_RE = re.compile(r"^[A-Za-z0-9_.\-]{4,64}$")


def _env_int(name: str, default: int, min_val: int, max_val: int) -> int:
    try:
        raw = os.environ.get(name, "").strip()
        if not raw:
            return default
        return max(min_val, min(max_val, int(raw)))
    except Exception:
        return default


def is_production_environment() -> bool:
    for key in ("PARK_ENV", "NODE_ENV", "ENVIRONMENT"):
        if (os.environ.get(key) or "").strip().lower() == "production":
            return True
    return bool((os.environ.get("K_SERVICE") or "").strip())


def is_rate_limit_disabled() -> bool:
    val = (os.environ.get("PARK_DISABLE_RATE_LIMIT") or "").strip().lower()
    return val in {"1", "true", "yes"}


def validate_runtime_security_config() -> None:
    has_secret = bool((os.environ.get("PARK_AUTH_SECRET") or "").strip())
    if is_production_environment() and not has_secret:
        logger.warning(
            "PARK_AUTH_SECRET is not set in a production-like environment; "
            "using an ephemeral in-memory signing key (sessions reset on restart)."
        )


def get_client_ip(request: Request) -> str:
    xff = (request.headers.get("x-forwarded-for") or "").strip()
    if xff:
        first_hop = xff.split(",")[0].strip()
        if first_hop:
            return first_hop[:64]
    if request.client and request.client.host:
        return str(request.client.host)[:64]
    return "unknown"


def resolve_request_id(request: Request) -> str:
    incoming = (request.headers.get("x-request-id") or "").strip()
    if incoming and _SAFE_REQ_ID_RE.match(incoming):
        return incoming
    return uuid.uuid4().hex[:16]


def classify_rate_limit_bucket(path: str, method: str) -> Optional[tuple[str, int]]:
    if not path.startswith("/api/"):
        return None
    if path == "/api/health" or path == "/api/payments/razorpay/webhook":
        return None
    if path in {
        "/api/auth/login",
        "/api/auth/register",
        "/api/auth/verify-email",
        "/api/auth/resend-verification",
    } and method == "POST":
        return "auth", _env_int("PARK_RATE_LIMIT_AUTH_MAX", 25, 1, 10000)
    if (
        path == "/api/bookings/hold"
        or (path.startswith("/api/bookings/") and path.endswith("/pay"))
        or path.startswith("/api/payments/razorpay/")
    ) and method == "POST":
        return "booking_pay", _env_int("PARK_RATE_LIMIT_BOOKING_MAX", 40, 1, 10000)
    return "general", _env_int("PARK_RATE_LIMIT_GENERAL_MAX", 300, 1, 50000)


class SlidingWindowRateLimiter:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._hits: dict[tuple[str, str], deque[float]] = defaultdict(deque)

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()

    def check(self, bucket: str, client_ip: str, limit: int, window_seconds: int) -> tuple[bool, int, int, int]:
        now = time.monotonic()
        cutoff = now - window_seconds
        key = (bucket, client_ip)
        with self._lock:
            q = self._hits[key]
            while q and q[0] <= cutoff:
                q.popleft()
            if len(q) >= limit:
                retry_after = max(1, int(window_seconds - (now - q[0])) + 1)
                return False, limit, 0, retry_after
            q.append(now)
            remaining = max(0, limit - len(q))
            return True, limit, remaining, 0


rate_limiter = SlidingWindowRateLimiter()


def get_rate_limit_window_seconds() -> int:
    return _env_int("PARK_RATE_LIMIT_WINDOW_SECONDS", 60, 1, 3600)


def is_sensitive_no_store_path(path: str) -> bool:
    return (
        path.startswith("/api/auth/")
        or path.startswith("/api/payments/")
        or path.startswith("/api/admin/")
        or path.startswith("/api/bookings/")
        or path.startswith("/api/owner/")
    )
