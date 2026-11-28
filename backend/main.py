from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import threading
import time
from typing import Optional

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import desc, func, inspect, text
from sqlalchemy.exc import DatabaseError
from sqlalchemy.orm import Session

from backend.admin import (
    get_admin_overview,
    list_admin_users,
    update_admin_facility_status,
    update_admin_incident_status,
    update_admin_user,
)
from backend.auth import (
    bootstrap_admin_from_env,
    clear_session_cookie,
    create_access_token,
    enforce_cookie_csrf_if_present,
    get_current_user_optional,
    hash_password,
    hash_verification_token,
    issue_email_verification_token,
    require_admin_user,
    require_authenticated_user,
    require_owner_user,
    require_verified_email,
    set_session_cookie,
    verify_password,
)
from backend.bookings import (
    cancel_booking,
    cancel_owner_booking,
    checkout_owner_booking,
    create_booking_hold,
    create_razorpay_order_for_booking,
    get_booking_availability,
    get_booking_detail,
    get_cancellation_policy_summary,
    get_cancellation_preview,
    get_owner_dashboard_booking_stats,
    get_payment_config,
    handle_razorpay_webhook,
    list_driver_bookings,
    list_driver_payments,
    list_owner_bookings,
    list_owner_incidents,
    list_owner_ledger,
    list_owner_qr_logs,
    mark_owner_no_show,
    process_booking_payment,
    record_razorpay_payment_failure,
    validate_booking_window,
    verify_and_confirm_razorpay_payment,
    verify_owner_qr_booking,
)
from backend.database import DATA_DIR, DB_ENGINE_NAME, SessionLocal, engine, get_db, Base, run_atomic_tx
from backend.discovery import run_discovery
from backend.email_service import get_email_verification_ttl_minutes, send_verification_email
from backend.geocoding import InvalidDestinationError
from backend.loyalty import (
    get_customer_loyalty_profile,
    get_loyalty_policy_summary,
    get_owner_retention_analytics,
    sync_user_tier_if_qualified,
)
from backend.ml import (
    EVALUATION_NOTICE,
    build_24h_forecast_curve,
    ensure_models_loaded,
    inspect_historical_dataset,
    predict_for_lot,
)
from backend.models import (
    EmailVerificationToken,
    HistoricalOccupancy,
    OccupancyRecord,
    ParkingFloor,
    ParkingLot,
    ParkingZone,
    Search,
    User,
)
from backend.pipeline import run_data_pipeline
from backend.schemas import (
    AdminFacilityStatusRequest,
    AdminIncidentUpdateRequest,
    AdminOverviewResponse,
    AdminUserRow,
    AdminUserUpdateRequest,
    AuthResponse,
    BookingAvailabilityResponse,
    BookingCancelRequest,
    BookingHoldRequest,
    BookingPayRequest,
    BookingRecordResponse,
    CancellationPolicySummary,
    CancellationPreviewResponse,
    CustomerLoyaltyProfileResponse,
    DashboardMetricsResponse,
    DiscoverResponse,
    DriverBookingsListResponse,
    FacilityEntrancesUpdateRequest,
    LoginRequest,
    LotSpacesMapResponse,
    LotZonesExplorerResponse,
    LoyaltyPolicySummary,
    OwnerBookingCancelRequest,
    OwnerBookingStats,
    OwnerBookingsListResponse,
    OwnerDashboardResponse,
    OwnerDashboardSummary,
    OwnerFacilityCreate,
    OwnerFacilityResponse,
    OwnerFacilityStatusUpdate,
    OwnerFacilityUpdate,
    OwnerIncidentsResponse,
    OwnerLedgerResponse,
    OwnerQrLogsResponse,
    OwnerQrVerifyRequest,
    OwnerQrVerifyResponse,
    OwnerRetentionResponse,
    ParkingFloorCreate,
    ParkingFloorUpdate,
    ParkingLotResponse,
    ParkingSpaceBulkCreateRequest,
    ParkingSpaceCreateRequest,
    ParkingSpaceStatusUpdateRequest,
    ParkingSpaceUpdateRequest,
    ParkingZoneCreate,
    ParkingZoneUpdate,
    PaymentConfigResponse,
    PaymentHistoryResponse,
    PipelineRunResponse,
    PipelineStatusResponse,
    PredictResponse,
    RazorpayFailRequest,
    RazorpayOrderCreateRequest,
    RazorpayOrderCreateResponse,
    RazorpayVerifyRequest,
    RegisterRequest,
    ResendVerificationRequest,
    ResendVerificationResponse,
    SearchCreate,
    SearchResponse,
    SessionResponse,
    UserPublic,
    VerifyEmailRequest,
    VerifyEmailResponse,
    ZoneAvailabilityToggleRequest,
    ZoneTelemetryIngestRequest,
)
from backend.seed import seed_greater_noida_data
from backend.security import (
    access_logger,
    classify_rate_limit_bucket,
    get_client_ip,
    get_rate_limit_window_seconds,
    is_rate_limit_disabled,
    is_sensitive_no_store_path,
    rate_limiter,
    resolve_request_id,
    validate_runtime_security_config,
)
from backend.zones import (
    check_lot_capacity_reduction_allowed,
    create_owner_floor,
    create_owner_zone,
    delete_owner_floor,
    delete_owner_zone,
    evaluate_facility_zones,
    get_owner_facility_structure,
    ingest_zone_telemetry,
    parse_lot_entrances,
    serialize_explorer_response,
    toggle_owner_zone_availability,
    update_owner_facility_entrances,
    update_owner_floor,
    update_owner_zone,
)
from backend.spaces import (
    bulk_create_owner_spaces,
    create_owner_space,
    delete_owner_space,
    get_public_lot_spaces_map,
    list_owner_lot_spaces,
    update_owner_space,
    update_owner_space_status,
)


def _ensure_schema_upgrades() -> None:
    inspector = inspect(engine)
    if "parking_lots" not in inspector.get_table_names():
        return
    existing_cols = {col["name"] for col in inspector.get_columns("parking_lots")}
    bool_default = "1" if DB_ENGINE_NAME == "sqlite" else "TRUE"
    statements: list[str] = []
    if "owner_id" not in existing_cols:
        statements.append(
            "ALTER TABLE parking_lots ADD COLUMN owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL"
        )
    if "bookable_capacity" not in existing_cols:
        statements.append(
            "ALTER TABLE parking_lots ADD COLUMN bookable_capacity INTEGER NOT NULL DEFAULT 0"
        )
    if "is_active" not in existing_cols:
        statements.append(
            f"ALTER TABLE parking_lots ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT {bool_default}"
        )
    if "entrances_json" not in existing_cols:
        statements.append("ALTER TABLE parking_lots ADD COLUMN entrances_json TEXT")
    if statements:
        with engine.begin() as conn:
            for stmt in statements:
                conn.execute(text(stmt))
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_parking_lots_owner_id ON parking_lots(owner_id)"))
    # Ensure unowned seeded Greater Noida lots have sensible bookable inventory while preserving owner-configured lots
    with engine.begin() as conn:
        conn.execute(
            text(
                "UPDATE parking_lots "
                "SET bookable_capacity = MAX(10, CAST(ROUND(capacity * 0.35) AS INTEGER)) "
                "WHERE owner_id IS NULL AND bookable_capacity = 0"
            )
            if DB_ENGINE_NAME == "sqlite"
            else text(
                "UPDATE parking_lots "
                "SET bookable_capacity = GREATEST(10, CAST(ROUND(capacity * 0.35) AS INTEGER)) "
                "WHERE owner_id IS NULL AND bookable_capacity = 0"
            )
        )

    table_names = set(inspector.get_table_names())
    ts_type = "DATETIME" if DB_ENGINE_NAME == "sqlite" else "TIMESTAMP"

    false_default = "0" if DB_ENGINE_NAME == "sqlite" else "FALSE"
    if "users" in table_names:
        user_cols = {col["name"] for col in inspector.get_columns("users")}
        had_email_verified = "email_verified" in user_cols
        user_stmts: list[str] = []
        if "is_active" not in user_cols:
            user_stmts.append(f"ALTER TABLE users ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT {bool_default}")
        if not had_email_verified:
            user_stmts.append(f"ALTER TABLE users ADD COLUMN email_verified BOOLEAN NOT NULL DEFAULT {false_default}")
        if "email_verified_at" not in user_cols:
            user_stmts.append(f"ALTER TABLE users ADD COLUMN email_verified_at {ts_type}")
        if "membership_tier" not in user_cols:
            user_stmts.append("ALTER TABLE users ADD COLUMN membership_tier VARCHAR(24) NOT NULL DEFAULT 'bronze'")
        if "reward_points_balance" not in user_cols:
            user_stmts.append("ALTER TABLE users ADD COLUMN reward_points_balance INTEGER NOT NULL DEFAULT 0")
        if "lifetime_points_earned" not in user_cols:
            user_stmts.append("ALTER TABLE users ADD COLUMN lifetime_points_earned INTEGER NOT NULL DEFAULT 0")
        if "lifetime_points_redeemed" not in user_cols:
            user_stmts.append("ALTER TABLE users ADD COLUMN lifetime_points_redeemed INTEGER NOT NULL DEFAULT 0")
        if "membership_upgraded_at" not in user_cols:
            user_stmts.append(f"ALTER TABLE users ADD COLUMN membership_upgraded_at {ts_type}")
        with engine.begin() as conn:
            for stmt in user_stmts:
                conn.execute(text(stmt))
            if not had_email_verified:
                conn.execute(
                    text(
                        f"UPDATE users SET email_verified = {bool_default}, "
                        "email_verified_at = COALESCE(email_verified_at, created_at)"
                    )
                )
            conn.execute(
                text("UPDATE users SET membership_tier = 'bronze' WHERE membership_tier IS NULL OR TRIM(membership_tier) = ''")
            )

    if "email_verification_tokens" in table_names:
        with engine.begin() as conn:
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_email_verification_tokens_user_id "
                    "ON email_verification_tokens(user_id)"
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_email_verification_tokens_expires_at "
                    "ON email_verification_tokens(expires_at)"
                )
            )

    if "bookings" in table_names:
        booking_cols = {col["name"] for col in inspector.get_columns("bookings")}
        booking_stmts: list[str] = []
        if "cancelled_by" not in booking_cols:
            booking_stmts.append("ALTER TABLE bookings ADD COLUMN cancelled_by VARCHAR(20)")
        if "cancellation_type" not in booking_cols:
            booking_stmts.append("ALTER TABLE bookings ADD COLUMN cancellation_type VARCHAR(40)")
        if "cancellation_fee_inr" not in booking_cols:
            booking_stmts.append("ALTER TABLE bookings ADD COLUMN cancellation_fee_inr FLOAT NOT NULL DEFAULT 0.0")
        if "refund_amount_inr" not in booking_cols:
            booking_stmts.append("ALTER TABLE bookings ADD COLUMN refund_amount_inr FLOAT NOT NULL DEFAULT 0.0")
        if "refund_reference" not in booking_cols:
            booking_stmts.append("ALTER TABLE bookings ADD COLUMN refund_reference VARCHAR(48)")
        if "no_show_marked_at" not in booking_cols:
            booking_stmts.append(f"ALTER TABLE bookings ADD COLUMN no_show_marked_at {ts_type}")
        if "base_parking_amount_inr" not in booking_cols:
            booking_stmts.append("ALTER TABLE bookings ADD COLUMN base_parking_amount_inr FLOAT NOT NULL DEFAULT 0.0")
        if "membership_tier_snapshot" not in booking_cols:
            booking_stmts.append("ALTER TABLE bookings ADD COLUMN membership_tier_snapshot VARCHAR(24) NOT NULL DEFAULT 'bronze'")
        if "membership_discount_pct" not in booking_cols:
            booking_stmts.append("ALTER TABLE bookings ADD COLUMN membership_discount_pct FLOAT NOT NULL DEFAULT 0.0")
        if "membership_discount_inr" not in booking_cols:
            booking_stmts.append("ALTER TABLE bookings ADD COLUMN membership_discount_inr FLOAT NOT NULL DEFAULT 0.0")
        if "points_redeemed" not in booking_cols:
            booking_stmts.append("ALTER TABLE bookings ADD COLUMN points_redeemed INTEGER NOT NULL DEFAULT 0")
        if "points_discount_inr" not in booking_cols:
            booking_stmts.append("ALTER TABLE bookings ADD COLUMN points_discount_inr FLOAT NOT NULL DEFAULT 0.0")
        if "points_earned" not in booking_cols:
            booking_stmts.append("ALTER TABLE bookings ADD COLUMN points_earned INTEGER NOT NULL DEFAULT 0")
        if "floor_id" not in booking_cols:
            booking_stmts.append(
                "ALTER TABLE bookings ADD COLUMN floor_id INTEGER REFERENCES parking_floors(id) ON DELETE SET NULL"
            )
        if "zone_id" not in booking_cols:
            booking_stmts.append(
                "ALTER TABLE bookings ADD COLUMN zone_id INTEGER REFERENCES parking_zones(id) ON DELETE SET NULL"
            )
        if "floor_name_snapshot" not in booking_cols:
            booking_stmts.append("ALTER TABLE bookings ADD COLUMN floor_name_snapshot VARCHAR(120)")
        if "zone_name_snapshot" not in booking_cols:
            booking_stmts.append("ALTER TABLE bookings ADD COLUMN zone_name_snapshot VARCHAR(120)")
        if "allocation_mode" not in booking_cols:
            booking_stmts.append(
                "ALTER TABLE bookings ADD COLUMN allocation_mode VARCHAR(32) NOT NULL DEFAULT 'facility_general'"
            )
        if "space_id" not in booking_cols:
            booking_stmts.append(
                "ALTER TABLE bookings ADD COLUMN space_id INTEGER REFERENCES parking_spaces(id) ON DELETE SET NULL"
            )
        if "space_code_snapshot" not in booking_cols:
            booking_stmts.append("ALTER TABLE bookings ADD COLUMN space_code_snapshot VARCHAR(32)")
        with engine.begin() as conn:
            for stmt in booking_stmts:
                conn.execute(text(stmt))
            conn.execute(
                text(
                    "UPDATE bookings SET base_parking_amount_inr = parking_amount_inr "
                    "WHERE base_parking_amount_inr = 0.0 AND parking_amount_inr > 0.0"
                )
            )
            conn.execute(
                text(
                    "UPDATE bookings SET allocation_mode = 'facility_general' "
                    "WHERE allocation_mode IS NULL OR TRIM(allocation_mode) = ''"
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_bookings_zone_status_window "
                    "ON bookings(zone_id, status, start_time, end_time)"
                )
            )
            conn.execute(
                text(
                    "CREATE INDEX IF NOT EXISTS ix_bookings_space_status_window "
                    "ON bookings(space_id, status, start_time, end_time)"
                )
            )

    if "payment_transactions" in table_names:
        pay_cols = {col["name"] for col in inspector.get_columns("payment_transactions")}
        pay_stmts: list[str] = []
        if "transaction_type" not in pay_cols:
            pay_stmts.append("ALTER TABLE payment_transactions ADD COLUMN transaction_type VARCHAR(20) NOT NULL DEFAULT 'charge'")
        if "parent_payment_id" not in pay_cols:
            pay_stmts.append(
                "ALTER TABLE payment_transactions ADD COLUMN parent_payment_id INTEGER REFERENCES payment_transactions(id) ON DELETE SET NULL"
            )
        if "gateway" not in pay_cols:
            pay_stmts.append("ALTER TABLE payment_transactions ADD COLUMN gateway VARCHAR(32) NOT NULL DEFAULT 'internal_test'")
        if "gateway_order_id" not in pay_cols:
            pay_stmts.append("ALTER TABLE payment_transactions ADD COLUMN gateway_order_id VARCHAR(100)")
        if "gateway_payment_id" not in pay_cols:
            pay_stmts.append("ALTER TABLE payment_transactions ADD COLUMN gateway_payment_id VARCHAR(100)")
        if "gateway_refund_id" not in pay_cols:
            pay_stmts.append("ALTER TABLE payment_transactions ADD COLUMN gateway_refund_id VARCHAR(100)")
        if "gateway_signature" not in pay_cols:
            pay_stmts.append("ALTER TABLE payment_transactions ADD COLUMN gateway_signature VARCHAR(255)")
        if "gateway_status" not in pay_cols:
            pay_stmts.append("ALTER TABLE payment_transactions ADD COLUMN gateway_status VARCHAR(40)")
        if "amount_paise" not in pay_cols:
            pay_stmts.append("ALTER TABLE payment_transactions ADD COLUMN amount_paise INTEGER")
        if "gateway_payload_json" not in pay_cols:
            pay_stmts.append("ALTER TABLE payment_transactions ADD COLUMN gateway_payload_json TEXT")
        with engine.begin() as conn:
            for stmt in pay_stmts:
                conn.execute(text(stmt))
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_payment_tx_gateway_order_id ON payment_transactions(gateway_order_id)"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_payment_tx_gateway_payment_id ON payment_transactions(gateway_payment_id)"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_payment_tx_gateway_refund_id ON payment_transactions(gateway_refund_id)"))


def _warm_ml_models_background() -> None:
    db = SessionLocal()
    try:
        ensure_models_loaded(db)
    except Exception:
        pass
    finally:
        db.close()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    try:
        Base.metadata.create_all(bind=engine)
        _ensure_schema_upgrades()
        if DB_ENGINE_NAME == "sqlite":
            with engine.begin() as conn:
                conn.execute(text("PRAGMA wal_checkpoint(TRUNCATE)"))
                conn.execute(text("PRAGMA journal_mode=DELETE"))
        db = SessionLocal()
        try:
            seed_greater_noida_data(db, force=False)
            bootstrap_admin_from_env(db)
        finally:
            db.close()
    except DatabaseError:
        if DB_ENGINE_NAME == "sqlite":
            engine.dispose()
            for p in DATA_DIR.glob("parkpulse.db*"):
                p.unlink(missing_ok=True)
            Base.metadata.create_all(bind=engine)
            _ensure_schema_upgrades()
            db = SessionLocal()
            try:
                seed_greater_noida_data(db, force=True)
                bootstrap_admin_from_env(db)
            finally:
                db.close()
        else:
            raise
    validate_runtime_security_config()
    threading.Thread(target=_warm_ml_models_background, daemon=True).start()
    yield


app = FastAPI(
    title="ParkPulse API",
    description="AI-powered parking availability prediction and recommendation backend",
    version="0.3.0",
    lifespan=lifespan,
)

_allowed_origins = [
    origin.strip()
    for origin in [
        os.environ.get("APP_URL", ""),
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ]
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Requested-With"],
)


@app.middleware("http")
async def security_and_rate_limit_middleware(request: Request, call_next):
    started = time.perf_counter()
    req_id = resolve_request_id(request)
    path = request.url.path
    client_ip = get_client_ip(request)

    rl_headers: dict[str, str] = {}
    bucket_info = classify_rate_limit_bucket(path, request.method.upper())
    if bucket_info and not is_rate_limit_disabled():
        bucket, limit = bucket_info
        window_sec = get_rate_limit_window_seconds()
        allowed, lim, rem, retry_after = rate_limiter.check(bucket, client_ip, limit, window_sec)
        rl_headers = {
            "X-RateLimit-Limit": str(lim),
            "X-RateLimit-Remaining": str(rem),
        }
        if not allowed:
            duration_ms = round((time.perf_counter() - started) * 1000.0, 2)
            access_logger.warning(
                "rate_limited method=%s path=%s status=429 duration_ms=%s ip=%s req_id=%s",
                request.method,
                path,
                duration_ms,
                client_ip,
                req_id,
            )
            return JSONResponse(
                status_code=429,
                content={
                    "detail": "Too many requests. Please wait before retrying.",
                    "retry_after_seconds": retry_after,
                },
                headers={
                    "Retry-After": str(retry_after),
                    "X-Request-Id": req_id,
                    "X-Content-Type-Options": "nosniff",
                    "Referrer-Policy": "strict-origin-when-cross-origin",
                    **rl_headers,
                },
            )

    response = await call_next(request)
    duration_ms = round((time.perf_counter() - started) * 1000.0, 2)
    response.headers["X-Request-Id"] = req_id
    response.headers["X-Process-Time-Ms"] = str(duration_ms)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(self), microphone=(), geolocation=(self)"
    response.headers["X-XSS-Protection"] = "0"
    for k, v in rl_headers.items():
        response.headers[k] = v
    if is_sensitive_no_store_path(path):
        response.headers["Cache-Control"] = "no-store"

    if path.startswith("/api/") and path != "/api/health":
        access_logger.info(
            "method=%s path=%s status=%s duration_ms=%s ip=%s req_id=%s",
            request.method,
            path,
            response.status_code,
            duration_ms,
            client_ip,
            req_id,
        )
    return response


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(_request: Request, exc: RequestValidationError):
    errors = []
    for err in exc.errors():
        loc = [str(part) for part in err.get("loc", []) if part != "body"]
        field_name = ".".join(loc) if loc else "request"
        errors.append({"field": field_name, "message": err.get("msg", "Invalid input")})
    return JSONResponse(
        status_code=422,
        content={
            "detail": "Please fix the highlighted search inputs.",
            "errors": errors,
        },
    )


@app.exception_handler(InvalidDestinationError)
async def invalid_destination_handler(_request: Request, exc: InvalidDestinationError):
    msg = str(exc)
    return JSONResponse(
        status_code=422,
        content={
            "detail": msg,
            "errors": [{"field": "destination", "message": msg}],
        },
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    access_logger.error(
        "unhandled_error method=%s path=%s error_type=%s",
        request.method,
        request.url.path,
        type(exc).__name__,
    )
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal server error."},
    )


@app.get("/api/health")
def health_check(response: Response, db: Session = Depends(get_db)):
    try:
        db.execute(text("SELECT 1"))
        lots_count = db.query(func.count(ParkingLot.id)).scalar() or 0
        hist_count = db.query(func.count(HistoricalOccupancy.id)).scalar() or 0
        inspector = inspect(engine)
        return {
            "status": "ok",
            "database_engine": DB_ENGINE_NAME,
            "tables": sorted(inspector.get_table_names()),
            "parking_lots_count": int(lots_count),
            "historical_occupancy_count": int(hist_count),
            "auth_secret_configured": bool((os.environ.get("PARK_AUTH_SECRET") or "").strip()),
            "razorpay_configured": bool(
                (os.environ.get("RAZORPAY_KEY_ID") or "").strip()
                and (os.environ.get("RAZORPAY_KEY_SECRET") or "").strip()
            ),
        }
    except Exception:
        response.status_code = 503
        return {"status": "degraded", "database_engine": DB_ENGINE_NAME}


@app.get("/api/lots", response_model=list[ParkingLotResponse])
def list_parking_lots(
    area: Optional[str] = Query(None),
    vehicle_type: Optional[str] = Query(None),
    lot_type: Optional[str] = Query(None),
    db: Session = Depends(get_db),
):
    query = db.query(ParkingLot).filter(ParkingLot.is_active.is_(True))
    if area:
        query = query.filter(ParkingLot.area.ilike(f"%{area.strip()}%"))
    if lot_type:
        query = query.filter(ParkingLot.lot_type == lot_type.strip().lower())
    if vehicle_type and vehicle_type.lower() in {"car", "bike"}:
        vt = vehicle_type.lower()
        query = query.filter(ParkingLot.supported_vehicles.in_([vt, "both"]))

    lots = query.order_by(ParkingLot.id.asc()).all()

    # Fetch latest historical simulated reading per lot cleanly
    subq = (
        db.query(
            HistoricalOccupancy.lot_id,
            func.max(HistoricalOccupancy.timestamp).label("max_ts"),
        )
        .group_by(HistoricalOccupancy.lot_id)
        .subquery()
    )
    latest_rows = (
        db.query(HistoricalOccupancy)
        .join(
            subq,
            (HistoricalOccupancy.lot_id == subq.c.lot_id)
            & (HistoricalOccupancy.timestamp == subq.c.max_ts),
        )
        .all()
    )
    latest_by_lot = {row.lot_id: row for row in latest_rows}

    result = []
    for lot in lots:
        latest = latest_by_lot.get(lot.id)
        if latest:
            free_slots = max(0, lot.capacity - latest.occupied_slots)
            source_label = "Baseline"
            data_label = "Simulated data" if latest.source_type == "simulated" else latest.source_type.title()
            occ_slots = latest.occupied_slots
            occ_rate = latest.occupancy_rate
            latest_ts = latest.timestamp
        else:
            free_slots = None
            source_label = "Unknown"
            data_label = "No occupancy data"
            occ_slots = None
            occ_rate = None
            latest_ts = None

        result.append(
            ParkingLotResponse(
                id=lot.id,
                name=lot.name,
                address=lot.address,
                area=lot.area,
                lot_type=lot.lot_type,
                latitude=lot.latitude,
                longitude=lot.longitude,
                capacity=lot.capacity,
                price_per_hour=lot.price_per_hour,
                supported_vehicles=lot.supported_vehicles,
                opening_time=lot.opening_time,
                closing_time=lot.closing_time,
                is_24_hours=lot.is_24_hours,
                latest_occupied_slots=occ_slots,
                latest_free_slots=free_slots,
                latest_occupancy_rate=occ_rate,
                availability_source=source_label,
                data_label=data_label,
                latest_timestamp=latest_ts,
            )
        )
    return result


@app.get("/api/discover", response_model=DiscoverResponse)
def discover_parking_lots(
    search_id: Optional[int] = Query(None, ge=1),
    destination: Optional[str] = Query(None),
    destination_lat: Optional[float] = Query(None, ge=-90.0, le=90.0),
    destination_lng: Optional[float] = Query(None, ge=-180.0, le=180.0),
    arrival_date: Optional[str] = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    arrival_time: Optional[str] = Query(None, pattern=r"^\d{2}:\d{2}$"),
    vehicle_type: Optional[str] = Query(None),
    max_walking_distance_m: Optional[int] = Query(None, ge=100, le=5000),
    duration_minutes: Optional[int] = Query(None, ge=15, le=1440),
    preference: Optional[str] = Query(None),
    availability_filter: str = Query("all"),
    sort_by: str = Query("preference"),
    current_user: Optional[User] = Depends(get_current_user_optional),
    db: Session = Depends(get_db),
):
    return run_discovery(
        db,
        search_id=search_id,
        destination=destination,
        destination_lat=destination_lat,
        destination_lng=destination_lng,
        arrival_date=arrival_date,
        arrival_time=arrival_time,
        vehicle_type=vehicle_type,
        max_walking_distance_m=max_walking_distance_m,
        duration_minutes=duration_minutes,
        preference=preference,
        availability_filter=availability_filter,
        sort_by=sort_by,
        user=current_user,
    )


@app.get("/api/lots/{lot_id}")
def get_parking_lot(lot_id: int, db: Session = Depends(get_db)):
    lot = db.query(ParkingLot).filter(ParkingLot.id == lot_id).first()
    if not lot:
        raise HTTPException(status_code=404, detail="Parking lot not found.")

    recent_history = (
        db.query(HistoricalOccupancy)
        .filter(HistoricalOccupancy.lot_id == lot_id)
        .order_by(desc(HistoricalOccupancy.timestamp))
        .limit(96)  # last 24 hours at 15-min intervals
        .all()
    )
    recent_history = list(reversed(recent_history))

    floors_count = (
        db.query(func.count(ParkingFloor.id))
        .filter(ParkingFloor.lot_id == lot_id)
        .scalar()
        or 0
    )
    zones_count = (
        db.query(func.count(ParkingZone.id))
        .filter(ParkingZone.lot_id == lot_id)
        .scalar()
        or 0
    )

    return {
        "lot": {
            "id": lot.id,
            "name": lot.name,
            "address": lot.address,
            "area": lot.area,
            "lot_type": lot.lot_type,
            "latitude": lot.latitude,
            "longitude": lot.longitude,
            "capacity": lot.capacity,
            "bookable_capacity": int(lot.bookable_capacity or 0),
            "price_per_hour": lot.price_per_hour,
            "supported_vehicles": lot.supported_vehicles,
            "opening_time": lot.opening_time,
            "closing_time": lot.closing_time,
            "is_24_hours": lot.is_24_hours,
            "floors_count": int(floors_count),
            "zones_count": int(zones_count),
            "entrances": [e.model_dump() for e in parse_lot_entrances(lot)],
        },
        "availability_source": "Baseline" if recent_history else "Unknown",
        "data_label": "Simulated data",
        "recent_24h": [
            {
                "timestamp": h.timestamp.isoformat(),
                "occupied_slots": h.occupied_slots,
                "free_slots": max(0, lot.capacity - h.occupied_slots),
                "occupancy_rate": h.occupancy_rate,
                "source_type": h.source_type,
            }
            for h in recent_history
        ],
    }


def _parse_target_datetime(arrival_time: Optional[str]) -> datetime:
    if not arrival_time:
        return (datetime.now() + timedelta(minutes=30)).replace(second=0, microsecond=0)
    cleaned = arrival_time.strip().replace("Z", "")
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
            detail="Invalid arrival_time format. Use ISO format such as 2026-11-28T18:00:00.",
        ) from exc


@app.get("/api/predict", response_model=PredictResponse)
def predict_parking_availability(
    lot_id: int = Query(..., ge=1),
    arrival_time: Optional[str] = Query(None),
    db: Session = Depends(get_db),
):
    lot = db.query(ParkingLot).filter(ParkingLot.id == lot_id).first()
    if not lot:
        raise HTTPException(status_code=404, detail=f"Parking lot #{lot_id} was not found.")
    target_dt = _parse_target_datetime(arrival_time)
    if target_dt < datetime.now() - timedelta(days=7):
        raise HTTPException(status_code=422, detail="arrival_time cannot be more than 7 days in the past.")
    if target_dt > datetime.now() + timedelta(days=30):
        raise HTTPException(status_code=422, detail="arrival_time cannot be more than 30 days ahead.")
    return predict_for_lot(db, lot, target_dt, persist=True)


@app.get("/api/dashboard/metrics", response_model=DashboardMetricsResponse)
def get_prediction_dashboard_metrics(
    lot_id: int = Query(1, ge=1),
    arrival_time: Optional[str] = Query(None),
    db: Session = Depends(get_db),
):
    lots = db.query(ParkingLot).order_by(ParkingLot.id.asc()).all()
    if not lots:
        raise HTTPException(status_code=404, detail="No parking lots available.")
    lot = next((item for item in lots if item.id == lot_id), None)
    if not lot:
        raise HTTPException(status_code=404, detail=f"Parking lot #{lot_id} was not found.")

    target_dt = _parse_target_datetime(arrival_time)
    artifacts = ensure_models_loaded(db)
    dataset_quality = inspect_historical_dataset(db)
    selected_prediction = predict_for_lot(db, lot, target_dt, persist=False, artifacts=artifacts)
    forecast_24h = build_24h_forecast_curve(db, lot, target_dt, artifacts=artifacts)

    return {
        "evaluation_notice": EVALUATION_NOTICE,
        "lot": {
            "id": lot.id,
            "name": lot.name,
            "area": lot.area,
            "lot_type": lot.lot_type,
            "capacity": lot.capacity,
        },
        "all_lots": [
            {
                "id": item.id,
                "name": item.name,
                "area": item.area,
                "lot_type": item.lot_type,
                "capacity": item.capacity,
            }
            for item in lots
        ],
        "dataset_quality": dataset_quality,
        "model_metrics": artifacts.metrics,
        "selected_prediction": selected_prediction,
        "forecast_24h": forecast_24h,
        "actual_vs_predicted": artifacts.lot_test_series.get(lot.id, []),
        "daily_pattern": artifacts.lot_daily_pattern.get(lot.id, []),
    }


@app.post("/api/searches", response_model=SearchResponse, status_code=201)
def create_search(payload: SearchCreate, db: Session = Depends(get_db)):
    try:
        arrival_dt = payload.parsed_arrival_datetime()
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail=str(exc),
        ) from exc

    search_row = Search(
        user_id=None,
        destination=payload.destination,
        destination_lat=payload.destination_lat,
        destination_lng=payload.destination_lng,
        arrival_time=arrival_dt,
        vehicle_type=payload.vehicle_type,
        duration_minutes=payload.duration_minutes,
        max_walking_distance_m=payload.max_walking_distance_m,
        preference=payload.preference,
    )
    db.add(search_row)
    db.commit()
    db.refresh(search_row)
    return search_row


@app.get("/api/searches", response_model=list[SearchResponse])
def list_recent_searches(limit: int = Query(10, ge=1, le=50), db: Session = Depends(get_db)):
    return db.query(Search).order_by(desc(Search.created_at)).limit(limit).all()


@app.post("/api/pipeline/run", response_model=PipelineRunResponse)
def trigger_data_pipeline(
    reprocess_all: bool = Query(False),
    db: Session = Depends(get_db),
):
    result = run_data_pipeline(db, reprocess_all=reprocess_all)
    return PipelineRunResponse(**result)


@app.get("/api/pipeline/status", response_model=PipelineStatusResponse)
def get_pipeline_status(db: Session = Depends(get_db)):
    inspector = inspect(engine)
    total_lots = db.query(func.count(ParkingLot.id)).scalar() or 0
    total_raw = db.query(func.count(OccupancyRecord.id)).scalar() or 0
    unprocessed = (
        db.query(func.count(OccupancyRecord.id))
        .filter(OccupancyRecord.is_processed.is_(False))
        .scalar()
        or 0
    )
    total_hist = db.query(func.count(HistoricalOccupancy.id)).scalar() or 0
    sim_count = (
        db.query(func.count(HistoricalOccupancy.id))
        .filter(HistoricalOccupancy.source_type == "simulated")
        .scalar()
        or 0
    )
    live_count = (
        db.query(func.count(HistoricalOccupancy.id))
        .filter(HistoricalOccupancy.source_type == "live")
        .scalar()
        or 0
    )
    min_ts, max_ts = db.query(
        func.min(HistoricalOccupancy.timestamp),
        func.max(HistoricalOccupancy.timestamp),
    ).first()

    return PipelineStatusResponse(
        database_engine=DB_ENGINE_NAME,
        total_lots=int(total_lots),
        total_raw_occupancy_records=int(total_raw),
        unprocessed_occupancy_records=int(unprocessed),
        total_historical_records=int(total_hist),
        simulated_records=int(sim_count),
        live_records=int(live_count),
        earliest_timestamp=min_ts,
        latest_timestamp=max_ts,
        tables=sorted(inspector.get_table_names()),
    )


@app.post("/api/seed")
def seed_endpoint(
    force: bool = Query(False),
    _admin: User = Depends(require_admin_user),
    db: Session = Depends(get_db),
):
    return seed_greater_noida_data(db, force=force)


# --- Phase 3: Authentication & Owner Facility Management ---


def _resolve_app_base_url(request: Request) -> Optional[str]:
    configured = (os.environ.get("APP_URL") or "").strip().rstrip("/")
    if configured:
        return configured
    host = (
        (request.headers.get("x-forwarded-host") or request.headers.get("host") or "")
        .split(",")[0]
        .strip()
    )
    if not host or any(ch in host for ch in ("/", "\\", "@", " ", "\r", "\n")):
        return None
    proto = (
        (request.headers.get("x-forwarded-proto") or request.url.scheme or "http")
        .split(",")[0]
        .strip()
        .lower()
    )
    if proto not in {"http", "https"}:
        proto = "http"
    return f"{proto}://{host}"


def _consume_email_verification_token(db: Session, raw_token: str) -> VerifyEmailResponse:
    cleaned = (raw_token or "").strip()
    if len(cleaned) < 16:
        raise HTTPException(status_code=400, detail="Invalid email verification token.")

    token_hash = hash_verification_token(cleaned)
    token_row = (
        db.query(EmailVerificationToken)
        .filter(EmailVerificationToken.token_hash == token_hash)
        .first()
    )
    if not token_row:
        raise HTTPException(status_code=400, detail="Invalid or unrecognized email verification link.")
    if token_row.used_at is not None:
        raise HTTPException(status_code=409, detail="This verification link has already been used.")

    user = db.query(User).filter(User.id == token_row.user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="Associated user account was not found.")

    now_naive = datetime.now(timezone.utc).replace(tzinfo=None)
    if getattr(user, "email_verified", False):
        token_row.used_at = now_naive
        db.commit()
        raise HTTPException(status_code=409, detail="Your email address is already verified.")

    if token_row.expires_at <= now_naive:
        raise HTTPException(
            status_code=400,
            detail="This verification link has expired. Please request a new verification email.",
        )

    user.email_verified = True
    user.email_verified_at = now_naive
    db.query(EmailVerificationToken).filter(
        EmailVerificationToken.user_id == user.id,
        EmailVerificationToken.used_at.is_(None),
    ).update({"used_at": now_naive}, synchronize_session=False)
    db.commit()
    db.refresh(user)
    return VerifyEmailResponse(
        verified=True,
        message="Email address verified successfully.",
        user=UserPublic.model_validate(user),
    )


@app.post("/api/auth/register", response_model=AuthResponse, status_code=201)
def register_user(
    payload: RegisterRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    existing = db.query(User).filter(func.lower(User.email) == payload.email).first()
    if existing:
        raise HTTPException(
            status_code=409,
            detail="An account with this email already exists.",
        )

    user = User(
        name=payload.name,
        email=payload.email,
        password_hash=hash_password(payload.password),
        role=payload.role,
        email_verified=False,
        email_verified_at=None,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    ttl_minutes = get_email_verification_ttl_minutes()
    raw_verify_token, _token_row = issue_email_verification_token(
        db,
        user=user,
        ttl_minutes=ttl_minutes,
    )
    delivery = send_verification_email(
        to_email=user.email,
        user_name=user.name,
        role=user.role,
        raw_token=raw_verify_token,
        ttl_minutes=ttl_minutes,
        app_base_url=_resolve_app_base_url(request),
    )

    token = create_access_token(user)
    set_session_cookie(response, request, token)
    sent = bool(delivery.get("sent"))
    return AuthResponse(
        access_token=token,
        user=UserPublic.model_validate(user),
        verification_email_sent=sent,
        verification_delivery_error=delivery.get("error"),
        message=(
            "Account created. Please check your inbox and verify your email address before reserving parking or listing facilities."
            if sent
            else "Account created, but verification email delivery could not be completed automatically."
        ),
    )


@app.post("/api/auth/verify-email", response_model=VerifyEmailResponse)
def verify_email_post(
    payload: VerifyEmailRequest,
    db: Session = Depends(get_db),
):
    return _consume_email_verification_token(db, payload.token)


@app.get("/api/auth/verify-email", response_model=VerifyEmailResponse)
def verify_email_get(
    token: str = Query(..., min_length=16, max_length=256),
    db: Session = Depends(get_db),
):
    return _consume_email_verification_token(db, token)


@app.post("/api/auth/resend-verification", response_model=ResendVerificationResponse)
def resend_verification_email(
    request: Request,
    payload: Optional[ResendVerificationRequest] = None,
    current_user: Optional[User] = Depends(get_current_user_optional),
    db: Session = Depends(get_db),
):
    target_user: Optional[User] = None
    if current_user:
        if getattr(current_user, "email_verified", False):
            raise HTTPException(status_code=409, detail="Your email address is already verified.")
        target_user = current_user
    else:
        email = (payload.email if payload and payload.email else "").strip().lower()
        if not email or "@" not in email or "." not in email.split("@", 1)[1]:
            raise HTTPException(
                status_code=422,
                detail="Provide a valid email address or sign in to resend verification.",
            )
        candidate = db.query(User).filter(func.lower(User.email) == email).first()
        if not candidate or getattr(candidate, "email_verified", False):
            return ResendVerificationResponse(
                sent=False,
                provider="none",
                message="If an unverified account matches that email, a verification link will be sent.",
                error=None,
            )
        target_user = candidate

    ttl_minutes = get_email_verification_ttl_minutes()
    raw_verify_token, _token_row = issue_email_verification_token(
        db,
        user=target_user,
        ttl_minutes=ttl_minutes,
    )
    delivery = send_verification_email(
        to_email=target_user.email,
        user_name=target_user.name,
        role=target_user.role,
        raw_token=raw_verify_token,
        ttl_minutes=ttl_minutes,
        app_base_url=_resolve_app_base_url(request),
    )
    sent = bool(delivery.get("sent"))
    return ResendVerificationResponse(
        sent=sent,
        provider=str(delivery.get("provider") or "unknown"),
        message=(
            "Verification email sent. Please check your inbox."
            if sent
            else "Unable to send verification email."
        ),
        error=delivery.get("error"),
    )


@app.post("/api/auth/login", response_model=AuthResponse)
def login_user(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(func.lower(User.email) == payload.email).first()
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    if not getattr(user, "is_active", True):
        raise HTTPException(status_code=403, detail="This account has been suspended by an administrator.")

    sync_user_tier_if_qualified(db, user)
    token = create_access_token(user)
    set_session_cookie(response, request, token)
    return AuthResponse(
        access_token=token,
        user=UserPublic.model_validate(user),
    )


@app.post("/api/auth/logout")
def logout_user(request: Request, response: Response):
    enforce_cookie_csrf_if_present(request)
    clear_session_cookie(response, request)
    return {"ok": True, "message": "Signed out successfully."}


@app.get("/api/auth/session", response_model=SessionResponse)
def get_auth_session(
    current_user: Optional[User] = Depends(get_current_user_optional),
    db: Session = Depends(get_db),
):
    if not current_user:
        return SessionResponse(authenticated=False, access_token=None, user=None)
    sync_user_tier_if_qualified(db, current_user)
    return SessionResponse(
        authenticated=True,
        access_token=create_access_token(current_user),
        user=UserPublic.model_validate(current_user),
    )


@app.get("/api/auth/me", response_model=UserPublic)
def get_current_profile(
    current_user: User = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
):
    sync_user_tier_if_qualified(db, current_user)
    return UserPublic.model_validate(current_user)


def _get_owned_lot_or_error(db: Session, lot_id: int, owner_id: int) -> ParkingLot:
    lot = db.query(ParkingLot).filter(ParkingLot.id == lot_id).first()
    if not lot:
        raise HTTPException(status_code=404, detail=f"Parking facility #{lot_id} was not found.")
    if lot.owner_id != owner_id:
        raise HTTPException(
            status_code=403,
            detail="You do not have permission to manage this parking facility.",
        )
    return lot


def _serialize_owner_facilities(
    db: Session,
    facilities: list[ParkingLot],
) -> tuple[list[OwnerFacilityResponse], int, int]:
    lot_ids = [item.id for item in facilities]
    floor_counts: dict[int, int] = {}
    zone_counts: dict[int, int] = {}
    if lot_ids:
        floor_counts = {
            int(lid): int(cnt or 0)
            for lid, cnt in db.query(ParkingFloor.lot_id, func.count(ParkingFloor.id))
            .filter(ParkingFloor.lot_id.in_(lot_ids))
            .group_by(ParkingFloor.lot_id)
            .all()
        }
        zone_counts = {
            int(lid): int(cnt or 0)
            for lid, cnt in db.query(ParkingZone.lot_id, func.count(ParkingZone.id))
            .filter(ParkingZone.lot_id.in_(lot_ids))
            .group_by(ParkingZone.lot_id)
            .all()
        }

    serialized: list[OwnerFacilityResponse] = []
    for item in facilities:
        base = OwnerFacilityResponse.model_validate(item)
        base.floors_count = floor_counts.get(item.id, 0)
        base.zones_count = zone_counts.get(item.id, 0)
        serialized.append(base)
    return serialized, sum(floor_counts.values()), sum(zone_counts.values())


@app.get("/api/owner/dashboard", response_model=OwnerDashboardResponse)
def get_owner_dashboard(
    owner: User = Depends(require_owner_user),
    db: Session = Depends(get_db),
):
    facilities = (
        db.query(ParkingLot)
        .filter(ParkingLot.owner_id == owner.id)
        .order_by(ParkingLot.created_at.desc(), ParkingLot.id.desc())
        .all()
    )
    total_facilities = len(facilities)
    active_facilities = sum(1 for item in facilities if item.is_active)
    inactive_facilities = total_facilities - active_facilities
    total_capacity = sum(int(item.capacity) for item in facilities)
    total_bookable = sum(int(item.bookable_capacity) for item in facilities)
    serialized_facilities, total_floors, total_zones = _serialize_owner_facilities(db, facilities)

    booking_stats_dict = get_owner_dashboard_booking_stats(db, owner.id)

    summary = OwnerDashboardSummary(
        total_facilities=total_facilities,
        active_facilities=active_facilities,
        inactive_facilities=inactive_facilities,
        total_capacity=total_capacity,
        total_bookable_capacity=total_bookable,
        total_floors=total_floors,
        total_zones=total_zones,
        booking_stats=OwnerBookingStats(**booking_stats_dict),
    )
    return OwnerDashboardResponse(
        owner=UserPublic.model_validate(owner),
        summary=summary,
        facilities=serialized_facilities,
    )


@app.get("/api/owner/facilities", response_model=list[OwnerFacilityResponse])
def list_owner_facilities(
    owner: User = Depends(require_owner_user),
    db: Session = Depends(get_db),
):
    facilities = (
        db.query(ParkingLot)
        .filter(ParkingLot.owner_id == owner.id)
        .order_by(ParkingLot.created_at.desc(), ParkingLot.id.desc())
        .all()
    )
    serialized_facilities, _tf, _tz = _serialize_owner_facilities(db, facilities)
    return serialized_facilities


@app.post("/api/owner/facilities", response_model=OwnerFacilityResponse, status_code=201)
def create_owner_facility(
    payload: OwnerFacilityCreate,
    owner: User = Depends(require_owner_user),
    db: Session = Depends(get_db),
):
    require_verified_email(owner)
    try:
        payload.validate_business_rules()
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail=str(exc),
        ) from exc

    duplicate = (
        db.query(ParkingLot)
        .filter(func.lower(ParkingLot.name) == payload.name.lower())
        .first()
    )
    if duplicate:
        raise HTTPException(
            status_code=409,
            detail="A parking facility with this name already exists.",
        )

    opening = "00:00" if payload.is_24_hours else payload.opening_time
    closing = "24:00" if payload.is_24_hours else payload.closing_time

    lot = ParkingLot(
        owner_id=owner.id,
        name=payload.name,
        address=payload.address,
        area=payload.area,
        lot_type=payload.lot_type,
        latitude=round(float(payload.latitude), 6),
        longitude=round(float(payload.longitude), 6),
        capacity=payload.capacity,
        bookable_capacity=payload.bookable_capacity,
        price_per_hour=round(float(payload.price_per_hour), 2),
        supported_vehicles=payload.supported_vehicles,
        opening_time=opening,
        closing_time=closing,
        is_24_hours=payload.is_24_hours,
        is_active=payload.is_active,
    )
    db.add(lot)
    db.commit()
    db.refresh(lot)
    return OwnerFacilityResponse.model_validate(lot)


@app.put("/api/owner/facilities/{lot_id}", response_model=OwnerFacilityResponse)
def update_owner_facility(
    lot_id: int,
    payload: OwnerFacilityUpdate,
    owner: User = Depends(require_owner_user),
):
    try:
        payload.validate_business_rules()
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    def _tx(tx_db: Session) -> OwnerFacilityResponse:
        lot = _get_owned_lot_or_error(tx_db, lot_id, owner.id)
        duplicate = (
            tx_db.query(ParkingLot)
            .filter(
                func.lower(ParkingLot.name) == payload.name.lower(),
                ParkingLot.id != lot_id,
            )
            .first()
        )
        if duplicate:
            raise HTTPException(
                status_code=409,
                detail="Another parking facility already uses this name.",
            )

        check_lot_capacity_reduction_allowed(tx_db, lot, payload.capacity, payload.bookable_capacity)

        lot.name = payload.name
        lot.address = payload.address
        lot.area = payload.area
        lot.lot_type = payload.lot_type
        lot.latitude = round(float(payload.latitude), 6)
        lot.longitude = round(float(payload.longitude), 6)
        lot.capacity = payload.capacity
        lot.bookable_capacity = payload.bookable_capacity
        lot.price_per_hour = round(float(payload.price_per_hour), 2)
        lot.supported_vehicles = payload.supported_vehicles
        lot.is_24_hours = payload.is_24_hours
        lot.opening_time = "00:00" if payload.is_24_hours else payload.opening_time
        lot.closing_time = "24:00" if payload.is_24_hours else payload.closing_time
        lot.is_active = payload.is_active

        tx_db.flush()
        tx_db.refresh(lot)
        serialized, _tf, _tz = _serialize_owner_facilities(tx_db, [lot])
        return serialized[0]

    return run_atomic_tx(_tx)


@app.patch("/api/owner/facilities/{lot_id}/status", response_model=OwnerFacilityResponse)
def update_owner_facility_status(
    lot_id: int,
    payload: OwnerFacilityStatusUpdate,
    owner: User = Depends(require_owner_user),
    db: Session = Depends(get_db),
):
    lot = _get_owned_lot_or_error(db, lot_id, owner.id)
    lot.is_active = payload.is_active
    db.commit()
    db.refresh(lot)
    return OwnerFacilityResponse.model_validate(lot)


# --- Phase 4: Smart Booking, Temporary Holds, Test-Mode Payment, Ledger & QR Verification ---


@app.get("/api/bookings/policy", response_model=CancellationPolicySummary)
def get_booking_cancellation_policy_endpoint():
    return get_cancellation_policy_summary()


@app.get("/api/bookings/availability", response_model=BookingAvailabilityResponse)
def check_booking_availability_endpoint(
    lot_id: int = Query(..., ge=1),
    start_time: str = Query(..., min_length=10, max_length=40),
    end_time: str = Query(..., min_length=10, max_length=40),
    vehicle_type: str = Query("car"),
    spaces: int = Query(1, ge=1, le=20),
    redeem_points: int = Query(0, ge=0, le=100000),
    floor_id: Optional[int] = Query(None, ge=1),
    zone_id: Optional[int] = Query(None, ge=1),
    space_id: Optional[int] = Query(None, ge=1),
    preference: str = Query("best_match"),
    current_user: Optional[User] = Depends(get_current_user_optional),
    db: Session = Depends(get_db),
):
    return get_booking_availability(
        db,
        lot_id=lot_id,
        start_time_raw=start_time,
        end_time_raw=end_time,
        vehicle_type=vehicle_type,
        spaces_requested=spaces,
        user=current_user,
        redeem_points=redeem_points,
        floor_id=floor_id,
        zone_id=zone_id,
        space_id=space_id,
        preference=preference,
    )


@app.post("/api/bookings/hold", response_model=BookingRecordResponse, status_code=201)
def create_booking_hold_endpoint(
    payload: BookingHoldRequest,
    current_user: User = Depends(require_verified_email),
):
    return create_booking_hold(current_user, payload)


@app.post("/api/bookings/{booking_id}/pay", response_model=BookingRecordResponse)
def pay_booking_endpoint(
    booking_id: int,
    payload: BookingPayRequest,
    current_user: User = Depends(require_verified_email),
):
    return process_booking_payment(booking_id, current_user, payload)


@app.get("/api/bookings/{booking_id}/cancellation-preview", response_model=CancellationPreviewResponse)
def get_cancellation_preview_endpoint(
    booking_id: int,
    current_user: User = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
):
    return get_cancellation_preview(db, booking_id, current_user)


@app.post("/api/bookings/{booking_id}/cancel", response_model=BookingRecordResponse)
def cancel_booking_endpoint(
    booking_id: int,
    payload: Optional[BookingCancelRequest] = None,
    current_user: User = Depends(require_authenticated_user),
):
    return cancel_booking(booking_id, current_user, reason=payload.reason if payload else None)


@app.get("/api/bookings/my", response_model=DriverBookingsListResponse)
def list_my_bookings_endpoint(
    current_user: User = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
):
    return list_driver_bookings(db, current_user)


@app.get("/api/bookings/{booking_id}", response_model=BookingRecordResponse)
def get_booking_detail_endpoint(
    booking_id: int,
    current_user: User = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
):
    return get_booking_detail(db, booking_id, current_user)


@app.get("/api/owner/bookings", response_model=OwnerBookingsListResponse)
def list_owner_bookings_endpoint(
    lot_id: Optional[int] = Query(None, ge=1),
    owner: User = Depends(require_owner_user),
    db: Session = Depends(get_db),
):
    return list_owner_bookings(db, owner, lot_id=lot_id)


@app.get("/api/owner/incidents", response_model=OwnerIncidentsResponse)
def list_owner_incidents_endpoint(
    owner: User = Depends(require_owner_user),
    db: Session = Depends(get_db),
):
    return list_owner_incidents(db, owner)


@app.get("/api/owner/ledger", response_model=OwnerLedgerResponse)
def list_owner_ledger_endpoint(
    owner: User = Depends(require_owner_user),
    db: Session = Depends(get_db),
):
    return list_owner_ledger(db, owner)


@app.post("/api/owner/bookings/verify-qr", response_model=OwnerQrVerifyResponse)
def verify_owner_qr_endpoint(
    payload: OwnerQrVerifyRequest,
    owner: User = Depends(require_owner_user),
):
    return verify_owner_qr_booking(owner, payload.qr_token, action=payload.action)


@app.get("/api/owner/qr-logs", response_model=OwnerQrLogsResponse)
def list_owner_qr_logs_endpoint(
    lot_id: Optional[int] = Query(None, ge=1),
    limit: int = Query(50, ge=1, le=200),
    owner: User = Depends(require_owner_user),
    db: Session = Depends(get_db),
):
    return list_owner_qr_logs(db, owner, lot_id=lot_id, limit=limit)


@app.post("/api/owner/bookings/{booking_id}/cancel", response_model=BookingRecordResponse)
def cancel_owner_booking_endpoint(
    booking_id: int,
    payload: OwnerBookingCancelRequest,
    owner: User = Depends(require_owner_user),
):
    return cancel_owner_booking(
        owner,
        booking_id,
        reason=payload.reason,
        is_facility_issue=payload.is_facility_issue,
    )


@app.post("/api/owner/bookings/{booking_id}/no-show", response_model=BookingRecordResponse)
def mark_owner_no_show_endpoint(
    booking_id: int,
    owner: User = Depends(require_owner_user),
):
    return mark_owner_no_show(owner, booking_id)


@app.post("/api/owner/bookings/{booking_id}/check-out", response_model=BookingRecordResponse)
def checkout_owner_booking_endpoint(
    booking_id: int,
    owner: User = Depends(require_owner_user),
):
    return checkout_owner_booking(owner, booking_id)


# --- Phase 5: Rewards, Loyalty Points, Membership Tiers & Customer Retention ---


@app.get("/api/loyalty/policy", response_model=LoyaltyPolicySummary)
def get_loyalty_policy_endpoint():
    return get_loyalty_policy_summary()


@app.get("/api/loyalty/me", response_model=CustomerLoyaltyProfileResponse)
def get_my_loyalty_profile_endpoint(
    current_user: User = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
):
    return get_customer_loyalty_profile(db, current_user)


@app.get("/api/owner/retention", response_model=OwnerRetentionResponse)
def get_owner_retention_endpoint(
    owner: User = Depends(require_owner_user),
    db: Session = Depends(get_db),
):
    return get_owner_retention_analytics(db, owner)


# --- Phase 6: Multi-Level Floors, Zones, Smart Recommendations & Zone Telemetry ---


@app.get("/api/lots/{lot_id}/zones", response_model=LotZonesExplorerResponse)
def get_lot_zones_explorer_endpoint(
    lot_id: int,
    start_time: Optional[str] = Query(None, min_length=10, max_length=40),
    end_time: Optional[str] = Query(None, min_length=10, max_length=40),
    vehicle_type: str = Query("car"),
    spaces: int = Query(1, ge=1, le=20),
    preference: str = Query("best_match"),
    entrance: Optional[str] = Query(None, max_length=120),
    db: Session = Depends(get_db),
):
    lot = db.query(ParkingLot).filter(ParkingLot.id == lot_id).first()
    if not lot:
        raise HTTPException(status_code=404, detail=f"Parking facility #{lot_id} was not found.")

    vt = vehicle_type.strip().lower()
    if vt not in {"car", "bike", "all"}:
        raise HTTPException(status_code=422, detail="vehicle_type must be 'car', 'bike', or 'all'.")
    pref = preference.strip().lower()
    if pref not in {"best_match", "cheapest", "nearest", "best_availability"}:
        raise HTTPException(
            status_code=422,
            detail="preference must be one of: best_match, cheapest, nearest, best_availability.",
        )

    start_dt: Optional[datetime] = None
    end_dt: Optional[datetime] = None
    if start_time or end_time:
        if not (start_time and end_time):
            raise HTTPException(
                status_code=422,
                detail="Provide both start_time and end_time when checking zone window availability.",
            )
        start_dt, end_dt, _dur = validate_booking_window(start_time, end_time)

    evaluated = evaluate_facility_zones(
        db,
        lot,
        start_dt=start_dt,
        end_dt=end_dt,
        vehicle_type=vt,
        spaces=spaces,
        preference=pref,
        entrance=entrance,
    )
    return serialize_explorer_response(evaluated)


@app.get("/api/owner/facilities/{lot_id}/structure", response_model=LotZonesExplorerResponse)
def get_owner_facility_structure_endpoint(
    lot_id: int,
    owner: User = Depends(require_owner_user),
    db: Session = Depends(get_db),
):
    return get_owner_facility_structure(db, owner, lot_id)


@app.put("/api/owner/facilities/{lot_id}/entrances", response_model=LotZonesExplorerResponse)
def update_owner_facility_entrances_endpoint(
    lot_id: int,
    payload: FacilityEntrancesUpdateRequest,
    owner: User = Depends(require_owner_user),
):
    return update_owner_facility_entrances(owner, lot_id, payload)


@app.post("/api/owner/facilities/{lot_id}/floors", response_model=LotZonesExplorerResponse, status_code=201)
def create_owner_floor_endpoint(
    lot_id: int,
    payload: ParkingFloorCreate,
    owner: User = Depends(require_owner_user),
):
    return create_owner_floor(owner, lot_id, payload)


@app.put("/api/owner/floors/{floor_id}", response_model=LotZonesExplorerResponse)
def update_owner_floor_endpoint(
    floor_id: int,
    payload: ParkingFloorUpdate,
    owner: User = Depends(require_owner_user),
):
    return update_owner_floor(owner, floor_id, payload)


@app.delete("/api/owner/floors/{floor_id}", response_model=LotZonesExplorerResponse)
def delete_owner_floor_endpoint(
    floor_id: int,
    owner: User = Depends(require_owner_user),
):
    return delete_owner_floor(owner, floor_id)


@app.post("/api/owner/floors/{floor_id}/zones", response_model=LotZonesExplorerResponse, status_code=201)
def create_owner_zone_endpoint(
    floor_id: int,
    payload: ParkingZoneCreate,
    owner: User = Depends(require_owner_user),
):
    return create_owner_zone(owner, floor_id, payload)


@app.put("/api/owner/zones/{zone_id}", response_model=LotZonesExplorerResponse)
def update_owner_zone_endpoint(
    zone_id: int,
    payload: ParkingZoneUpdate,
    owner: User = Depends(require_owner_user),
):
    return update_owner_zone(owner, zone_id, payload)


@app.patch("/api/owner/zones/{zone_id}/availability", response_model=LotZonesExplorerResponse)
def toggle_owner_zone_availability_endpoint(
    zone_id: int,
    payload: ZoneAvailabilityToggleRequest,
    owner: User = Depends(require_owner_user),
):
    return toggle_owner_zone_availability(owner, zone_id, payload)


@app.delete("/api/owner/zones/{zone_id}", response_model=LotZonesExplorerResponse)
def delete_owner_zone_endpoint(
    zone_id: int,
    owner: User = Depends(require_owner_user),
):
    return delete_owner_zone(owner, zone_id)


@app.post("/api/owner/zones/{zone_id}/telemetry")
def ingest_zone_telemetry_endpoint(
    zone_id: int,
    payload: ZoneTelemetryIngestRequest,
    owner: User = Depends(require_owner_user),
):
    return ingest_zone_telemetry(owner, zone_id, payload)


# --- Phase 7: Razorpay Test Mode Checkout, Signature Verification, Webhooks & Payment History ---


@app.get("/api/payments/config", response_model=PaymentConfigResponse)
def get_payment_config_endpoint():
    return get_payment_config()


@app.get("/api/payments/my", response_model=PaymentHistoryResponse)
def list_my_payments_endpoint(
    current_user: User = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
):
    return list_driver_payments(db, current_user)


@app.post("/api/payments/razorpay/order", response_model=RazorpayOrderCreateResponse)
def create_razorpay_order_endpoint(
    payload: RazorpayOrderCreateRequest,
    current_user: User = Depends(require_verified_email),
):
    return create_razorpay_order_for_booking(current_user, payload.booking_id)


@app.post("/api/payments/razorpay/verify", response_model=BookingRecordResponse)
def verify_razorpay_payment_endpoint(
    payload: RazorpayVerifyRequest,
    current_user: User = Depends(require_verified_email),
):
    return verify_and_confirm_razorpay_payment(current_user, payload)


@app.post("/api/payments/razorpay/fail", response_model=BookingRecordResponse)
def fail_razorpay_payment_endpoint(
    payload: RazorpayFailRequest,
    current_user: User = Depends(require_authenticated_user),
):
    return record_razorpay_payment_failure(current_user, payload)


@app.post("/api/payments/razorpay/webhook")
async def razorpay_webhook_endpoint(
    request: Request,
    x_razorpay_signature: Optional[str] = Header(None, alias="X-Razorpay-Signature"),
    x_razorpay_event_id: Optional[str] = Header(None, alias="X-Razorpay-Event-Id"),
):
    raw_body = await request.body()
    return handle_razorpay_webhook(
        raw_body=raw_body,
        signature=x_razorpay_signature or "",
        event_id=x_razorpay_event_id,
    )


# --- Phase 9: Platform Admin Dashboard & Governance ---


@app.get("/api/admin/overview", response_model=AdminOverviewResponse)
def get_admin_overview_endpoint(
    _admin: User = Depends(require_admin_user),
    db: Session = Depends(get_db),
):
    return get_admin_overview(db)


@app.get("/api/admin/users", response_model=list[AdminUserRow])
def list_admin_users_endpoint(
    role: Optional[str] = Query(None),
    status: str = Query("all"),
    search: Optional[str] = Query(None),
    _admin: User = Depends(require_admin_user),
    db: Session = Depends(get_db),
):
    return list_admin_users(db, role=role, status=status, search=search)


@app.patch("/api/admin/users/{user_id}", response_model=AdminUserRow)
def update_admin_user_endpoint(
    user_id: int,
    payload: AdminUserUpdateRequest,
    admin: User = Depends(require_admin_user),
    db: Session = Depends(get_db),
):
    return update_admin_user(
        db,
        admin_user=admin,
        target_user_id=user_id,
        is_active=payload.is_active,
        role=payload.role,
    )


@app.patch("/api/admin/facilities/{lot_id}/status")
def update_admin_facility_status_endpoint(
    lot_id: int,
    payload: AdminFacilityStatusRequest,
    _admin: User = Depends(require_admin_user),
    db: Session = Depends(get_db),
):
    return update_admin_facility_status(db, lot_id=lot_id, is_active=payload.is_active)


@app.patch("/api/admin/incidents/{incident_id}")
def update_admin_incident_status_endpoint(
    incident_id: int,
    payload: AdminIncidentUpdateRequest,
    _admin: User = Depends(require_admin_user),
    db: Session = Depends(get_db),
):
    return update_admin_incident_status(db, incident_id=incident_id, status=payload.status)


# --- Phase 11: BookMyShow-Style Individual Parking Space Map & Management ---


@app.get("/api/lots/{lot_id}/spaces", response_model=LotSpacesMapResponse)
def get_lot_spaces_map_endpoint(
    lot_id: int,
    start_time: Optional[str] = Query(None, min_length=10, max_length=40),
    end_time: Optional[str] = Query(None, min_length=10, max_length=40),
    vehicle_type: str = Query("car"),
    floor_id: Optional[int] = Query(None, ge=1),
    zone_id: Optional[int] = Query(None, ge=1),
    db: Session = Depends(get_db),
):
    vt = vehicle_type.strip().lower()
    if vt not in {"car", "bike", "all"}:
        raise HTTPException(status_code=422, detail="vehicle_type must be 'car', 'bike', or 'all'.")
    start_dt: Optional[datetime] = None
    end_dt: Optional[datetime] = None
    if start_time or end_time:
        if not (start_time and end_time):
            raise HTTPException(
                status_code=422,
                detail="Provide both start_time and end_time when checking parking slot window availability.",
            )
        start_dt, end_dt, _dur = validate_booking_window(start_time, end_time)
    return get_public_lot_spaces_map(
        db,
        lot_id=lot_id,
        start_dt=start_dt,
        end_dt=end_dt,
        vehicle_type=vt,
        floor_id=floor_id,
        zone_id=zone_id,
    )


@app.get("/api/owner/facilities/{lot_id}/spaces", response_model=LotSpacesMapResponse)
def list_owner_facility_spaces_endpoint(
    lot_id: int,
    floor_id: Optional[int] = Query(None, ge=1),
    zone_id: Optional[int] = Query(None, ge=1),
    owner: User = Depends(require_owner_user),
    db: Session = Depends(get_db),
):
    return list_owner_lot_spaces(db, owner, lot_id, floor_id=floor_id, zone_id=zone_id)


@app.post("/api/owner/facilities/{lot_id}/spaces", response_model=LotSpacesMapResponse, status_code=201)
def create_owner_space_endpoint(
    lot_id: int,
    payload: ParkingSpaceCreateRequest,
    owner: User = Depends(require_owner_user),
):
    return create_owner_space(owner, lot_id, payload)


@app.post("/api/owner/facilities/{lot_id}/spaces/bulk", response_model=LotSpacesMapResponse, status_code=201)
def bulk_create_owner_spaces_endpoint(
    lot_id: int,
    payload: ParkingSpaceBulkCreateRequest,
    owner: User = Depends(require_owner_user),
):
    return bulk_create_owner_spaces(owner, lot_id, payload)


@app.put("/api/owner/spaces/{space_id}", response_model=LotSpacesMapResponse)
def update_owner_space_endpoint(
    space_id: int,
    payload: ParkingSpaceUpdateRequest,
    owner: User = Depends(require_owner_user),
):
    return update_owner_space(owner, space_id, payload)


@app.patch("/api/owner/spaces/{space_id}/status", response_model=LotSpacesMapResponse)
def update_owner_space_status_endpoint(
    space_id: int,
    payload: ParkingSpaceStatusUpdateRequest,
    owner: User = Depends(require_owner_user),
):
    return update_owner_space_status(owner, space_id, payload)


@app.delete("/api/owner/spaces/{space_id}", response_model=LotSpacesMapResponse)
def delete_owner_space_endpoint(
    space_id: int,
    owner: User = Depends(require_owner_user),
):
    return delete_owner_space(owner, space_id)


# Serve built Vite SPA in production when dist/ exists
DIST_DIR = Path(__file__).resolve().parent.parent / "dist"
if DIST_DIR.exists():
    assets_dir = DIST_DIR / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API route not found")
        target = DIST_DIR / full_path
        if full_path and target.is_file():
            return FileResponse(str(target))
        return FileResponse(str(DIST_DIR / "index.html"))
