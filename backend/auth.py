from datetime import datetime, timedelta, timezone
import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from typing import Optional
from urllib.parse import urlparse

from fastapi import Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session

from backend.database import get_db
from backend.models import EmailVerificationToken, User

SESSION_COOKIE_NAME = "parkpulse_session"
SESSION_TTL_SECONDS = 7 * 24 * 3600
_EPHEMERAL_SIGNING_KEY = secrets.token_bytes(32)


def _get_signing_key() -> bytes:
    configured = (os.environ.get("PARK_AUTH_SECRET") or "").strip()
    if configured:
        return configured.encode("utf-8")
    return _EPHEMERAL_SIGNING_KEY


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + padding)


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=16384,
        r=8,
        p=1,
        dklen=32,
    )
    salt_b64 = base64.b64encode(salt).decode("ascii")
    hash_b64 = base64.b64encode(derived).decode("ascii")
    return f"scrypt${salt_b64}${hash_b64}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        scheme, salt_b64, hash_b64 = stored_hash.split("$", 2)
        if scheme != "scrypt":
            return False
        salt = base64.b64decode(salt_b64)
        expected = base64.b64decode(hash_b64)
        actual = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt,
            n=16384,
            r=8,
            p=1,
            dklen=len(expected),
        )
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def create_access_token(user: User, ttl_seconds: int = SESSION_TTL_SECONDS) -> str:
    header_seg = _b64url_encode(
        json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode("utf-8")
    )
    payload_seg = _b64url_encode(
        json.dumps(
            {
                "sub": user.id,
                "role": user.role,
                "exp": int(time.time()) + ttl_seconds,
            },
            separators=(",", ":"),
        ).encode("utf-8")
    )
    signing_input = f"{header_seg}.{payload_seg}".encode("ascii")
    sig = hmac.new(_get_signing_key(), signing_input, hashlib.sha256).digest()
    return f"{header_seg}.{payload_seg}.{_b64url_encode(sig)}"


def verify_access_token(token: str) -> Optional[dict]:
    try:
        parts = token.strip().split(".")
        if len(parts) != 3:
            return None
        header_seg, payload_seg, sig_seg = parts
        signing_input = f"{header_seg}.{payload_seg}".encode("ascii")
        expected_sig = hmac.new(_get_signing_key(), signing_input, hashlib.sha256).digest()
        actual_sig = _b64url_decode(sig_seg)
        if not hmac.compare_digest(actual_sig, expected_sig):
            return None
        payload = json.loads(_b64url_decode(payload_seg).decode("utf-8"))
        if int(payload.get("exp", 0)) < int(time.time()):
            return None
        return payload
    except Exception:
        return None


def _is_https_request(request: Request) -> bool:
    forwarded_proto = (request.headers.get("x-forwarded-proto") or "").split(",")[0].strip().lower()
    if forwarded_proto == "https":
        return True
    if request.url.scheme == "https":
        return True
    origin = (request.headers.get("origin") or "").strip().lower()
    return origin.startswith("https://")


def set_session_cookie(response: Response, request: Request, token: str) -> None:
    if _is_https_request(request):
        cookie_val = (
            f"{SESSION_COOKIE_NAME}={token}; Path=/; Max-Age={SESSION_TTL_SECONDS}; "
            "HttpOnly; Secure; SameSite=None; Partitioned"
        )
    else:
        cookie_val = (
            f"{SESSION_COOKIE_NAME}={token}; Path=/; Max-Age={SESSION_TTL_SECONDS}; "
            "HttpOnly; SameSite=Lax"
        )
    response.headers.append("set-cookie", cookie_val)


def clear_session_cookie(response: Response, request: Request) -> None:
    if _is_https_request(request):
        cookie_val = (
            f"{SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; "
            "HttpOnly; Secure; SameSite=None; Partitioned"
        )
    else:
        cookie_val = f"{SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax"
    response.headers.append("set-cookie", cookie_val)


def _extract_token(request: Request) -> tuple[Optional[str], bool]:
    auth_header = (request.headers.get("authorization") or "").strip()
    if auth_header.lower().startswith("bearer "):
        token = auth_header[7:].strip()
        if token:
            return token, False
    cookie_token = request.cookies.get(SESSION_COOKIE_NAME)
    if cookie_token:
        return cookie_token.strip(), True
    return None, False


def _verify_cookie_csrf(request: Request) -> None:
    if request.method in {"GET", "HEAD", "OPTIONS"}:
        return
    if request.headers.get("x-requested-with"):
        return
    expected_host = (
        (request.headers.get("x-forwarded-host") or request.headers.get("host") or "")
        .split(",")[0]
        .strip()
        .lower()
    )
    origin = (request.headers.get("origin") or "").strip()
    if origin and expected_host:
        parsed_origin = urlparse(origin)
        if parsed_origin.netloc.lower() == expected_host:
            return
    raise HTTPException(
        status_code=403,
        detail="Cross-site state-changing request rejected. Include Authorization header or same-origin headers.",
    )


def enforce_cookie_csrf_if_present(request: Request) -> None:
    token, from_cookie = _extract_token(request)
    if token and from_cookie:
        _verify_cookie_csrf(request)


def get_current_user_optional(
    request: Request,
    db: Session = Depends(get_db),
) -> Optional[User]:
    token, from_cookie = _extract_token(request)
    if not token:
        return None
    payload = verify_access_token(token)
    if not payload or "sub" not in payload:
        return None
    if from_cookie:
        _verify_cookie_csrf(request)
    user = db.query(User).filter(User.id == int(payload["sub"])).first()
    if user and not getattr(user, "is_active", True):
        return None
    return user


def require_authenticated_user(
    request: Request,
    db: Session = Depends(get_db),
) -> User:
    token, from_cookie = _extract_token(request)
    if not token:
        raise HTTPException(status_code=401, detail="Authentication required. Please sign in.")
    payload = verify_access_token(token)
    if not payload or "sub" not in payload:
        raise HTTPException(status_code=401, detail="Your session has expired or is invalid. Please sign in again.")
    if from_cookie:
        _verify_cookie_csrf(request)
    user = db.query(User).filter(User.id == int(payload["sub"])).first()
    if not user:
        raise HTTPException(status_code=401, detail="Account no longer exists. Please sign in again.")
    if not getattr(user, "is_active", True):
        raise HTTPException(status_code=403, detail="This account has been suspended by an administrator.")
    return user


def require_owner_user(
    current_user: User = Depends(require_authenticated_user),
) -> User:
    if current_user.role != "owner":
        raise HTTPException(
            status_code=403,
            detail="Parking owner access required. Sign in with an owner account to manage facilities.",
        )
    return current_user


def require_verified_email(
    current_user: User = Depends(require_authenticated_user),
) -> User:
    if not getattr(current_user, "email_verified", False):
        raise HTTPException(
            status_code=403,
            detail=(
                "Please verify your email address before reserving parking, completing payment, or listing facilities. "
                "Check your inbox or request a new verification email."
            ),
        )
    return current_user


def hash_verification_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.strip().encode("utf-8")).hexdigest()


def issue_email_verification_token(
    db: Session,
    *,
    user: User,
    ttl_minutes: int,
) -> tuple[str, EmailVerificationToken]:
    now_naive = datetime.now(timezone.utc).replace(tzinfo=None)
    db.query(EmailVerificationToken).filter(
        EmailVerificationToken.user_id == user.id,
        EmailVerificationToken.used_at.is_(None),
    ).update({"used_at": now_naive}, synchronize_session=False)

    raw_token = secrets.token_urlsafe(32)
    token_row = EmailVerificationToken(
        user_id=user.id,
        token_hash=hash_verification_token(raw_token),
        expires_at=now_naive + timedelta(minutes=ttl_minutes),
        used_at=None,
        created_at=now_naive,
    )
    db.add(token_row)
    db.commit()
    db.refresh(token_row)
    return raw_token, token_row


def require_admin_user(
    current_user: User = Depends(require_authenticated_user),
) -> User:
    if current_user.role != "admin":
        raise HTTPException(
            status_code=403,
            detail="Administrator access required.",
        )
    return current_user


def bootstrap_admin_from_env(db: Session) -> Optional[User]:
    """Optionally create or ensure an admin user strictly from environment variables."""
    admin_email = (os.environ.get("PARK_ADMIN_EMAIL") or "").strip().lower()
    admin_password = os.environ.get("PARK_ADMIN_PASSWORD") or ""
    admin_name = (os.environ.get("PARK_ADMIN_NAME") or "ParkPulse Admin").strip() or "ParkPulse Admin"
    if not admin_email or len(admin_password) < 8 or "@" not in admin_email:
        return None
    now_naive = datetime.now(timezone.utc).replace(tzinfo=None)
    existing = db.query(User).filter(User.email == admin_email).first()
    if existing:
        changed = False
        if existing.role != "admin":
            existing.role = "admin"
            changed = True
        if not getattr(existing, "is_active", True):
            existing.is_active = True
            changed = True
        if not getattr(existing, "email_verified", False):
            existing.email_verified = True
            existing.email_verified_at = existing.email_verified_at or now_naive
            changed = True
        if changed:
            db.commit()
            db.refresh(existing)
        return existing
    admin_user = User(
        name=admin_name,
        email=admin_email,
        password_hash=hash_password(admin_password),
        role="admin",
        is_active=True,
        email_verified=True,
        email_verified_at=now_naive,
    )
    db.add(admin_user)
    db.commit()
    db.refresh(admin_user)
    return admin_user
