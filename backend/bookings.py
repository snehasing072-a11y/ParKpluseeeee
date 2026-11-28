from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import math
import os
import secrets
import threading
from typing import Callable, Optional, TypeVar

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from backend.auth import _get_signing_key
from backend.database import DB_ENGINE_NAME, SessionLocal, engine, run_atomic_tx
from backend.loyalty import (
    award_points_and_upgrade_on_completion,
    compute_points_for_parking,
    get_loyalty_config,
    get_tier_discount_pct,
    max_redeemable_points_for_amount,
    normalize_tier,
    points_to_inr,
    reserve_points_on_hold,
    restore_redeemed_points,
)
from backend.models import (
    Booking,
    CancellationIncident,
    Checkin,
    LedgerEntry,
    ParkingFloor,
    ParkingLot,
    ParkingSpace,
    ParkingZone,
    PaymentTransaction,
    PaymentWebhookEvent,
    QrScanLog,
    User,
)
from backend.razorpay_service import (
    create_razorpay_order,
    fetch_razorpay_payment,
    get_razorpay_config,
    is_simulated_payments_allowed,
    refund_razorpay_payment,
    require_razorpay_credentials,
    sanitize_gateway_payload,
    verify_checkout_signature,
    verify_webhook_signature,
)
from backend.schemas import (
    BookingAvailabilityResponse,
    BookingFloorOption,
    BookingHoldRequest,
    BookingPayRequest,
    BookingRecordResponse,
    BookingZoneOption,
    CancellationIncidentResponse,
    CancellationPolicySummary,
    CancellationPreviewResponse,
    DriverBookingsListResponse,
    DriverBookingsSummary,
    LedgerEntryResponse,
    OwnerBookingsListResponse,
    OwnerBookingsSummary,
    OwnerIncidentsResponse,
    OwnerLedgerResponse,
    OwnerQrLogsResponse,
    PaymentConfigResponse,
    PaymentHistoryItem,
    PaymentHistoryResponse,
    PaymentHistorySummary,
    PricingBreakdown,
    QrScanLogItem,
    RazorpayFailRequest,
    RazorpayOrderCreateResponse,
    RazorpayVerifyRequest,
)
from backend.zones import evaluate_facility_zones, is_zone_window_within_operating_hours

HOLD_TTL_MINUTES = 10
ACTIVE_CAPACITY_STATUSES = ("held", "confirmed", "checked_in")
CONVENIENCE_FEE_RATE = 0.05
CONVENIENCE_FEE_MIN_INR = 10.0
CONVENIENCE_FEE_MAX_INR = 50.0
MAX_SPACES_PER_BOOKING = 20

_T = TypeVar("_T")


def _env_int(name: str, default: int, min_val: int, max_val: int) -> int:
    try:
        val = int(os.environ.get(name, str(default)).strip())
        return max(min_val, min(max_val, val))
    except (ValueError, AttributeError):
        return default


def _env_float(name: str, default: float, min_val: float, max_val: float) -> float:
    try:
        val = float(os.environ.get(name, str(default)).strip())
        return max(min_val, min(max_val, val))
    except (ValueError, AttributeError):
        return default


def get_policy_config() -> dict:
    return {
        "free_cancel_minutes": _env_int("PARK_FREE_CANCEL_MINUTES", 30, 0, 1440),
        "late_fee_rate": _env_float("PARK_LATE_CANCEL_FEE_RATE", 0.20, 0.0, 1.0),
        "late_max_fee_inr": _env_float("PARK_LATE_CANCEL_MAX_FEE_INR", 100.0, 0.0, 5000.0),
        "no_show_grace_minutes": _env_int("PARK_NO_SHOW_GRACE_MINUTES", 30, 0, 1440),
        "no_show_fee_rate": _env_float("PARK_NO_SHOW_FEE_RATE", 0.50, 0.0, 1.0),
        "no_show_max_fee_inr": _env_float("PARK_NO_SHOW_MAX_FEE_INR", 250.0, 0.0, 5000.0),
        "qr_early_entry_minutes": _env_int("PARK_QR_EARLY_ENTRY_MINUTES", 30, 0, 1440),
    }


def get_cancellation_policy_summary() -> CancellationPolicySummary:
    cfg = get_policy_config()
    late_pct = int(round(cfg["late_fee_rate"] * 100))
    ns_pct = int(round(cfg["no_show_fee_rate"] * 100))
    return CancellationPolicySummary(
        free_cancellation_minutes_before=cfg["free_cancel_minutes"],
        late_cancellation_fee_rate=round(cfg["late_fee_rate"], 4),
        late_cancellation_fee_pct=late_pct,
        late_cancellation_max_fee_inr=round(cfg["late_max_fee_inr"], 2),
        no_show_grace_minutes=cfg["no_show_grace_minutes"],
        no_show_fee_rate=round(cfg["no_show_fee_rate"], 4),
        no_show_fee_pct=ns_pct,
        no_show_max_fee_inr=round(cfg["no_show_max_fee_inr"], 2),
        policy_summary=(
            f"Free cancellation up to {cfg['free_cancel_minutes']} min before arrival. "
            f"Late cancellations incur {late_pct}% of the parking charge (capped at ₹{cfg['late_max_fee_inr']:.0f}; convenience fee excluded from penalty). "
            f"Owner cancellations always issue a 100% refund. "
            f"No-show applies {cfg['no_show_grace_minutes']} min after scheduled arrival ({ns_pct}% fee, max ₹{cfg['no_show_max_fee_inr']:.0f})."
        ),
    )


def utc_now_naive() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _as_utc_aware(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def parse_booking_datetime(raw: str, field_name: str = "time") -> datetime:
    cleaned = (raw or "").strip()
    if cleaned.endswith("Z"):
        cleaned = cleaned[:-1]
    for fmt in ("%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M"):
        try:
            return datetime.strptime(cleaned, fmt)
        except ValueError:
            continue
    try:
        parsed = datetime.fromisoformat(cleaned)
        return parsed.replace(tzinfo=None)
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail=f"Invalid {field_name} format. Use YYYY-MM-DDTHH:MM.",
        ) from exc


def validate_booking_window(start_raw: str, end_raw: str) -> tuple[datetime, datetime, int]:
    start_dt = parse_booking_datetime(start_raw, "start_time")
    end_dt = parse_booking_datetime(end_raw, "end_time")

    if end_dt <= start_dt:
        raise HTTPException(status_code=422, detail="Departure time must be after arrival time.")

    duration_minutes = int(round((end_dt - start_dt).total_seconds() / 60.0))
    if duration_minutes < 15:
        raise HTTPException(status_code=422, detail="Minimum reservation duration is 15 minutes.")
    if duration_minutes > 1440:
        raise HTTPException(status_code=422, detail="Maximum reservation duration is 24 hours (1440 minutes).")

    now_local = datetime.now()
    if start_dt < now_local - timedelta(minutes=15):
        raise HTTPException(status_code=422, detail="Arrival time cannot be in the past.")
    if start_dt > now_local + timedelta(days=30):
        raise HTTPException(status_code=422, detail="Arrival date cannot be more than 30 days ahead.")

    return start_dt, end_dt, duration_minutes


def _hhmm_to_minutes(hhmm: str) -> int:
    parts = hhmm.strip().split(":")
    return int(parts[0]) * 60 + int(parts[1])


def is_window_within_operating_hours(lot: ParkingLot, start_dt: datetime, end_dt: datetime) -> tuple[bool, Optional[str]]:
    if lot.is_24_hours:
        return True, None

    open_m = _hhmm_to_minutes(lot.opening_time)
    close_m = _hhmm_to_minutes(lot.closing_time)
    arr_m = start_dt.hour * 60 + start_dt.minute

    same_day = start_dt.date() == end_dt.date()
    midnight_end = (
        end_dt.date() == start_dt.date() + timedelta(days=1)
        and end_dt.hour == 0
        and end_dt.minute == 0
    )

    if close_m <= open_m:
        return True, None

    if not same_day and not (midnight_end and close_m == 1440):
        return (
            False,
            f"{lot.name} operates {lot.opening_time}–{lot.closing_time} daily and does not support overnight stays.",
        )

    dep_m = 1440 if midnight_end else (end_dt.hour * 60 + end_dt.minute)
    if arr_m < open_m or dep_m > close_m:
        return (
            False,
            f"Requested window falls outside {lot.name} operating hours ({lot.opening_time}–{lot.closing_time}).",
        )
    return True, None


def calculate_pricing_breakdown(
    price_per_hour: float,
    duration_minutes: int,
    spaces_reserved: int,
    *,
    membership_tier: str = "bronze",
    redeem_points: int = 0,
    user_points_balance: Optional[int] = None,
    strict_points: bool = False,
) -> PricingBreakdown:
    cfg = get_loyalty_config()
    norm_tier = normalize_tier(membership_tier)
    discount_pct = get_tier_discount_pct(norm_tier, cfg)

    hours = duration_minutes / 60.0
    base_parking = round(float(price_per_hour) * hours * int(spaces_reserved), 2)
    tier_discount = round(base_parking * (discount_pct / 100.0), 2) if base_parking > 0 and discount_pct > 0 else 0.0
    after_tier_parking = round(max(0.0, base_parking - tier_discount), 2)

    req_points = max(0, int(redeem_points or 0))
    if req_points > 0:
        if strict_points and req_points < cfg["min_redeem_points"]:
            raise HTTPException(
                status_code=422,
                detail=f"Minimum redemption is {cfg['min_redeem_points']} reward points.",
            )
        if strict_points and user_points_balance is not None and req_points > user_points_balance:
            raise HTTPException(
                status_code=409,
                detail=f"Insufficient reward points balance ({user_points_balance} available, {req_points} requested).",
            )
        avail_bal = int(user_points_balance) if user_points_balance is not None else req_points
        max_pts = max_redeemable_points_for_amount(after_tier_parking, avail_bal, cfg)
        if strict_points and req_points > max_pts:
            raise HTTPException(
                status_code=422,
                detail=f"At most {max_pts} points can be redeemed against ₹{after_tier_parking:.2f} parking charges.",
            )
        applied_points = min(req_points, max_pts) if req_points >= cfg["min_redeem_points"] else 0
    else:
        applied_points = 0

    points_discount = min(after_tier_parking, points_to_inr(applied_points, cfg))
    parking_amount = round(max(0.0, after_tier_parking - points_discount), 2)

    if base_parking <= 0:
        convenience_fee = 0.0
    else:
        raw_fee = parking_amount * CONVENIENCE_FEE_RATE
        convenience_fee = round(min(CONVENIENCE_FEE_MAX_INR, max(CONVENIENCE_FEE_MIN_INR, raw_fee)), 2)
    total_amount = round(parking_amount + convenience_fee, 2)
    estimated_earned = compute_points_for_parking(parking_amount, cfg)

    return PricingBreakdown(
        price_per_hour=round(float(price_per_hour), 2),
        duration_minutes=int(duration_minutes),
        spaces_reserved=int(spaces_reserved),
        base_parking_amount_inr=base_parking,
        membership_tier=norm_tier,
        membership_discount_pct=round(discount_pct, 2),
        membership_discount_inr=tier_discount,
        points_redeemed=applied_points,
        points_discount_inr=round(points_discount, 2),
        estimated_points_earned=estimated_earned,
        parking_amount_inr=parking_amount,
        convenience_fee_inr=convenience_fee,
        convenience_fee_label="ParkPulse convenience fee (5%, min ₹10 / max ₹50)",
        total_amount_inr=total_amount,
        owner_payout_inr=parking_amount,
        parkpulse_revenue_inr=convenience_fee,
        currency="INR",
        payment_mode="test_mode",
    )


def expire_stale_holds(db: Session, *, lot_id: Optional[int] = None, now_utc: Optional[datetime] = None) -> int:
    current = now_utc or utc_now_naive()
    query = db.query(Booking).filter(
        Booking.status == "held",
        Booking.hold_expires_at.isnot(None),
        Booking.hold_expires_at <= current,
    )
    if lot_id is not None:
        query = query.filter(Booking.lot_id == lot_id)

    expired_rows = query.all()
    if not expired_rows:
        return 0
    for row in expired_rows:
        row.status = "expired"
        row.qr_token = None
        row.updated_at = current
        restore_redeemed_points(db, booking=row, reason_label="hold expired", now_utc=current)
    db.flush()
    return len(expired_rows)


def _apply_no_show_transition(
    tx_db: Session,
    booking: Booking,
    lot: Optional[ParkingLot],
    *,
    now_utc: datetime,
    now_local: datetime,
) -> None:
    cfg = get_policy_config()
    parking_amt = round(float(booking.parking_amount_inr), 2)
    raw_fee = round(parking_amt * cfg["no_show_fee_rate"], 2)
    no_show_fee = round(min(parking_amt, cfg["no_show_max_fee_inr"], raw_fee), 2)
    parking_refund = round(max(0.0, parking_amt - no_show_fee), 2)
    refund_amount = parking_refund

    booking.status = "no_show"
    booking.hold_expires_at = None
    booking.qr_token = None
    booking.no_show_marked_at = now_utc
    booking.cancelled_by = "system"
    booking.cancellation_type = "no_show"
    booking.cancellation_reason = (
        f"Marked as no-show after {cfg['no_show_grace_minutes']}-minute arrival grace period elapsed."
    )
    booking.cancellation_fee_inr = no_show_fee
    booking.refund_amount_inr = refund_amount
    booking.updated_at = now_utc

    latest_charge = (
        tx_db.query(PaymentTransaction)
        .filter(
            PaymentTransaction.booking_id == booking.id,
            PaymentTransaction.transaction_type == "charge",
            PaymentTransaction.status.in_(["simulated_succeeded", "razorpay_succeeded"]),
        )
        .order_by(PaymentTransaction.id.desc())
        .first()
    )
    if latest_charge:
        existing_refund = (
            tx_db.query(PaymentTransaction.id)
            .filter(
                PaymentTransaction.booking_id == booking.id,
                PaymentTransaction.transaction_type == "refund",
            )
            .first()
        )
        existing_reversal = (
            tx_db.query(LedgerEntry.id)
            .filter(
                LedgerEntry.booking_id == booking.id,
                LedgerEntry.entry_type.in_(["owner_earning_reversal", "parkpulse_fee_reversal", "no_show_fee"]),
            )
            .first()
        )
        if not existing_refund and not existing_reversal:
            is_rzp = latest_charge.gateway == "razorpay"
            refund_mode = "razorpay_test" if is_rzp else "test_mode"
            settlement_mode = "razorpay_test" if is_rzp else "test_simulated"
            refund_ref = f"TESTREF-{secrets.token_hex(6).upper()}"
            rzp_refund_id = None
            rzp_refund_payload = None
            if is_rzp and latest_charge.gateway_payment_id and refund_amount > 0 and get_razorpay_config()["enabled"]:
                try:
                    rzp_refund = refund_razorpay_payment(
                        payment_id=latest_charge.gateway_payment_id,
                        amount_paise=int(round(refund_amount * 100)),
                        notes={
                            "booking_reference": booking.booking_reference,
                            "cancellation_type": "no_show",
                        },
                    )
                    rzp_refund_id = rzp_refund.get("id")
                    if rzp_refund_id:
                        refund_ref = str(rzp_refund_id)
                    rzp_refund_payload = sanitize_gateway_payload(rzp_refund)
                except Exception:
                    rzp_refund_id = None

            booking.refund_reference = refund_ref
            refund_status = (
                ("razorpay_refunded" if is_rzp else "simulated_refunded")
                if refund_amount > 0
                else ("razorpay_zero_refund" if is_rzp else "simulated_zero_refund")
            )
            refund_tx = PaymentTransaction(
                booking_id=booking.id,
                user_id=booking.user_id,
                payment_reference=refund_ref,
                transaction_type="refund",
                parent_payment_id=latest_charge.id,
                gateway="razorpay" if is_rzp else "internal_test",
                gateway_order_id=latest_charge.gateway_order_id,
                gateway_payment_id=latest_charge.gateway_payment_id,
                gateway_refund_id=rzp_refund_id,
                gateway_status="refunded" if (is_rzp and refund_amount > 0) else None,
                amount_paise=int(round(refund_amount * 100)),
                gateway_payload_json=rzp_refund_payload,
                payment_mode=refund_mode,
                payment_method=latest_charge.payment_method,
                parking_amount_inr=parking_refund,
                convenience_fee_inr=0.0,
                total_amount_inr=refund_amount,
                currency="INR",
                status=refund_status,
                failure_reason=None,
                is_test_mode=True,
                created_at=now_utc,
            )
            tx_db.add(refund_tx)
            tx_db.flush()

            if parking_amt > 0:
                tx_db.add(
                    LedgerEntry(
                        booking_id=booking.id,
                        payment_id=latest_charge.id,
                        lot_id=booking.lot_id,
                        owner_id=lot.owner_id if lot else None,
                        entry_type="owner_earning_reversal",
                        beneficiary_type="facility_owner",
                        amount_inr=-parking_amt,
                        currency="INR",
                        settlement_mode=settlement_mode,
                        description=f"Test-mode parking charge reversal on no-show for {booking.booking_reference}",
                        created_at=now_utc,
                    )
                )
            if no_show_fee > 0:
                tx_db.add(
                    LedgerEntry(
                        booking_id=booking.id,
                        payment_id=latest_charge.id,
                        lot_id=booking.lot_id,
                        owner_id=lot.owner_id if lot else None,
                        entry_type="no_show_fee",
                        beneficiary_type="facility_owner",
                        amount_inr=no_show_fee,
                        currency="INR",
                        settlement_mode=settlement_mode,
                        description=f"Test-mode no-show fee ({int(round(cfg['no_show_fee_rate']*100))}%, max ₹{cfg['no_show_max_fee_inr']:.0f}) for {booking.booking_reference}",
                        created_at=now_utc,
                    )
                )
    tx_db.flush()


def process_no_shows(
    db: Session,
    *,
    lot_id: Optional[int] = None,
    now_utc: Optional[datetime] = None,
    now_local: Optional[datetime] = None,
) -> int:
    cfg = get_policy_config()
    cur_utc = now_utc or utc_now_naive()
    cur_local = now_local or datetime.now()
    cutoff_local = cur_local - timedelta(minutes=cfg["no_show_grace_minutes"])

    query = db.query(Booking).filter(
        Booking.status == "confirmed",
        Booking.checked_in_at.is_(None),
        Booking.start_time <= cutoff_local,
    )
    if lot_id is not None:
        query = query.filter(Booking.lot_id == lot_id)

    rows = query.all()
    if not rows:
        return 0
    for row in rows:
        lot = db.query(ParkingLot).filter(ParkingLot.id == row.lot_id).first()
        _apply_no_show_transition(db, row, lot, now_utc=cur_utc, now_local=cur_local)
    return len(rows)


def compute_window_capacity(
    db: Session,
    lot: ParkingLot,
    start_dt: datetime,
    end_dt: datetime,
    *,
    now_utc: Optional[datetime] = None,
) -> dict:
    current_utc = now_utc or utc_now_naive()
    expire_stale_holds(db, lot_id=lot.id, now_utc=current_utc)
    process_no_shows(db, lot_id=lot.id, now_utc=current_utc, now_local=datetime.now())

    overlapping = (
        db.query(Booking)
        .filter(
            Booking.lot_id == lot.id,
            Booking.status.in_(ACTIVE_CAPACITY_STATUSES),
            Booking.start_time < end_dt,
            Booking.end_time > start_dt,
        )
        .all()
    )

    events: list[tuple[datetime, int]] = []
    counted_bookings = 0
    for item in overlapping:
        if item.status == "held" and (item.hold_expires_at is None or item.hold_expires_at <= current_utc):
            continue
        clip_start = max(item.start_time, start_dt)
        clip_end = min(item.end_time, end_dt)
        if clip_start < clip_end:
            counted_bookings += 1
            events.append((clip_start, int(item.spaces_reserved)))
            events.append((clip_end, -int(item.spaces_reserved)))

    # Sort departures (-delta) before arrivals (+delta) at identical timestamps
    events.sort(key=lambda pair: (pair[0], pair[1]))

    active_count = 0
    max_overlapping = 0
    for _ts, delta in events:
        active_count += delta
        if active_count > max_overlapping:
            max_overlapping = active_count

    bookable_cap = max(0, int(lot.bookable_capacity or 0))
    available = max(0, bookable_cap - max_overlapping)
    return {
        "bookable_capacity": bookable_cap,
        "max_overlapping_reserved": max_overlapping,
        "available_bookable_spaces": available,
        "overlapping_active_bookings": counted_bookings,
    }


def _run_atomic_tx(fn: Callable[[Session], _T]) -> _T:
    return run_atomic_tx(fn)


def _generate_booking_reference(db: Session) -> str:
    date_part = utc_now_naive().strftime("%Y%m%d")
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    for _ in range(10):
        suffix = "".join(secrets.choice(alphabet) for _ in range(6))
        ref = f"PP-{date_part}-{suffix}"
        exists = db.query(Booking.id).filter(Booking.booking_reference == ref).first()
        if not exists:
            return ref
    return f"PP-{date_part}-{secrets.token_hex(4).upper()}"


def _generate_qr_token(db: Session, booking_id: Optional[int] = None) -> str:
    if booking_id is not None:
        for _ in range(5):
            nonce = secrets.token_hex(8)
            payload = f"{int(booking_id)}.{nonce}"
            sig = hmac.new(
                _get_signing_key(),
                f"PPQR1.{payload}".encode("utf-8"),
                hashlib.sha256,
            ).hexdigest()[:24]
            token = f"PPQR1.{payload}.{sig}"
            exists = db.query(Booking.id).filter(Booking.qr_token == token).first()
            if not exists:
                return token
    for _ in range(5):
        token = f"PPQR_{secrets.token_urlsafe(32)}"
        exists = db.query(Booking.id).filter(Booking.qr_token == token).first()
        if not exists:
            return token
    return f"PPQR_{secrets.token_urlsafe(40)}"


def _parse_and_verify_qr_token_signature(token: str) -> tuple[bool, Optional[int], Optional[str]]:
    if not token.startswith("PPQR1."):
        return True, None, None
    parts = token.split(".")
    if len(parts) != 4:
        return False, None, "Malformed signed QR pass token."
    _, id_str, nonce, sig = parts
    parsed_id = int(id_str) if id_str.isdigit() else None
    if parsed_id is None or len(nonce) < 8 or len(sig) != 24:
        return False, parsed_id, "Malformed signed QR pass token."
    expected_sig = hmac.new(
        _get_signing_key(),
        f"PPQR1.{id_str}.{nonce}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()[:24]
    if not hmac.compare_digest(sig, expected_sig):
        return False, parsed_id, "Invalid or tampered QR pass signature."
    return True, parsed_id, None


def _qr_token_prefix(token: str) -> str:
    cleaned = token.strip()
    if len(cleaned) <= 18:
        return cleaned
    return f"{cleaned[:15]}..."


def _record_qr_scan_log(
    *,
    booking_id: Optional[int],
    lot_id: Optional[int],
    scanned_by_user_id: int,
    booking_reference: Optional[str],
    action: str,
    outcome: str,
    rejection_reason: Optional[str],
    qr_token: str,
) -> None:
    log_db = SessionLocal()
    try:
        log_db.add(
            QrScanLog(
                booking_id=booking_id,
                lot_id=lot_id,
                scanned_by_user_id=scanned_by_user_id,
                booking_reference=booking_reference,
                action=action,
                outcome=outcome,
                rejection_reason=(rejection_reason[:250] if rejection_reason else None),
                qr_token_prefix=_qr_token_prefix(qr_token),
                created_at=utc_now_naive(),
            )
        )
        log_db.commit()
    except Exception:
        log_db.rollback()
    finally:
        log_db.close()


def _display_category_for_driver(booking: Booking, now_local: datetime) -> str:
    if booking.status in {"cancelled", "expired", "failed", "no_show"}:
        return "cancelled"
    if booking.status == "completed":
        return "completed"
    if booking.status in {"held", "checked_in"}:
        return "active"
    # confirmed
    if booking.start_time <= now_local < booking.end_time:
        return "active"
    if booking.start_time > now_local:
        return "upcoming"
    return "upcoming"


def _display_category_for_owner(booking: Booking) -> str:
    if booking.status in {"cancelled", "expired", "failed", "no_show"}:
        return "cancelled"
    if booking.status == "completed":
        return "completed"
    if booking.status == "checked_in":
        return "occupied"
    return "upcoming"


def serialize_booking(
    booking: Booking,
    *,
    lot: Optional[ParkingLot] = None,
    customer: Optional[User] = None,
    latest_payment: Optional[PaymentTransaction] = None,
    for_owner: bool = False,
    include_qr_token: bool = True,
) -> BookingRecordResponse:
    lot_obj = lot or booking.lot
    user_obj = customer or booking.user
    payments = sorted(booking.payments or [], key=lambda p: (p.created_at, p.id))
    charge_tx = latest_payment if (latest_payment and latest_payment.transaction_type == "charge") else None
    if charge_tx is None:
        charge_txs = [p for p in payments if p.transaction_type == "charge"]
        succeeded_charges = [p for p in charge_txs if p.status in {"simulated_succeeded", "razorpay_succeeded"}]
        if succeeded_charges:
            charge_tx = succeeded_charges[-1]
        elif charge_txs:
            charge_tx = charge_txs[-1]
        elif payments:
            charge_tx = payments[-1]
    refund_txs = [p for p in payments if p.transaction_type == "refund"]
    refund_tx = refund_txs[-1] if refund_txs else None

    now_local = datetime.now()
    cfg = get_policy_config()
    free_deadline = booking.start_time - timedelta(minutes=cfg["free_cancel_minutes"])
    no_show_eligible = booking.start_time + timedelta(minutes=cfg["no_show_grace_minutes"])
    is_free_now = booking.status in {"held", "confirmed"} and (
        booking.status == "held" or now_local <= free_deadline
    )

    category = _display_category_for_owner(booking) if for_owner else _display_category_for_driver(booking, now_local)

    visible_qr = (
        booking.qr_token
        if include_qr_token and booking.status in {"confirmed", "checked_in"}
        else None
    )

    is_rzp_charge = bool(charge_tx and charge_tx.gateway == "razorpay")
    payment_status = charge_tx.status if charge_tx else None
    if refund_tx:
        prefix = "razorpay" if (refund_tx.gateway == "razorpay" or is_rzp_charge) else "simulated"
        if float(booking.refund_amount_inr or 0.0) >= float(booking.total_amount_inr or 0.0) - 0.01:
            payment_status = f"{prefix}_refunded"
        elif float(booking.refund_amount_inr or 0.0) > 0:
            payment_status = f"{prefix}_partially_refunded"
        else:
            payment_status = f"{prefix}_retained"

    floor_name = booking.floor_name_snapshot or (booking.floor.name if booking.floor else None)
    zone_name = booking.zone_name_snapshot or (booking.zone.name if booking.zone else None)
    space_code = booking.space_code_snapshot or (booking.space.space_code if booking.space else None)

    return BookingRecordResponse(
        id=booking.id,
        booking_reference=booking.booking_reference,
        user_id=booking.user_id,
        customer_name=user_obj.name if user_obj else None,
        customer_email=user_obj.email if user_obj else None,
        lot_id=booking.lot_id,
        lot_name=lot_obj.name if lot_obj else f"Facility #{booking.lot_id}",
        lot_address=lot_obj.address if lot_obj else "",
        lot_area=lot_obj.area if lot_obj else "",
        floor_id=booking.floor_id,
        zone_id=booking.zone_id,
        space_id=booking.space_id,
        floor_name=floor_name,
        zone_name=zone_name,
        space_code=space_code,
        allocation_mode=booking.allocation_mode or "facility_general",
        vehicle_type=booking.vehicle_type,
        vehicle_number=booking.vehicle_number,
        spaces_reserved=int(booking.spaces_reserved),
        start_time=booking.start_time,
        end_time=booking.end_time,
        duration_minutes=int(booking.duration_minutes),
        price_per_hour_snapshot=float(booking.price_per_hour_snapshot),
        base_parking_amount_inr=round(float(booking.base_parking_amount_inr or booking.parking_amount_inr), 2),
        membership_tier_snapshot=normalize_tier(booking.membership_tier_snapshot),
        membership_discount_pct=round(float(booking.membership_discount_pct or 0.0), 2),
        membership_discount_inr=round(float(booking.membership_discount_inr or 0.0), 2),
        points_redeemed=int(booking.points_redeemed or 0),
        points_discount_inr=round(float(booking.points_discount_inr or 0.0), 2),
        points_earned=int(booking.points_earned or 0),
        parking_amount_inr=float(booking.parking_amount_inr),
        convenience_fee_inr=float(booking.convenience_fee_inr),
        total_amount_inr=float(booking.total_amount_inr),
        owner_payout_inr=float(booking.parking_amount_inr),
        parkpulse_revenue_inr=float(booking.convenience_fee_inr),
        status=booking.status,
        display_category=category,
        hold_expires_at=_as_utc_aware(booking.hold_expires_at),
        free_cancellation_deadline=free_deadline,
        no_show_eligible_at=no_show_eligible,
        is_free_cancellation_available=is_free_now,
        qr_token=visible_qr,
        checked_in_at=_as_utc_aware(booking.checked_in_at),
        checked_out_at=_as_utc_aware(booking.checked_out_at),
        cancelled_at=_as_utc_aware(booking.cancelled_at),
        cancellation_reason=booking.cancellation_reason,
        cancelled_by=booking.cancelled_by,
        cancellation_type=booking.cancellation_type,
        cancellation_fee_inr=round(float(booking.cancellation_fee_inr or 0.0), 2),
        refund_amount_inr=round(float(booking.refund_amount_inr or 0.0), 2),
        refund_reference=booking.refund_reference or (refund_tx.payment_reference if refund_tx else None),
        no_show_marked_at=_as_utc_aware(booking.no_show_marked_at),
        payment_mode=charge_tx.payment_mode if charge_tx else "test_mode",
        payment_gateway=charge_tx.gateway if charge_tx else "internal_test",
        payment_method=charge_tx.payment_method if charge_tx else None,
        payment_status=payment_status,
        payment_reference=charge_tx.payment_reference if charge_tx else None,
        razorpay_order_id=charge_tx.gateway_order_id if charge_tx else None,
        razorpay_payment_id=charge_tx.gateway_payment_id if charge_tx else None,
        razorpay_refund_id=refund_tx.gateway_refund_id if refund_tx else None,
        created_at=_as_utc_aware(booking.created_at) or utc_now_naive(),
        updated_at=_as_utc_aware(booking.updated_at) or utc_now_naive(),
    )


def _validate_lot_eligibility(
    lot: ParkingLot,
    vehicle_type: str,
    start_dt: datetime,
    end_dt: datetime,
) -> Optional[str]:
    if not lot.is_active:
        return f"{lot.name} is currently paused by the facility owner and unavailable for booking."
    if int(lot.bookable_capacity or 0) <= 0:
        return f"{lot.name} has 0 bookable spaces configured for advance reservations."
    if vehicle_type not in {"car", "bike"}:
        return "Vehicle type must be car or bike."
    if lot.supported_vehicles not in {vehicle_type, "both"}:
        return f"{lot.name} only supports {lot.supported_vehicles} parking."
    within_hours, reason = is_window_within_operating_hours(lot, start_dt, end_dt)
    if not within_hours:
        return reason
    return None


def _resolve_booking_allocation(
    db: Session,
    lot: ParkingLot,
    *,
    start_dt: datetime,
    end_dt: datetime,
    vehicle_type: str,
    spaces_requested: int,
    floor_id: Optional[int],
    zone_id: Optional[int],
    space_id: Optional[int] = None,
    preference: str = "best_match",
    now_utc: datetime,
) -> dict:
    cap_info = compute_window_capacity(db, lot, start_dt, end_dt, now_utc=now_utc)
    lot_eligibility_error = _validate_lot_eligibility(lot, vehicle_type, start_dt, end_dt)

    has_zones = db.query(ParkingZone.id).filter(ParkingZone.lot_id == lot.id).first() is not None
    has_numbered_spaces = db.query(ParkingSpace.id).filter(ParkingSpace.lot_id == lot.id).first() is not None

    if space_id is not None:
        if spaces_requested != 1:
            raise HTTPException(
                status_code=422,
                detail="Selecting an individual numbered parking space reserves 1 space per booking.",
            )
        sp_query = db.query(ParkingSpace).filter(
            ParkingSpace.id == space_id,
            ParkingSpace.lot_id == lot.id,
        )
        if DB_ENGINE_NAME != "sqlite":
            sp_query = sp_query.with_for_update()
        space_obj = sp_query.first()
        if not space_obj:
            raise HTTPException(
                status_code=404,
                detail=f"Parking space #{space_id} was not found in {lot.name}.",
            )
        if floor_id is not None and space_obj.floor_id != floor_id:
            raise HTTPException(
                status_code=422,
                detail=f"Space {space_obj.space_code} does not belong to floor #{floor_id}.",
            )
        if zone_id is not None and space_obj.zone_id != zone_id:
            raise HTTPException(
                status_code=422,
                detail=f"Space {space_obj.space_code} does not belong to zone #{zone_id}.",
            )

        fl_obj = (
            db.query(ParkingFloor).filter(ParkingFloor.id == space_obj.floor_id).first()
            if space_obj.floor_id
            else None
        )
        zn_obj = (
            db.query(ParkingZone).filter(ParkingZone.id == space_obj.zone_id).first()
            if space_obj.zone_id
            else None
        )

        unavailable_reason = lot_eligibility_error
        failure_status: Optional[int] = 422 if lot_eligibility_error else None

        if unavailable_reason is None and not space_obj.is_active:
            unavailable_reason = f"Space {space_obj.space_code} is deactivated by the owner."
            failure_status = 422
        elif unavailable_reason is None and space_obj.availability_status != "available":
            unavailable_reason = f"Space {space_obj.space_code} is currently marked {space_obj.availability_status}."
            failure_status = 422
        elif unavailable_reason is None and fl_obj is not None and not fl_obj.is_active:
            unavailable_reason = f"Floor {fl_obj.name} is inactive."
            failure_status = 422
        elif unavailable_reason is None and zn_obj is not None and not zn_obj.is_active:
            unavailable_reason = f"Zone {zn_obj.name} is inactive."
            failure_status = 422
        elif unavailable_reason is None and zn_obj is not None and zn_obj.availability_status != "available":
            unavailable_reason = f"Zone {zn_obj.name} is marked {zn_obj.availability_status.replace('_', ' ')}."
            failure_status = 422
        elif unavailable_reason is None and space_obj.vehicle_type not in {vehicle_type, "both"}:
            unavailable_reason = f"Space {space_obj.space_code} only supports {space_obj.vehicle_type} parking."
            failure_status = 422
        elif unavailable_reason is None and zn_obj is not None and zn_obj.supported_vehicles not in {vehicle_type, "both"}:
            unavailable_reason = f"Zone {zn_obj.name} only supports {zn_obj.supported_vehicles} parking."
            failure_status = 422
        elif unavailable_reason is None and zn_obj is not None:
            zh_ok, zh_msg = is_zone_window_within_operating_hours(lot, zn_obj, start_dt, end_dt)
            if not zh_ok:
                unavailable_reason = zh_msg
                failure_status = 422

        if unavailable_reason is None:
            space_overlap = (
                db.query(Booking)
                .filter(
                    Booking.space_id == space_obj.id,
                    Booking.status.in_(ACTIVE_CAPACITY_STATUSES),
                    Booking.start_time < end_dt,
                    Booking.end_time > start_dt,
                )
                .all()
            )
            for b in space_overlap:
                if b.status == "held" and (b.hold_expires_at is None or b.hold_expires_at <= now_utc):
                    continue
                if b.status == "held":
                    unavailable_reason = f"Space {space_obj.space_code} is temporarily locked by another active checkout."
                else:
                    unavailable_reason = f"Space {space_obj.space_code} is already booked for this time window."
                failure_status = 409
                break

        if unavailable_reason is None and cap_info["available_bookable_spaces"] < 1:
            unavailable_reason = (
                f"Facility bookable ceiling reached: no bookable spaces remain across {lot.name} for this window."
            )
            failure_status = 409

        eff_price = float(lot.price_per_hour)
        if zn_obj is not None and zn_obj.price_per_hour_override is not None:
            eff_price = float(zn_obj.price_per_hour_override)
        if space_obj.price_per_hour_override is not None:
            eff_price = float(space_obj.price_per_hour_override)

        floor_options: list[BookingFloorOption] = []
        if has_zones:
            evaluated = evaluate_facility_zones(
                db,
                lot,
                start_dt=start_dt,
                end_dt=end_dt,
                vehicle_type=vehicle_type,
                spaces=1,
                preference=preference,
                now_utc=now_utc,
            )
            for fl in evaluated["floors"]:
                zone_opts = [
                    BookingZoneOption(
                        id=z["id"],
                        floor_id=z["floor_id"],
                        floor_name=z["floor_name"],
                        name=z["name"],
                        zone_code=z["zone_code"],
                        bookable_capacity=z["bookable_capacity"],
                        available_bookable_spaces=z["available_bookable_spaces"],
                        max_overlapping_reserved=z["reserved_spaces_now_or_window"],
                        effective_price_per_hour=z["effective_price_per_hour"],
                        supported_vehicles=z["supported_vehicles"],
                        is_active=z["is_active"],
                        availability_status=z["availability_status"],
                        walking_distance_m=z["walking_distance_m"],
                        entrance_name=z["entrance_name"],
                        is_eligible=z["is_eligible_for_request"],
                        ineligible_reason=z["ineligible_reason"],
                        is_recommended=z["is_recommended"],
                        recommendation_reasons=z["recommendation_reasons"],
                        predicted_occupancy_rate=z["forecast"]["predicted_occupancy_rate"],
                        prediction_source=z["forecast"]["availability_source"],
                    )
                    for z in fl["zones"]
                ]
                floor_options.append(
                    BookingFloorOption(
                        id=fl["id"],
                        name=fl["name"],
                        floor_code=fl["floor_code"],
                        level_order=fl["level_order"],
                        is_active=fl["is_active"],
                        available_bookable_spaces=fl["available_bookable_spaces"],
                        zones=zone_opts,
                    )
                )

        return {
            "has_floors_zones": has_zones,
            "has_numbered_spaces": has_numbered_spaces,
            "allocation_mode": "numbered_space",
            "target_floor_id": fl_obj.id if fl_obj else None,
            "target_zone_id": zn_obj.id if zn_obj else None,
            "target_space_id": space_obj.id,
            "target_floor_name": fl_obj.name if fl_obj else None,
            "target_zone_name": zn_obj.name if zn_obj else None,
            "target_space_code": space_obj.space_code,
            "recommended_floor_id": None,
            "recommended_zone_id": None,
            "unit_price": round(eff_price, 2),
            "bookable_capacity": cap_info["bookable_capacity"],
            "max_overlapping_reserved": cap_info["max_overlapping_reserved"],
            "available_bookable_spaces": 0 if unavailable_reason else cap_info["available_bookable_spaces"],
            "overlapping_active_bookings": cap_info["overlapping_active_bookings"],
            "unavailable_reason": unavailable_reason,
            "failure_status": failure_status,
            "floors": floor_options,
        }

    if not has_zones:
        if zone_id is not None:
            raise HTTPException(
                status_code=404,
                detail=f"Parking zone #{zone_id} was not found for facility '{lot.name}'.",
            )
        if floor_id is not None:
            floor_exists = (
                db.query(ParkingFloor.id)
                .filter(ParkingFloor.id == floor_id, ParkingFloor.lot_id == lot.id)
                .first()
            )
            if not floor_exists:
                raise HTTPException(
                    status_code=404,
                    detail=f"Parking floor #{floor_id} was not found for facility '{lot.name}'.",
                )
        available_spaces = cap_info["available_bookable_spaces"]
        unavailable_reason = lot_eligibility_error
        failure_status = 422 if lot_eligibility_error else None
        if unavailable_reason is None and available_spaces < spaces_requested:
            unavailable_reason = (
                f"Only {available_spaces} of {cap_info['bookable_capacity']} bookable space(s) remain available "
                f"for this time window ({spaces_requested} requested)."
            )
            failure_status = 409
        return {
            "has_floors_zones": False,
            "has_numbered_spaces": has_numbered_spaces,
            "allocation_mode": "facility_general",
            "target_floor_id": None,
            "target_zone_id": None,
            "target_space_id": None,
            "target_floor_name": None,
            "target_zone_name": None,
            "target_space_code": None,
            "recommended_floor_id": None,
            "recommended_zone_id": None,
            "unit_price": float(lot.price_per_hour),
            "bookable_capacity": cap_info["bookable_capacity"],
            "max_overlapping_reserved": cap_info["max_overlapping_reserved"],
            "available_bookable_spaces": available_spaces,
            "overlapping_active_bookings": cap_info["overlapping_active_bookings"],
            "unavailable_reason": unavailable_reason,
            "failure_status": failure_status,
            "floors": [],
        }

    evaluated = evaluate_facility_zones(
        db,
        lot,
        start_dt=start_dt,
        end_dt=end_dt,
        vehicle_type=vehicle_type,
        spaces=spaces_requested,
        preference=preference,
        now_utc=now_utc,
    )

    zone_lookup: dict[int, dict] = {}
    floor_lookup: dict[int, dict] = {}
    floor_options: list[BookingFloorOption] = []
    for fl in evaluated["floors"]:
        floor_lookup[fl["id"]] = fl
        zone_opts: list[BookingZoneOption] = []
        for z in fl["zones"]:
            zone_lookup[z["id"]] = z
            zone_opts.append(
                BookingZoneOption(
                    id=z["id"],
                    floor_id=z["floor_id"],
                    floor_name=z["floor_name"],
                    name=z["name"],
                    zone_code=z["zone_code"],
                    bookable_capacity=z["bookable_capacity"],
                    available_bookable_spaces=z["available_bookable_spaces"],
                    max_overlapping_reserved=z["reserved_spaces_now_or_window"],
                    effective_price_per_hour=z["effective_price_per_hour"],
                    supported_vehicles=z["supported_vehicles"],
                    is_active=z["is_active"],
                    availability_status=z["availability_status"],
                    walking_distance_m=z["walking_distance_m"],
                    entrance_name=z["entrance_name"],
                    is_eligible=z["is_eligible_for_request"],
                    ineligible_reason=z["ineligible_reason"],
                    is_recommended=z["is_recommended"],
                    recommendation_reasons=z["recommendation_reasons"],
                    predicted_occupancy_rate=z["forecast"]["predicted_occupancy_rate"],
                    prediction_source=z["forecast"]["availability_source"],
                )
            )
        floor_options.append(
            BookingFloorOption(
                id=fl["id"],
                name=fl["name"],
                floor_code=fl["floor_code"],
                level_order=fl["level_order"],
                is_active=fl["is_active"],
                available_bookable_spaces=fl["available_bookable_spaces"],
                zones=zone_opts,
            )
        )

    target_zone: Optional[dict] = None
    allocation_mode = "auto_zone"
    unavailable_reason: Optional[str] = lot_eligibility_error
    failure_status: Optional[int] = 422 if lot_eligibility_error else None

    if zone_id is not None:
        if zone_id not in zone_lookup:
            raise HTTPException(
                status_code=404,
                detail=f"Parking zone #{zone_id} was not found in {lot.name}.",
            )
        z_dict = zone_lookup[zone_id]
        if floor_id is not None and z_dict["floor_id"] != floor_id:
            raise HTTPException(
                status_code=422,
                detail=f"Zone '{z_dict['name']}' does not belong to floor #{floor_id}.",
            )
        allocation_mode = "selected_zone"
        target_zone = z_dict
        if unavailable_reason is None and not z_dict["is_eligible_for_request"]:
            unavailable_reason = z_dict["ineligible_reason"]
            if z_dict["available_bookable_spaces"] < spaces_requested and z_dict["is_active"] and z_dict["availability_status"] == "available":
                failure_status = 409
            else:
                failure_status = 422
        if unavailable_reason is None and cap_info["available_bookable_spaces"] < spaces_requested:
            unavailable_reason = (
                f"Facility bookable ceiling reached: only {cap_info['available_bookable_spaces']} space(s) remain across {lot.name}."
            )
            failure_status = 409
    elif floor_id is not None:
        if floor_id not in floor_lookup:
            raise HTTPException(
                status_code=404,
                detail=f"Parking floor #{floor_id} was not found in {lot.name}.",
            )
        fl_dict = floor_lookup[floor_id]
        floor_eligible = [z for z in evaluated["ranked_eligible_zones"] if z["floor_id"] == floor_id]
        allocation_mode = "auto_zone"
        if unavailable_reason is None:
            if not fl_dict["is_active"]:
                unavailable_reason = f"Floor '{fl_dict['name']}' is currently inactive."
                failure_status = 422
            elif floor_eligible and cap_info["available_bookable_spaces"] >= spaces_requested:
                target_zone = floor_eligible[0]
            else:
                unavailable_reason = (
                    f"No active zone on floor '{fl_dict['name']}' has {spaces_requested} compatible {vehicle_type} "
                    f"space(s) available for this window."
                )
                failure_status = 409
    else:
        allocation_mode = "auto_zone"
        if unavailable_reason is None:
            if evaluated["ranked_eligible_zones"] and cap_info["available_bookable_spaces"] >= spaces_requested:
                target_zone = evaluated["ranked_eligible_zones"][0]
            elif cap_info["available_bookable_spaces"] < spaces_requested:
                unavailable_reason = (
                    f"Only {cap_info['available_bookable_spaces']} of {cap_info['bookable_capacity']} bookable space(s) "
                    f"remain available in {lot.name} ({spaces_requested} requested)."
                )
                failure_status = 409
            else:
                unavailable_reason = (
                    f"No active zone in {lot.name} has {spaces_requested} compatible {vehicle_type} space(s) "
                    f"available for this time window."
                )
                failure_status = 409

    if target_zone is not None:
        avail_spaces = min(target_zone["available_bookable_spaces"], cap_info["available_bookable_spaces"])
        bookable_cap = target_zone["bookable_capacity"]
        max_overlap = target_zone["reserved_spaces_now_or_window"]
        unit_price = target_zone["effective_price_per_hour"]
        sel_floor_id = target_zone["floor_id"]
        sel_zone_id = target_zone["id"]
        sel_floor_name = target_zone["floor_name"]
        sel_zone_name = target_zone["name"]
    else:
        avail_spaces = 0 if unavailable_reason else cap_info["available_bookable_spaces"]
        bookable_cap = cap_info["bookable_capacity"]
        max_overlap = cap_info["max_overlapping_reserved"]
        unit_price = float(lot.price_per_hour)
        sel_floor_id = floor_id
        sel_zone_id = zone_id
        sel_floor_name = floor_lookup[floor_id]["name"] if floor_id in floor_lookup else None
        sel_zone_name = None

    return {
        "has_floors_zones": True,
        "has_numbered_spaces": has_numbered_spaces,
        "allocation_mode": allocation_mode,
        "target_floor_id": sel_floor_id,
        "target_zone_id": sel_zone_id,
        "target_space_id": None,
        "target_floor_name": sel_floor_name,
        "target_zone_name": sel_zone_name,
        "target_space_code": None,
        "recommended_floor_id": evaluated["recommended_floor_id"],
        "recommended_zone_id": evaluated["recommended_zone_id"],
        "unit_price": unit_price,
        "bookable_capacity": bookable_cap,
        "max_overlapping_reserved": max_overlap,
        "available_bookable_spaces": avail_spaces,
        "overlapping_active_bookings": cap_info["overlapping_active_bookings"],
        "unavailable_reason": unavailable_reason,
        "failure_status": failure_status,
        "floors": floor_options,
    }


def get_booking_availability(
    db: Session,
    *,
    lot_id: int,
    start_time_raw: str,
    end_time_raw: str,
    vehicle_type: str,
    spaces_requested: int,
    user: Optional[User] = None,
    redeem_points: int = 0,
    floor_id: Optional[int] = None,
    zone_id: Optional[int] = None,
    space_id: Optional[int] = None,
    preference: str = "best_match",
) -> BookingAvailabilityResponse:
    lot = db.query(ParkingLot).filter(ParkingLot.id == lot_id).first()
    if not lot:
        raise HTTPException(status_code=404, detail=f"Parking facility #{lot_id} was not found.")

    vt = vehicle_type.strip().lower()
    if vt not in {"car", "bike"}:
        raise HTTPException(status_code=422, detail="vehicle_type must be 'car' or 'bike'.")
    if not (1 <= spaces_requested <= MAX_SPACES_PER_BOOKING):
        raise HTTPException(status_code=422, detail=f"spaces must be between 1 and {MAX_SPACES_PER_BOOKING}.")

    start_dt, end_dt, duration_minutes = validate_booking_window(start_time_raw, end_time_raw)
    now_utc = utc_now_naive()
    alloc = _resolve_booking_allocation(
        db,
        lot,
        start_dt=start_dt,
        end_dt=end_dt,
        vehicle_type=vt,
        spaces_requested=spaces_requested,
        floor_id=floor_id,
        zone_id=zone_id,
        space_id=space_id,
        preference=preference,
        now_utc=now_utc,
    )
    db.commit()

    pricing = calculate_pricing_breakdown(
        alloc["unit_price"],
        duration_minutes,
        spaces_requested,
        membership_tier=user.membership_tier if user else "bronze",
        redeem_points=redeem_points if user else 0,
        user_points_balance=int(user.reward_points_balance or 0) if user else 0,
        strict_points=False,
    )

    policy_summary = get_cancellation_policy_summary()
    cfg = get_policy_config()
    free_deadline = start_dt - timedelta(minutes=cfg["free_cancel_minutes"])

    return BookingAvailabilityResponse(
        lot_id=lot.id,
        lot_name=lot.name,
        lot_address=lot.address,
        lot_area=lot.area,
        supported_vehicles=lot.supported_vehicles,
        opening_time=lot.opening_time,
        closing_time=lot.closing_time,
        is_24_hours=bool(lot.is_24_hours),
        is_active=bool(lot.is_active),
        start_time=start_dt.isoformat(),
        end_time=end_dt.isoformat(),
        duration_minutes=duration_minutes,
        vehicle_type=vt,
        spaces_requested=spaces_requested,
        total_physical_capacity=int(lot.capacity),
        bookable_capacity=alloc["bookable_capacity"],
        max_overlapping_reserved=alloc["max_overlapping_reserved"],
        available_bookable_spaces=alloc["available_bookable_spaces"],
        overlapping_active_bookings=alloc["overlapping_active_bookings"],
        is_bookable=alloc["unavailable_reason"] is None,
        unavailable_reason=alloc["unavailable_reason"],
        pricing=pricing,
        free_cancellation_deadline=free_deadline.isoformat(),
        cancellation_policy=policy_summary,
        has_floors_zones=alloc["has_floors_zones"],
        has_numbered_spaces=alloc["has_numbered_spaces"],
        allocation_mode=alloc["allocation_mode"],
        selected_floor_id=alloc["target_floor_id"],
        selected_zone_id=alloc["target_zone_id"],
        selected_space_id=alloc["target_space_id"],
        selected_floor_name=alloc["target_floor_name"],
        selected_zone_name=alloc["target_zone_name"],
        selected_space_code=alloc["target_space_code"],
        recommended_floor_id=alloc["recommended_floor_id"],
        recommended_zone_id=alloc["recommended_zone_id"],
        floors=alloc["floors"],
    )


def create_booking_hold(user: User, payload: BookingHoldRequest) -> BookingRecordResponse:
    start_dt, end_dt, duration_minutes = validate_booking_window(payload.start_time, payload.end_time)

    def _tx(tx_db: Session) -> BookingRecordResponse:
        lot_query = tx_db.query(ParkingLot).filter(ParkingLot.id == payload.lot_id)
        if DB_ENGINE_NAME != "sqlite":
            lot_query = lot_query.with_for_update()
        lot = lot_query.first()
        if not lot:
            raise HTTPException(status_code=404, detail=f"Parking facility #{payload.lot_id} was not found.")

        user_query = tx_db.query(User).filter(User.id == user.id)
        if DB_ENGINE_NAME != "sqlite":
            user_query = user_query.with_for_update()
        locked_user = user_query.first()
        if not locked_user:
            raise HTTPException(status_code=401, detail="Account no longer exists.")

        now_utc = utc_now_naive()
        alloc = _resolve_booking_allocation(
            tx_db,
            lot,
            start_dt=start_dt,
            end_dt=end_dt,
            vehicle_type=payload.vehicle_type,
            spaces_requested=payload.spaces_reserved,
            floor_id=payload.floor_id,
            zone_id=payload.zone_id,
            space_id=payload.space_id,
            preference=payload.preference,
            now_utc=now_utc,
        )
        if alloc["unavailable_reason"]:
            raise HTTPException(
                status_code=alloc["failure_status"] or 409,
                detail=alloc["unavailable_reason"],
            )

        pricing = calculate_pricing_breakdown(
            alloc["unit_price"],
            duration_minutes,
            payload.spaces_reserved,
            membership_tier=locked_user.membership_tier,
            redeem_points=payload.redeem_points,
            user_points_balance=int(locked_user.reward_points_balance or 0),
            strict_points=True,
        )
        booking = Booking(
            booking_reference=_generate_booking_reference(tx_db),
            user_id=locked_user.id,
            lot_id=lot.id,
            floor_id=alloc["target_floor_id"],
            zone_id=alloc["target_zone_id"],
            space_id=alloc["target_space_id"],
            floor_name_snapshot=alloc["target_floor_name"],
            zone_name_snapshot=alloc["target_zone_name"],
            space_code_snapshot=alloc["target_space_code"],
            allocation_mode=alloc["allocation_mode"],
            vehicle_type=payload.vehicle_type,
            vehicle_number=payload.vehicle_number,
            spaces_reserved=payload.spaces_reserved,
            start_time=start_dt,
            end_time=end_dt,
            duration_minutes=duration_minutes,
            price_per_hour_snapshot=pricing.price_per_hour,
            base_parking_amount_inr=pricing.base_parking_amount_inr,
            membership_tier_snapshot=pricing.membership_tier,
            membership_discount_pct=pricing.membership_discount_pct,
            membership_discount_inr=pricing.membership_discount_inr,
            points_redeemed=pricing.points_redeemed,
            points_discount_inr=pricing.points_discount_inr,
            points_earned=0,
            parking_amount_inr=pricing.parking_amount_inr,
            convenience_fee_inr=pricing.convenience_fee_inr,
            total_amount_inr=pricing.total_amount_inr,
            status="held",
            hold_expires_at=now_utc + timedelta(minutes=HOLD_TTL_MINUTES),
            qr_token=None,
            created_at=now_utc,
            updated_at=now_utc,
        )
        tx_db.add(booking)
        tx_db.flush()
        if pricing.points_redeemed > 0:
            reserve_points_on_hold(
                tx_db,
                user=locked_user,
                booking=booking,
                redeem_points=pricing.points_redeemed,
                now_utc=now_utc,
            )
        return serialize_booking(booking, lot=lot, customer=locked_user)

    return _run_atomic_tx(_tx)


def _check_hold_availability_before_payment_tx(
    tx_db: Session,
    *,
    booking: Booking,
    lot: ParkingLot,
    now_utc: datetime,
) -> Optional[str]:
    if not lot.is_active:
        return "This facility was deactivated before payment completed."

    if booking.floor_id is not None:
        fl = (
            tx_db.query(ParkingFloor)
            .filter(ParkingFloor.id == booking.floor_id, ParkingFloor.lot_id == lot.id)
            .first()
        )
        if not fl or not fl.is_active:
            return "The selected parking floor is no longer active. Your temporary hold has been released."

    if booking.zone_id is not None:
        zn = (
            tx_db.query(ParkingZone)
            .filter(ParkingZone.id == booking.zone_id, ParkingZone.lot_id == lot.id)
            .first()
        )
        if not zn or not zn.is_active or zn.availability_status != "available":
            return "The selected parking zone is no longer available. Your temporary hold has been released."

    if booking.space_id is not None:
        sp = (
            tx_db.query(ParkingSpace)
            .filter(ParkingSpace.id == booking.space_id, ParkingSpace.lot_id == lot.id)
            .first()
        )
        label = (sp.space_code if sp else booking.space_code_snapshot) or f"#{booking.space_id}"
        if not sp or not sp.is_active or sp.availability_status != "available":
            status_note = sp.availability_status if sp else "inactive"
            return (
                f"Parking bay {label} is no longer available ({status_note}). "
                "Your temporary hold has been released."
            )
        if sp.vehicle_type not in {booking.vehicle_type, "both"}:
            return (
                f"Parking bay {label} no longer supports {booking.vehicle_type}. "
                "Your temporary hold has been released."
            )
        conflicts = (
            tx_db.query(Booking)
            .filter(
                Booking.space_id == sp.id,
                Booking.id != booking.id,
                Booking.status.in_(ACTIVE_CAPACITY_STATUSES),
                Booking.start_time < booking.end_time,
                Booking.end_time > booking.start_time,
            )
            .all()
        )
        for other in conflicts:
            if other.status == "held" and (other.hold_expires_at is None or other.hold_expires_at <= now_utc):
                continue
            return (
                f"Parking bay {label} was reserved for an overlapping window. "
                "Your temporary hold has been released."
            )
    return None


def _release_hold_on_conflict_tx(
    tx_db: Session,
    *,
    booking: Booking,
    reason: str,
    now_utc: datetime,
) -> None:
    booking.status = "cancelled"
    booking.hold_expires_at = None
    booking.cancelled_by = "system"
    booking.cancellation_type = "hold_released"
    booking.cancellation_reason = reason[:250]
    booking.updated_at = now_utc
    restore_redeemed_points(
        tx_db,
        booking=booking,
        reason_label="pre-payment availability conflict",
        now_utc=now_utc,
    )
    tx_db.flush()


def process_booking_payment(
    booking_id: int,
    user: User,
    payload: BookingPayRequest,
) -> BookingRecordResponse:
    if not is_simulated_payments_allowed():
        raise HTTPException(
            status_code=403,
            detail="Simulated payments are disabled in production. Please complete checkout using Razorpay.",
        )

    def _tx(tx_db: Session):
        now_utc = utc_now_naive()
        booking_q = tx_db.query(Booking).filter(Booking.id == booking_id)
        if DB_ENGINE_NAME != "sqlite":
            booking_q = booking_q.with_for_update()
        booking = booking_q.first()
        if not booking:
            raise HTTPException(status_code=404, detail=f"Booking #{booking_id} was not found.")
        if booking.user_id != user.id:
            raise HTTPException(status_code=403, detail="You can only pay for your own bookings.")

        lot = tx_db.query(ParkingLot).filter(ParkingLot.id == booking.lot_id).first()
        if not lot:
            raise HTTPException(status_code=404, detail="Associated parking facility no longer exists.")

        if booking.status == "held" and booking.hold_expires_at and booking.hold_expires_at <= now_utc:
            booking.status = "expired"
            booking.updated_at = now_utc
            restore_redeemed_points(tx_db, booking=booking, reason_label="hold expired", now_utc=now_utc)
            tx_db.flush()
            raise HTTPException(
                status_code=410,
                detail="Your temporary booking hold expired. Please check availability and create a new hold.",
            )

        if booking.status != "held":
            raise HTTPException(
                status_code=409,
                detail=f"Booking {booking.booking_reference} cannot be paid in status '{booking.status}'.",
            )

        payment_ref = f"TESTPAY-{secrets.token_hex(6).upper()}"
        if payload.simulate_outcome == "fail":
            payment = PaymentTransaction(
                booking_id=booking.id,
                user_id=user.id,
                payment_reference=payment_ref,
                payment_mode="test_mode",
                payment_method=payload.payment_method,
                parking_amount_inr=booking.parking_amount_inr,
                convenience_fee_inr=booking.convenience_fee_inr,
                total_amount_inr=booking.total_amount_inr,
                currency="INR",
                status="simulated_failed",
                failure_reason="Simulated test-mode payment declined by customer selection.",
                is_test_mode=True,
                created_at=now_utc,
            )
            booking.status = "failed"
            booking.hold_expires_at = None
            booking.updated_at = now_utc
            tx_db.add(payment)
            restore_redeemed_points(tx_db, booking=booking, reason_label="payment failed", now_utc=now_utc)
            tx_db.flush()
            return serialize_booking(booking, lot=lot, customer=user, latest_payment=payment)

        # Success path: revalidate lot, floor, zone & numbered space before confirming
        conflict_detail = _check_hold_availability_before_payment_tx(
            tx_db,
            booking=booking,
            lot=lot,
            now_utc=now_utc,
        )
        if conflict_detail is not None:
            _release_hold_on_conflict_tx(
                tx_db,
                booking=booking,
                reason=conflict_detail,
                now_utc=now_utc,
            )
            return {"__conflict_detail__": conflict_detail}

        qr_token = _generate_qr_token(tx_db, booking_id=booking.id)
        payment = PaymentTransaction(
            booking_id=booking.id,
            user_id=user.id,
            payment_reference=payment_ref,
            payment_mode="test_mode",
            payment_method=payload.payment_method,
            parking_amount_inr=booking.parking_amount_inr,
            convenience_fee_inr=booking.convenience_fee_inr,
            total_amount_inr=booking.total_amount_inr,
            currency="INR",
            status="simulated_succeeded",
            failure_reason=None,
            is_test_mode=True,
            created_at=now_utc,
        )
        tx_db.add(payment)
        tx_db.flush()

        booking.status = "confirmed"
        booking.hold_expires_at = None
        booking.qr_token = qr_token
        booking.updated_at = now_utc

        owner_entry = LedgerEntry(
            booking_id=booking.id,
            payment_id=payment.id,
            lot_id=lot.id,
            owner_id=lot.owner_id,
            entry_type="owner_earning",
            beneficiary_type="facility_owner",
            amount_inr=round(float(booking.parking_amount_inr), 2),
            currency="INR",
            settlement_mode="test_simulated",
            description=f"Test-mode parking charges for {booking.booking_reference} ({lot.name})",
            created_at=now_utc,
        )
        fee_entry = LedgerEntry(
            booking_id=booking.id,
            payment_id=payment.id,
            lot_id=lot.id,
            owner_id=lot.owner_id,
            entry_type="parkpulse_convenience_fee",
            beneficiary_type="parkpulse_platform",
            amount_inr=round(float(booking.convenience_fee_inr), 2),
            currency="INR",
            settlement_mode="test_simulated",
            description=f"Test-mode ParkPulse convenience fee for {booking.booking_reference}",
            created_at=now_utc,
        )
        tx_db.add(owner_entry)
        tx_db.add(fee_entry)
        tx_db.flush()
        return serialize_booking(booking, lot=lot, customer=user, latest_payment=payment)

    result = _run_atomic_tx(_tx)
    if isinstance(result, dict) and "__conflict_detail__" in result:
        raise HTTPException(status_code=409, detail=result["__conflict_detail__"])
    return result


def _compute_cancellation_financials(
    booking: Booking,
    *,
    actor: str,
    now_local: datetime,
    is_facility_issue: bool = False,
) -> dict:
    cfg = get_policy_config()
    free_deadline = booking.start_time - timedelta(minutes=cfg["free_cancel_minutes"])
    minutes_until_arrival = int(math.floor((booking.start_time - now_local).total_seconds() / 60.0))
    parking_amt = round(float(booking.parking_amount_inr), 2)
    conv_fee = round(float(booking.convenience_fee_inr), 2)
    total_paid = round(float(booking.total_amount_inr), 2) if booking.status == "confirmed" else 0.0

    if booking.status == "held":
        return {
            "is_free": True,
            "free_deadline": free_deadline,
            "minutes_until_arrival": minutes_until_arrival,
            "cancellation_type": "hold_cancelled",
            "parking_amount_inr": parking_amt,
            "convenience_fee_inr": conv_fee,
            "total_paid_inr": 0.0,
            "cancellation_fee_inr": 0.0,
            "parking_refund_inr": 0.0,
            "convenience_fee_refund_inr": 0.0,
            "refund_amount_inr": 0.0,
            "late_fee_rate_pct": int(round(cfg["late_fee_rate"] * 100)),
            "late_fee_max_inr": round(cfg["late_max_fee_inr"], 2),
            "policy_note": "Temporary hold cancelled before payment. Reserved capacity is released immediately with no charge.",
        }

    if actor == "owner":
        return {
            "is_free": True,
            "free_deadline": free_deadline,
            "minutes_until_arrival": minutes_until_arrival,
            "cancellation_type": "facility_unable_to_honour" if is_facility_issue else "owner_cancelled",
            "parking_amount_inr": parking_amt,
            "convenience_fee_inr": conv_fee,
            "total_paid_inr": total_paid,
            "cancellation_fee_inr": 0.0,
            "parking_refund_inr": parking_amt,
            "convenience_fee_refund_inr": conv_fee,
            "refund_amount_inr": round(parking_amt + conv_fee, 2),
            "late_fee_rate_pct": int(round(cfg["late_fee_rate"] * 100)),
            "late_fee_max_inr": round(cfg["late_max_fee_inr"], 2),
            "policy_note": "Owner / facility cancellation issues a 100% simulated test-mode refund with zero customer penalty and records an incident.",
        }

    if now_local <= free_deadline:
        return {
            "is_free": True,
            "free_deadline": free_deadline,
            "minutes_until_arrival": minutes_until_arrival,
            "cancellation_type": "free",
            "parking_amount_inr": parking_amt,
            "convenience_fee_inr": conv_fee,
            "total_paid_inr": total_paid,
            "cancellation_fee_inr": 0.0,
            "parking_refund_inr": parking_amt,
            "convenience_fee_refund_inr": conv_fee,
            "refund_amount_inr": round(parking_amt + conv_fee, 2),
            "late_fee_rate_pct": int(round(cfg["late_fee_rate"] * 100)),
            "late_fee_max_inr": round(cfg["late_max_fee_inr"], 2),
            "policy_note": f"Within free cancellation window (at least {cfg['free_cancel_minutes']} min before arrival). Full simulated test-mode refund applies.",
        }

    raw_penalty = round(parking_amt * cfg["late_fee_rate"], 2)
    penalty = round(min(parking_amt, cfg["late_max_fee_inr"], raw_penalty), 2)
    parking_refund = round(max(0.0, parking_amt - penalty), 2)
    return {
        "is_free": False,
        "free_deadline": free_deadline,
        "minutes_until_arrival": minutes_until_arrival,
        "cancellation_type": "late",
        "parking_amount_inr": parking_amt,
        "convenience_fee_inr": conv_fee,
        "total_paid_inr": total_paid,
        "cancellation_fee_inr": penalty,
        "parking_refund_inr": parking_refund,
        "convenience_fee_refund_inr": 0.0,
        "refund_amount_inr": parking_refund,
        "late_fee_rate_pct": int(round(cfg["late_fee_rate"] * 100)),
        "late_fee_max_inr": round(cfg["late_max_fee_inr"], 2),
        "policy_note": (
            f"Late cancellation (<{cfg['free_cancel_minutes']} min before arrival): "
            f"{int(round(cfg['late_fee_rate']*100))}% fee on parking charge (capped at ₹{cfg['late_max_fee_inr']:.0f}, convenience fee excluded from penalty). "
            f"Simulated test-mode refund only."
        ),
    }


def _record_cancellation_refund_and_ledger(
    tx_db: Session,
    *,
    booking: Booking,
    lot: Optional[ParkingLot],
    fin: dict,
    now_utc: datetime,
    gateway_refund: Optional[dict] = None,
) -> Optional[PaymentTransaction]:
    latest_charge = (
        tx_db.query(PaymentTransaction)
        .filter(
            PaymentTransaction.booking_id == booking.id,
            PaymentTransaction.transaction_type == "charge",
            PaymentTransaction.status.in_(["simulated_succeeded", "razorpay_succeeded"]),
        )
        .order_by(PaymentTransaction.id.desc())
        .first()
    )
    if not latest_charge:
        return None

    existing_refund = (
        tx_db.query(PaymentTransaction.id)
        .filter(
            PaymentTransaction.booking_id == booking.id,
            PaymentTransaction.transaction_type == "refund",
        )
        .first()
    )
    existing_reversal = (
        tx_db.query(LedgerEntry.id)
        .filter(
            LedgerEntry.booking_id == booking.id,
            LedgerEntry.entry_type.in_(["owner_earning_reversal", "parkpulse_fee_reversal", "late_cancellation_fee", "no_show_fee"]),
        )
        .first()
    )
    if existing_refund or existing_reversal:
        raise HTTPException(
            status_code=409,
            detail=f"Refund or cancellation reversal has already been processed for booking {booking.booking_reference}.",
        )

    is_rzp = latest_charge.gateway == "razorpay"
    refund_mode = "razorpay_test" if is_rzp else "test_mode"
    settlement_mode = "razorpay_test" if is_rzp else "test_simulated"
    mode_label = "Razorpay Test Mode" if is_rzp else "Test-mode"

    rzp_refund_id = str(gateway_refund["id"]) if gateway_refund and gateway_refund.get("id") else None
    refund_ref = rzp_refund_id or f"TESTREF-{secrets.token_hex(6).upper()}"
    booking.refund_reference = refund_ref
    refund_status = (
        ("razorpay_refunded" if is_rzp else "simulated_refunded")
        if fin["refund_amount_inr"] > 0
        else ("razorpay_zero_refund" if is_rzp else "simulated_zero_refund")
    )
    refund_tx = PaymentTransaction(
        booking_id=booking.id,
        user_id=booking.user_id,
        payment_reference=refund_ref,
        transaction_type="refund",
        parent_payment_id=latest_charge.id,
        gateway="razorpay" if is_rzp else "internal_test",
        gateway_order_id=latest_charge.gateway_order_id,
        gateway_payment_id=latest_charge.gateway_payment_id,
        gateway_refund_id=rzp_refund_id,
        gateway_status="refunded" if (is_rzp and fin["refund_amount_inr"] > 0) else None,
        amount_paise=int(round(fin["refund_amount_inr"] * 100)),
        gateway_payload_json=sanitize_gateway_payload(gateway_refund) if gateway_refund else None,
        payment_mode=refund_mode,
        payment_method=latest_charge.payment_method,
        parking_amount_inr=fin["parking_refund_inr"],
        convenience_fee_inr=fin["convenience_fee_refund_inr"],
        total_amount_inr=fin["refund_amount_inr"],
        currency="INR",
        status=refund_status,
        failure_reason=None,
        is_test_mode=True,
        created_at=now_utc,
    )
    tx_db.add(refund_tx)
    tx_db.flush()

    parking_amt = round(float(booking.parking_amount_inr), 2)
    if parking_amt > 0:
        tx_db.add(
            LedgerEntry(
                booking_id=booking.id,
                payment_id=latest_charge.id,
                lot_id=booking.lot_id,
                owner_id=lot.owner_id if lot else None,
                entry_type="owner_earning_reversal",
                beneficiary_type="facility_owner",
                amount_inr=-parking_amt,
                currency="INR",
                settlement_mode=settlement_mode,
                description=f"{mode_label} parking charge reversal ({fin['cancellation_type']}) for {booking.booking_reference}",
                created_at=now_utc,
            )
        )

    if fin["cancellation_fee_inr"] > 0:
        tx_db.add(
            LedgerEntry(
                booking_id=booking.id,
                payment_id=latest_charge.id,
                lot_id=booking.lot_id,
                owner_id=lot.owner_id if lot else None,
                entry_type="late_cancellation_fee",
                beneficiary_type="facility_owner",
                amount_inr=fin["cancellation_fee_inr"],
                currency="INR",
                settlement_mode=settlement_mode,
                description=f"{mode_label} late cancellation fee ({fin['late_fee_rate_pct']}%, max ₹{fin['late_fee_max_inr']:.0f}) for {booking.booking_reference}",
                created_at=now_utc,
            )
        )

    if fin["convenience_fee_refund_inr"] > 0:
        tx_db.add(
            LedgerEntry(
                booking_id=booking.id,
                payment_id=latest_charge.id,
                lot_id=booking.lot_id,
                owner_id=lot.owner_id if lot else None,
                entry_type="parkpulse_fee_reversal",
                beneficiary_type="parkpulse_platform",
                amount_inr=-fin["convenience_fee_refund_inr"],
                currency="INR",
                settlement_mode=settlement_mode,
                description=f"{mode_label} fee reversal ({fin['cancellation_type']}) for {booking.booking_reference}",
                created_at=now_utc,
            )
        )

    return latest_charge


def _execute_external_razorpay_refund_if_needed(
    booking_id: int,
    *,
    actor: str,
    user_id: int,
    is_facility_issue: bool,
) -> Optional[dict]:
    check_db = SessionLocal()
    try:
        booking = check_db.query(Booking).filter(Booking.id == booking_id).first()
        if not booking or booking.status != "confirmed":
            return None
        lot = check_db.query(ParkingLot).filter(ParkingLot.id == booking.lot_id).first()
        if actor == "driver" and booking.user_id != user_id:
            return None
        if actor == "owner" and (not lot or lot.owner_id != user_id):
            return None
        charge = (
            check_db.query(PaymentTransaction)
            .filter(
                PaymentTransaction.booking_id == booking.id,
                PaymentTransaction.transaction_type == "charge",
                PaymentTransaction.status == "razorpay_succeeded",
            )
            .order_by(PaymentTransaction.id.desc())
            .first()
        )
        if not charge or charge.gateway != "razorpay" or not charge.gateway_payment_id:
            return None
        existing_refund = (
            check_db.query(PaymentTransaction.id)
            .filter(
                PaymentTransaction.booking_id == booking.id,
                PaymentTransaction.transaction_type == "refund",
            )
            .first()
        )
        if existing_refund:
            return None
        fin = _compute_cancellation_financials(
            booking,
            actor=actor,
            now_local=datetime.now(),
            is_facility_issue=is_facility_issue,
        )
        refund_amt = round(float(fin["refund_amount_inr"]), 2)
        if refund_amt <= 0 or not get_razorpay_config()["enabled"]:
            return None
        rzp_payment_id = str(charge.gateway_payment_id)
        booking_ref = booking.booking_reference
        cancel_type = fin["cancellation_type"]
    finally:
        check_db.close()

    return refund_razorpay_payment(
        payment_id=rzp_payment_id,
        amount_paise=int(round(refund_amt * 100)),
        notes={
            "booking_reference": booking_ref,
            "cancellation_type": cancel_type,
            "actor": actor,
        },
    )


def get_cancellation_preview(db: Session, booking_id: int, user: User) -> CancellationPreviewResponse:
    now_utc = utc_now_naive()
    now_local = datetime.now()
    expire_stale_holds(db, now_utc=now_utc)
    process_no_shows(db, now_utc=now_utc, now_local=now_local)
    db.commit()

    booking = db.query(Booking).filter(Booking.id == booking_id).first()
    if not booking:
        raise HTTPException(status_code=404, detail=f"Booking #{booking_id} was not found.")

    lot = booking.lot
    is_driver = booking.user_id == user.id
    is_owner = user.role == "owner" and lot is not None and lot.owner_id == user.id
    if not is_driver and not is_owner:
        raise HTTPException(status_code=403, detail="You do not have permission to preview cancellation for this booking.")

    actor = "owner" if (is_owner and not is_driver) else "driver"
    fin = _compute_cancellation_financials(booking, actor=actor, now_local=now_local, is_facility_issue=(actor == "owner"))
    can_cancel = booking.status in {"held", "confirmed"}
    cannot_reason = None if can_cancel else f"Booking {booking.booking_reference} cannot be cancelled in status '{booking.status}'."
    charge_tx = next(
        (p for p in reversed(booking.payments or []) if p.transaction_type == "charge" and p.status in {"simulated_succeeded", "razorpay_succeeded"}),
        None,
    )

    return CancellationPreviewResponse(
        booking_id=booking.id,
        booking_reference=booking.booking_reference,
        status=booking.status,
        can_cancel=can_cancel,
        cannot_cancel_reason=cannot_reason,
        is_free_cancellation=fin["is_free"],
        free_cancellation_deadline=fin["free_deadline"],
        minutes_until_arrival=fin["minutes_until_arrival"],
        cancellation_type=fin["cancellation_type"],
        parking_amount_inr=fin["parking_amount_inr"],
        convenience_fee_inr=fin["convenience_fee_inr"],
        total_paid_inr=fin["total_paid_inr"],
        cancellation_fee_inr=fin["cancellation_fee_inr"],
        parking_refund_inr=fin["parking_refund_inr"],
        convenience_fee_refund_inr=fin["convenience_fee_refund_inr"],
        refund_amount_inr=fin["refund_amount_inr"],
        late_fee_rate_pct=fin["late_fee_rate_pct"],
        late_fee_max_inr=fin["late_fee_max_inr"],
        payment_mode=charge_tx.payment_mode if charge_tx else "test_mode",
        policy_note=fin["policy_note"],
    )


def cancel_booking(booking_id: int, user: User, reason: Optional[str] = None) -> BookingRecordResponse:
    gateway_refund = _execute_external_razorpay_refund_if_needed(
        booking_id,
        actor="driver",
        user_id=user.id,
        is_facility_issue=False,
    )

    def _tx(tx_db: Session) -> BookingRecordResponse:
        now_utc = utc_now_naive()
        now_local = datetime.now()
        booking_q = tx_db.query(Booking).filter(Booking.id == booking_id)
        if DB_ENGINE_NAME != "sqlite":
            booking_q = booking_q.with_for_update()
        booking = booking_q.first()
        if not booking:
            raise HTTPException(status_code=404, detail=f"Booking #{booking_id} was not found.")
        if booking.user_id != user.id:
            raise HTTPException(status_code=403, detail="You can only cancel your own bookings.")

        expire_stale_holds(tx_db, lot_id=booking.lot_id, now_utc=now_utc)
        process_no_shows(tx_db, lot_id=booking.lot_id, now_utc=now_utc, now_local=now_local)
        tx_db.refresh(booking)

        if booking.status not in {"held", "confirmed"}:
            raise HTTPException(
                status_code=409,
                detail=f"Booking {booking.booking_reference} cannot be cancelled in status '{booking.status}'.",
            )

        lot = tx_db.query(ParkingLot).filter(ParkingLot.id == booking.lot_id).first()
        was_confirmed = booking.status == "confirmed"
        fin = _compute_cancellation_financials(booking, actor="driver", now_local=now_local)

        booking.status = "cancelled"
        booking.hold_expires_at = None
        booking.qr_token = None
        booking.cancelled_at = now_utc
        booking.cancellation_reason = (reason or "").strip() or "Cancelled by driver"
        booking.cancelled_by = "driver"
        booking.cancellation_type = fin["cancellation_type"]
        booking.cancellation_fee_inr = fin["cancellation_fee_inr"]
        booking.refund_amount_inr = fin["refund_amount_inr"]
        booking.updated_at = now_utc

        latest_charge = None
        if was_confirmed:
            latest_charge = _record_cancellation_refund_and_ledger(
                tx_db,
                booking=booking,
                lot=lot,
                fin=fin,
                now_utc=now_utc,
                gateway_refund=gateway_refund,
            )

        restore_redeemed_points(
            tx_db,
            booking=booking,
            reason_label="cancelled by driver",
            now_utc=now_utc,
        )

        tx_db.flush()
        return serialize_booking(booking, lot=lot, customer=user, latest_payment=latest_charge)

    return _run_atomic_tx(_tx)


def cancel_owner_booking(
    owner: User,
    booking_id: int,
    *,
    reason: str,
    is_facility_issue: bool = True,
) -> BookingRecordResponse:
    cleaned_reason = (reason or "").strip()
    if len(cleaned_reason) < 5:
        raise HTTPException(status_code=422, detail="Cancellation reason must be at least 5 characters.")

    gateway_refund = _execute_external_razorpay_refund_if_needed(
        booking_id,
        actor="owner",
        user_id=owner.id,
        is_facility_issue=is_facility_issue,
    )

    def _tx(tx_db: Session) -> BookingRecordResponse:
        now_utc = utc_now_naive()
        now_local = datetime.now()
        booking_q = tx_db.query(Booking).filter(Booking.id == booking_id)
        if DB_ENGINE_NAME != "sqlite":
            booking_q = booking_q.with_for_update()
        booking = booking_q.first()
        if not booking:
            raise HTTPException(status_code=404, detail=f"Booking #{booking_id} was not found.")

        lot = tx_db.query(ParkingLot).filter(ParkingLot.id == booking.lot_id).first()
        if not lot or lot.owner_id != owner.id:
            raise HTTPException(
                status_code=403,
                detail="You do not have permission to cancel bookings for this facility.",
            )

        expire_stale_holds(tx_db, lot_id=booking.lot_id, now_utc=now_utc)
        tx_db.refresh(booking)

        if booking.status not in {"held", "confirmed"}:
            raise HTTPException(
                status_code=409,
                detail=f"Booking {booking.booking_reference} cannot be cancelled in status '{booking.status}'.",
            )

        was_confirmed = booking.status == "confirmed"
        fin = _compute_cancellation_financials(
            booking,
            actor="owner",
            now_local=now_local,
            is_facility_issue=is_facility_issue,
        )

        booking.status = "cancelled"
        booking.hold_expires_at = None
        booking.qr_token = None
        booking.cancelled_at = now_utc
        booking.cancellation_reason = cleaned_reason
        booking.cancelled_by = "owner"
        booking.cancellation_type = fin["cancellation_type"]
        booking.cancellation_fee_inr = 0.0
        booking.refund_amount_inr = fin["refund_amount_inr"]
        booking.updated_at = now_utc

        latest_charge = None
        if was_confirmed:
            latest_charge = _record_cancellation_refund_and_ledger(
                tx_db,
                booking=booking,
                lot=lot,
                fin=fin,
                now_utc=now_utc,
                gateway_refund=gateway_refund,
            )

        existing_incident = (
            tx_db.query(CancellationIncident.id)
            .filter(CancellationIncident.booking_id == booking.id)
            .first()
        )
        if not existing_incident:
            tx_db.add(
                CancellationIncident(
                    booking_id=booking.id,
                    lot_id=lot.id,
                    owner_id=owner.id,
                    reported_by_user_id=owner.id,
                    incident_type="facility_unable_to_honour" if is_facility_issue else "owner_cancellation",
                    reason=cleaned_reason,
                    refund_amount_inr=fin["refund_amount_inr"],
                    status="recorded",
                    created_at=now_utc,
                )
            )

        restore_redeemed_points(
            tx_db,
            booking=booking,
            reason_label="cancelled by facility owner",
            now_utc=now_utc,
        )

        tx_db.flush()
        return serialize_booking(
            booking,
            lot=lot,
            latest_payment=latest_charge,
            for_owner=True,
            include_qr_token=False,
        )

    return _run_atomic_tx(_tx)


def mark_owner_no_show(owner: User, booking_id: int) -> BookingRecordResponse:
    def _tx(tx_db: Session) -> BookingRecordResponse:
        now_utc = utc_now_naive()
        now_local = datetime.now()
        cfg = get_policy_config()

        booking_q = tx_db.query(Booking).filter(Booking.id == booking_id)
        if DB_ENGINE_NAME != "sqlite":
            booking_q = booking_q.with_for_update()
        booking = booking_q.first()
        if not booking:
            raise HTTPException(status_code=404, detail=f"Booking #{booking_id} was not found.")

        lot = tx_db.query(ParkingLot).filter(ParkingLot.id == booking.lot_id).first()
        if not lot or lot.owner_id != owner.id:
            raise HTTPException(
                status_code=403,
                detail="You do not have permission to update bookings for this facility.",
            )

        expire_stale_holds(tx_db, lot_id=booking.lot_id, now_utc=now_utc)
        tx_db.refresh(booking)

        if booking.status == "checked_in" or booking.checked_in_at is not None:
            raise HTTPException(
                status_code=409,
                detail="Checked-in customers cannot be marked as a no-show.",
            )
        if booking.status != "confirmed":
            raise HTTPException(
                status_code=409,
                detail=f"Only confirmed bookings can be marked as no-show (current status: '{booking.status}').",
            )

        eligible_at = booking.start_time + timedelta(minutes=cfg["no_show_grace_minutes"])
        if now_local < eligible_at:
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Cannot mark no-show before scheduled arrival + {cfg['no_show_grace_minutes']} min grace period "
                    f"(eligible at {eligible_at.strftime('%Y-%m-%d %H:%M')})."
                ),
            )

        _apply_no_show_transition(tx_db, booking, lot, now_utc=now_utc, now_local=now_local)
        return serialize_booking(booking, lot=lot, for_owner=True, include_qr_token=False)

    return _run_atomic_tx(_tx)


def list_driver_bookings(db: Session, user: User) -> DriverBookingsListResponse:
    now_utc = utc_now_naive()
    expire_stale_holds(db, now_utc=now_utc)
    process_no_shows(db, now_utc=now_utc, now_local=datetime.now())
    db.commit()

    rows = (
        db.query(Booking)
        .filter(Booking.user_id == user.id)
        .order_by(Booking.created_at.desc(), Booking.id.desc())
        .all()
    )
    items = [serialize_booking(row, customer=user, for_owner=False) for row in rows]

    active_count = sum(1 for item in items if item.display_category == "active")
    upcoming_count = sum(1 for item in items if item.display_category == "upcoming")
    completed_count = sum(1 for item in items if item.display_category == "completed")
    cancelled_count = sum(1 for item in items if item.display_category == "cancelled")
    no_show_count = sum(1 for item in items if item.status == "no_show")
    total_spent = round(
        sum(
            item.total_amount_inr
            if item.status in {"confirmed", "checked_in", "completed"}
            else (
                max(0.0, item.total_amount_inr - item.refund_amount_inr)
                if item.status in {"cancelled", "no_show"} and item.payment_reference is not None
                else 0.0
            )
            for item in items
        ),
        2,
    )
    total_refunded = round(sum(item.refund_amount_inr for item in items), 2)

    return DriverBookingsListResponse(
        summary=DriverBookingsSummary(
            active_count=active_count,
            upcoming_count=upcoming_count,
            completed_count=completed_count,
            cancelled_count=cancelled_count,
            no_show_count=no_show_count,
            total_spent_inr=total_spent,
            total_refunded_inr=total_refunded,
        ),
        policy=get_cancellation_policy_summary(),
        bookings=items,
    )


def get_booking_detail(db: Session, booking_id: int, user: User) -> BookingRecordResponse:
    now_utc = utc_now_naive()
    expire_stale_holds(db, now_utc=now_utc)
    process_no_shows(db, now_utc=now_utc, now_local=datetime.now())
    db.commit()

    booking = db.query(Booking).filter(Booking.id == booking_id).first()
    if not booking:
        raise HTTPException(status_code=404, detail=f"Booking #{booking_id} was not found.")
    lot = booking.lot
    is_driver = booking.user_id == user.id
    is_facility_owner = user.role == "owner" and lot is not None and lot.owner_id == user.id
    if not is_driver and not is_facility_owner:
        raise HTTPException(status_code=403, detail="You do not have permission to view this booking.")

    return serialize_booking(booking, lot=lot, for_owner=is_facility_owner and not is_driver)


def _compute_owner_ledger_totals(db: Session, owner_id: int) -> tuple[float, float]:
    owned_lot_ids = [r[0] for r in db.query(ParkingLot.id).filter(ParkingLot.owner_id == owner_id).all()]
    if not owned_lot_ids:
        return 0.0, 0.0

    owner_sum = (
        db.query(func.coalesce(func.sum(LedgerEntry.amount_inr), 0.0))
        .filter(
            LedgerEntry.lot_id.in_(owned_lot_ids),
            LedgerEntry.beneficiary_type == "facility_owner",
        )
        .scalar()
        or 0.0
    )
    fee_sum = (
        db.query(func.coalesce(func.sum(LedgerEntry.amount_inr), 0.0))
        .filter(
            LedgerEntry.lot_id.in_(owned_lot_ids),
            LedgerEntry.beneficiary_type == "parkpulse_platform",
        )
        .scalar()
        or 0.0
    )
    return round(float(owner_sum), 2), round(float(fee_sum), 2)


def get_owner_dashboard_booking_stats(db: Session, owner_id: int) -> dict:
    now_utc = utc_now_naive()
    expire_stale_holds(db, now_utc=now_utc)
    process_no_shows(db, now_utc=now_utc, now_local=datetime.now())
    db.commit()

    owned_lot_ids = [r[0] for r in db.query(ParkingLot.id).filter(ParkingLot.owner_id == owner_id).all()]
    if not owned_lot_ids:
        return {
            "status": "active",
            "total_bookings": 0,
            "active_reservations": 0,
            "upcoming_bookings": 0,
            "occupied_spaces": 0,
            "completed_bookings": 0,
            "total_revenue_inr": 0.0,
            "platform_fees_inr": 0.0,
            "empty_state_message": "Add a parking facility and configure bookable capacity to start receiving driver reservations.",
        }

    bookings = db.query(Booking).filter(Booking.lot_id.in_(owned_lot_ids)).all()
    confirmed_or_later = [b for b in bookings if b.status in {"confirmed", "checked_in", "completed"}]
    active_holds_or_checked = [
        b
        for b in bookings
        if b.status == "checked_in"
        or (b.status == "held" and b.hold_expires_at and b.hold_expires_at > now_utc)
    ]
    upcoming = [b for b in bookings if b.status == "confirmed"]
    occupied_spaces = sum(int(b.spaces_reserved) for b in bookings if b.status == "checked_in")
    completed = sum(1 for b in bookings if b.status == "completed")
    owner_earnings, platform_fees = _compute_owner_ledger_totals(db, owner_id)

    msg = (
        "Live reservation metrics and test-mode ledger totals across your listed facilities."
        if bookings
        else "No reservations yet. Driver bookings, temporary holds, and test-mode ledger earnings will appear here once drivers book your facilities."
    )

    return {
        "status": "active",
        "total_bookings": len(confirmed_or_later),
        "active_reservations": len(active_holds_or_checked),
        "upcoming_bookings": len(upcoming),
        "occupied_spaces": occupied_spaces,
        "completed_bookings": completed,
        "total_revenue_inr": owner_earnings,
        "platform_fees_inr": platform_fees,
        "empty_state_message": msg,
    }


def list_owner_bookings(db: Session, owner: User, lot_id: Optional[int] = None) -> OwnerBookingsListResponse:
    now_utc = utc_now_naive()
    expire_stale_holds(db, now_utc=now_utc)
    process_no_shows(db, now_utc=now_utc, now_local=datetime.now())
    db.commit()

    lots_q = db.query(ParkingLot).filter(ParkingLot.owner_id == owner.id)
    if lot_id is not None:
        lots_q = lots_q.filter(ParkingLot.id == lot_id)
    owned_lots = lots_q.all()
    owned_lot_ids = [lot.id for lot in owned_lots]

    if lot_id is not None and not owned_lots:
        target_lot = db.query(ParkingLot).filter(ParkingLot.id == lot_id).first()
        if not target_lot:
            raise HTTPException(status_code=404, detail=f"Parking facility #{lot_id} was not found.")
        raise HTTPException(status_code=403, detail="You do not have permission to view bookings for this facility.")

    policy_summary = get_cancellation_policy_summary()
    if not owned_lot_ids:
        return OwnerBookingsListResponse(
            summary=OwnerBookingsSummary(
                upcoming_count=0,
                occupied_count=0,
                occupied_spaces=0,
                completed_count=0,
                cancelled_count=0,
                no_show_count=0,
                incident_count=0,
                owner_earnings_inr=0.0,
                parkpulse_fees_inr=0.0,
                total_gross_inr=0.0,
            ),
            policy=policy_summary,
            bookings=[],
        )

    rows = (
        db.query(Booking)
        .filter(Booking.lot_id.in_(owned_lot_ids))
        .order_by(Booking.start_time.asc(), Booking.id.desc())
        .all()
    )
    items = [serialize_booking(row, for_owner=True, include_qr_token=False) for row in rows]

    owner_earnings, platform_fees = _compute_owner_ledger_totals(db, owner.id)
    upcoming_count = sum(1 for item in items if item.display_category == "upcoming")
    occupied_items = [item for item in items if item.display_category == "occupied"]
    occupied_spaces = sum(item.spaces_reserved for item in occupied_items)
    completed_count = sum(1 for item in items if item.display_category == "completed")
    cancelled_count = sum(1 for item in items if item.display_category == "cancelled")
    no_show_count = sum(1 for item in items if item.status == "no_show")
    incident_count = (
        db.query(func.count(CancellationIncident.id))
        .filter(CancellationIncident.lot_id.in_(owned_lot_ids))
        .scalar()
        or 0
    )

    return OwnerBookingsListResponse(
        summary=OwnerBookingsSummary(
            upcoming_count=upcoming_count,
            occupied_count=len(occupied_items),
            occupied_spaces=occupied_spaces,
            completed_count=completed_count,
            cancelled_count=cancelled_count,
            no_show_count=no_show_count,
            incident_count=int(incident_count),
            owner_earnings_inr=owner_earnings,
            parkpulse_fees_inr=platform_fees,
            total_gross_inr=round(owner_earnings + platform_fees, 2),
        ),
        policy=policy_summary,
        bookings=items,
    )


def list_owner_incidents(db: Session, owner: User) -> OwnerIncidentsResponse:
    owned_lots = db.query(ParkingLot).filter(ParkingLot.owner_id == owner.id).all()
    lot_map = {lot.id: lot.name for lot in owned_lots}
    owned_ids = list(lot_map.keys())
    if not owned_ids:
        return OwnerIncidentsResponse(total_incidents=0, incidents=[])

    rows = (
        db.query(CancellationIncident)
        .filter(CancellationIncident.lot_id.in_(owned_ids))
        .order_by(CancellationIncident.created_at.desc(), CancellationIncident.id.desc())
        .limit(100)
        .all()
    )
    items = [
        CancellationIncidentResponse(
            id=row.id,
            booking_id=row.booking_id,
            booking_reference=row.booking.booking_reference if row.booking else None,
            lot_id=row.lot_id,
            lot_name=lot_map.get(row.lot_id),
            owner_id=row.owner_id,
            incident_type=row.incident_type,
            reason=row.reason,
            refund_amount_inr=round(float(row.refund_amount_inr), 2),
            status=row.status,
            created_at=_as_utc_aware(row.created_at) or utc_now_naive(),
        )
        for row in rows
    ]
    return OwnerIncidentsResponse(total_incidents=len(items), incidents=items)


def list_owner_ledger(db: Session, owner: User) -> OwnerLedgerResponse:
    owned_lots = db.query(ParkingLot).filter(ParkingLot.owner_id == owner.id).all()
    lot_map = {lot.id: lot.name for lot in owned_lots}
    owned_ids = list(lot_map.keys())
    if not owned_ids:
        return OwnerLedgerResponse(
            owner_earnings_inr=0.0,
            parkpulse_fees_inr=0.0,
            total_gross_inr=0.0,
            settlement_notice="All amounts shown reflect simulated test-mode transactions only; no real settlement has occurred.",
            entries=[],
        )

    rows = (
        db.query(LedgerEntry)
        .filter(LedgerEntry.lot_id.in_(owned_ids))
        .order_by(LedgerEntry.created_at.desc(), LedgerEntry.id.desc())
        .limit(200)
        .all()
    )
    owner_earnings, platform_fees = _compute_owner_ledger_totals(db, owner.id)

    entries = [
        LedgerEntryResponse(
            id=row.id,
            booking_id=row.booking_id,
            booking_reference=row.booking.booking_reference if row.booking else None,
            payment_id=row.payment_id,
            lot_id=row.lot_id,
            lot_name=lot_map.get(row.lot_id),
            owner_id=row.owner_id,
            entry_type=row.entry_type,
            beneficiary_type=row.beneficiary_type,
            amount_inr=round(float(row.amount_inr), 2),
            currency=row.currency,
            settlement_mode=row.settlement_mode,
            description=row.description,
            created_at=_as_utc_aware(row.created_at) or utc_now_naive(),
        )
        for row in rows
    ]

    return OwnerLedgerResponse(
        owner_earnings_inr=owner_earnings,
        parkpulse_fees_inr=platform_fees,
        total_gross_inr=round(owner_earnings + platform_fees, 2),
        settlement_notice="All amounts shown reflect Test Mode transactions (Razorpay Test Mode and/or Simulated Test Mode); no real money has been settled.",
        entries=entries,
    )


def verify_owner_qr_booking(owner: User, qr_token: str, action: str = "check_in") -> dict:
    cleaned_token = qr_token.strip()
    if action not in {"preview", "check_in", "check_out"}:
        raise HTTPException(status_code=422, detail="Unsupported QR verification action.")

    sig_ok, parsed_booking_id, sig_error = _parse_and_verify_qr_token_signature(cleaned_token)
    if not sig_ok:
        _record_qr_scan_log(
            booking_id=parsed_booking_id,
            lot_id=None,
            scanned_by_user_id=owner.id,
            booking_reference=None,
            action=action,
            outcome="rejected",
            rejection_reason=sig_error or "Invalid QR pass signature.",
            qr_token=cleaned_token,
        )
        raise HTTPException(status_code=400, detail=sig_error or "Invalid or tampered QR booking pass.")

    audit_ctx: dict[str, Optional[object]] = {
        "booking_id": parsed_booking_id,
        "lot_id": None,
        "booking_reference": None,
    }

    def _tx(tx_db: Session) -> dict:
        now_utc = utc_now_naive()
        now_local = datetime.now()
        expire_stale_holds(tx_db, now_utc=now_utc)
        cfg = get_policy_config()

        if parsed_booking_id is not None:
            booking_q = tx_db.query(Booking).filter(Booking.id == parsed_booking_id)
        else:
            booking_q = tx_db.query(Booking).filter(Booking.qr_token == cleaned_token)
        if DB_ENGINE_NAME != "sqlite":
            booking_q = booking_q.with_for_update()
        booking = booking_q.first()

        if not booking:
            raise HTTPException(status_code=404, detail="Invalid or unrecognized QR booking token.")

        lot = tx_db.query(ParkingLot).filter(ParkingLot.id == booking.lot_id).first()
        audit_ctx["booking_id"] = booking.id
        audit_ctx["lot_id"] = booking.lot_id
        audit_ctx["booking_reference"] = booking.booking_reference

        if not lot or lot.owner_id != owner.id:
            raise HTTPException(
                status_code=403,
                detail="This QR pass belongs to a parking facility you do not manage.",
            )

        if not booking.qr_token or not hmac.compare_digest(booking.qr_token, cleaned_token):
            raise HTTPException(
                status_code=409,
                detail=f"This QR pass has already been used or revoked (booking status: '{booking.status}').",
            )

        succeeded_charge = (
            tx_db.query(PaymentTransaction)
            .filter(
                PaymentTransaction.booking_id == booking.id,
                PaymentTransaction.transaction_type == "charge",
                PaymentTransaction.status.in_(["simulated_succeeded", "razorpay_succeeded"]),
            )
            .order_by(PaymentTransaction.id.desc())
            .first()
        )
        if not succeeded_charge:
            raise HTTPException(
                status_code=402,
                detail=f"Payment has not been completed for booking {booking.booking_reference}. Gate access denied.",
            )

        early_mins = int(cfg["qr_early_entry_minutes"])
        earliest_entry = booking.start_time - timedelta(minutes=early_mins)
        if booking.status in {"confirmed"}:
            if now_local < earliest_entry:
                entry_window_status = "too_early"
                entry_window_note = (
                    f"Gate entry opens {early_mins} min before reservation start "
                    f"({earliest_entry.strftime('%b %d, %I:%M %p')})."
                )
            elif now_local > booking.end_time:
                entry_window_status = "expired"
                entry_window_note = (
                    f"Reservation window ended at {booking.end_time.strftime('%b %d, %I:%M %p')}."
                )
            else:
                entry_window_status = "valid"
                entry_window_note = "Within valid gate entry window."
        elif booking.status == "checked_in":
            entry_window_status = "valid"
            entry_window_note = "Driver is currently checked in and eligible for gate exit."
        else:
            entry_window_status = "not_applicable"
            entry_window_note = f"Booking status is '{booking.status}'."

        if action == "preview":
            return {
                "verified": booking.status in {"confirmed", "checked_in"},
                "action": "preview",
                "message": f"Verified QR token for {booking.booking_reference} (status: {booking.status}).",
                "entry_window_status": entry_window_status,
                "entry_window_note": entry_window_note,
                "booking": serialize_booking(booking, lot=lot, for_owner=True, include_qr_token=False),
            }

        if action == "check_in":
            if booking.status == "checked_in":
                raise HTTPException(
                    status_code=409,
                    detail=f"Booking {booking.booking_reference} is already checked in.",
                )
            if booking.status != "confirmed":
                raise HTTPException(
                    status_code=409,
                    detail=f"Cannot check in booking {booking.booking_reference} with status '{booking.status}'.",
                )
            if entry_window_status == "too_early":
                raise HTTPException(
                    status_code=409,
                    detail=f"Too early for gate entry on {booking.booking_reference}. {entry_window_note}",
                )
            if entry_window_status == "expired":
                raise HTTPException(
                    status_code=409,
                    detail=f"Cannot check in {booking.booking_reference}. {entry_window_note}",
                )

            booking.status = "checked_in"
            booking.checked_in_at = now_utc
            booking.updated_at = now_utc
            tx_db.add(
                Checkin(
                    user_id=booking.user_id,
                    lot_id=booking.lot_id,
                    vehicle_type=booking.vehicle_type,
                    checkin_time=now_utc,
                    duration_minutes=booking.duration_minutes,
                    verification_status="verified",
                    created_at=now_utc,
                )
            )
            tx_db.flush()
            return {
                "verified": True,
                "action": "check_in",
                "message": f"Check-in verified for {booking.booking_reference} ({booking.spaces_reserved} {booking.vehicle_type} space(s)).",
                "entry_window_status": entry_window_status,
                "entry_window_note": entry_window_note,
                "booking": serialize_booking(booking, lot=lot, for_owner=True, include_qr_token=False),
            }

        # check_out
        if booking.status == "completed":
            raise HTTPException(
                status_code=409,
                detail=f"Booking {booking.booking_reference} is already completed.",
            )
        if booking.status != "checked_in":
            raise HTTPException(
                status_code=409,
                detail=f"Only checked-in reservations can be checked out (current status: '{booking.status}').",
            )
        booking.status = "completed"
        booking.checked_out_at = now_utc
        booking.qr_token = None
        booking.updated_at = now_utc
        latest_checkin = (
            tx_db.query(Checkin)
            .filter(
                Checkin.lot_id == booking.lot_id,
                Checkin.user_id == booking.user_id,
                Checkin.checkout_time.is_(None),
            )
            .order_by(Checkin.id.desc())
            .first()
        )
        if latest_checkin:
            latest_checkin.checkout_time = now_utc
        award_points_and_upgrade_on_completion(tx_db, booking=booking, now_utc=now_utc)
        tx_db.flush()
        return {
            "verified": True,
            "action": "check_out",
            "message": f"Check-out completed for {booking.booking_reference}. Reserved capacity has been released and QR pass invalidated.",
            "entry_window_status": "valid",
            "entry_window_note": "Exit completed; single-use QR pass invalidated.",
            "booking": serialize_booking(booking, lot=lot, for_owner=True, include_qr_token=False),
        }

    try:
        result = _run_atomic_tx(_tx)
    except HTTPException as exc:
        _record_qr_scan_log(
            booking_id=audit_ctx["booking_id"],  # type: ignore[arg-type]
            lot_id=audit_ctx["lot_id"],  # type: ignore[arg-type]
            scanned_by_user_id=owner.id,
            booking_reference=audit_ctx["booking_reference"],  # type: ignore[arg-type]
            action=action,
            outcome="rejected",
            rejection_reason=str(exc.detail),
            qr_token=cleaned_token,
        )
        raise

    _record_qr_scan_log(
        booking_id=audit_ctx["booking_id"],  # type: ignore[arg-type]
        lot_id=audit_ctx["lot_id"],  # type: ignore[arg-type]
        scanned_by_user_id=owner.id,
        booking_reference=audit_ctx["booking_reference"],  # type: ignore[arg-type]
        action=action,
        outcome="accepted" if result.get("verified") else "rejected",
        rejection_reason=None if result.get("verified") else str(result.get("message") or ""),
        qr_token=cleaned_token,
    )
    return result


def list_owner_qr_logs(
    db: Session,
    owner: User,
    lot_id: Optional[int] = None,
    limit: int = 50,
) -> OwnerQrLogsResponse:
    owned_lots = db.query(ParkingLot).filter(ParkingLot.owner_id == owner.id).all()
    lots_by_id = {lot.id: lot for lot in owned_lots}
    if lot_id is not None and lot_id not in lots_by_id:
        existing_lot = db.query(ParkingLot).filter(ParkingLot.id == lot_id).first()
        if not existing_lot:
            raise HTTPException(status_code=404, detail=f"Parking facility #{lot_id} was not found.")
        raise HTTPException(status_code=403, detail="You do not have permission to view QR logs for this facility.")

    owned_ids = list(lots_by_id.keys())
    safe_limit = max(1, min(200, int(limit)))

    q = db.query(QrScanLog)
    if lot_id is not None:
        q = q.filter(QrScanLog.lot_id == lot_id)
    elif owned_ids:
        q = q.filter(
            (QrScanLog.lot_id.in_(owned_ids)) | ((QrScanLog.lot_id.is_(None)) & (QrScanLog.scanned_by_user_id == owner.id))
        )
    else:
        q = q.filter(QrScanLog.scanned_by_user_id == owner.id)

    rows = q.order_by(QrScanLog.created_at.desc(), QrScanLog.id.desc()).limit(safe_limit).all()
    booking_ids = [r.booking_id for r in rows if r.booking_id is not None]
    bookings_by_id = (
        {b.id: b for b in db.query(Booking).filter(Booking.id.in_(booking_ids)).all()}
        if booking_ids
        else {}
    )

    items: list[QrScanLogItem] = []
    accepted_count = 0
    rejected_count = 0
    for row in rows:
        if row.outcome == "accepted":
            accepted_count += 1
        else:
            rejected_count += 1
        b_obj = bookings_by_id.get(row.booking_id) if row.booking_id else None
        l_obj = lots_by_id.get(row.lot_id) if row.lot_id else None
        items.append(
            QrScanLogItem(
                id=row.id,
                booking_id=row.booking_id,
                lot_id=row.lot_id,
                lot_name=l_obj.name if l_obj else None,
                booking_reference=row.booking_reference or (b_obj.booking_reference if b_obj else None),
                space_code=b_obj.space_code_snapshot if b_obj else None,
                scanned_by_user_id=row.scanned_by_user_id,
                action=row.action,
                outcome=row.outcome,
                rejection_reason=row.rejection_reason,
                qr_token_prefix=row.qr_token_prefix,
                created_at=row.created_at,
            )
        )

    return OwnerQrLogsResponse(
        total_scans=len(items),
        accepted_count=accepted_count,
        rejected_count=rejected_count,
        logs=items,
    )


def checkout_owner_booking(owner: User, booking_id: int) -> BookingRecordResponse:
    def _tx(tx_db: Session) -> BookingRecordResponse:
        now_utc = utc_now_naive()
        booking_q = tx_db.query(Booking).filter(Booking.id == booking_id)
        if DB_ENGINE_NAME != "sqlite":
            booking_q = booking_q.with_for_update()
        booking = booking_q.first()
        if not booking:
            raise HTTPException(status_code=404, detail=f"Booking #{booking_id} was not found.")

        lot = tx_db.query(ParkingLot).filter(ParkingLot.id == booking.lot_id).first()
        if not lot or lot.owner_id != owner.id:
            raise HTTPException(
                status_code=403,
                detail="You do not have permission to check out bookings for this facility.",
            )
        if booking.status != "checked_in":
            raise HTTPException(
                status_code=409,
                detail=f"Booking {booking.booking_reference} must be checked in before checkout (status: '{booking.status}').",
            )
        booking.status = "completed"
        booking.checked_out_at = now_utc
        booking.qr_token = None
        booking.updated_at = now_utc
        latest_checkin = (
            tx_db.query(Checkin)
            .filter(
                Checkin.lot_id == booking.lot_id,
                Checkin.user_id == booking.user_id,
                Checkin.checkout_time.is_(None),
            )
            .order_by(Checkin.id.desc())
            .first()
        )
        if latest_checkin:
            latest_checkin.checkout_time = now_utc
        award_points_and_upgrade_on_completion(tx_db, booking=booking, now_utc=now_utc)
        tx_db.flush()
        return serialize_booking(booking, lot=lot, for_owner=True, include_qr_token=False)

    return _run_atomic_tx(_tx)


# --- Phase 7: Razorpay Test Mode Order, Verification, Failure & Webhook Handlers ---


def get_payment_config() -> PaymentConfigResponse:
    cfg = get_razorpay_config()
    return PaymentConfigResponse(
        razorpay_enabled=bool(cfg["enabled"]),
        razorpay_key_id=cfg["key_id"],
        razorpay_mode=str(cfg["mode"]),
        fallback_simulated_enabled=is_simulated_payments_allowed(),
        webhook_configured=bool(cfg["webhook_configured"]),
        currency="INR",
        test_mode_only=True,
        notice=str(cfg["notice"]),
    )


def _confirm_booking_with_razorpay_tx(
    tx_db: Session,
    *,
    booking: Booking,
    lot: ParkingLot,
    customer: Optional[User],
    razorpay_order_id: str,
    razorpay_payment_id: str,
    razorpay_signature: Optional[str],
    payment_method: str,
    gateway_status: str,
    remote_payload: Optional[dict],
    now_utc: datetime,
) -> BookingRecordResponse:
    # Idempotency: already confirmed by the same Razorpay payment
    existing_same_pay = (
        tx_db.query(PaymentTransaction)
        .filter(
            PaymentTransaction.booking_id == booking.id,
            PaymentTransaction.gateway_payment_id == razorpay_payment_id,
            PaymentTransaction.status == "razorpay_succeeded",
        )
        .first()
    )
    if booking.status == "confirmed" and existing_same_pay:
        return serialize_booking(booking, lot=lot, customer=customer, latest_payment=existing_same_pay)

    if booking.status != "held":
        raise HTTPException(
            status_code=409,
            detail=f"Booking {booking.booking_reference} cannot be confirmed in status '{booking.status}'.",
        )

    conflict_detail = _check_hold_availability_before_payment_tx(
        tx_db,
        booking=booking,
        lot=lot,
        now_utc=now_utc,
    )
    if conflict_detail is not None:
        raise HTTPException(status_code=409, detail=conflict_detail)

    amount_paise = int(round(float(booking.total_amount_inr) * 100))

    order_tx = (
        tx_db.query(PaymentTransaction)
        .filter(
            PaymentTransaction.booking_id == booking.id,
            PaymentTransaction.transaction_type == "charge",
            PaymentTransaction.gateway == "razorpay",
            PaymentTransaction.gateway_order_id == razorpay_order_id,
        )
        .order_by(PaymentTransaction.id.desc())
        .first()
    )

    if order_tx is not None and order_tx.status == "order_created":
        order_tx.payment_reference = razorpay_payment_id
        order_tx.gateway_payment_id = razorpay_payment_id
        order_tx.gateway_signature = razorpay_signature
        order_tx.gateway_status = gateway_status
        order_tx.amount_paise = amount_paise
        order_tx.gateway_payload_json = sanitize_gateway_payload(remote_payload)
        order_tx.payment_mode = "razorpay_test"
        order_tx.payment_method = payment_method
        order_tx.status = "razorpay_succeeded"
        order_tx.failure_reason = None
        payment = order_tx
    else:
        payment = PaymentTransaction(
            booking_id=booking.id,
            user_id=booking.user_id,
            payment_reference=razorpay_payment_id,
            transaction_type="charge",
            gateway="razorpay",
            gateway_order_id=razorpay_order_id,
            gateway_payment_id=razorpay_payment_id,
            gateway_signature=razorpay_signature,
            gateway_status=gateway_status,
            amount_paise=amount_paise,
            gateway_payload_json=sanitize_gateway_payload(remote_payload),
            payment_mode="razorpay_test",
            payment_method=payment_method,
            parking_amount_inr=booking.parking_amount_inr,
            convenience_fee_inr=booking.convenience_fee_inr,
            total_amount_inr=booking.total_amount_inr,
            currency="INR",
            status="razorpay_succeeded",
            failure_reason=None,
            is_test_mode=True,
            created_at=now_utc,
        )
        tx_db.add(payment)
        tx_db.flush()

    qr_token = booking.qr_token or _generate_qr_token(tx_db, booking_id=booking.id)
    booking.status = "confirmed"
    booking.hold_expires_at = None
    booking.qr_token = qr_token
    booking.updated_at = now_utc

    existing_ledger = (
        tx_db.query(LedgerEntry.id)
        .filter(
            LedgerEntry.booking_id == booking.id,
            LedgerEntry.entry_type.in_(["owner_earning", "parkpulse_convenience_fee"]),
        )
        .first()
    )
    if not existing_ledger:
        tx_db.add(
            LedgerEntry(
                booking_id=booking.id,
                payment_id=payment.id,
                lot_id=lot.id,
                owner_id=lot.owner_id,
                entry_type="owner_earning",
                beneficiary_type="facility_owner",
                amount_inr=round(float(booking.parking_amount_inr), 2),
                currency="INR",
                settlement_mode="razorpay_test",
                description=f"Razorpay Test Mode parking charges for {booking.booking_reference} ({lot.name})",
                created_at=now_utc,
            )
        )
        tx_db.add(
            LedgerEntry(
                booking_id=booking.id,
                payment_id=payment.id,
                lot_id=lot.id,
                owner_id=lot.owner_id,
                entry_type="parkpulse_convenience_fee",
                beneficiary_type="parkpulse_platform",
                amount_inr=round(float(booking.convenience_fee_inr), 2),
                currency="INR",
                settlement_mode="razorpay_test",
                description=f"Razorpay Test Mode ParkPulse convenience fee for {booking.booking_reference}",
                created_at=now_utc,
            )
        )
    tx_db.flush()
    return serialize_booking(booking, lot=lot, customer=customer, latest_payment=payment)


def create_razorpay_order_for_booking(user: User, booking_id: int) -> RazorpayOrderCreateResponse:
    key_id, _key_secret = require_razorpay_credentials()

    def _prepare_tx(tx_db: Session) -> dict:
        now_utc = utc_now_naive()
        booking_q = tx_db.query(Booking).filter(Booking.id == booking_id)
        if DB_ENGINE_NAME != "sqlite":
            booking_q = booking_q.with_for_update()
        booking = booking_q.first()
        if not booking:
            raise HTTPException(status_code=404, detail=f"Booking #{booking_id} was not found.")
        if booking.user_id != user.id:
            raise HTTPException(status_code=403, detail="You can only pay for your own bookings.")

        lot = tx_db.query(ParkingLot).filter(ParkingLot.id == booking.lot_id).first()
        if not lot:
            raise HTTPException(status_code=404, detail="Associated parking facility no longer exists.")

        if booking.status == "held" and booking.hold_expires_at and booking.hold_expires_at <= now_utc:
            booking.status = "expired"
            booking.updated_at = now_utc
            restore_redeemed_points(tx_db, booking=booking, reason_label="hold expired", now_utc=now_utc)
            tx_db.flush()
            raise HTTPException(
                status_code=410,
                detail="Your temporary booking hold expired. Please check availability and create a new hold.",
            )

        if booking.status != "held":
            raise HTTPException(
                status_code=409,
                detail=f"Booking {booking.booking_reference} cannot start payment in status '{booking.status}'.",
            )
        conflict_detail = _check_hold_availability_before_payment_tx(
            tx_db,
            booking=booking,
            lot=lot,
            now_utc=now_utc,
        )
        if conflict_detail is not None:
            _release_hold_on_conflict_tx(
                tx_db,
                booking=booking,
                reason=conflict_detail,
                now_utc=now_utc,
            )
            return {"__conflict_detail__": conflict_detail}

        amount_paise = int(round(float(booking.total_amount_inr) * 100))
        if amount_paise < 100:
            raise HTTPException(
                status_code=422,
                detail="Razorpay requires a minimum payable amount of ₹1.00 (100 paise).",
            )

        existing_order = (
            tx_db.query(PaymentTransaction)
            .filter(
                PaymentTransaction.booking_id == booking.id,
                PaymentTransaction.transaction_type == "charge",
                PaymentTransaction.gateway == "razorpay",
                PaymentTransaction.status == "order_created",
                PaymentTransaction.amount_paise == amount_paise,
            )
            .order_by(PaymentTransaction.id.desc())
            .first()
        )
        return {
            "booking_id": booking.id,
            "booking_reference": booking.booking_reference,
            "amount_paise": amount_paise,
            "amount_inr": round(float(booking.total_amount_inr), 2),
            "parking_amount_inr": round(float(booking.parking_amount_inr), 2),
            "convenience_fee_inr": round(float(booking.convenience_fee_inr), 2),
            "lot_id": lot.id,
            "lot_name": lot.name,
            "hold_expires_at": _as_utc_aware(booking.hold_expires_at),
            "existing_order_id": existing_order.gateway_order_id if existing_order else None,
        }

    prep = _run_atomic_tx(_prepare_tx)
    if "__conflict_detail__" in prep:
        raise HTTPException(status_code=409, detail=prep["__conflict_detail__"])
    order_id = prep["existing_order_id"]

    if not order_id:
        order_data = create_razorpay_order(
            amount_paise=prep["amount_paise"],
            currency="INR",
            receipt=prep["booking_reference"],
            notes={
                "booking_id": prep["booking_id"],
                "booking_reference": prep["booking_reference"],
                "lot_id": prep["lot_id"],
                "lot_name": prep["lot_name"],
                "user_id": user.id,
                "parking_amount_inr": prep["parking_amount_inr"],
                "convenience_fee_inr": prep["convenience_fee_inr"],
            },
        )
        order_id = str(order_data["id"])

        def _save_order_tx(tx_db: Session) -> None:
            now_utc = utc_now_naive()
            booking = tx_db.query(Booking).filter(Booking.id == booking_id).first()
            if not booking:
                return
            dup = (
                tx_db.query(PaymentTransaction.id)
                .filter(
                    PaymentTransaction.booking_id == booking.id,
                    PaymentTransaction.gateway_order_id == order_id,
                )
                .first()
            )
            if dup:
                return
            tx_db.add(
                PaymentTransaction(
                    booking_id=booking.id,
                    user_id=user.id,
                    payment_reference=order_id,
                    transaction_type="charge",
                    gateway="razorpay",
                    gateway_order_id=order_id,
                    gateway_status=str(order_data.get("status") or "created"),
                    amount_paise=prep["amount_paise"],
                    gateway_payload_json=sanitize_gateway_payload(order_data),
                    payment_mode="razorpay_test",
                    payment_method="razorpay_checkout",
                    parking_amount_inr=booking.parking_amount_inr,
                    convenience_fee_inr=booking.convenience_fee_inr,
                    total_amount_inr=booking.total_amount_inr,
                    currency="INR",
                    status="order_created",
                    failure_reason=None,
                    is_test_mode=True,
                    created_at=now_utc,
                )
            )

        _run_atomic_tx(_save_order_tx)

    return RazorpayOrderCreateResponse(
        booking_id=prep["booking_id"],
        booking_reference=prep["booking_reference"],
        order_id=order_id,
        amount_paise=prep["amount_paise"],
        amount_inr=prep["amount_inr"],
        currency="INR",
        key_id=key_id,
        is_test_mode=True,
        facility_name=prep["lot_name"],
        description=f"Parking reservation {prep['booking_reference']} at {prep['lot_name']}",
        customer_name=user.name,
        customer_email=user.email,
        parking_amount_inr=prep["parking_amount_inr"],
        convenience_fee_inr=prep["convenience_fee_inr"],
        hold_expires_at=prep["hold_expires_at"],
    )


def verify_and_confirm_razorpay_payment(
    user: User,
    payload: RazorpayVerifyRequest,
) -> BookingRecordResponse:
    _key_id, key_secret = require_razorpay_credentials()

    sig_valid = verify_checkout_signature(
        order_id=payload.razorpay_order_id,
        payment_id=payload.razorpay_payment_id,
        signature=payload.razorpay_signature,
        key_secret=key_secret,
    )
    if not sig_valid:
        def _record_bad_sig(tx_db: Session) -> None:
            booking = tx_db.query(Booking).filter(Booking.id == payload.booking_id).first()
            if booking and booking.user_id == user.id:
                tx_db.add(
                    PaymentTransaction(
                        booking_id=booking.id,
                        user_id=user.id,
                        payment_reference=f"RZPFAIL-{secrets.token_hex(5).upper()}",
                        transaction_type="charge",
                        gateway="razorpay",
                        gateway_order_id=payload.razorpay_order_id,
                        gateway_payment_id=payload.razorpay_payment_id,
                        gateway_status="signature_mismatch",
                        amount_paise=int(round(float(booking.total_amount_inr) * 100)),
                        payment_mode="razorpay_test",
                        payment_method="razorpay_checkout",
                        parking_amount_inr=booking.parking_amount_inr,
                        convenience_fee_inr=booking.convenience_fee_inr,
                        total_amount_inr=booking.total_amount_inr,
                        currency="INR",
                        status="razorpay_failed",
                        failure_reason="Razorpay HMAC-SHA256 payment signature verification failed.",
                        is_test_mode=True,
                        created_at=utc_now_naive(),
                    )
                )

        _run_atomic_tx(_record_bad_sig)
        raise HTTPException(
            status_code=400,
            detail="Razorpay payment signature verification failed.",
        )

    remote_payment = fetch_razorpay_payment(payload.razorpay_payment_id)
    payment_method = "razorpay_checkout"
    gateway_status = "captured"
    if remote_payment is not None:
        if remote_payment.get("order_id") and str(remote_payment.get("order_id")) != payload.razorpay_order_id:
            raise HTTPException(
                status_code=400,
                detail="Razorpay payment order ID mismatch.",
            )
        remote_status = str(remote_payment.get("status") or "").lower()
        if remote_status in {"failed"}:
            raise HTTPException(
                status_code=402,
                detail=f"Razorpay reports payment failed: {remote_payment.get('error_description') or 'declined'}.",
            )
        if remote_status:
            gateway_status = remote_status
        if remote_payment.get("method"):
            payment_method = f"razorpay_{str(remote_payment['method']).lower()}"

    def _tx(tx_db: Session) -> BookingRecordResponse:
        now_utc = utc_now_naive()
        booking_q = tx_db.query(Booking).filter(Booking.id == payload.booking_id)
        if DB_ENGINE_NAME != "sqlite":
            booking_q = booking_q.with_for_update()
        booking = booking_q.first()
        if not booking:
            raise HTTPException(status_code=404, detail=f"Booking #{payload.booking_id} was not found.")
        if booking.user_id != user.id:
            raise HTTPException(status_code=403, detail="You can only confirm your own bookings.")

        lot = tx_db.query(ParkingLot).filter(ParkingLot.id == booking.lot_id).first()
        if not lot:
            raise HTTPException(status_code=404, detail="Associated parking facility no longer exists.")

        expected_paise = int(round(float(booking.total_amount_inr) * 100))
        if remote_payment is not None and remote_payment.get("amount") is not None:
            if int(remote_payment["amount"]) != expected_paise:
                raise HTTPException(
                    status_code=400,
                    detail="Razorpay paid amount does not match booking total.",
                )

        order_belongs = (
            tx_db.query(PaymentTransaction.id)
            .filter(
                PaymentTransaction.booking_id == booking.id,
                PaymentTransaction.gateway == "razorpay",
                PaymentTransaction.gateway_order_id == payload.razorpay_order_id,
            )
            .first()
        )
        if not order_belongs:
            raise HTTPException(
                status_code=400,
                detail="Razorpay order ID does not match this booking.",
            )

        existing_same_pay = (
            tx_db.query(PaymentTransaction)
            .filter(
                PaymentTransaction.booking_id == booking.id,
                PaymentTransaction.gateway_payment_id == payload.razorpay_payment_id,
                PaymentTransaction.status == "razorpay_succeeded",
            )
            .first()
        )
        if booking.status == "confirmed" and existing_same_pay:
            return serialize_booking(booking, lot=lot, customer=user, latest_payment=existing_same_pay)

        if booking.status == "held" and booking.hold_expires_at and booking.hold_expires_at <= now_utc:
            booking.status = "expired"
            booking.updated_at = now_utc
            restore_redeemed_points(tx_db, booking=booking, reason_label="hold expired", now_utc=now_utc)
            tx_db.flush()
            raise HTTPException(
                status_code=410,
                detail="Your temporary booking hold expired before verification completed.",
            )

        return _confirm_booking_with_razorpay_tx(
            tx_db,
            booking=booking,
            lot=lot,
            customer=user,
            razorpay_order_id=payload.razorpay_order_id,
            razorpay_payment_id=payload.razorpay_payment_id,
            razorpay_signature=payload.razorpay_signature,
            payment_method=payment_method,
            gateway_status=gateway_status,
            remote_payload=remote_payment,
            now_utc=now_utc,
        )

    return _run_atomic_tx(_tx)


def record_razorpay_payment_failure(
    user: User,
    payload: RazorpayFailRequest,
) -> BookingRecordResponse:
    def _tx(tx_db: Session) -> BookingRecordResponse:
        now_utc = utc_now_naive()
        booking_q = tx_db.query(Booking).filter(Booking.id == payload.booking_id)
        if DB_ENGINE_NAME != "sqlite":
            booking_q = booking_q.with_for_update()
        booking = booking_q.first()
        if not booking:
            raise HTTPException(status_code=404, detail=f"Booking #{payload.booking_id} was not found.")
        if booking.user_id != user.id:
            raise HTTPException(status_code=403, detail="You can only update your own bookings.")

        lot = tx_db.query(ParkingLot).filter(ParkingLot.id == booking.lot_id).first()
        if not lot:
            raise HTTPException(status_code=404, detail="Associated parking facility no longer exists.")

        if booking.status in {"confirmed", "checked_in", "completed"}:
            return serialize_booking(booking, lot=lot, customer=user)

        reason = (payload.error_description or payload.error_code or "Razorpay Test Mode payment failed or was declined.").strip()[:255]
        fail_ref = payload.razorpay_payment_id or f"RZPFAIL-{secrets.token_hex(5).upper()}"

        existing_fail = (
            tx_db.query(PaymentTransaction)
            .filter(
                PaymentTransaction.booking_id == booking.id,
                PaymentTransaction.payment_reference == fail_ref,
            )
            .first()
        )
        if not existing_fail:
            tx_db.add(
                PaymentTransaction(
                    booking_id=booking.id,
                    user_id=user.id,
                    payment_reference=fail_ref,
                    transaction_type="charge",
                    gateway="razorpay",
                    gateway_order_id=payload.razorpay_order_id,
                    gateway_payment_id=payload.razorpay_payment_id,
                    gateway_status="failed",
                    amount_paise=int(round(float(booking.total_amount_inr) * 100)),
                    payment_mode="razorpay_test",
                    payment_method="razorpay_checkout",
                    parking_amount_inr=booking.parking_amount_inr,
                    convenience_fee_inr=booking.convenience_fee_inr,
                    total_amount_inr=booking.total_amount_inr,
                    currency="INR",
                    status="razorpay_failed",
                    failure_reason=reason,
                    is_test_mode=True,
                    created_at=now_utc,
                )
            )

        if payload.release_hold and booking.status == "held":
            booking.status = "failed"
            booking.hold_expires_at = None
            booking.updated_at = now_utc
            restore_redeemed_points(tx_db, booking=booking, reason_label="payment failed", now_utc=now_utc)

        tx_db.flush()
        return serialize_booking(booking, lot=lot, customer=user)

    return _run_atomic_tx(_tx)


def handle_razorpay_webhook(
    raw_body: bytes,
    signature: str,
    event_id: Optional[str] = None,
) -> dict:
    cfg = get_razorpay_config()
    webhook_secret = cfg.get("webhook_secret")
    if not webhook_secret:
        raise HTTPException(
            status_code=503,
            detail="RAZORPAY_WEBHOOK_SECRET is not configured on the server.",
        )

    if not verify_webhook_signature(
        raw_body=raw_body,
        signature=signature,
        webhook_secret=str(webhook_secret),
    ):
        raise HTTPException(status_code=400, detail="Invalid Razorpay webhook signature.")

    try:
        import json as _json
        body = _json.loads(raw_body.decode("utf-8"))
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid JSON webhook payload.") from exc

    event_type = str(body.get("event") or "unknown")
    payload_obj = body.get("payload") or {}
    payment_entity = (payload_obj.get("payment") or {}).get("entity") or {}
    order_entity = (payload_obj.get("order") or {}).get("entity") or {}
    refund_entity = (payload_obj.get("refund") or {}).get("entity") or {}

    rzp_order_id = payment_entity.get("order_id") or order_entity.get("id")
    rzp_payment_id = payment_entity.get("id") or refund_entity.get("payment_id")
    rzp_refund_id = refund_entity.get("id")
    notes = payment_entity.get("notes") or order_entity.get("notes") or {}

    def _tx(tx_db: Session) -> dict:
        now_utc = utc_now_naive()
        if event_id:
            dup = (
                tx_db.query(PaymentWebhookEvent)
                .filter(PaymentWebhookEvent.event_id == event_id)
                .first()
            )
            if dup:
                return {"received": True, "status": "already_processed", "event": event_type}

        booking: Optional[Booking] = None
        if rzp_order_id:
            order_tx = (
                tx_db.query(PaymentTransaction)
                .filter(PaymentTransaction.gateway_order_id == str(rzp_order_id))
                .order_by(PaymentTransaction.id.desc())
                .first()
            )
            if order_tx:
                booking = tx_db.query(Booking).filter(Booking.id == order_tx.booking_id).first()
        if booking is None and isinstance(notes, dict) and notes.get("booking_id"):
            try:
                booking = tx_db.query(Booking).filter(Booking.id == int(notes["booking_id"])).first()
            except (TypeError, ValueError):
                booking = None

        proc_status = "ignored"
        if event_type in {"payment.captured", "order.paid"} and booking and rzp_order_id and rzp_payment_id:
            lot = tx_db.query(ParkingLot).filter(ParkingLot.id == booking.lot_id).first()
            if booking.status == "held" and lot and lot.is_active:
                method = f"razorpay_{str(payment_entity.get('method') or 'checkout').lower()}"
                _confirm_booking_with_razorpay_tx(
                    tx_db,
                    booking=booking,
                    lot=lot,
                    customer=booking.user,
                    razorpay_order_id=str(rzp_order_id),
                    razorpay_payment_id=str(rzp_payment_id),
                    razorpay_signature="webhook_verified",
                    payment_method=method,
                    gateway_status=str(payment_entity.get("status") or "captured"),
                    remote_payload=payment_entity,
                    now_utc=now_utc,
                )
                proc_status = "confirmed_via_webhook"
            elif booking.status == "confirmed":
                proc_status = "already_confirmed"
        elif event_type == "payment.failed" and booking and rzp_payment_id:
            dup_fail = (
                tx_db.query(PaymentTransaction.id)
                .filter(PaymentTransaction.payment_reference == str(rzp_payment_id))
                .first()
            )
            if not dup_fail:
                tx_db.add(
                    PaymentTransaction(
                        booking_id=booking.id,
                        user_id=booking.user_id,
                        payment_reference=str(rzp_payment_id),
                        transaction_type="charge",
                        gateway="razorpay",
                        gateway_order_id=str(rzp_order_id) if rzp_order_id else None,
                        gateway_payment_id=str(rzp_payment_id),
                        gateway_status="failed",
                        amount_paise=int(round(float(booking.total_amount_inr) * 100)),
                        gateway_payload_json=sanitize_gateway_payload(payment_entity),
                        payment_mode="razorpay_test",
                        payment_method=f"razorpay_{str(payment_entity.get('method') or 'checkout').lower()}",
                        parking_amount_inr=booking.parking_amount_inr,
                        convenience_fee_inr=booking.convenience_fee_inr,
                        total_amount_inr=booking.total_amount_inr,
                        currency="INR",
                        status="razorpay_failed",
                        failure_reason=str(payment_entity.get("error_description") or "Payment failed (webhook)")[:255],
                        is_test_mode=True,
                        created_at=now_utc,
                    )
                )
            proc_status = "failure_recorded"
        elif event_type in {"refund.processed", "refund.created"} and rzp_refund_id:
            ref_tx = (
                tx_db.query(PaymentTransaction)
                .filter(PaymentTransaction.gateway_refund_id == str(rzp_refund_id))
                .first()
            )
            if ref_tx:
                ref_tx.gateway_status = str(refund_entity.get("status") or "processed")
                proc_status = "refund_synced"

        tx_db.add(
            PaymentWebhookEvent(
                event_id=event_id,
                event_type=event_type,
                gateway="razorpay",
                gateway_order_id=str(rzp_order_id) if rzp_order_id else None,
                gateway_payment_id=str(rzp_payment_id) if rzp_payment_id else None,
                gateway_refund_id=str(rzp_refund_id) if rzp_refund_id else None,
                signature_verified=True,
                processing_status=proc_status,
                payload_json=sanitize_gateway_payload(payment_entity or order_entity or refund_entity),
                created_at=now_utc,
            )
        )
        tx_db.flush()
        return {"received": True, "status": proc_status, "event": event_type}

    return _run_atomic_tx(_tx)


def list_driver_payments(db: Session, user: User) -> PaymentHistoryResponse:
    rows = (
        db.query(PaymentTransaction)
        .filter(PaymentTransaction.user_id == user.id)
        .order_by(PaymentTransaction.created_at.desc(), PaymentTransaction.id.desc())
        .limit(200)
        .all()
    )
    booking_ids = {row.booking_id for row in rows}
    bookings_map: dict[int, Booking] = {}
    lots_map: dict[int, ParkingLot] = {}
    if booking_ids:
        bookings = db.query(Booking).filter(Booking.id.in_(booking_ids)).all()
        bookings_map = {b.id: b for b in bookings}
        lot_ids = {b.lot_id for b in bookings}
        if lot_ids:
            lots = db.query(ParkingLot).filter(ParkingLot.id.in_(lot_ids)).all()
            lots_map = {l.id: l for l in lots}

    items: list[PaymentHistoryItem] = []
    succeeded_charges = 0
    failed_charges = 0
    refunds_count = 0
    total_charged = 0.0
    total_refunded = 0.0

    for row in rows:
        bk = bookings_map.get(row.booking_id)
        lt = lots_map.get(bk.lot_id) if bk else None
        amt = round(float(row.total_amount_inr or 0.0), 2)
        if row.transaction_type == "refund":
            if amt > 0:
                refunds_count += 1
                total_refunded += amt
        else:
            if row.status in {"simulated_succeeded", "razorpay_succeeded"}:
                succeeded_charges += 1
                total_charged += amt
            elif row.status in {"simulated_failed", "razorpay_failed"}:
                failed_charges += 1

        items.append(
            PaymentHistoryItem(
                id=row.id,
                booking_id=row.booking_id,
                booking_reference=bk.booking_reference if bk else f"Booking #{row.booking_id}",
                lot_id=bk.lot_id if bk else 0,
                lot_name=lt.name if lt else "Parking Facility",
                payment_reference=row.payment_reference,
                transaction_type=row.transaction_type or "charge",
                parent_payment_id=row.parent_payment_id,
                gateway=row.gateway or "internal_test",
                gateway_order_id=row.gateway_order_id,
                gateway_payment_id=row.gateway_payment_id,
                gateway_refund_id=row.gateway_refund_id,
                gateway_status=row.gateway_status,
                amount_paise=row.amount_paise,
                payment_mode=row.payment_mode,
                payment_method=row.payment_method,
                parking_amount_inr=round(float(row.parking_amount_inr or 0.0), 2),
                convenience_fee_inr=round(float(row.convenience_fee_inr or 0.0), 2),
                total_amount_inr=amt,
                currency=row.currency or "INR",
                status=row.status,
                failure_reason=row.failure_reason,
                is_test_mode=bool(row.is_test_mode),
                created_at=_as_utc_aware(row.created_at) or utc_now_naive(),
            )
        )

    return PaymentHistoryResponse(
        summary=PaymentHistorySummary(
            total_transactions=len(items),
            succeeded_charges_count=succeeded_charges,
            failed_charges_count=failed_charges,
            refunds_count=refunds_count,
            total_charged_inr=round(total_charged, 2),
            total_refunded_inr=round(total_refunded, 2),
            net_paid_inr=round(max(0.0, total_charged - total_refunded), 2),
        ),
        transactions=items,
    )

