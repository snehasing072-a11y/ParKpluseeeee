export type VehicleType = 'car' | 'bike';
export type PreferenceType = 'best_match' | 'cheapest' | 'nearest' | 'best_availability';

export interface SearchPayload {
  destination: string;
  destination_lat: number | null;
  destination_lng: number | null;
  arrival_date: string;
  arrival_time: string;
  vehicle_type: VehicleType;
  duration_minutes: number;
  max_walking_distance_m: number;
  preference: PreferenceType;
}

export interface SearchRecord {
  id: number;
  destination: string;
  destination_lat: number | null;
  destination_lng: number | null;
  arrival_time: string;
  vehicle_type: VehicleType;
  duration_minutes: number;
  max_walking_distance_m: number;
  preference: PreferenceType;
  created_at: string;
}

export interface ValidationFieldError {
  field: string;
  message: string;
}

export interface ParkingLot {
  id: number;
  name: string;
  address: string;
  area: string;
  lot_type: string;
  latitude: number;
  longitude: number;
  capacity: number;
  price_per_hour: number;
  supported_vehicles: 'car' | 'bike' | 'both';
  opening_time: string;
  closing_time: string;
  is_24_hours: boolean;
  latest_occupied_slots: number | null;
  latest_free_slots: number | null;
  latest_occupancy_rate: number | null;
  availability_source: 'Live' | 'Predicted' | 'Baseline' | 'Unknown';
  data_label: string;
  latest_timestamp: string | null;
}

export interface LotOccupancyPoint {
  timestamp: string;
  occupied_slots: number;
  free_slots: number;
  occupancy_rate: number;
  source_type: string;
}

export interface LotDetailResponse {
  lot: Omit<
    ParkingLot,
    | 'latest_occupied_slots'
    | 'latest_free_slots'
    | 'latest_occupancy_rate'
    | 'availability_source'
    | 'data_label'
    | 'latest_timestamp'
  > & {
    bookable_capacity?: number;
    floors_count?: number;
    zones_count?: number;
    entrances?: FacilityEntranceItem[];
  };
  availability_source: 'Live' | 'Predicted' | 'Baseline' | 'Unknown';
  data_label: string;
  recent_24h: LotOccupancyPoint[];
}

export interface PipelineStatus {
  database_engine: string;
  total_lots: number;
  total_raw_occupancy_records: number;
  unprocessed_occupancy_records: number;
  total_historical_records: number;
  simulated_records: number;
  live_records: number;
  earliest_timestamp: string | null;
  latest_timestamp: string | null;
  tables: string[];
}

export interface PipelineRunResult {
  status: string;
  raw_records_read: number;
  invalid_dropped: number;
  duplicates_removed: number;
  missing_imputed: number;
  records_normalised_stored: number;
  total_historical_rows: number;
  source_types: string[];
  executed_at: string;
}

export interface GeocodeResult {
  query: string;
  display_name: string;
  latitude: number;
  longitude: number;
  source: string;
  is_fallback: boolean;
  accuracy: string;
  cached: boolean;
  warning: string | null;
}

export interface RecommendationBreakdown {
  overall_score_pct: number;
  availability_score: number;
  distance_score: number;
  price_score: number;
  demand_stability_score: number;
  personalization_score: number;
  badge?: string | null;
  reasons: string[];
}

export interface DiscoverRecommendationSummary {
  personalized_for_user: boolean;
  driver_tier?: string | null;
  member_discount_pct: number;
  median_estimated_cost_inr?: number | null;
  top_recommended_lot_id?: number | null;
  top_recommended_lot_name?: string | null;
  best_value_lot_id?: number | null;
  best_value_lot_name?: string | null;
  nearest_lot_id?: number | null;
  nearest_lot_name?: string | null;
  summary_text: string;
}

export interface DiscoverLotItem {
  id: number;
  name: string;
  address: string;
  area: string;
  lot_type: string;
  latitude: number;
  longitude: number;
  capacity: number;
  bookable_capacity?: number;
  estimated_bookable_free?: number | null;
  price_per_hour: number;
  estimated_total_cost: number;
  member_discount_pct?: number;
  member_estimated_total_cost?: number | null;
  supported_vehicles: 'car' | 'bike' | 'both';
  opening_time: string;
  closing_time: string;
  is_24_hours: boolean;
  closes_before_departure: boolean;
  distance_m: number;
  estimated_walking_minutes: number;
  latest_occupied_slots: number | null;
  latest_free_slots: number | null;
  latest_occupancy_rate: number | null;
  mid_stay_occupancy_rate?: number | null;
  historical_avg_occupancy_rate?: number | null;
  demand_level?: 'low' | 'moderate' | 'high' | 'surging' | 'unknown';
  occupancy_trend?: 'filling_fast' | 'steady' | 'easing' | 'unknown';
  availability_status: 'high' | 'moderate' | 'low' | 'unknown';
  availability_source: 'Live' | 'Predicted' | 'Baseline' | 'Unknown';
  data_label: string;
  latest_timestamp: string | null;
  confidence?: number | null;
  lower_bound_free_slots?: number | null;
  upper_bound_free_slots?: number | null;
  high_uncertainty?: boolean;
  uncertainty_warning?: string | null;
  score?: number | null;
  price_vs_median_inr?: number | null;
  price_delta_pct?: number | null;
  distance_vs_nearest_m?: number | null;
  is_cheapest?: boolean;
  is_nearest?: boolean;
  is_highest_availability?: boolean;
  recommendation?: RecommendationBreakdown | null;
  floors_count?: number;
  zones_count?: number;
}

export interface DiscoverResponse {
  search_id: number | null;
  query: {
    destination: string;
    arrival_time: string;
    vehicle_type: string;
    duration_minutes: number;
    max_walking_distance_m: number;
    preference: string;
    availability_filter: string;
    sort_by: string;
  };
  geocoding: GeocodeResult;
  radius_expanded: boolean;
  requested_radius_m: number;
  effective_radius_m: number;
  total_results: number;
  excluded_closed_count: number;
  excluded_vehicle_count: number;
  excluded_availability_count: number;
  message: string;
  recommendation_summary?: DiscoverRecommendationSummary | null;
  results: DiscoverLotItem[];
}

export interface DiscoverParams {
  search_id?: number;
  destination?: string;
  destination_lat?: number | null;
  destination_lng?: number | null;
  arrival_date?: string;
  arrival_time?: string;
  vehicle_type?: 'car' | 'bike' | 'all';
  max_walking_distance_m?: number;
  duration_minutes?: number;
  preference?: PreferenceType;
  availability_filter?: 'all' | 'high' | 'moderate';
  sort_by?: 'preference' | 'distance' | 'price' | 'availability';
}

export interface ModelMetricsSummary {
  model_name: string;
  mae: number;
  rmse: number;
  baseline_mae: number;
  baseline_rmse: number;
  mae_improvement_pct: number;
  rmse_improvement_pct: number;
  model_beats_baseline: boolean;
  active_source: 'Predicted' | 'Baseline';
  dataset_source: string;
  sample_count: number;
  train_sample_count: number;
  test_sample_count: number;
  train_start: string;
  train_end: string;
  test_start: string;
  test_end: string;
  trained_at: string;
}

export interface PredictResponse {
  lot_id: number;
  lot_name: string;
  capacity: number;
  arrival_time: string;
  predicted_occupied_slots: number | null;
  predicted_occupancy_rate: number | null;
  predicted_free_slots: number | null;
  lower_bound_occupied_slots: number | null;
  upper_bound_occupied_slots: number | null;
  lower_bound_free_slots: number | null;
  upper_bound_free_slots: number | null;
  availability_source: 'Live' | 'Predicted' | 'Baseline' | 'Unknown';
  data_label: string;
  confidence: number;
  uncertainty_interval_width: number;
  high_uncertainty: boolean;
  uncertainty_warning: string | null;
  last_updated: string | null;
  model_metrics: ModelMetricsSummary | null;
  data_source_explanation: string;
}

export interface DatasetQualityReport {
  total_records: number;
  lots_present: number;
  expected_lots: number;
  min_records_per_lot: number;
  max_records_per_lot: number;
  missing_values_count: number;
  duplicate_records_count: number;
  earliest_timestamp: string | null;
  latest_timestamp: string | null;
  span_days: number;
  source_types: Record<string, number>;
  occupancy_rate_mean: number | null;
  occupancy_rate_std: number | null;
  occupancy_rate_min: number | null;
  occupancy_rate_p25: number | null;
  occupancy_rate_median: number | null;
  occupancy_rate_p75: number | null;
  occupancy_rate_max: number | null;
  data_consistent: boolean;
  sufficient_for_training: boolean;
}

export interface DashboardLotOption {
  id: number;
  name: string;
  area: string;
  lot_type: string;
  capacity: number;
}

export interface DashboardForecastPoint {
  hour: number;
  hour_label: string;
  timestamp: string;
  predicted_occupancy_pct: number | null;
  predicted_free_slots: number | null;
  lower_free_slots: number | null;
  upper_free_slots: number | null;
  lower_occupancy_pct: number | null;
  upper_occupancy_pct: number | null;
  confidence: number;
  high_uncertainty: boolean;
  availability_source: 'Live' | 'Predicted' | 'Baseline' | 'Unknown';
}

export interface DashboardTestSeriesPoint {
  timestamp: string;
  label: string;
  actual_occupancy_pct: number;
  predicted_occupancy_pct: number;
  baseline_occupancy_pct: number;
  lower_pct: number;
  upper_pct: number;
}

export interface DashboardDailyPatternPoint {
  hour: number;
  hour_label: string;
  weekday_pct: number;
  weekend_pct: number;
}

export interface DashboardMetricsResponse {
  evaluation_notice: string;
  lot: DashboardLotOption;
  all_lots: DashboardLotOption[];
  dataset_quality: DatasetQualityReport;
  model_metrics: ModelMetricsSummary;
  selected_prediction: PredictResponse;
  forecast_24h: DashboardForecastPoint[];
  actual_vs_predicted: DashboardTestSeriesPoint[];
  daily_pattern: DashboardDailyPatternPoint[];
}

export type UserRole = 'driver' | 'owner' | 'admin';
export type LotCategory = 'market' | 'office' | 'mall' | 'transit' | 'campus';
export type SupportedVehicles = 'car' | 'bike' | 'both';

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  role: UserRole | string;
  is_active?: boolean;
  email_verified?: boolean;
  email_verified_at?: string | null;
  membership_tier: string;
  reward_points_balance: number;
  created_at: string;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  user: AuthUser;
  verification_email_sent?: boolean | null;
  verification_delivery_error?: string | null;
  message?: string | null;
}

export interface VerifyEmailResponse {
  verified: boolean;
  message: string;
  user: AuthUser;
}

export interface ResendVerificationResponse {
  sent: boolean;
  provider: string;
  message: string;
  error?: string | null;
}

export interface SessionResponse {
  authenticated: boolean;
  access_token: string | null;
  user: AuthUser | null;
}

export interface OwnerFacility {
  id: number;
  owner_id: number | null;
  name: string;
  address: string;
  area: string;
  lot_type: LotCategory | string;
  latitude: number;
  longitude: number;
  capacity: number;
  bookable_capacity: number;
  price_per_hour: number;
  supported_vehicles: SupportedVehicles | string;
  opening_time: string;
  closing_time: string;
  is_24_hours: boolean;
  is_active: boolean;
  floors_count?: number;
  zones_count?: number;
  created_at: string;
}

export interface OwnerFacilityPayload {
  name: string;
  address: string;
  area: string;
  lot_type: LotCategory;
  latitude: number;
  longitude: number;
  capacity: number;
  bookable_capacity: number;
  price_per_hour: number;
  supported_vehicles: SupportedVehicles;
  opening_time: string;
  closing_time: string;
  is_24_hours: boolean;
  is_active: boolean;
}

export interface OwnerBookingStats {
  status: string;
  total_bookings: number;
  active_reservations: number;
  upcoming_bookings: number;
  occupied_spaces: number;
  completed_bookings: number;
  total_revenue_inr: number;
  platform_fees_inr: number;
  empty_state_message: string;
}

export interface OwnerDashboardSummary {
  total_facilities: number;
  active_facilities: number;
  inactive_facilities: number;
  total_capacity: number;
  total_bookable_capacity: number;
  total_floors?: number;
  total_zones?: number;
  booking_stats: OwnerBookingStats;
}

export interface OwnerDashboardResponse {
  owner: AuthUser;
  summary: OwnerDashboardSummary;
  facilities: OwnerFacility[];
}

// --- Phase 4: Smart Booking, Holds, Test-Mode Payments, Ledger & QR Verification ---

export type PaymentMethodType = 'test_upi' | 'test_card' | 'test_wallet';
export type PaymentOutcomeType = 'success' | 'fail';
export type QrActionType = 'preview' | 'check_in' | 'check_out';

export interface PricingBreakdown {
  price_per_hour: number;
  duration_minutes: number;
  spaces_reserved: number;
  base_parking_amount_inr: number;
  membership_tier: string;
  membership_discount_pct: number;
  membership_discount_inr: number;
  points_redeemed: number;
  points_discount_inr: number;
  estimated_points_earned: number;
  parking_amount_inr: number;
  convenience_fee_inr: number;
  convenience_fee_label: string;
  total_amount_inr: number;
  owner_payout_inr: number;
  parkpulse_revenue_inr: number;
  currency: string;
  payment_mode: string;
}

export interface CancellationPolicySummary {
  free_cancellation_minutes_before: number;
  late_cancellation_fee_rate: number;
  late_cancellation_fee_pct: number;
  late_cancellation_max_fee_inr: number;
  no_show_grace_minutes: number;
  no_show_fee_rate: number;
  no_show_fee_pct: number;
  no_show_max_fee_inr: number;
  policy_summary: string;
}

export interface CancellationPreviewResponse {
  booking_id: number;
  booking_reference: string;
  status: string;
  can_cancel: boolean;
  cannot_cancel_reason: string | null;
  is_free_cancellation: boolean;
  free_cancellation_deadline: string;
  minutes_until_arrival: number;
  cancellation_type: string;
  parking_amount_inr: number;
  convenience_fee_inr: number;
  total_paid_inr: number;
  cancellation_fee_inr: number;
  parking_refund_inr: number;
  convenience_fee_refund_inr: number;
  refund_amount_inr: number;
  late_fee_rate_pct: number;
  late_fee_max_inr: number;
  payment_mode: string;
  policy_note: string;
}

export interface BookingAvailabilityResponse {
  lot_id: number;
  lot_name: string;
  lot_address: string;
  lot_area: string;
  supported_vehicles: string;
  opening_time: string;
  closing_time: string;
  is_24_hours: boolean;
  is_active: boolean;
  start_time: string;
  end_time: string;
  duration_minutes: number;
  vehicle_type: string;
  spaces_requested: number;
  total_physical_capacity: number;
  bookable_capacity: number;
  max_overlapping_reserved: number;
  available_bookable_spaces: number;
  overlapping_active_bookings: number;
  is_bookable: boolean;
  unavailable_reason: string | null;
  pricing: PricingBreakdown;
  free_cancellation_deadline: string;
  cancellation_policy: CancellationPolicySummary;
  inventory_source: string;
  has_floors_zones?: boolean;
  has_numbered_spaces?: boolean;
  allocation_mode?: string;
  selected_floor_id?: number | null;
  selected_zone_id?: number | null;
  selected_space_id?: number | null;
  selected_floor_name?: string | null;
  selected_zone_name?: string | null;
  selected_space_code?: string | null;
  recommended_floor_id?: number | null;
  recommended_zone_id?: number | null;
  floors?: BookingFloorOption[];
}

export interface BookingHoldPayload {
  lot_id: number;
  floor_id?: number | null;
  zone_id?: number | null;
  space_id?: number | null;
  preference?: PreferenceType;
  start_time: string;
  end_time: string;
  vehicle_type: VehicleType;
  vehicle_number?: string | null;
  spaces_reserved: number;
  redeem_points?: number;
}

export interface BookingPayPayload {
  payment_method: PaymentMethodType;
  simulate_outcome: PaymentOutcomeType;
}

export interface LedgerEntryRecord {
  id: number;
  booking_id: number;
  booking_reference: string | null;
  payment_id: number;
  lot_id: number;
  lot_name: string | null;
  owner_id: number | null;
  entry_type: string;
  beneficiary_type: string;
  amount_inr: number;
  currency: string;
  settlement_mode: string;
  description: string;
  created_at: string;
}

export interface BookingRecord {
  id: number;
  booking_reference: string;
  user_id: number;
  customer_name: string | null;
  customer_email: string | null;
  lot_id: number;
  lot_name: string;
  lot_address: string;
  lot_area: string;
  floor_id?: number | null;
  zone_id?: number | null;
  space_id?: number | null;
  floor_name?: string | null;
  zone_name?: string | null;
  space_code?: string | null;
  allocation_mode?: string;
  vehicle_type: string;
  vehicle_number: string | null;
  spaces_reserved: number;
  start_time: string;
  end_time: string;
  duration_minutes: number;
  price_per_hour_snapshot: number;
  base_parking_amount_inr: number;
  membership_tier_snapshot: string;
  membership_discount_pct: number;
  membership_discount_inr: number;
  points_redeemed: number;
  points_discount_inr: number;
  points_earned: number;
  parking_amount_inr: number;
  convenience_fee_inr: number;
  total_amount_inr: number;
  owner_payout_inr: number;
  parkpulse_revenue_inr: number;
  status: string;
  display_category: string;
  hold_expires_at: string | null;
  free_cancellation_deadline: string;
  no_show_eligible_at: string;
  is_free_cancellation_available: boolean;
  qr_token: string | null;
  checked_in_at: string | null;
  checked_out_at: string | null;
  cancelled_at: string | null;
  cancellation_reason: string | null;
  cancelled_by: string | null;
  cancellation_type: string | null;
  cancellation_fee_inr: number;
  refund_amount_inr: number;
  refund_reference: string | null;
  no_show_marked_at: string | null;
  payment_mode: string;
  payment_gateway?: string;
  payment_method?: string | null;
  payment_status: string | null;
  payment_reference: string | null;
  razorpay_order_id?: string | null;
  razorpay_payment_id?: string | null;
  razorpay_refund_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface DriverBookingsSummary {
  active_count: number;
  upcoming_count: number;
  completed_count: number;
  cancelled_count: number;
  no_show_count: number;
  total_spent_inr: number;
  total_refunded_inr: number;
}

export interface DriverBookingsListResponse {
  summary: DriverBookingsSummary;
  policy: CancellationPolicySummary;
  bookings: BookingRecord[];
}

export interface OwnerBookingsSummary {
  upcoming_count: number;
  occupied_count: number;
  occupied_spaces: number;
  completed_count: number;
  cancelled_count: number;
  no_show_count: number;
  incident_count: number;
  owner_earnings_inr: number;
  parkpulse_fees_inr: number;
  total_gross_inr: number;
}

export interface OwnerBookingsListResponse {
  summary: OwnerBookingsSummary;
  policy: CancellationPolicySummary;
  bookings: BookingRecord[];
}

export interface OwnerLedgerResponse {
  owner_earnings_inr: number;
  parkpulse_fees_inr: number;
  total_gross_inr: number;
  settlement_notice: string;
  entries: LedgerEntryRecord[];
}

export interface CancellationIncidentRecord {
  id: number;
  booking_id: number;
  booking_reference: string | null;
  lot_id: number;
  lot_name: string | null;
  owner_id: number | null;
  incident_type: string;
  reason: string;
  refund_amount_inr: number;
  status: string;
  created_at: string;
}

export interface OwnerIncidentsResponse {
  total_incidents: number;
  incidents: CancellationIncidentRecord[];
}

export interface OwnerQrVerifyResponse {
  verified: boolean;
  action: string;
  message: string;
  entry_window_status?: string;
  entry_window_note?: string | null;
  booking: BookingRecord;
}

export interface QrScanLogItem {
  id: number;
  booking_id: number | null;
  lot_id: number | null;
  lot_name: string | null;
  booking_reference: string | null;
  space_code: string | null;
  scanned_by_user_id: number | null;
  action: string;
  outcome: 'accepted' | 'rejected' | string;
  rejection_reason: string | null;
  qr_token_prefix: string | null;
  created_at: string;
}

export interface OwnerQrLogsResponse {
  total_scans: number;
  accepted_count: number;
  rejected_count: number;
  logs: QrScanLogItem[];
}

// --- Phase 5: Membership Tiers, Reward Points & Customer Retention ---

export interface MembershipTierConfigItem {
  tier: string;
  label: string;
  min_completed_bookings: number;
  discount_pct: number;
  benefits: string;
}

export interface LoyaltyPolicySummary {
  tiers: MembershipTierConfigItem[];
  inr_per_point_earned: number;
  inr_per_100_points_redeemed: number;
  min_redeem_points: number;
  convenience_fees_excluded: boolean;
  downgrade_protection: boolean;
  policy_summary: string;
}

export interface LoyaltyTransactionRecord {
  id: number;
  user_id: number;
  booking_id: number | null;
  booking_reference: string | null;
  entry_type: string;
  points_delta: number;
  balance_after: number;
  tier_after: string;
  description: string;
  created_at: string;
}

export interface FavoriteFacilityItem {
  lot_id: number;
  lot_name: string;
  lot_area: string;
  visit_count: number;
  last_visited_at: string;
}

export interface CustomerRetentionInsights {
  status_label: string;
  bookings_last_30_days: number;
  days_since_last_booking: number | null;
  favorite_facilities: FavoriteFacilityItem[];
}

export interface CustomerLoyaltyProfileResponse {
  user_id: number;
  name: string;
  email: string;
  membership_tier: string;
  tier_label: string;
  discount_pct: number;
  completed_bookings_count: number;
  next_tier: string | null;
  next_tier_label: string | null;
  next_tier_min_bookings: number | null;
  bookings_to_next_tier: number;
  progress_pct: number;
  reward_points_balance: number;
  points_value_inr: number;
  lifetime_points_earned: number;
  lifetime_points_redeemed: number;
  total_tier_savings_inr: number;
  total_points_savings_inr: number;
  total_loyalty_savings_inr: number;
  membership_upgraded_at: string | null;
  retention: CustomerRetentionInsights;
  policy: LoyaltyPolicySummary;
  transactions: LoyaltyTransactionRecord[];
}

export interface OwnerRetentionFacilityRow {
  lot_id: number;
  lot_name: string;
  total_bookings: number;
  repeat_drivers: number;
}

export interface OwnerRetentionResponse {
  total_unique_drivers: number;
  repeat_drivers_count: number;
  repeat_booking_rate_pct: number;
  total_completed_bookings: number;
  tier_breakdown: Record<string, number>;
  top_repeat_facilities: OwnerRetentionFacilityRow[];
  empty_state_message: string;
}

// --- Phase 6: Multi-Level Floors, Zones, Smart Recommendations & Telemetry ---

export type ZoneAvailabilityStatus = 'available' | 'temporarily_unavailable' | 'maintenance';
export type FacilityEntranceGateType = 'entry' | 'exit' | 'entry_exit';

export interface FacilityEntranceItem {
  name: string;
  gate_type: FacilityEntranceGateType;
  notes?: string | null;
}

export interface ZoneForecastInfo {
  predicted_occupied_slots: number | null;
  predicted_free_slots: number | null;
  predicted_occupancy_rate: number | null;
  availability_source: 'Predicted' | 'Baseline' | 'Unknown' | string;
  data_label: string;
  sample_count: number;
  is_crowded: boolean;
}

export interface ParkingZoneDetail {
  id: number;
  lot_id: number;
  floor_id: number;
  floor_name: string;
  name: string;
  zone_code: string | null;
  total_capacity: number;
  bookable_capacity: number;
  supported_vehicles: SupportedVehicles | string;
  price_per_hour_override: number | null;
  effective_price_per_hour: number;
  is_active: boolean;
  availability_status: ZoneAvailabilityStatus | string;
  entrance_name: string | null;
  exit_name: string | null;
  walking_distance_m: number | null;
  opening_time: string | null;
  closing_time: string | null;
  is_24_hours: boolean | null;
  effective_opening_time: string;
  effective_closing_time: string;
  effective_is_24_hours: boolean;
  sensor_external_id: string | null;
  pms_zone_code: string | null;
  active_reservations_count: number;
  reserved_spaces_now_or_window: number;
  available_bookable_spaces: number;
  is_eligible_for_request: boolean;
  ineligible_reason: string | null;
  is_recommended: boolean;
  recommendation_score: number | null;
  recommendation_reasons: string[];
  forecast: ZoneForecastInfo;
  created_at: string;
  updated_at: string;
}

export interface ParkingFloorDetail {
  id: number;
  lot_id: number;
  name: string;
  floor_code: string | null;
  level_order: number;
  description: string | null;
  entrance_gate: string | null;
  is_active: boolean;
  total_capacity: number;
  bookable_capacity: number;
  active_reservations_count: number;
  available_bookable_spaces: number;
  predicted_occupancy_rate: number | null;
  prediction_source: string;
  zones: ParkingZoneDetail[];
  created_at: string;
  updated_at: string;
}

export interface ZoneAiInsightsSummary {
  has_sufficient_zone_telemetry: boolean;
  facility_forecast_occupancy_rate: number | null;
  facility_forecast_source: string;
  crowded_floors: string[];
  high_demand_zones: string[];
  less_crowded_alternatives: string[];
  summary_message: string;
}

export interface LotZonesExplorerResponse {
  lot_id: number;
  lot_name: string;
  has_floors_zones: boolean;
  total_floors: number;
  total_zones: number;
  active_zones: number;
  facility_capacity: number;
  facility_bookable_capacity: number;
  allocated_total_capacity: number;
  allocated_bookable_capacity: number;
  unallocated_total_capacity: number;
  unallocated_bookable_capacity: number;
  entrances: FacilityEntranceItem[];
  recommended_floor_id: number | null;
  recommended_zone_id: number | null;
  recommended_zone_name: string | null;
  recommended_floor_name: string | null;
  recommendation_reasons: string[];
  ai_insights: ZoneAiInsightsSummary;
  floors: ParkingFloorDetail[];
}

export interface BookingZoneOption {
  id: number;
  floor_id: number;
  floor_name: string;
  name: string;
  zone_code: string | null;
  bookable_capacity: number;
  available_bookable_spaces: number;
  max_overlapping_reserved: number;
  effective_price_per_hour: number;
  supported_vehicles: string;
  is_active: boolean;
  availability_status: string;
  walking_distance_m: number | null;
  entrance_name: string | null;
  is_eligible: boolean;
  ineligible_reason: string | null;
  is_recommended: boolean;
  recommendation_reasons: string[];
  predicted_occupancy_rate: number | null;
  prediction_source: string;
}

export interface BookingFloorOption {
  id: number;
  name: string;
  floor_code: string | null;
  level_order: number;
  is_active: boolean;
  available_bookable_spaces: number;
  zones: BookingZoneOption[];
}

export interface ParkingFloorPayload {
  name: string;
  floor_code?: string | null;
  level_order: number;
  description?: string | null;
  entrance_gate?: string | null;
  is_active: boolean;
}

export interface ParkingZonePayload {
  name: string;
  zone_code?: string | null;
  total_capacity: number;
  bookable_capacity: number;
  supported_vehicles: SupportedVehicles;
  price_per_hour_override?: number | null;
  is_active: boolean;
  availability_status: ZoneAvailabilityStatus;
  entrance_name?: string | null;
  exit_name?: string | null;
  walking_distance_m?: number | null;
  opening_time?: string | null;
  closing_time?: string | null;
  is_24_hours?: boolean | null;
  sensor_external_id?: string | null;
  pms_zone_code?: string | null;
}

export interface ZoneTelemetryRecordPayload {
  timestamp: string;
  occupied_slots: number;
  source_type: 'live' | 'pms' | 'historical';
}

export interface ZoneTelemetryIngestResponse {
  zone_id: number;
  lot_id: number;
  records_processed: number;
  total_zone_telemetry_samples: number;
}

// --- Phase 7: Razorpay Test Mode & Payment History ---

export interface PaymentConfigResponse {
  razorpay_enabled: boolean;
  razorpay_key_id: string | null;
  razorpay_mode: string;
  fallback_simulated_enabled: boolean;
  webhook_configured: boolean;
  currency: string;
  test_mode_only: boolean;
  notice: string;
}

export interface RazorpayOrderCreateResponse {
  booking_id: number;
  booking_reference: string;
  order_id: string;
  amount_paise: number;
  amount_inr: number;
  currency: string;
  key_id: string;
  is_test_mode: boolean;
  facility_name: string;
  description: string;
  customer_name: string;
  customer_email: string;
  parking_amount_inr: number;
  convenience_fee_inr: number;
  hold_expires_at: string | null;
}

export interface RazorpayVerifyPayload {
  booking_id: number;
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

export interface RazorpayFailPayload {
  booking_id: number;
  razorpay_order_id?: string | null;
  razorpay_payment_id?: string | null;
  error_code?: string | null;
  error_description?: string | null;
  release_hold?: boolean;
}

export interface PaymentHistoryItem {
  id: number;
  booking_id: number;
  booking_reference: string;
  lot_id: number;
  lot_name: string;
  payment_reference: string;
  transaction_type: 'charge' | 'refund' | string;
  parent_payment_id: number | null;
  gateway: 'razorpay' | 'internal_test' | string;
  gateway_order_id: string | null;
  gateway_payment_id: string | null;
  gateway_refund_id: string | null;
  gateway_status: string | null;
  amount_paise: number | null;
  payment_mode: string;
  payment_method: string;
  parking_amount_inr: number;
  convenience_fee_inr: number;
  total_amount_inr: number;
  currency: string;
  status: string;
  failure_reason: string | null;
  is_test_mode: boolean;
  created_at: string;
}

export interface PaymentHistorySummary {
  total_transactions: number;
  succeeded_charges_count: number;
  failed_charges_count: number;
  refunds_count: number;
  total_charged_inr: number;
  total_refunded_inr: number;
  net_paid_inr: number;
}

export interface PaymentHistoryResponse {
  summary: PaymentHistorySummary;
  transactions: PaymentHistoryItem[];
}

// --- Phase 9: Admin Dashboard & Platform Analytics ---

export interface AdminPlatformSummary {
  total_bookings: number;
  active_bookings: number;
  completed_bookings: number;
  cancelled_bookings: number;
  no_show_bookings: number;
  expired_or_failed_bookings: number;
  gross_booking_volume_inr: number;
  platform_convenience_fee_inr: number;
  owner_payout_net_inr: number;
  total_refunded_inr: number;
  active_drivers_count: number;
  total_drivers_count: number;
  active_owners_count: number;
  total_owners_count: number;
  total_admins_count: number;
  total_facilities: number;
  active_facilities: number;
  total_capacity_slots: number;
}

export interface AdminBookingTrendPoint {
  date: string;
  total_bookings: number;
  completed_bookings: number;
  cancelled_bookings: number;
  revenue_inr: number;
  refunds_inr: number;
}

export interface AdminPeriodTrendPoint {
  period: string;
  total_bookings: number;
  completed_bookings: number;
  cancelled_bookings: number;
  revenue_inr: number;
  refunds_inr: number;
}

export interface AdminPaymentStatusItem {
  status: string;
  gateway: string;
  count: number;
  total_amount_inr: number;
}

export interface AdminCancellationBreakdownItem {
  cancellation_type: string;
  count: number;
  refund_amount_inr: number;
  fee_amount_inr: number;
}

export interface AdminCancellationAnalytics {
  total_cancellations: number;
  total_no_shows: number;
  cancellation_rate_pct: number;
  no_show_rate_pct: number;
  total_refunds_inr: number;
  total_cancellation_fees_inr: number;
  incidents_count: number;
  breakdown_by_type: AdminCancellationBreakdownItem[];
}

export interface AdminFacilityPerformanceRow {
  lot_id: number;
  lot_name: string;
  area: string;
  lot_type: string;
  owner_id: number | null;
  owner_name: string | null;
  is_active: boolean;
  capacity: number;
  price_per_hour: number;
  total_bookings: number;
  completed_bookings: number;
  cancelled_bookings: number;
  gross_revenue_inr: number;
  net_owner_earning_inr: number;
  avg_occupancy_pct: number | null;
  peak_occupancy_pct: number | null;
}

export interface AdminFloorZoneUtilRow {
  lot_id: number;
  lot_name: string;
  floors_count: number;
  zones_count: number;
  active_zones_count: number;
  zone_total_capacity: number;
  zone_bookable_capacity: number;
  active_zone_bookings: number;
}

export interface AdminHourlyOccupancyPoint {
  hour: number;
  hour_label: string;
  avg_occupancy_pct: number;
}

export interface AdminAreaDemandRow {
  area: string;
  facilities_count: number;
  total_capacity: number;
  avg_occupancy_pct: number | null;
  total_bookings: number;
}

export interface AdminDemandInsights {
  platform_avg_occupancy_pct: number | null;
  peak_hour_label: string | null;
  peak_hour_occupancy_pct: number | null;
  total_historical_records: number;
  hourly_occupancy_profile: AdminHourlyOccupancyPoint[];
  area_demand: AdminAreaDemandRow[];
}

export interface AdminBookingMonitorRow {
  id: number;
  booking_reference: string;
  driver_name: string;
  driver_email: string;
  lot_id: number;
  lot_name: string;
  vehicle_type: string;
  status: string;
  total_amount_inr: number;
  refund_amount_inr: number;
  start_time: string;
  end_time: string;
  created_at: string;
}

export interface AdminReportedIssueRow {
  id: number;
  booking_id: number;
  booking_reference: string | null;
  lot_id: number;
  lot_name: string;
  incident_type: string;
  reason: string;
  refund_amount_inr: number;
  status: string;
  created_at: string;
}

export interface AdminSuspiciousActivityRow {
  user_id: number;
  user_name: string;
  user_email: string;
  signal_type: string;
  severity: string;
  detail: string;
  event_count: number;
}

export interface AdminOverviewResponse {
  summary: AdminPlatformSummary;
  booking_trends: AdminBookingTrendPoint[];
  weekly_trends: AdminPeriodTrendPoint[];
  monthly_trends: AdminPeriodTrendPoint[];
  payment_status_breakdown: AdminPaymentStatusItem[];
  cancellation_analytics: AdminCancellationAnalytics;
  facility_performance: AdminFacilityPerformanceRow[];
  floor_zone_utilization: AdminFloorZoneUtilRow[];
  demand_insights: AdminDemandInsights;
  recent_bookings: AdminBookingMonitorRow[];
  reported_issues: AdminReportedIssueRow[];
  suspicious_activities: AdminSuspiciousActivityRow[];
}

export interface AdminUserRow {
  id: number;
  name: string;
  email: string;
  role: string;
  is_active: boolean;
  email_verified?: boolean;
  email_verified_at?: string | null;
  membership_tier: string;
  reward_points_balance: number;
  bookings_count: number;
  owned_lots_count: number;
  total_spent_inr: number;
  created_at: string;
}

// --- Phase 11: BookMyShow-Style Individual Parking Spaces ---

export type SpaceAvailabilityStatus = 'available' | 'unavailable' | 'maintenance';
export type SlotState = 'available' | 'booked' | 'locked' | 'unavailable';

export interface OwnerSpaceBookingSummary {
  booking_id: number;
  booking_reference: string;
  status: string;
  vehicle_type: string;
  vehicle_number: string | null;
  start_time: string;
  end_time: string;
  hold_expires_at: string | null;
}

export interface ParkingSpaceSlot {
  id: number;
  lot_id: number;
  floor_id: number | null;
  floor_name: string | null;
  zone_id: number | null;
  zone_name: string | null;
  space_code: string;
  row_label: string | null;
  display_order: number;
  vehicle_type: SupportedVehicles;
  price_per_hour_override: number | null;
  effective_price_per_hour: number;
  is_active: boolean;
  availability_status: SpaceAvailabilityStatus;
  slot_state: SlotState;
  state_reason: string | null;
  hold_expires_at: string | null;
  active_booking: OwnerSpaceBookingSummary | null;
  created_at: string;
  updated_at: string;
}

export interface LotSpacesMapResponse {
  lot_id: number;
  lot_name: string;
  has_numbered_spaces: boolean;
  total_spaces: number;
  available_count: number;
  booked_count: number;
  locked_count: number;
  unavailable_count: number;
  facility_capacity: number;
  facility_bookable_capacity: number;
  start_time: string | null;
  end_time: string | null;
  vehicle_type: string;
  spaces: ParkingSpaceSlot[];
}

export interface ParkingSpacePayload {
  floor_id?: number | null;
  zone_id?: number | null;
  space_code: string;
  row_label?: string | null;
  display_order?: number;
  vehicle_type: SupportedVehicles;
  price_per_hour_override?: number | null;
  is_active: boolean;
  availability_status: SpaceAvailabilityStatus;
}

export interface ParkingSpaceBulkPayload {
  floor_id?: number | null;
  zone_id?: number | null;
  prefix: string;
  start_number: number;
  count: number;
  pad_width: number;
  row_label?: string | null;
  vehicle_type: SupportedVehicles;
  price_per_hour_override?: number | null;
  is_active: boolean;
  availability_status: SpaceAvailabilityStatus;
}





