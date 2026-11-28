import type {
  AdminOverviewResponse,
  AdminUserRow,
  AuthResponse,
  AuthUser,
  BookingAvailabilityResponse,
  BookingHoldPayload,
  BookingPayPayload,
  BookingRecord,
  CancellationPolicySummary,
  CancellationPreviewResponse,
  CustomerLoyaltyProfileResponse,
  DashboardMetricsResponse,
  DiscoverParams,
  DiscoverResponse,
  DriverBookingsListResponse,
  FacilityEntranceItem,
  LotDetailResponse,
  LotSpacesMapResponse,
  LotZonesExplorerResponse,
  LoyaltyPolicySummary,
  OwnerBookingsListResponse,
  OwnerDashboardResponse,
  OwnerFacility,
  OwnerFacilityPayload,
  OwnerIncidentsResponse,
  OwnerLedgerResponse,
  OwnerQrLogsResponse,
  OwnerQrVerifyResponse,
  OwnerRetentionResponse,
  ParkingFloorPayload,
  ParkingLot,
  ParkingSpaceBulkPayload,
  ParkingSpacePayload,
  ParkingZonePayload,
  PaymentConfigResponse,
  PaymentHistoryResponse,
  PipelineRunResult,
  PipelineStatus,
  PredictResponse,
  PreferenceType,
  QrActionType,
  RazorpayFailPayload,
  RazorpayOrderCreateResponse,
  RazorpayVerifyPayload,
  ResendVerificationResponse,
  SearchPayload,
  SearchRecord,
  SessionResponse,
  SpaceAvailabilityStatus,
  ValidationFieldError,
  VerifyEmailResponse,
  ZoneAvailabilityStatus,
  ZoneTelemetryIngestResponse,
  ZoneTelemetryRecordPayload,
} from '../types/parking';

let inMemoryAuthToken: string | null = null;

export function setAuthToken(token: string | null) {
  inMemoryAuthToken = token;
}

function buildAuthHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
    ...extra,
  };
  if (inMemoryAuthToken) {
    headers.Authorization = `Bearer ${inMemoryAuthToken}`;
  }
  return headers;
}

export class ApiValidationError extends Error {
  errors: ValidationFieldError[];

  constructor(message: string, errors: ValidationFieldError[] = []) {
    super(message);
    this.name = 'ApiValidationError';
    this.errors = errors;
  }
}

async function handleJsonResponse<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 422) {
      const detail = typeof data.detail === 'string' ? data.detail : 'Validation failed.';
      const errors = Array.isArray(data.errors) ? data.errors : [];
      throw new ApiValidationError(detail, errors);
    }
    throw new Error(typeof data.detail === 'string' ? data.detail : `Request failed (${response.status})`);
  }
  return data as T;
}

async function fetchWithWarmupRetry(
  url: string,
  init?: RequestInit,
  attempts = 15,
  retryOn500 = true,
): Promise<Response> {
  let lastResponse: Response | null = null;
  const retryStatuses = retryOn500 ? [500, 502, 503, 504] : [502, 503, 504];
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, init);
      const contentType = res.headers.get('content-type') || '';
      const isWarmupHtml = contentType.includes('text/html');
      if (!retryStatuses.includes(res.status) && !isWarmupHtml) {
        return res;
      }
      lastResponse = res;
    } catch (err) {
      if (i === attempts - 1) throw err;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  if (lastResponse) return lastResponse;
  return fetch(url, init);
}

export async function fetchLots(params?: {
  vehicle_type?: string;
  lot_type?: string;
  area?: string;
}): Promise<ParkingLot[]> {
  const query = new URLSearchParams();
  if (params?.vehicle_type && params.vehicle_type !== 'all') {
    query.set('vehicle_type', params.vehicle_type);
  }
  if (params?.lot_type && params.lot_type !== 'all') {
    query.set('lot_type', params.lot_type);
  }
  if (params?.area) {
    query.set('area', params.area);
  }
  const qs = query.toString();
  const res = await fetchWithWarmupRetry(`/api/lots${qs ? `?${qs}` : ''}`);
  return handleJsonResponse<ParkingLot[]>(res);
}

export async function fetchLotDetail(lotId: number): Promise<LotDetailResponse> {
  const res = await fetchWithWarmupRetry(`/api/lots/${lotId}`);
  return handleJsonResponse<LotDetailResponse>(res);
}

export async function submitSearch(payload: SearchPayload): Promise<SearchRecord> {
  const res = await fetchWithWarmupRetry(
    '/api/searches',
    {
      method: 'POST',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      credentials: 'include',
      body: JSON.stringify(payload),
    },
    10,
    false,
  );
  return handleJsonResponse<SearchRecord>(res);
}

export async function fetchRecentSearches(limit = 6): Promise<SearchRecord[]> {
  const res = await fetchWithWarmupRetry(`/api/searches?limit=${limit}`);
  return handleJsonResponse<SearchRecord[]>(res);
}

export async function fetchPipelineStatus(): Promise<PipelineStatus> {
  const res = await fetchWithWarmupRetry('/api/pipeline/status');
  return handleJsonResponse<PipelineStatus>(res);
}

export async function runDataPipeline(reprocessAll = false): Promise<PipelineRunResult> {
  const res = await fetchWithWarmupRetry(
    `/api/pipeline/run?reprocess_all=${reprocessAll ? 'true' : 'false'}`,
    { method: 'POST' },
    10,
    false,
  );
  return handleJsonResponse<PipelineRunResult>(res);
}

export async function discoverParkingLots(params: DiscoverParams): Promise<DiscoverResponse> {
  const query = new URLSearchParams();
  if (params.search_id !== undefined) query.set('search_id', String(params.search_id));
  if (params.destination !== undefined) query.set('destination', params.destination);
  if (params.destination_lat !== undefined && params.destination_lat !== null) {
    query.set('destination_lat', String(params.destination_lat));
  }
  if (params.destination_lng !== undefined && params.destination_lng !== null) {
    query.set('destination_lng', String(params.destination_lng));
  }
  if (params.arrival_date) query.set('arrival_date', params.arrival_date);
  if (params.arrival_time) query.set('arrival_time', params.arrival_time);
  if (params.vehicle_type) query.set('vehicle_type', params.vehicle_type);
  if (params.max_walking_distance_m !== undefined) {
    query.set('max_walking_distance_m', String(params.max_walking_distance_m));
  }
  if (params.duration_minutes !== undefined) {
    query.set('duration_minutes', String(params.duration_minutes));
  }
  if (params.preference) query.set('preference', params.preference);
  if (params.availability_filter) query.set('availability_filter', params.availability_filter);
  if (params.sort_by) query.set('sort_by', params.sort_by);

  const res = await fetchWithWarmupRetry(`/api/discover?${query.toString()}`, {
    credentials: 'include',
    headers: buildAuthHeaders(),
  });
  return handleJsonResponse<DiscoverResponse>(res);
}

export async function fetchPrediction(
  lotId: number,
  arrivalTime?: string,
): Promise<PredictResponse> {
  const query = new URLSearchParams({ lot_id: String(lotId) });
  if (arrivalTime) query.set('arrival_time', arrivalTime);
  const res = await fetchWithWarmupRetry(`/api/predict?${query.toString()}`);
  return handleJsonResponse<PredictResponse>(res);
}

export async function fetchDashboardMetrics(
  lotId = 1,
  arrivalTime?: string,
): Promise<DashboardMetricsResponse> {
  const query = new URLSearchParams({ lot_id: String(lotId) });
  if (arrivalTime) query.set('arrival_time', arrivalTime);
  const res = await fetchWithWarmupRetry(`/api/dashboard/metrics?${query.toString()}`);
  return handleJsonResponse<DashboardMetricsResponse>(res);
}

// --- Phase 3: Auth & Owner Endpoints ---

export async function fetchAuthSession(): Promise<SessionResponse> {
  const res = await fetchWithWarmupRetry('/api/auth/session', {
    credentials: 'include',
    headers: buildAuthHeaders(),
  });
  const data = await handleJsonResponse<SessionResponse>(res);
  setAuthToken(data.authenticated ? data.access_token : null);
  return data;
}

export async function fetchCurrentUser(): Promise<AuthUser> {
  const res = await fetchWithWarmupRetry('/api/auth/me', {
    credentials: 'include',
    headers: buildAuthHeaders(),
  }, 5, false);
  return handleJsonResponse<AuthUser>(res);
}

export async function registerAccount(payload: {
  name: string;
  email: string;
  password: string;
  role: 'driver' | 'owner';
}): Promise<AuthResponse> {
  const res = await fetchWithWarmupRetry(
    '/api/auth/register',
    {
      method: 'POST',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    },
    5,
    false,
  );
  const data = await handleJsonResponse<AuthResponse>(res);
  setAuthToken(data.access_token);
  return data;
}

export async function loginAccount(payload: {
  email: string;
  password: string;
}): Promise<AuthResponse> {
  const res = await fetchWithWarmupRetry(
    '/api/auth/login',
    {
      method: 'POST',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    },
    5,
    false,
  );
  const data = await handleJsonResponse<AuthResponse>(res);
  setAuthToken(data.access_token);
  return data;
}

export async function logoutAccount(): Promise<void> {
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
      headers: buildAuthHeaders(),
    });
  } finally {
    setAuthToken(null);
  }
}

export async function verifyEmailToken(token: string): Promise<VerifyEmailResponse> {
  const res = await fetchWithWarmupRetry(
    '/api/auth/verify-email',
    {
      method: 'POST',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ token }),
    },
    5,
    false,
  );
  return handleJsonResponse<VerifyEmailResponse>(res);
}

export async function resendVerificationEmail(
  email?: string,
): Promise<ResendVerificationResponse> {
  const res = await fetchWithWarmupRetry(
    '/api/auth/resend-verification',
    {
      method: 'POST',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(email ? { email } : {}),
    },
    5,
    false,
  );
  return handleJsonResponse<ResendVerificationResponse>(res);
}

export async function fetchOwnerDashboard(): Promise<OwnerDashboardResponse> {
  const res = await fetchWithWarmupRetry(
    '/api/owner/dashboard',
    {
      credentials: 'include',
      headers: buildAuthHeaders(),
    },
    5,
    false,
  );
  return handleJsonResponse<OwnerDashboardResponse>(res);
}

export async function createOwnerFacility(payload: OwnerFacilityPayload): Promise<OwnerFacility> {
  const res = await fetchWithWarmupRetry(
    '/api/owner/facilities',
    {
      method: 'POST',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    },
    5,
    false,
  );
  return handleJsonResponse<OwnerFacility>(res);
}

export async function updateOwnerFacility(
  lotId: number,
  payload: OwnerFacilityPayload,
): Promise<OwnerFacility> {
  const res = await fetchWithWarmupRetry(
    `/api/owner/facilities/${lotId}`,
    {
      method: 'PUT',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    },
    5,
    false,
  );
  return handleJsonResponse<OwnerFacility>(res);
}

export async function toggleOwnerFacilityStatus(
  lotId: number,
  isActive: boolean,
): Promise<OwnerFacility> {
  const res = await fetchWithWarmupRetry(
    `/api/owner/facilities/${lotId}/status`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ is_active: isActive }),
    },
    5,
    false,
  );
  return handleJsonResponse<OwnerFacility>(res);
}

// --- Phase 4: Smart Booking, Holds, Test-Mode Payment, Ledger & QR Endpoints ---

export async function fetchBookingAvailability(params: {
  lot_id: number;
  start_time: string;
  end_time: string;
  vehicle_type: string;
  spaces: number;
  redeem_points?: number;
  floor_id?: number | null;
  zone_id?: number | null;
  space_id?: number | null;
  preference?: PreferenceType;
}): Promise<BookingAvailabilityResponse> {
  const query = new URLSearchParams({
    lot_id: String(params.lot_id),
    start_time: params.start_time,
    end_time: params.end_time,
    vehicle_type: params.vehicle_type,
    spaces: String(params.spaces),
  });
  if (params.redeem_points && params.redeem_points > 0) {
    query.set('redeem_points', String(params.redeem_points));
  }
  if (params.floor_id !== undefined && params.floor_id !== null) {
    query.set('floor_id', String(params.floor_id));
  }
  if (params.zone_id !== undefined && params.zone_id !== null) {
    query.set('zone_id', String(params.zone_id));
  }
  if (params.space_id !== undefined && params.space_id !== null) {
    query.set('space_id', String(params.space_id));
  }
  if (params.preference) {
    query.set('preference', params.preference);
  }
  const res = await fetchWithWarmupRetry(
    `/api/bookings/availability?${query.toString()}`,
    {
      credentials: 'include',
      headers: buildAuthHeaders(),
    },
    5,
    false,
  );
  return handleJsonResponse<BookingAvailabilityResponse>(res);
}

export async function createBookingHold(payload: BookingHoldPayload): Promise<BookingRecord> {
  const res = await fetchWithWarmupRetry(
    '/api/bookings/hold',
    {
      method: 'POST',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    },
    5,
    false,
  );
  return handleJsonResponse<BookingRecord>(res);
}

export async function payBooking(
  bookingId: number,
  payload: BookingPayPayload,
): Promise<BookingRecord> {
  const res = await fetchWithWarmupRetry(
    `/api/bookings/${bookingId}/pay`,
    {
      method: 'POST',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    },
    5,
    false,
  );
  return handleJsonResponse<BookingRecord>(res);
}

export async function cancelBooking(
  bookingId: number,
  reason?: string,
): Promise<BookingRecord> {
  const res = await fetchWithWarmupRetry(
    `/api/bookings/${bookingId}/cancel`,
    {
      method: 'POST',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ reason: reason ?? null }),
    },
    5,
    false,
  );
  return handleJsonResponse<BookingRecord>(res);
}

export async function fetchCancellationPolicy(): Promise<CancellationPolicySummary> {
  const res = await fetchWithWarmupRetry('/api/bookings/policy');
  return handleJsonResponse<CancellationPolicySummary>(res);
}

export async function fetchCancellationPreview(
  bookingId: number,
): Promise<CancellationPreviewResponse> {
  const res = await fetchWithWarmupRetry(
    `/api/bookings/${bookingId}/cancellation-preview`,
    {
      credentials: 'include',
      headers: buildAuthHeaders(),
    },
    5,
    false,
  );
  return handleJsonResponse<CancellationPreviewResponse>(res);
}

export async function fetchMyBookings(): Promise<DriverBookingsListResponse> {
  const res = await fetchWithWarmupRetry(
    '/api/bookings/my',
    {
      credentials: 'include',
      headers: buildAuthHeaders(),
    },
    5,
    false,
  );
  return handleJsonResponse<DriverBookingsListResponse>(res);
}

export async function fetchBookingDetail(bookingId: number): Promise<BookingRecord> {
  const res = await fetchWithWarmupRetry(
    `/api/bookings/${bookingId}`,
    {
      credentials: 'include',
      headers: buildAuthHeaders(),
    },
    5,
    false,
  );
  return handleJsonResponse<BookingRecord>(res);
}

export async function fetchOwnerBookings(lotId?: number): Promise<OwnerBookingsListResponse> {
  const query = lotId ? `?lot_id=${lotId}` : '';
  const res = await fetchWithWarmupRetry(
    `/api/owner/bookings${query}`,
    {
      credentials: 'include',
      headers: buildAuthHeaders(),
    },
    5,
    false,
  );
  return handleJsonResponse<OwnerBookingsListResponse>(res);
}

export async function fetchOwnerIncidents(): Promise<OwnerIncidentsResponse> {
  const res = await fetchWithWarmupRetry(
    '/api/owner/incidents',
    {
      credentials: 'include',
      headers: buildAuthHeaders(),
    },
    5,
    false,
  );
  return handleJsonResponse<OwnerIncidentsResponse>(res);
}

export async function cancelOwnerBooking(
  bookingId: number,
  reason: string,
  isFacilityIssue = true,
): Promise<BookingRecord> {
  const res = await fetchWithWarmupRetry(
    `/api/owner/bookings/${bookingId}/cancel`,
    {
      method: 'POST',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ reason, is_facility_issue: isFacilityIssue }),
    },
    5,
    false,
  );
  return handleJsonResponse<BookingRecord>(res);
}

export async function markOwnerBookingNoShow(bookingId: number): Promise<BookingRecord> {
  const res = await fetchWithWarmupRetry(
    `/api/owner/bookings/${bookingId}/no-show`,
    {
      method: 'POST',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
    },
    5,
    false,
  );
  return handleJsonResponse<BookingRecord>(res);
}

export async function fetchOwnerLedger(): Promise<OwnerLedgerResponse> {
  const res = await fetchWithWarmupRetry(
    '/api/owner/ledger',
    {
      credentials: 'include',
      headers: buildAuthHeaders(),
    },
    5,
    false,
  );
  return handleJsonResponse<OwnerLedgerResponse>(res);
}

export async function verifyOwnerQrBooking(payload: {
  qr_token: string;
  action: QrActionType;
}): Promise<OwnerQrVerifyResponse> {
  const res = await fetchWithWarmupRetry(
    '/api/owner/bookings/verify-qr',
    {
      method: 'POST',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    },
    5,
    false,
  );
  return handleJsonResponse<OwnerQrVerifyResponse>(res);
}

export async function fetchOwnerQrLogs(params?: {
  lot_id?: number;
  limit?: number;
}): Promise<OwnerQrLogsResponse> {
  const query = new URLSearchParams();
  if (params?.lot_id) query.set('lot_id', String(params.lot_id));
  if (params?.limit) query.set('limit', String(params.limit));
  const qs = query.toString();
  const res = await fetchWithWarmupRetry(
    `/api/owner/qr-logs${qs ? `?${qs}` : ''}`,
    {
      credentials: 'include',
      headers: buildAuthHeaders(),
    },
    5,
    false,
  );
  return handleJsonResponse<OwnerQrLogsResponse>(res);
}

export async function checkoutOwnerBooking(bookingId: number): Promise<BookingRecord> {
  const res = await fetchWithWarmupRetry(
    `/api/owner/bookings/${bookingId}/check-out`,
    {
      method: 'POST',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
    },
    5,
    false,
  );
  return handleJsonResponse<BookingRecord>(res);
}

// --- Phase 5: Loyalty, Membership Tiers & Retention Endpoints ---

export async function fetchLoyaltyPolicy(): Promise<LoyaltyPolicySummary> {
  const res = await fetchWithWarmupRetry('/api/loyalty/policy');
  return handleJsonResponse<LoyaltyPolicySummary>(res);
}

export async function fetchMyLoyaltyProfile(): Promise<CustomerLoyaltyProfileResponse> {
  const res = await fetchWithWarmupRetry(
    '/api/loyalty/me',
    {
      credentials: 'include',
      headers: buildAuthHeaders(),
    },
    5,
    false,
  );
  return handleJsonResponse<CustomerLoyaltyProfileResponse>(res);
}

export async function fetchOwnerRetention(): Promise<OwnerRetentionResponse> {
  const res = await fetchWithWarmupRetry(
    '/api/owner/retention',
    {
      credentials: 'include',
      headers: buildAuthHeaders(),
    },
    5,
    false,
  );
  return handleJsonResponse<OwnerRetentionResponse>(res);
}

// --- Phase 6: Multi-Level Floors, Zones, Entrances & Telemetry Endpoints ---

export async function fetchLotZones(
  lotId: number,
  params?: {
    start_time?: string;
    end_time?: string;
    vehicle_type?: 'car' | 'bike' | 'all';
    spaces?: number;
    preference?: PreferenceType;
    entrance?: string | null;
  },
): Promise<LotZonesExplorerResponse> {
  const query = new URLSearchParams();
  if (params?.start_time) query.set('start_time', params.start_time);
  if (params?.end_time) query.set('end_time', params.end_time);
  if (params?.vehicle_type) query.set('vehicle_type', params.vehicle_type);
  if (params?.spaces !== undefined) query.set('spaces', String(params.spaces));
  if (params?.preference) query.set('preference', params.preference);
  if (params?.entrance) query.set('entrance', params.entrance);
  const qs = query.toString();
  const res = await fetchWithWarmupRetry(`/api/lots/${lotId}/zones${qs ? `?${qs}` : ''}`);
  return handleJsonResponse<LotZonesExplorerResponse>(res);
}

export async function fetchOwnerFacilityStructure(lotId: number): Promise<LotZonesExplorerResponse> {
  const res = await fetchWithWarmupRetry(
    `/api/owner/facilities/${lotId}/structure`,
    {
      credentials: 'include',
      headers: buildAuthHeaders(),
    },
    5,
    false,
  );
  return handleJsonResponse<LotZonesExplorerResponse>(res);
}

export async function updateOwnerFacilityEntrances(
  lotId: number,
  entrances: FacilityEntranceItem[],
): Promise<LotZonesExplorerResponse> {
  const res = await fetchWithWarmupRetry(
    `/api/owner/facilities/${lotId}/entrances`,
    {
      method: 'PUT',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ entrances }),
    },
    5,
    false,
  );
  return handleJsonResponse<LotZonesExplorerResponse>(res);
}

export async function createOwnerFloor(
  lotId: number,
  payload: ParkingFloorPayload,
): Promise<LotZonesExplorerResponse> {
  const res = await fetchWithWarmupRetry(
    `/api/owner/facilities/${lotId}/floors`,
    {
      method: 'POST',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    },
    5,
    false,
  );
  return handleJsonResponse<LotZonesExplorerResponse>(res);
}

export async function updateOwnerFloor(
  floorId: number,
  payload: ParkingFloorPayload,
): Promise<LotZonesExplorerResponse> {
  const res = await fetchWithWarmupRetry(
    `/api/owner/floors/${floorId}`,
    {
      method: 'PUT',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    },
    5,
    false,
  );
  return handleJsonResponse<LotZonesExplorerResponse>(res);
}

export async function deleteOwnerFloor(floorId: number): Promise<LotZonesExplorerResponse> {
  const res = await fetchWithWarmupRetry(
    `/api/owner/floors/${floorId}`,
    {
      method: 'DELETE',
      credentials: 'include',
      headers: buildAuthHeaders(),
    },
    5,
    false,
  );
  return handleJsonResponse<LotZonesExplorerResponse>(res);
}

export async function createOwnerZone(
  floorId: number,
  payload: ParkingZonePayload,
): Promise<LotZonesExplorerResponse> {
  const res = await fetchWithWarmupRetry(
    `/api/owner/floors/${floorId}/zones`,
    {
      method: 'POST',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    },
    5,
    false,
  );
  return handleJsonResponse<LotZonesExplorerResponse>(res);
}

export async function updateOwnerZone(
  zoneId: number,
  payload: ParkingZonePayload,
): Promise<LotZonesExplorerResponse> {
  const res = await fetchWithWarmupRetry(
    `/api/owner/zones/${zoneId}`,
    {
      method: 'PUT',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    },
    5,
    false,
  );
  return handleJsonResponse<LotZonesExplorerResponse>(res);
}

export async function toggleOwnerZoneAvailability(
  zoneId: number,
  payload: { is_active?: boolean; availability_status?: ZoneAvailabilityStatus },
): Promise<LotZonesExplorerResponse> {
  const res = await fetchWithWarmupRetry(
    `/api/owner/zones/${zoneId}/availability`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    },
    5,
    false,
  );
  return handleJsonResponse<LotZonesExplorerResponse>(res);
}

export async function deleteOwnerZone(zoneId: number): Promise<LotZonesExplorerResponse> {
  const res = await fetchWithWarmupRetry(
    `/api/owner/zones/${zoneId}`,
    {
      method: 'DELETE',
      credentials: 'include',
      headers: buildAuthHeaders(),
    },
    5,
    false,
  );
  return handleJsonResponse<LotZonesExplorerResponse>(res);
}

export async function ingestZoneTelemetry(
  zoneId: number,
  records: ZoneTelemetryRecordPayload[],
): Promise<ZoneTelemetryIngestResponse> {
  const res = await fetchWithWarmupRetry(
    `/api/owner/zones/${zoneId}/telemetry`,
    {
      method: 'POST',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ records }),
    },
    5,
    false,
  );
  return handleJsonResponse<ZoneTelemetryIngestResponse>(res);
}

// --- Phase 7: Razorpay Test Mode & Payment History Endpoints ---

export async function fetchPaymentConfig(): Promise<PaymentConfigResponse> {
  const res = await fetchWithWarmupRetry('/api/payments/config');
  return handleJsonResponse<PaymentConfigResponse>(res);
}

export async function createRazorpayOrder(bookingId: number): Promise<RazorpayOrderCreateResponse> {
  const res = await fetchWithWarmupRetry(
    '/api/payments/razorpay/order',
    {
      method: 'POST',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ booking_id: bookingId }),
    },
    5,
    false,
  );
  return handleJsonResponse<RazorpayOrderCreateResponse>(res);
}

export async function verifyRazorpayPayment(
  payload: RazorpayVerifyPayload,
): Promise<BookingRecord> {
  const res = await fetchWithWarmupRetry(
    '/api/payments/razorpay/verify',
    {
      method: 'POST',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    },
    5,
    false,
  );
  return handleJsonResponse<BookingRecord>(res);
}

export async function recordRazorpayFailure(
  payload: RazorpayFailPayload,
): Promise<BookingRecord> {
  const res = await fetchWithWarmupRetry(
    '/api/payments/razorpay/fail',
    {
      method: 'POST',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    },
    5,
    false,
  );
  return handleJsonResponse<BookingRecord>(res);
}

export async function fetchMyPayments(): Promise<PaymentHistoryResponse> {
  const res = await fetchWithWarmupRetry(
    '/api/payments/my',
    {
      credentials: 'include',
      headers: buildAuthHeaders(),
    },
    5,
    false,
  );
  return handleJsonResponse<PaymentHistoryResponse>(res);
}

// --- Phase 9: Admin Dashboard & Platform Governance Endpoints ---

export async function fetchAdminOverview(): Promise<AdminOverviewResponse> {
  const res = await fetchWithWarmupRetry(
    '/api/admin/overview',
    {
      credentials: 'include',
      headers: buildAuthHeaders(),
    },
    5,
    false,
  );
  return handleJsonResponse<AdminOverviewResponse>(res);
}

export async function fetchAdminUsers(params?: {
  role?: string;
  status?: 'all' | 'active' | 'suspended';
  search?: string;
}): Promise<AdminUserRow[]> {
  const query = new URLSearchParams();
  if (params?.role && params.role !== 'all') query.set('role', params.role);
  if (params?.status) query.set('status', params.status);
  if (params?.search) query.set('search', params.search);
  const qs = query.toString();
  const res = await fetchWithWarmupRetry(
    `/api/admin/users${qs ? `?${qs}` : ''}`,
    {
      credentials: 'include',
      headers: buildAuthHeaders(),
    },
    5,
    false,
  );
  return handleJsonResponse<AdminUserRow[]>(res);
}

export async function updateAdminUser(
  userId: number,
  payload: { is_active?: boolean; role?: 'driver' | 'owner' | 'admin' },
): Promise<AdminUserRow> {
  const res = await fetchWithWarmupRetry(
    `/api/admin/users/${userId}`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    },
    5,
    false,
  );
  return handleJsonResponse<AdminUserRow>(res);
}

export async function updateAdminFacilityStatus(
  lotId: number,
  isActive: boolean,
): Promise<{ lot_id: number; lot_name: string; is_active: boolean; message: string }> {
  const res = await fetchWithWarmupRetry(
    `/api/admin/facilities/${lotId}/status`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ is_active: isActive }),
    },
    5,
    false,
  );
  return handleJsonResponse<{ lot_id: number; lot_name: string; is_active: boolean; message: string }>(res);
}

export async function updateAdminIncidentStatus(
  incidentId: number,
  status: 'recorded' | 'under_review' | 'resolved',
): Promise<{ incident_id: number; status: string; message: string }> {
  const res = await fetchWithWarmupRetry(
    `/api/admin/incidents/${incidentId}`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ status }),
    },
    5,
    false,
  );
  return handleJsonResponse<{ incident_id: number; status: string; message: string }>(res);
}

// --- Phase 11: BookMyShow-Style Individual Parking Spaces ---

export async function fetchLotSpaces(
  lotId: number,
  params?: {
    start_time?: string;
    end_time?: string;
    vehicle_type?: 'car' | 'bike' | 'all';
    floor_id?: number | null;
    zone_id?: number | null;
  },
): Promise<LotSpacesMapResponse> {
  const query = new URLSearchParams();
  if (params?.start_time) query.set('start_time', params.start_time);
  if (params?.end_time) query.set('end_time', params.end_time);
  if (params?.vehicle_type) query.set('vehicle_type', params.vehicle_type);
  if (params?.floor_id !== undefined && params.floor_id !== null) {
    query.set('floor_id', String(params.floor_id));
  }
  if (params?.zone_id !== undefined && params.zone_id !== null) {
    query.set('zone_id', String(params.zone_id));
  }
  const qs = query.toString();
  const res = await fetchWithWarmupRetry(`/api/lots/${lotId}/spaces${qs ? `?${qs}` : ''}`);
  return handleJsonResponse<LotSpacesMapResponse>(res);
}

export async function fetchOwnerFacilitySpaces(
  lotId: number,
  params?: { floor_id?: number | null; zone_id?: number | null },
): Promise<LotSpacesMapResponse> {
  const query = new URLSearchParams();
  if (params?.floor_id !== undefined && params.floor_id !== null) {
    query.set('floor_id', String(params.floor_id));
  }
  if (params?.zone_id !== undefined && params.zone_id !== null) {
    query.set('zone_id', String(params.zone_id));
  }
  const qs = query.toString();
  const res = await fetchWithWarmupRetry(
    `/api/owner/facilities/${lotId}/spaces${qs ? `?${qs}` : ''}`,
    {
      credentials: 'include',
      headers: buildAuthHeaders(),
    },
    5,
    false,
  );
  return handleJsonResponse<LotSpacesMapResponse>(res);
}

export async function createOwnerSpace(
  lotId: number,
  payload: ParkingSpacePayload,
): Promise<LotSpacesMapResponse> {
  const res = await fetchWithWarmupRetry(
    `/api/owner/facilities/${lotId}/spaces`,
    {
      method: 'POST',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    },
    5,
    false,
  );
  return handleJsonResponse<LotSpacesMapResponse>(res);
}

export async function bulkCreateOwnerSpaces(
  lotId: number,
  payload: ParkingSpaceBulkPayload,
): Promise<LotSpacesMapResponse> {
  const res = await fetchWithWarmupRetry(
    `/api/owner/facilities/${lotId}/spaces/bulk`,
    {
      method: 'POST',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    },
    5,
    false,
  );
  return handleJsonResponse<LotSpacesMapResponse>(res);
}

export async function updateOwnerSpace(
  spaceId: number,
  payload: ParkingSpacePayload,
): Promise<LotSpacesMapResponse> {
  const res = await fetchWithWarmupRetry(
    `/api/owner/spaces/${spaceId}`,
    {
      method: 'PUT',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    },
    5,
    false,
  );
  return handleJsonResponse<LotSpacesMapResponse>(res);
}

export async function updateOwnerSpaceStatus(
  spaceId: number,
  payload: { availability_status?: SpaceAvailabilityStatus; is_active?: boolean },
): Promise<LotSpacesMapResponse> {
  const res = await fetchWithWarmupRetry(
    `/api/owner/spaces/${spaceId}/status`,
    {
      method: 'PATCH',
      credentials: 'include',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    },
    5,
    false,
  );
  return handleJsonResponse<LotSpacesMapResponse>(res);
}

export async function deleteOwnerSpace(spaceId: number): Promise<LotSpacesMapResponse> {
  const res = await fetchWithWarmupRetry(
    `/api/owner/spaces/${spaceId}`,
    {
      method: 'DELETE',
      credentials: 'include',
      headers: buildAuthHeaders(),
    },
    5,
    false,
  );
  return handleJsonResponse<LotSpacesMapResponse>(res);
}






