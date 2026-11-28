from datetime import datetime, timedelta
from typing import Literal, Optional
from pydantic import BaseModel, Field, field_validator


VehicleType = Literal["car", "bike"]
PreferenceType = Literal["best_match", "cheapest", "nearest", "best_availability"]


class SearchCreate(BaseModel):
    destination: str = Field(..., min_length=2, max_length=200)
    destination_lat: Optional[float] = Field(None, ge=-90.0, le=90.0)
    destination_lng: Optional[float] = Field(None, ge=-180.0, le=180.0)
    arrival_date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    arrival_time: str = Field(..., pattern=r"^\d{2}:\d{2}$")
    vehicle_type: VehicleType
    duration_minutes: int = Field(..., ge=15, le=1440)
    max_walking_distance_m: int = Field(..., ge=100, le=5000)
    preference: PreferenceType

    @field_validator("destination")
    @classmethod
    def validate_destination(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 3:
            raise ValueError("Destination must be at least 3 characters long.")
        if cleaned.isdigit():
            raise ValueError("Please enter a valid street, sector, or landmark in Greater Noida.")
        return cleaned

    @field_validator("arrival_time")
    @classmethod
    def validate_time_format(cls, value: str) -> str:
        parts = value.split(":")
        hh, mm = int(parts[0]), int(parts[1])
        if not (0 <= hh <= 23 and 0 <= mm <= 59):
            raise ValueError("Arrival time must be a valid 24-hour time (HH:MM).")
        return value

    def parsed_arrival_datetime(self) -> datetime:
        try:
            dt = datetime.strptime(f"{self.arrival_date} {self.arrival_time}", "%Y-%m-%d %H:%M")
        except ValueError as exc:
            raise ValueError("Invalid arrival date or time.") from exc
        if dt < datetime.now() - timedelta(minutes=15):
            raise ValueError("Arrival date and time cannot be in the past.")
        if dt > datetime.now() + timedelta(days=30):
            raise ValueError("Arrival date cannot be more than 30 days ahead.")
        return dt


class SearchResponse(BaseModel):
    id: int
    destination: str
    destination_lat: Optional[float]
    destination_lng: Optional[float]
    arrival_time: datetime
    vehicle_type: str
    duration_minutes: int
    max_walking_distance_m: int
    preference: str
    created_at: datetime

    model_config = {"from_attributes": True}


class ParkingLotResponse(BaseModel):
    id: int
    name: str
    address: str
    area: str
    lot_type: str
    latitude: float
    longitude: float
    capacity: int
    price_per_hour: float
    supported_vehicles: str
    opening_time: str
    closing_time: str
    is_24_hours: bool
    latest_occupied_slots: Optional[int] = None
    latest_free_slots: Optional[int] = None
    latest_occupancy_rate: Optional[float] = None
    availability_source: str = "Unknown"
    data_label: str = "Simulated data"
    latest_timestamp: Optional[datetime] = None

    model_config = {"from_attributes": True}


class PipelineRunResponse(BaseModel):
    status: str
    raw_records_read: int
    invalid_dropped: int
    duplicates_removed: int
    missing_imputed: int
    records_normalised_stored: int
    total_historical_rows: int
    source_types: list[str]
    executed_at: datetime


class PipelineStatusResponse(BaseModel):
    database_engine: str
    total_lots: int
    total_raw_occupancy_records: int
    unprocessed_occupancy_records: int
    total_historical_records: int
    simulated_records: int
    live_records: int
    earliest_timestamp: Optional[datetime]
    latest_timestamp: Optional[datetime]
    tables: list[str]


class GeocodeResultResponse(BaseModel):
    query: str
    display_name: str
    latitude: float
    longitude: float
    source: str
    is_fallback: bool
    accuracy: str
    cached: bool
    warning: Optional[str] = None


class DiscoverQueryEcho(BaseModel):
    destination: str
    arrival_time: str
    vehicle_type: str
    duration_minutes: int
    max_walking_distance_m: int
    preference: str
    availability_filter: str
    sort_by: str


class RecommendationBreakdown(BaseModel):
    overall_score_pct: float
    availability_score: float
    distance_score: float
    price_score: float
    demand_stability_score: float
    personalization_score: float
    badge: Optional[str] = None
    reasons: list[str] = []


class DiscoverRecommendationSummary(BaseModel):
    personalized_for_user: bool = False
    driver_tier: Optional[str] = None
    member_discount_pct: float = 0.0
    median_estimated_cost_inr: Optional[float] = None
    top_recommended_lot_id: Optional[int] = None
    top_recommended_lot_name: Optional[str] = None
    best_value_lot_id: Optional[int] = None
    best_value_lot_name: Optional[str] = None
    nearest_lot_id: Optional[int] = None
    nearest_lot_name: Optional[str] = None
    summary_text: str


class DiscoverLotItem(BaseModel):
    id: int
    name: str
    address: str
    area: str
    lot_type: str
    latitude: float
    longitude: float
    capacity: int
    bookable_capacity: int = 0
    estimated_bookable_free: Optional[int] = None
    price_per_hour: float
    estimated_total_cost: float
    member_discount_pct: float = 0.0
    member_estimated_total_cost: Optional[float] = None
    supported_vehicles: str
    opening_time: str
    closing_time: str
    is_24_hours: bool
    closes_before_departure: bool
    distance_m: int
    estimated_walking_minutes: int
    latest_occupied_slots: Optional[int] = None
    latest_free_slots: Optional[int] = None
    latest_occupancy_rate: Optional[float] = None
    mid_stay_occupancy_rate: Optional[float] = None
    historical_avg_occupancy_rate: Optional[float] = None
    demand_level: str = "unknown"
    occupancy_trend: str = "unknown"
    availability_status: str
    availability_source: str
    data_label: str
    latest_timestamp: Optional[datetime] = None
    confidence: Optional[float] = None
    lower_bound_free_slots: Optional[int] = None
    upper_bound_free_slots: Optional[int] = None
    high_uncertainty: bool = False
    uncertainty_warning: Optional[str] = None
    score: Optional[float] = None
    price_vs_median_inr: Optional[float] = None
    price_delta_pct: Optional[float] = None
    distance_vs_nearest_m: Optional[int] = None
    is_cheapest: bool = False
    is_nearest: bool = False
    is_highest_availability: bool = False
    recommendation: Optional[RecommendationBreakdown] = None
    floors_count: int = 0
    zones_count: int = 0


class DiscoverResponse(BaseModel):
    search_id: Optional[int] = None
    query: DiscoverQueryEcho
    geocoding: GeocodeResultResponse
    radius_expanded: bool
    requested_radius_m: int
    effective_radius_m: int
    total_results: int
    excluded_closed_count: int
    excluded_vehicle_count: int
    excluded_availability_count: int
    message: str
    recommendation_summary: Optional[DiscoverRecommendationSummary] = None
    results: list[DiscoverLotItem]


class ModelMetricsSummary(BaseModel):
    model_name: str
    mae: float
    rmse: float
    baseline_mae: float
    baseline_rmse: float
    mae_improvement_pct: float
    rmse_improvement_pct: float
    model_beats_baseline: bool
    active_source: str
    dataset_source: str
    sample_count: int
    train_sample_count: int
    test_sample_count: int
    train_start: str
    train_end: str
    test_start: str
    test_end: str
    trained_at: str


class PredictResponse(BaseModel):
    lot_id: int
    lot_name: str
    capacity: int
    arrival_time: str
    predicted_occupied_slots: Optional[int] = None
    predicted_occupancy_rate: Optional[float] = None
    predicted_free_slots: Optional[int] = None
    lower_bound_occupied_slots: Optional[int] = None
    upper_bound_occupied_slots: Optional[int] = None
    lower_bound_free_slots: Optional[int] = None
    upper_bound_free_slots: Optional[int] = None
    availability_source: str
    data_label: str
    confidence: float
    uncertainty_interval_width: float
    high_uncertainty: bool
    uncertainty_warning: Optional[str] = None
    last_updated: Optional[str] = None
    model_metrics: Optional[ModelMetricsSummary] = None
    data_source_explanation: str


class DatasetQualityReport(BaseModel):
    total_records: int
    lots_present: int
    expected_lots: int
    min_records_per_lot: int
    max_records_per_lot: int
    missing_values_count: int
    duplicate_records_count: int
    earliest_timestamp: Optional[str] = None
    latest_timestamp: Optional[str] = None
    span_days: float
    source_types: dict[str, int]
    occupancy_rate_mean: Optional[float] = None
    occupancy_rate_std: Optional[float] = None
    occupancy_rate_min: Optional[float] = None
    occupancy_rate_p25: Optional[float] = None
    occupancy_rate_median: Optional[float] = None
    occupancy_rate_p75: Optional[float] = None
    occupancy_rate_max: Optional[float] = None
    data_consistent: bool = True
    sufficient_for_training: bool


class DashboardLotOption(BaseModel):
    id: int
    name: str
    area: str
    lot_type: str
    capacity: int


class DashboardForecastPoint(BaseModel):
    hour: int
    hour_label: str
    timestamp: str
    predicted_occupancy_pct: Optional[float] = None
    predicted_free_slots: Optional[int] = None
    lower_free_slots: Optional[int] = None
    upper_free_slots: Optional[int] = None
    lower_occupancy_pct: Optional[float] = None
    upper_occupancy_pct: Optional[float] = None
    confidence: float
    high_uncertainty: bool
    availability_source: str


class DashboardTestSeriesPoint(BaseModel):
    timestamp: str
    label: str
    actual_occupancy_pct: float
    predicted_occupancy_pct: float
    baseline_occupancy_pct: float
    lower_pct: float
    upper_pct: float


class DashboardDailyPatternPoint(BaseModel):
    hour: int
    hour_label: str
    weekday_pct: float
    weekend_pct: float


class DashboardMetricsResponse(BaseModel):
    evaluation_notice: str
    lot: DashboardLotOption
    all_lots: list[DashboardLotOption]
    dataset_quality: DatasetQualityReport
    model_metrics: ModelMetricsSummary
    selected_prediction: PredictResponse
    forecast_24h: list[DashboardForecastPoint]
    actual_vs_predicted: list[DashboardTestSeriesPoint]
    daily_pattern: list[DashboardDailyPatternPoint]


UserRoleType = Literal["driver", "owner"]
LotCategoryType = Literal["market", "office", "mall", "transit", "campus"]
SupportedVehiclesType = Literal["car", "bike", "both"]


class RegisterRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    email: str = Field(..., min_length=5, max_length=255)
    password: str = Field(..., min_length=8, max_length=128)
    role: UserRoleType = "driver"

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Name must be at least 2 characters long.")
        return cleaned

    @field_validator("email")
    @classmethod
    def clean_email(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if "@" not in cleaned or "." not in cleaned.split("@", 1)[-1]:
            raise ValueError("Enter a valid email address.")
        return cleaned


class LoginRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=255)
    password: str = Field(..., min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def clean_email(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if "@" not in cleaned:
            raise ValueError("Enter a valid email address.")
        return cleaned


class UserPublic(BaseModel):
    id: int
    name: str
    email: str
    role: str
    is_active: bool = True
    email_verified: bool = False
    email_verified_at: Optional[datetime] = None
    membership_tier: str = "bronze"
    reward_points_balance: int = 0
    created_at: datetime

    model_config = {"from_attributes": True}


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserPublic
    verification_email_sent: Optional[bool] = None
    verification_delivery_error: Optional[str] = None
    message: Optional[str] = None


class VerifyEmailRequest(BaseModel):
    token: str = Field(..., min_length=16, max_length=256)

    @field_validator("token")
    @classmethod
    def clean_token(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 16:
            raise ValueError("Enter a valid verification token.")
        return cleaned


class VerifyEmailResponse(BaseModel):
    verified: bool
    message: str
    user: UserPublic


class ResendVerificationRequest(BaseModel):
    email: Optional[str] = Field(None, min_length=5, max_length=255)


class ResendVerificationResponse(BaseModel):
    sent: bool
    provider: str = "unconfigured"
    message: str
    error: Optional[str] = None


class SessionResponse(BaseModel):
    authenticated: bool
    access_token: Optional[str] = None
    user: Optional[UserPublic] = None


def _validate_hhmm(value: str, allow_24_end: bool = False) -> str:
    cleaned = value.strip()
    if allow_24_end and cleaned == "24:00":
        return cleaned
    parts = cleaned.split(":")
    if len(parts) != 2 or not (parts[0].isdigit() and parts[1].isdigit()):
        raise ValueError("Time must be in HH:MM format.")
    hh, mm = int(parts[0]), int(parts[1])
    if not (0 <= hh <= 23 and 0 <= mm <= 59):
        raise ValueError("Time must be a valid 24-hour time (HH:MM).")
    return f"{hh:02d}:{mm:02d}"


class OwnerFacilityCreate(BaseModel):
    name: str = Field(..., min_length=3, max_length=160)
    address: str = Field(..., min_length=5, max_length=255)
    area: str = Field(..., min_length=2, max_length=100)
    lot_type: LotCategoryType
    latitude: float = Field(..., ge=-90.0, le=90.0)
    longitude: float = Field(..., ge=-180.0, le=180.0)
    capacity: int = Field(..., ge=1, le=10000)
    bookable_capacity: int = Field(..., ge=0, le=10000)
    price_per_hour: float = Field(..., ge=0.0, le=5000.0)
    supported_vehicles: SupportedVehiclesType
    opening_time: str = Field("06:00", pattern=r"^\d{2}:\d{2}$")
    closing_time: str = Field("22:00", pattern=r"^\d{2}:\d{2}$")
    is_24_hours: bool = False
    is_active: bool = True

    @field_validator("name", "address", "area")
    @classmethod
    def strip_text(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field cannot be empty.")
        return cleaned

    @field_validator("opening_time")
    @classmethod
    def validate_open(cls, value: str) -> str:
        return _validate_hhmm(value, allow_24_end=False)

    @field_validator("closing_time")
    @classmethod
    def validate_close(cls, value: str) -> str:
        return _validate_hhmm(value, allow_24_end=True)

    def validate_business_rules(self) -> None:
        if self.bookable_capacity > self.capacity:
            raise ValueError("Bookable capacity cannot exceed total parking capacity.")
        if not self.is_24_hours and self.opening_time == self.closing_time:
            raise ValueError("Opening and closing times cannot be identical unless marked 24 Hours.")


class OwnerFacilityUpdate(OwnerFacilityCreate):
    pass


class OwnerFacilityStatusUpdate(BaseModel):
    is_active: bool


class OwnerFacilityResponse(BaseModel):
    id: int
    owner_id: Optional[int] = None
    name: str
    address: str
    area: str
    lot_type: str
    latitude: float
    longitude: float
    capacity: int
    bookable_capacity: int
    price_per_hour: float
    supported_vehicles: str
    opening_time: str
    closing_time: str
    is_24_hours: bool
    is_active: bool
    floors_count: int = 0
    zones_count: int = 0
    created_at: datetime

    model_config = {"from_attributes": True}


class OwnerBookingStats(BaseModel):
    status: str
    total_bookings: int
    active_reservations: int
    upcoming_bookings: int
    occupied_spaces: int = 0
    completed_bookings: int = 0
    total_revenue_inr: float
    platform_fees_inr: float = 0.0
    empty_state_message: str


class OwnerDashboardSummary(BaseModel):
    total_facilities: int
    active_facilities: int
    inactive_facilities: int
    total_capacity: int
    total_bookable_capacity: int
    total_floors: int = 0
    total_zones: int = 0
    booking_stats: OwnerBookingStats


class OwnerDashboardResponse(BaseModel):
    owner: UserPublic
    summary: OwnerDashboardSummary
    facilities: list[OwnerFacilityResponse]


# --- Phase 4: Smart Booking, Holds, Payments, Ledger & QR Verification ---

PaymentMethodType = Literal["test_upi", "test_card", "test_wallet"]
PaymentOutcomeType = Literal["success", "fail"]
QrActionType = Literal["preview", "check_in", "check_out"]


class PricingBreakdown(BaseModel):
    price_per_hour: float
    duration_minutes: int
    spaces_reserved: int
    base_parking_amount_inr: float = 0.0
    membership_tier: str = "bronze"
    membership_discount_pct: float = 0.0
    membership_discount_inr: float = 0.0
    points_redeemed: int = 0
    points_discount_inr: float = 0.0
    estimated_points_earned: int = 0
    parking_amount_inr: float
    convenience_fee_inr: float
    convenience_fee_label: str
    total_amount_inr: float
    owner_payout_inr: float
    parkpulse_revenue_inr: float
    currency: str = "INR"
    payment_mode: str = "test_mode"


class CancellationPolicySummary(BaseModel):
    free_cancellation_minutes_before: int
    late_cancellation_fee_rate: float
    late_cancellation_fee_pct: int
    late_cancellation_max_fee_inr: float
    no_show_grace_minutes: int
    no_show_fee_rate: float
    no_show_fee_pct: int
    no_show_max_fee_inr: float
    policy_summary: str


class BookingAvailabilityResponse(BaseModel):
    lot_id: int
    lot_name: str
    lot_address: str
    lot_area: str
    supported_vehicles: str
    opening_time: str
    closing_time: str
    is_24_hours: bool
    is_active: bool
    start_time: str
    end_time: str
    duration_minutes: int
    vehicle_type: str
    spaces_requested: int
    total_physical_capacity: int
    bookable_capacity: int
    max_overlapping_reserved: int
    available_bookable_spaces: int
    overlapping_active_bookings: int
    is_bookable: bool
    unavailable_reason: Optional[str] = None
    pricing: PricingBreakdown
    free_cancellation_deadline: str
    cancellation_policy: CancellationPolicySummary
    inventory_source: str = "Confirmed Owner Bookable Capacity"
    has_floors_zones: bool = False
    has_numbered_spaces: bool = False
    allocation_mode: str = "facility_general"
    selected_floor_id: Optional[int] = None
    selected_zone_id: Optional[int] = None
    selected_space_id: Optional[int] = None
    selected_floor_name: Optional[str] = None
    selected_zone_name: Optional[str] = None
    selected_space_code: Optional[str] = None
    recommended_floor_id: Optional[int] = None
    recommended_zone_id: Optional[int] = None
    floors: list["BookingFloorOption"] = []


class BookingHoldRequest(BaseModel):
    lot_id: int = Field(..., ge=1)
    floor_id: Optional[int] = Field(None, ge=1)
    zone_id: Optional[int] = Field(None, ge=1)
    space_id: Optional[int] = Field(None, ge=1)
    preference: PreferenceType = "best_match"
    start_time: str = Field(..., min_length=10, max_length=40)
    end_time: str = Field(..., min_length=10, max_length=40)
    vehicle_type: VehicleType
    vehicle_number: Optional[str] = Field(None, max_length=24)
    spaces_reserved: int = Field(1, ge=1, le=20)
    redeem_points: int = Field(0, ge=0, le=100000)

    @field_validator("vehicle_number")
    @classmethod
    def clean_vehicle_number(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip().upper()
        if not cleaned:
            return None
        if len(cleaned) < 4:
            raise ValueError("Vehicle registration number must be at least 4 characters if provided.")
        return cleaned


class BookingPayRequest(BaseModel):
    payment_method: PaymentMethodType = "test_upi"
    simulate_outcome: PaymentOutcomeType = "success"


class BookingCancelRequest(BaseModel):
    reason: Optional[str] = Field(None, max_length=255)


class OwnerBookingCancelRequest(BaseModel):
    reason: str = Field(..., min_length=5, max_length=255)
    is_facility_issue: bool = True

    @field_validator("reason")
    @classmethod
    def clean_reason(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 5:
            raise ValueError("Please provide a cancellation reason (at least 5 characters).")
        return cleaned


class CancellationPreviewResponse(BaseModel):
    booking_id: int
    booking_reference: str
    status: str
    can_cancel: bool
    cannot_cancel_reason: Optional[str] = None
    is_free_cancellation: bool
    free_cancellation_deadline: datetime
    minutes_until_arrival: int
    cancellation_type: str
    parking_amount_inr: float
    convenience_fee_inr: float
    total_paid_inr: float
    cancellation_fee_inr: float
    parking_refund_inr: float
    convenience_fee_refund_inr: float
    refund_amount_inr: float
    late_fee_rate_pct: int
    late_fee_max_inr: float
    payment_mode: str = "test_mode"
    policy_note: str


class PaymentTransactionResponse(BaseModel):
    id: int
    booking_id: int
    payment_reference: str
    transaction_type: str = "charge"
    parent_payment_id: Optional[int] = None
    gateway: str = "internal_test"
    gateway_order_id: Optional[str] = None
    gateway_payment_id: Optional[str] = None
    gateway_refund_id: Optional[str] = None
    gateway_status: Optional[str] = None
    amount_paise: Optional[int] = None
    payment_mode: str
    payment_method: str
    parking_amount_inr: float
    convenience_fee_inr: float
    total_amount_inr: float
    currency: str
    status: str
    failure_reason: Optional[str] = None
    is_test_mode: bool
    created_at: datetime

    model_config = {"from_attributes": True}


class LedgerEntryResponse(BaseModel):
    id: int
    booking_id: int
    booking_reference: Optional[str] = None
    payment_id: int
    lot_id: int
    lot_name: Optional[str] = None
    owner_id: Optional[int] = None
    entry_type: str
    beneficiary_type: str
    amount_inr: float
    currency: str
    settlement_mode: str
    description: str
    created_at: datetime


class BookingRecordResponse(BaseModel):
    id: int
    booking_reference: str
    user_id: int
    customer_name: Optional[str] = None
    customer_email: Optional[str] = None
    lot_id: int
    lot_name: str
    lot_address: str
    lot_area: str
    floor_id: Optional[int] = None
    zone_id: Optional[int] = None
    space_id: Optional[int] = None
    floor_name: Optional[str] = None
    zone_name: Optional[str] = None
    space_code: Optional[str] = None
    allocation_mode: str = "facility_general"
    vehicle_type: str
    vehicle_number: Optional[str] = None
    spaces_reserved: int
    start_time: datetime
    end_time: datetime
    duration_minutes: int
    price_per_hour_snapshot: float
    base_parking_amount_inr: float = 0.0
    membership_tier_snapshot: str = "bronze"
    membership_discount_pct: float = 0.0
    membership_discount_inr: float = 0.0
    points_redeemed: int = 0
    points_discount_inr: float = 0.0
    points_earned: int = 0
    parking_amount_inr: float
    convenience_fee_inr: float
    total_amount_inr: float
    owner_payout_inr: float
    parkpulse_revenue_inr: float
    status: str
    display_category: str
    hold_expires_at: Optional[datetime] = None
    free_cancellation_deadline: datetime
    no_show_eligible_at: datetime
    is_free_cancellation_available: bool
    qr_token: Optional[str] = None
    checked_in_at: Optional[datetime] = None
    checked_out_at: Optional[datetime] = None
    cancelled_at: Optional[datetime] = None
    cancellation_reason: Optional[str] = None
    cancelled_by: Optional[str] = None
    cancellation_type: Optional[str] = None
    cancellation_fee_inr: float = 0.0
    refund_amount_inr: float = 0.0
    refund_reference: Optional[str] = None
    no_show_marked_at: Optional[datetime] = None
    payment_mode: str = "test_mode"
    payment_gateway: str = "internal_test"
    payment_method: Optional[str] = None
    payment_status: Optional[str] = None
    payment_reference: Optional[str] = None
    razorpay_order_id: Optional[str] = None
    razorpay_payment_id: Optional[str] = None
    razorpay_refund_id: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class DriverBookingsSummary(BaseModel):
    active_count: int
    upcoming_count: int
    completed_count: int
    cancelled_count: int
    no_show_count: int = 0
    total_spent_inr: float
    total_refunded_inr: float = 0.0


class DriverBookingsListResponse(BaseModel):
    summary: DriverBookingsSummary
    policy: CancellationPolicySummary
    bookings: list[BookingRecordResponse]


class OwnerBookingsSummary(BaseModel):
    upcoming_count: int
    occupied_count: int
    occupied_spaces: int
    completed_count: int
    cancelled_count: int
    no_show_count: int = 0
    incident_count: int = 0
    owner_earnings_inr: float
    parkpulse_fees_inr: float
    total_gross_inr: float


class OwnerBookingsListResponse(BaseModel):
    summary: OwnerBookingsSummary
    policy: CancellationPolicySummary
    bookings: list[BookingRecordResponse]


class OwnerLedgerResponse(BaseModel):
    owner_earnings_inr: float
    parkpulse_fees_inr: float
    total_gross_inr: float
    settlement_notice: str
    entries: list[LedgerEntryResponse]


class CancellationIncidentResponse(BaseModel):
    id: int
    booking_id: int
    booking_reference: Optional[str] = None
    lot_id: int
    lot_name: Optional[str] = None
    owner_id: Optional[int] = None
    incident_type: str
    reason: str
    refund_amount_inr: float
    status: str
    created_at: datetime


class OwnerIncidentsResponse(BaseModel):
    total_incidents: int
    incidents: list[CancellationIncidentResponse]


class OwnerQrVerifyRequest(BaseModel):
    qr_token: str = Field(..., min_length=8, max_length=160)
    action: QrActionType = "check_in"

    @field_validator("qr_token")
    @classmethod
    def strip_token(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 8:
            raise ValueError("Enter a valid QR booking token.")
        return cleaned


class OwnerQrVerifyResponse(BaseModel):
    verified: bool
    action: str
    message: str
    entry_window_status: str = "valid"
    entry_window_note: Optional[str] = None
    booking: BookingRecordResponse


class QrScanLogItem(BaseModel):
    id: int
    booking_id: Optional[int] = None
    lot_id: Optional[int] = None
    lot_name: Optional[str] = None
    booking_reference: Optional[str] = None
    space_code: Optional[str] = None
    scanned_by_user_id: Optional[int] = None
    action: str
    outcome: str
    rejection_reason: Optional[str] = None
    qr_token_prefix: Optional[str] = None
    created_at: datetime


class OwnerQrLogsResponse(BaseModel):
    total_scans: int
    accepted_count: int
    rejected_count: int
    logs: list[QrScanLogItem]


# --- Phase 5: Membership Tiers, Reward Points & Customer Retention ---


class MembershipTierConfigItem(BaseModel):
    tier: str
    label: str
    min_completed_bookings: int
    discount_pct: float
    benefits: str


class LoyaltyPolicySummary(BaseModel):
    tiers: list[MembershipTierConfigItem]
    inr_per_point_earned: float
    inr_per_100_points_redeemed: float
    min_redeem_points: int
    convenience_fees_excluded: bool = True
    downgrade_protection: bool = True
    policy_summary: str


class LoyaltyTransactionResponse(BaseModel):
    id: int
    user_id: int
    booking_id: Optional[int] = None
    booking_reference: Optional[str] = None
    entry_type: str
    points_delta: int
    balance_after: int
    tier_after: str
    description: str
    created_at: datetime


class FavoriteFacilityItem(BaseModel):
    lot_id: int
    lot_name: str
    lot_area: str
    visit_count: int
    last_visited_at: datetime


class CustomerRetentionInsights(BaseModel):
    status_label: str
    bookings_last_30_days: int
    days_since_last_booking: Optional[int] = None
    favorite_facilities: list[FavoriteFacilityItem]


class CustomerLoyaltyProfileResponse(BaseModel):
    user_id: int
    name: str
    email: str
    membership_tier: str
    tier_label: str
    discount_pct: float
    completed_bookings_count: int
    next_tier: Optional[str] = None
    next_tier_label: Optional[str] = None
    next_tier_min_bookings: Optional[int] = None
    bookings_to_next_tier: int = 0
    progress_pct: float = 0.0
    reward_points_balance: int
    points_value_inr: float
    lifetime_points_earned: int
    lifetime_points_redeemed: int
    total_tier_savings_inr: float
    total_points_savings_inr: float
    total_loyalty_savings_inr: float
    membership_upgraded_at: Optional[datetime] = None
    retention: CustomerRetentionInsights
    policy: LoyaltyPolicySummary
    transactions: list[LoyaltyTransactionResponse]


class OwnerRetentionFacilityRow(BaseModel):
    lot_id: int
    lot_name: str
    total_bookings: int
    repeat_drivers: int


class OwnerRetentionResponse(BaseModel):
    total_unique_drivers: int
    repeat_drivers_count: int
    repeat_booking_rate_pct: float
    total_completed_bookings: int
    tier_breakdown: dict[str, int]
    top_repeat_facilities: list[OwnerRetentionFacilityRow]
    empty_state_message: str


# --- Phase 6: Multi-Level Floors, Zones, Smart Recommendations & Telemetry ---

ZoneAvailabilityStatusType = Literal["available", "temporarily_unavailable", "maintenance"]


class FacilityEntranceItem(BaseModel):
    name: str = Field(..., min_length=2, max_length=100)
    gate_type: Literal["entry", "exit", "entry_exit"] = "entry_exit"
    notes: Optional[str] = Field(None, max_length=200)

    @field_validator("name")
    @classmethod
    def clean_entrance_name(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Entrance name must be at least 2 characters.")
        return cleaned


class FacilityEntrancesUpdateRequest(BaseModel):
    entrances: list[FacilityEntranceItem] = Field(default_factory=list, max_length=20)


class ParkingFloorCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    floor_code: Optional[str] = Field(None, max_length=32)
    level_order: int = Field(0, ge=-20, le=50)
    description: Optional[str] = Field(None, max_length=255)
    entrance_gate: Optional[str] = Field(None, max_length=120)
    is_active: bool = True

    @field_validator("name")
    @classmethod
    def clean_floor_name(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Floor name must be at least 2 characters.")
        return cleaned


class ParkingFloorUpdate(ParkingFloorCreate):
    pass


class ParkingZoneCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    zone_code: Optional[str] = Field(None, max_length=32)
    total_capacity: int = Field(..., ge=1, le=10000)
    bookable_capacity: int = Field(..., ge=0, le=10000)
    supported_vehicles: SupportedVehiclesType = "both"
    price_per_hour_override: Optional[float] = Field(None, ge=0.0, le=5000.0)
    is_active: bool = True
    availability_status: ZoneAvailabilityStatusType = "available"
    entrance_name: Optional[str] = Field(None, max_length=120)
    exit_name: Optional[str] = Field(None, max_length=120)
    walking_distance_m: Optional[int] = Field(None, ge=0, le=2000)
    opening_time: Optional[str] = Field(None, pattern=r"^\d{2}:\d{2}$")
    closing_time: Optional[str] = Field(None, pattern=r"^\d{2}:\d{2}$")
    is_24_hours: Optional[bool] = None
    sensor_external_id: Optional[str] = Field(None, max_length=100)
    pms_zone_code: Optional[str] = Field(None, max_length=100)

    @field_validator("name")
    @classmethod
    def clean_zone_name(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Zone name must be at least 2 characters.")
        return cleaned

    @field_validator("opening_time")
    @classmethod
    def clean_zone_open(cls, value: Optional[str]) -> Optional[str]:
        if value is None or not value.strip():
            return None
        return _validate_hhmm(value, allow_24_end=False)

    @field_validator("closing_time")
    @classmethod
    def clean_zone_close(cls, value: Optional[str]) -> Optional[str]:
        if value is None or not value.strip():
            return None
        return _validate_hhmm(value, allow_24_end=True)

    def validate_business_rules(self) -> None:
        if self.bookable_capacity > self.total_capacity:
            raise ValueError("Zone bookable capacity cannot exceed zone total capacity.")
        if (self.opening_time and not self.closing_time) or (self.closing_time and not self.opening_time):
            if self.is_24_hours is not True:
                raise ValueError("Provide both opening and closing times for a zone, or leave both blank to inherit facility hours.")
        if self.opening_time and self.closing_time and self.is_24_hours is not True and self.opening_time == self.closing_time:
            raise ValueError("Zone opening and closing times cannot be identical unless marked 24 Hours.")


class ParkingZoneUpdate(ParkingZoneCreate):
    pass


class ZoneAvailabilityToggleRequest(BaseModel):
    is_active: Optional[bool] = None
    availability_status: Optional[ZoneAvailabilityStatusType] = None


class ZoneTelemetryRecordInput(BaseModel):
    timestamp: str = Field(..., min_length=10, max_length=40)
    occupied_slots: int = Field(..., ge=0, le=10000)
    source_type: Literal["live", "pms", "historical"] = "live"


class ZoneTelemetryIngestRequest(BaseModel):
    records: list[ZoneTelemetryRecordInput] = Field(..., min_length=1, max_length=1000)


class ZoneForecastInfo(BaseModel):
    predicted_occupied_slots: Optional[int] = None
    predicted_free_slots: Optional[int] = None
    predicted_occupancy_rate: Optional[float] = None
    availability_source: str = "Unknown"
    data_label: str = "No zone-level telemetry yet"
    sample_count: int = 0
    is_crowded: bool = False


class ParkingZoneDetailResponse(BaseModel):
    id: int
    lot_id: int
    floor_id: int
    floor_name: str
    name: str
    zone_code: Optional[str] = None
    total_capacity: int
    bookable_capacity: int
    supported_vehicles: str
    price_per_hour_override: Optional[float] = None
    effective_price_per_hour: float
    is_active: bool
    availability_status: str
    entrance_name: Optional[str] = None
    exit_name: Optional[str] = None
    walking_distance_m: Optional[int] = None
    opening_time: Optional[str] = None
    closing_time: Optional[str] = None
    is_24_hours: Optional[bool] = None
    effective_opening_time: str
    effective_closing_time: str
    effective_is_24_hours: bool
    sensor_external_id: Optional[str] = None
    pms_zone_code: Optional[str] = None
    active_reservations_count: int = 0
    reserved_spaces_now_or_window: int = 0
    available_bookable_spaces: int = 0
    is_eligible_for_request: bool = True
    ineligible_reason: Optional[str] = None
    is_recommended: bool = False
    recommendation_score: Optional[float] = None
    recommendation_reasons: list[str] = []
    forecast: ZoneForecastInfo
    created_at: datetime
    updated_at: datetime


class ParkingFloorDetailResponse(BaseModel):
    id: int
    lot_id: int
    name: str
    floor_code: Optional[str] = None
    level_order: int
    description: Optional[str] = None
    entrance_gate: Optional[str] = None
    is_active: bool
    total_capacity: int
    bookable_capacity: int
    active_reservations_count: int
    available_bookable_spaces: int
    predicted_occupancy_rate: Optional[float] = None
    prediction_source: str = "Unknown"
    zones: list[ParkingZoneDetailResponse] = []
    created_at: datetime
    updated_at: datetime


class ZoneAiInsightsSummary(BaseModel):
    has_sufficient_zone_telemetry: bool = False
    facility_forecast_occupancy_rate: Optional[float] = None
    facility_forecast_source: str = "Unknown"
    crowded_floors: list[str] = []
    high_demand_zones: list[str] = []
    less_crowded_alternatives: list[str] = []
    summary_message: str


class LotZonesExplorerResponse(BaseModel):
    lot_id: int
    lot_name: str
    has_floors_zones: bool
    total_floors: int
    total_zones: int
    active_zones: int
    facility_capacity: int
    facility_bookable_capacity: int
    allocated_total_capacity: int
    allocated_bookable_capacity: int
    unallocated_total_capacity: int
    unallocated_bookable_capacity: int
    entrances: list[FacilityEntranceItem] = []
    recommended_floor_id: Optional[int] = None
    recommended_zone_id: Optional[int] = None
    recommended_zone_name: Optional[str] = None
    recommended_floor_name: Optional[str] = None
    recommendation_reasons: list[str] = []
    ai_insights: ZoneAiInsightsSummary
    floors: list[ParkingFloorDetailResponse] = []


class BookingZoneOption(BaseModel):
    id: int
    floor_id: int
    floor_name: str
    name: str
    zone_code: Optional[str] = None
    bookable_capacity: int
    available_bookable_spaces: int
    max_overlapping_reserved: int
    effective_price_per_hour: float
    supported_vehicles: str
    is_active: bool
    availability_status: str
    walking_distance_m: Optional[int] = None
    entrance_name: Optional[str] = None
    is_eligible: bool
    ineligible_reason: Optional[str] = None
    is_recommended: bool = False
    recommendation_reasons: list[str] = []
    predicted_occupancy_rate: Optional[float] = None
    prediction_source: str = "Unknown"


class BookingFloorOption(BaseModel):
    id: int
    name: str
    floor_code: Optional[str] = None
    level_order: int
    is_active: bool
    available_bookable_spaces: int
    zones: list[BookingZoneOption] = []


BookingAvailabilityResponse.model_rebuild()


# --- Phase 7: Razorpay Test Mode Payment Schemas ---


class PaymentConfigResponse(BaseModel):
    razorpay_enabled: bool
    razorpay_key_id: Optional[str] = None
    razorpay_mode: str
    fallback_simulated_enabled: bool = True
    webhook_configured: bool = False
    currency: str = "INR"
    test_mode_only: bool = True
    notice: str


class RazorpayOrderCreateRequest(BaseModel):
    booking_id: int = Field(..., ge=1)


class RazorpayOrderCreateResponse(BaseModel):
    booking_id: int
    booking_reference: str
    order_id: str
    amount_paise: int
    amount_inr: float
    currency: str
    key_id: str
    is_test_mode: bool = True
    facility_name: str
    description: str
    customer_name: str
    customer_email: str
    parking_amount_inr: float
    convenience_fee_inr: float
    hold_expires_at: Optional[datetime] = None


class RazorpayVerifyRequest(BaseModel):
    booking_id: int = Field(..., ge=1)
    razorpay_order_id: str = Field(..., min_length=6, max_length=100)
    razorpay_payment_id: str = Field(..., min_length=6, max_length=100)
    razorpay_signature: str = Field(..., min_length=16, max_length=255)


class RazorpayFailRequest(BaseModel):
    booking_id: int = Field(..., ge=1)
    razorpay_order_id: Optional[str] = Field(None, max_length=100)
    razorpay_payment_id: Optional[str] = Field(None, max_length=100)
    error_code: Optional[str] = Field(None, max_length=80)
    error_description: Optional[str] = Field(None, max_length=255)
    release_hold: bool = False


class PaymentHistoryItem(BaseModel):
    id: int
    booking_id: int
    booking_reference: str
    lot_id: int
    lot_name: str
    payment_reference: str
    transaction_type: str
    parent_payment_id: Optional[int] = None
    gateway: str
    gateway_order_id: Optional[str] = None
    gateway_payment_id: Optional[str] = None
    gateway_refund_id: Optional[str] = None
    gateway_status: Optional[str] = None
    amount_paise: Optional[int] = None
    payment_mode: str
    payment_method: str
    parking_amount_inr: float
    convenience_fee_inr: float
    total_amount_inr: float
    currency: str
    status: str
    failure_reason: Optional[str] = None
    is_test_mode: bool
    created_at: datetime


class PaymentHistorySummary(BaseModel):
    total_transactions: int
    succeeded_charges_count: int
    failed_charges_count: int
    refunds_count: int
    total_charged_inr: float
    total_refunded_inr: float
    net_paid_inr: float


class PaymentHistoryResponse(BaseModel):
    summary: PaymentHistorySummary
    transactions: list[PaymentHistoryItem]


# --- Phase 9: Admin Dashboard & Platform Analytics ---


class AdminPlatformSummary(BaseModel):
    total_bookings: int
    active_bookings: int
    completed_bookings: int
    cancelled_bookings: int
    no_show_bookings: int
    expired_or_failed_bookings: int
    gross_booking_volume_inr: float
    platform_convenience_fee_inr: float
    owner_payout_net_inr: float
    total_refunded_inr: float
    active_drivers_count: int
    total_drivers_count: int
    active_owners_count: int
    total_owners_count: int
    total_admins_count: int
    total_facilities: int
    active_facilities: int
    total_capacity_slots: int


class AdminBookingTrendPoint(BaseModel):
    date: str
    total_bookings: int
    completed_bookings: int
    cancelled_bookings: int
    revenue_inr: float
    refunds_inr: float


class AdminCancellationBreakdownItem(BaseModel):
    cancellation_type: str
    count: int
    refund_amount_inr: float
    fee_amount_inr: float


class AdminCancellationAnalytics(BaseModel):
    total_cancellations: int
    total_no_shows: int
    cancellation_rate_pct: float
    no_show_rate_pct: float
    total_refunds_inr: float
    total_cancellation_fees_inr: float
    incidents_count: int
    breakdown_by_type: list[AdminCancellationBreakdownItem]


class AdminFacilityPerformanceRow(BaseModel):
    lot_id: int
    lot_name: str
    area: str
    lot_type: str
    owner_id: Optional[int] = None
    owner_name: Optional[str] = None
    is_active: bool
    capacity: int
    price_per_hour: float
    total_bookings: int
    completed_bookings: int
    cancelled_bookings: int
    gross_revenue_inr: float
    net_owner_earning_inr: float
    avg_occupancy_pct: Optional[float] = None
    peak_occupancy_pct: Optional[float] = None


class AdminHourlyOccupancyPoint(BaseModel):
    hour: int
    hour_label: str
    avg_occupancy_pct: float


class AdminAreaDemandRow(BaseModel):
    area: str
    facilities_count: int
    total_capacity: int
    avg_occupancy_pct: Optional[float] = None
    total_bookings: int


class AdminDemandInsights(BaseModel):
    platform_avg_occupancy_pct: Optional[float] = None
    peak_hour_label: Optional[str] = None
    peak_hour_occupancy_pct: Optional[float] = None
    total_historical_records: int
    hourly_occupancy_profile: list[AdminHourlyOccupancyPoint]
    area_demand: list[AdminAreaDemandRow]


class AdminPeriodTrendPoint(BaseModel):
    period: str
    total_bookings: int
    completed_bookings: int
    cancelled_bookings: int
    revenue_inr: float
    refunds_inr: float


class AdminPaymentStatusItem(BaseModel):
    status: str
    gateway: str
    count: int
    total_amount_inr: float


class AdminFloorZoneUtilRow(BaseModel):
    lot_id: int
    lot_name: str
    floors_count: int
    zones_count: int
    active_zones_count: int
    zone_total_capacity: int
    zone_bookable_capacity: int
    active_zone_bookings: int


class AdminBookingMonitorRow(BaseModel):
    id: int
    booking_reference: str
    driver_name: str
    driver_email: str
    lot_id: int
    lot_name: str
    vehicle_type: str
    status: str
    total_amount_inr: float
    refund_amount_inr: float
    start_time: datetime
    end_time: datetime
    created_at: datetime


class AdminReportedIssueRow(BaseModel):
    id: int
    booking_id: int
    booking_reference: Optional[str] = None
    lot_id: int
    lot_name: str
    incident_type: str
    reason: str
    refund_amount_inr: float
    status: str
    created_at: datetime


class AdminSuspiciousActivityRow(BaseModel):
    user_id: int
    user_name: str
    user_email: str
    signal_type: str
    severity: str
    detail: str
    event_count: int


class AdminIncidentUpdateRequest(BaseModel):
    status: Literal["recorded", "under_review", "resolved"]


class AdminOverviewResponse(BaseModel):
    summary: AdminPlatformSummary
    booking_trends: list[AdminBookingTrendPoint]
    weekly_trends: list[AdminPeriodTrendPoint] = []
    monthly_trends: list[AdminPeriodTrendPoint] = []
    payment_status_breakdown: list[AdminPaymentStatusItem] = []
    cancellation_analytics: AdminCancellationAnalytics
    facility_performance: list[AdminFacilityPerformanceRow]
    floor_zone_utilization: list[AdminFloorZoneUtilRow] = []
    demand_insights: AdminDemandInsights
    recent_bookings: list[AdminBookingMonitorRow] = []
    reported_issues: list[AdminReportedIssueRow] = []
    suspicious_activities: list[AdminSuspiciousActivityRow] = []


class AdminUserRow(BaseModel):
    id: int
    name: str
    email: str
    role: str
    is_active: bool
    email_verified: bool = False
    email_verified_at: Optional[datetime] = None
    membership_tier: str
    reward_points_balance: int
    bookings_count: int
    owned_lots_count: int
    total_spent_inr: float
    created_at: datetime


class AdminUserUpdateRequest(BaseModel):
    is_active: Optional[bool] = None
    role: Optional[Literal["driver", "owner", "admin"]] = None


class AdminFacilityStatusRequest(BaseModel):
    is_active: bool


# --- Phase 11: BookMyShow-Style Numbered Parking Spaces ---

SpaceAvailabilityStatusType = Literal["available", "maintenance", "unavailable"]
SlotStateType = Literal["available", "booked", "locked", "unavailable"]


class ParkingSpaceCreateRequest(BaseModel):
    space_code: str = Field(..., min_length=1, max_length=32)
    row_label: Optional[str] = Field(None, max_length=40)
    floor_id: Optional[int] = Field(None, ge=1)
    zone_id: Optional[int] = Field(None, ge=1)
    display_order: int = Field(0, ge=0, le=100000)
    vehicle_type: SupportedVehiclesType = "both"
    price_per_hour_override: Optional[float] = Field(None, ge=0.0, le=5000.0)
    is_active: bool = True
    availability_status: SpaceAvailabilityStatusType = "available"

    @field_validator("space_code")
    @classmethod
    def clean_space_code(cls, value: str) -> str:
        cleaned = value.strip().upper()
        if not cleaned or len(cleaned) > 32:
            raise ValueError("Space code must be 1–32 characters.")
        return cleaned


class ParkingSpaceUpdateRequest(ParkingSpaceCreateRequest):
    pass


class ParkingSpaceBulkCreateRequest(BaseModel):
    prefix: str = Field(..., min_length=1, max_length=12)
    start_number: int = Field(1, ge=1, le=9999)
    count: int = Field(..., ge=1, le=200)
    pad_width: int = Field(2, ge=1, le=4)
    row_label: Optional[str] = Field(None, max_length=40)
    floor_id: Optional[int] = Field(None, ge=1)
    zone_id: Optional[int] = Field(None, ge=1)
    vehicle_type: SupportedVehiclesType = "both"
    price_per_hour_override: Optional[float] = Field(None, ge=0.0, le=5000.0)
    is_active: bool = True
    availability_status: SpaceAvailabilityStatusType = "available"

    @field_validator("prefix")
    @classmethod
    def clean_prefix(cls, value: str) -> str:
        cleaned = value.strip().upper()
        if not cleaned:
            raise ValueError("Prefix is required.")
        return cleaned


class ParkingSpaceStatusUpdateRequest(BaseModel):
    availability_status: Optional[SpaceAvailabilityStatusType] = None
    is_active: Optional[bool] = None


class OwnerSpaceBookingSummary(BaseModel):
    booking_id: int
    booking_reference: str
    status: str
    vehicle_type: str
    vehicle_number: Optional[str] = None
    start_time: datetime
    end_time: datetime
    hold_expires_at: Optional[datetime] = None


class ParkingSpaceSlotResponse(BaseModel):
    id: int
    lot_id: int
    floor_id: Optional[int] = None
    floor_name: Optional[str] = None
    zone_id: Optional[int] = None
    zone_name: Optional[str] = None
    space_code: str
    row_label: Optional[str] = None
    display_order: int = 0
    vehicle_type: str
    price_per_hour_override: Optional[float] = None
    effective_price_per_hour: float
    is_active: bool
    availability_status: str
    slot_state: SlotStateType
    state_reason: Optional[str] = None
    hold_expires_at: Optional[datetime] = None
    active_booking: Optional[OwnerSpaceBookingSummary] = None
    created_at: datetime
    updated_at: datetime


class LotSpacesMapResponse(BaseModel):
    lot_id: int
    lot_name: str
    has_numbered_spaces: bool
    total_spaces: int
    available_count: int
    booked_count: int
    locked_count: int
    unavailable_count: int
    facility_capacity: int
    facility_bookable_capacity: int
    start_time: Optional[str] = None
    end_time: Optional[str] = None
    vehicle_type: str = "car"
    spaces: list[ParkingSpaceSlotResponse] = []

