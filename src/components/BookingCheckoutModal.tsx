import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Award,
  Bike,
  Car,
  CheckCircle2,
  Clock,
  Coins,
  CreditCard,
  Grid3X3,
  Info,
  Layers,
  Lock,
  ShieldCheck,
  Smartphone,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {
  cancelBooking,
  createBookingHold,
  fetchAuthSession,
  fetchBookingAvailability,
  fetchBookingDetail,
  fetchLotSpaces,
  fetchPaymentConfig,
  payBooking,
  resendVerificationEmail,
} from '../api/client';
import type {
  AuthUser,
  BookingAvailabilityResponse,
  BookingRecord,
  LotSpacesMapResponse,
  ParkingSpaceSlot,
  PaymentConfigResponse,
  PaymentMethodType,
  PreferenceType,
  VehicleType,
} from '../types/parking';
import { runRazorpayCheckoutFlow } from '../utils/razorpayCheckout';
import type { SelectedLotContext } from './ParkingDetails';
import { ParkingSlotGrid } from './ParkingSlotGrid';
import { QrCodeDisplay } from './QrCodeDisplay';

interface BookingCheckoutModalProps {
  lot: SelectedLotContext;
  authUser: AuthUser | null;
  initialArrivalTime?: string | null;
  initialDurationMinutes?: number;
  initialVehicleType?: VehicleType;
  initialFloorId?: number | null;
  initialZoneId?: number | null;
  initialSpaceId?: number | null;
  initialSpaceCode?: string | null;
  initialPreference?: PreferenceType;
  onClose: () => void;
  onRequireAuth: () => void;
  onBookingConfirmed: (booking: BookingRecord) => void;
  onViewMyBookings: () => void;
  onUserLoyaltyRefresh?: () => void;
}

const DURATION_PRESETS = [60, 120, 180, 240, 480];

function formatLocalInput(dt: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

function getDefaultArrivalInput(initialIso?: string | null): string {
  if (initialIso && initialIso.length >= 16) {
    const parsed = new Date(initialIso.length === 16 ? `${initialIso}:00` : initialIso);
    if (!Number.isNaN(parsed.getTime()) && parsed.getTime() > Date.now() - 5 * 60 * 1000) {
      return initialIso.slice(0, 16);
    }
  }
  const dt = new Date(Date.now() + 30 * 60 * 1000);
  const mins = dt.getMinutes();
  const rounded = Math.ceil(mins / 15) * 15;
  dt.setMinutes(rounded, 0, 0);
  return formatLocalInput(dt);
}

function addMinutesToLocalInput(startInput: string, minutes: number): string {
  const dt = new Date(`${startInput.slice(0, 16)}:00`);
  if (Number.isNaN(dt.getTime())) {
    return formatLocalInput(new Date(Date.now() + (30 + minutes) * 60 * 1000));
  }
  return formatLocalInput(new Date(dt.getTime() + minutes * 60 * 1000));
}

function formatCountdown(msRemaining: number): string {
  const totalSeconds = Math.max(0, Math.floor(msRemaining / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function BookingCheckoutModal({
  lot,
  authUser,
  initialArrivalTime,
  initialDurationMinutes = 120,
  initialVehicleType,
  initialFloorId = null,
  initialZoneId = null,
  initialSpaceId = null,
  initialSpaceCode = null,
  initialPreference = 'best_match',
  onClose,
  onRequireAuth,
  onBookingConfirmed,
  onViewMyBookings,
  onUserLoyaltyRefresh,
}: BookingCheckoutModalProps) {
  const defaultVehicle: VehicleType = useMemo(() => {
    if (lot.supported_vehicles === 'bike') return 'bike';
    if (lot.supported_vehicles === 'car') return 'car';
    return initialVehicleType === 'bike' ? 'bike' : 'car';
  }, [lot.supported_vehicles, initialVehicleType]);

  const [step, setStep] = useState<'configure' | 'hold' | 'confirmed'>('configure');
  const [startTimeInput, setStartTimeInput] = useState<string>(() =>
    getDefaultArrivalInput(initialArrivalTime),
  );
  const [endTimeInput, setEndTimeInput] = useState<string>(() =>
    addMinutesToLocalInput(getDefaultArrivalInput(initialArrivalTime), initialDurationMinutes),
  );
  const [vehicleType, setVehicleType] = useState<VehicleType>(defaultVehicle);
  const [vehicleNumber, setVehicleNumber] = useState<string>('');
  const [spacesReserved, setSpacesReserved] = useState<number>(1);
  const [redeemPoints, setRedeemPoints] = useState<number>(0);
  const [selectedFloorId, setSelectedFloorId] = useState<number | null>(initialFloorId);
  const [selectedZoneId, setSelectedZoneId] = useState<number | null>(initialZoneId);
  const [selectedSpaceId, setSelectedSpaceId] = useState<number | null>(initialSpaceId);
  const [selectedSpaceCode, setSelectedSpaceCode] = useState<string | null>(initialSpaceCode);
  const [spacesMap, setSpacesMap] = useState<LotSpacesMapResponse | null>(null);
  const [spacesRefreshNonce, setSpacesRefreshNonce] = useState<number>(0);
  const [preference, setPreference] = useState<PreferenceType>(initialPreference);

  const [availability, setAvailability] = useState<BookingAvailabilityResponse | null>(null);
  const [availLoading, setAvailLoading] = useState<boolean>(true);
  const [availError, setAvailError] = useState<string | null>(null);

  const [activeHold, setActiveHold] = useState<BookingRecord | null>(null);
  const [holdCountdownMs, setHoldCountdownMs] = useState<number>(0);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodType>('test_upi');
  const [paymentConfig, setPaymentConfig] = useState<PaymentConfigResponse | null>(null);
  const [actionLoading, setActionLoading] = useState<boolean>(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [paymentMessage, setPaymentMessage] = useState<string | null>(null);
  const [localVerifiedOverride, setLocalVerifiedOverride] = useState<boolean>(false);
  const [resendVerifyLoading, setResendVerifyLoading] = useState<boolean>(false);
  const [resendVerifyFeedback, setResendVerifyFeedback] = useState<string | null>(null);

  useEffect(() => {
    setRedeemPoints(0);
    setLocalVerifiedOverride(false);
    setResendVerifyFeedback(null);
  }, [authUser?.id]);

  useEffect(() => {
    let active = true;
    fetchPaymentConfig()
      .then((cfg) => {
        if (active) setPaymentConfig(cfg);
      })
      .catch(() => {
        if (active) setPaymentConfig(null);
      });
    return () => {
      active = false;
    };
  }, []);

  // Sync availability check whenever booking window / spaces / vehicle changes
  useEffect(() => {
    if (step !== 'configure') return;
    if (!startTimeInput || !endTimeInput) return;

    const startMs = new Date(`${startTimeInput}:00`).getTime();
    const endMs = new Date(`${endTimeInput}:00`).getTime();
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
      setAvailLoading(false);
      setAvailability(null);
      setAvailError('Departure time must be after arrival time.');
      return;
    }

    const effectiveRedeemPreview = authUser && redeemPoints >= 10 ? redeemPoints : 0;

    let active = true;
    setAvailLoading(true);
    setAvailError(null);
    const timer = setTimeout(() => {
      fetchBookingAvailability({
        lot_id: lot.id,
        start_time: `${startTimeInput}:00`,
        end_time: `${endTimeInput}:00`,
        vehicle_type: vehicleType,
        spaces: selectedSpaceId !== null ? 1 : spacesReserved,
        redeem_points: effectiveRedeemPreview,
        floor_id: selectedFloorId,
        zone_id: selectedZoneId,
        space_id: selectedSpaceId,
        preference,
      })
        .then((res) => {
          if (active) setAvailability(res);
        })
        .catch((err) => {
          if (active) {
            setAvailability(null);
            setAvailError(err instanceof Error ? err.message : 'Unable to check bookable capacity.');
          }
        })
        .finally(() => {
          if (active) setAvailLoading(false);
        });
    }, 180);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    lot.id,
    startTimeInput,
    endTimeInput,
    vehicleType,
    spacesReserved,
    step,
    redeemPoints,
    authUser?.id,
    selectedFloorId,
    selectedZoneId,
    selectedSpaceId,
    preference,
  ]);

  // Fetch numbered parking slot map if owner configured bays
  useEffect(() => {
    if (step !== 'configure' || !startTimeInput || !endTimeInput) return;
    const startMs = new Date(`${startTimeInput}:00`).getTime();
    const endMs = new Date(`${endTimeInput}:00`).getTime();
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) return;

    let active = true;
    const timer = setTimeout(() => {
      fetchLotSpaces(lot.id, {
        start_time: `${startTimeInput}:00`,
        end_time: `${endTimeInput}:00`,
        vehicle_type: vehicleType,
      })
        .then((res) => {
          if (!active) return;
          setSpacesMap(res);
          if (selectedSpaceId !== null) {
            const match = res.spaces.find((sp) => sp.id === selectedSpaceId);
            if (!match || match.slot_state !== 'available') {
              setSelectedSpaceId(null);
              setSelectedSpaceCode(null);
            }
          }
        })
        .catch(() => {
          if (active) setSpacesMap(null);
        });
    }, 160);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [lot.id, startTimeInput, endTimeInput, vehicleType, step, spacesRefreshNonce]);

  // Countdown tick for temporary hold
  useEffect(() => {
    if (step !== 'hold' || !activeHold?.hold_expires_at || activeHold.status !== 'held') {
      return;
    }

    const updateTick = () => {
      const expiresMs = new Date(activeHold.hold_expires_at!).getTime();
      const remaining = Math.max(0, expiresMs - Date.now());
      setHoldCountdownMs(remaining);
      if (remaining === 0) {
        fetchBookingDetail(activeHold.id)
          .then((fresh) => {
            setActiveHold(fresh);
          })
          .catch(() => {
            // Keep existing state if fetch fails
          });
      }
    };

    updateTick();
    const interval = setInterval(updateTick, 1000);
    return () => clearInterval(interval);
  }, [step, activeHold?.id, activeHold?.hold_expires_at, activeHold?.status]);

  function applyDurationPreset(mins: number) {
    setEndTimeInput(addMinutesToLocalInput(startTimeInput, mins));
  }

  const isEmailUnverified = Boolean(
    authUser && authUser.email_verified === false && !localVerifiedOverride,
  );

  async function handleModalResendVerification() {
    setResendVerifyLoading(true);
    setResendVerifyFeedback(null);
    try {
      const res = await resendVerificationEmail();
      setResendVerifyFeedback(
        res.sent
          ? res.message || 'Verification email sent. Check your inbox.'
          : res.error || res.message || 'Unable to send verification email.',
      );
    } catch (err) {
      setResendVerifyFeedback(
        err instanceof Error ? err.message : 'Unable to send verification email.',
      );
    } finally {
      setResendVerifyLoading(false);
    }
  }

  async function handleModalRefreshVerification() {
    try {
      const session = await fetchAuthSession();
      if (session.authenticated && session.user?.email_verified) {
        setLocalVerifiedOverride(true);
        setResendVerifyFeedback('Email verified! You can now hold and reserve parking.');
      } else {
        setResendVerifyFeedback('Your email is still pending verification.');
      }
      onUserLoyaltyRefresh?.();
    } catch {
      setResendVerifyFeedback('Could not refresh verification status right now.');
    }
  }

  async function handleCreateHold() {
    if (!authUser) {
      onRequireAuth();
      return;
    }
    setActionLoading(true);
    setActionError(null);
    setPaymentMessage(null);
    try {
      const hold = await createBookingHold({
        lot_id: lot.id,
        floor_id: selectedFloorId,
        zone_id: selectedZoneId,
        space_id: selectedSpaceId,
        preference,
        start_time: `${startTimeInput}:00`,
        end_time: `${endTimeInput}:00`,
        vehicle_type: vehicleType,
        vehicle_number: vehicleNumber.trim() ? vehicleNumber.trim().toUpperCase() : null,
        spaces_reserved: selectedSpaceId !== null ? 1 : spacesReserved,
        redeem_points: redeemPoints >= 10 ? redeemPoints : 0,
      });
      setActiveHold(hold);
      setStep('hold');
      onUserLoyaltyRefresh?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to reserve temporary capacity hold.');
      setSpacesRefreshNonce((n) => n + 1);
    } finally {
      setActionLoading(false);
    }
  }

  async function handlePayment(outcome: 'success' | 'fail') {
    if (!activeHold) return;
    setActionLoading(true);
    setActionError(null);
    setPaymentMessage(null);
    try {
      const updated = await payBooking(activeHold.id, {
        payment_method: paymentMethod,
        simulate_outcome: outcome,
      });
      setActiveHold(updated);
      if (updated.status === 'confirmed') {
        setStep('confirmed');
        onBookingConfirmed(updated);
      } else {
        setSpacesRefreshNonce((n) => n + 1);
        setPaymentMessage(
          'Simulated payment failed (Test Mode). Your temporary capacity hold was released and any redeemed points were restored.',
        );
      }
      onUserLoyaltyRefresh?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Payment simulation failed.');
    } finally {
      setActionLoading(false);
    }
  }

  async function handleRazorpayCheckout() {
    if (!activeHold) return;
    setActionLoading(true);
    setActionError(null);
    setPaymentMessage(null);
    try {
      const result = await runRazorpayCheckoutFlow(activeHold.id);
      if (result.status === 'confirmed') {
        setActiveHold(result.booking);
        setStep('confirmed');
        onBookingConfirmed(result.booking);
        onUserLoyaltyRefresh?.();
      } else if (result.status === 'failed') {
        if (result.booking) {
          setActiveHold(result.booking);
        }
        setSpacesRefreshNonce((n) => n + 1);
        setActionError(`${result.message} Your 10-minute hold remains active so you can retry.`);
      } else {
        setPaymentMessage('Razorpay checkout closed. Your temporary hold remains active until the timer expires.');
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to launch Razorpay Test Mode checkout.');
    } finally {
      setActionLoading(false);
    }
  }

  async function handleCancelHold() {
    if (!activeHold) return;
    setActionLoading(true);
    setActionError(null);
    try {
      const updated = await cancelBooking(activeHold.id, 'Cancelled during checkout');
      setActiveHold(updated);
      setPaymentMessage('Temporary hold cancelled, capacity released, and any redeemed points restored.');
      onUserLoyaltyRefresh?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to cancel hold.');
    } finally {
      setActionLoading(false);
    }
  }

  const maxRedeemablePts = useMemo(() => {
    if (!authUser || !availability) return 0;
    const balance = authUser.reward_points_balance ?? 0;
    if (balance < 10) return 0;
    const afterTier = Math.max(
      0,
      availability.pricing.base_parking_amount_inr - availability.pricing.membership_discount_inr,
    );
    const maxByCharge = Math.floor((afterTier + 1e-9) / 0.1);
    return Math.max(0, Math.min(balance, maxByCharge));
  }, [authUser, availability]);

  const invalidPartialPoints = redeemPoints > 0 && redeemPoints < 10;
  const isHoldStillValid = activeHold?.status === 'held' && holdCountdownMs > 0;

  const selectedSlotDetail = useMemo(
    () =>
      selectedSpaceId !== null && spacesMap?.spaces
        ? spacesMap.spaces.find((sp) => sp.id === selectedSpaceId) ?? null
        : null,
    [spacesMap, selectedSpaceId],
  );

  const scopedSpaces = useMemo(() => {
    if (!spacesMap?.has_numbered_spaces) return [];
    return spacesMap.spaces.filter((sp) => {
      if (selectedFloorId !== null && sp.floor_id !== selectedFloorId) return false;
      if (selectedZoneId !== null && sp.zone_id !== selectedZoneId) return false;
      return true;
    });
  }, [spacesMap, selectedFloorId, selectedZoneId]);

  const requiresIndividualSlotSelection = Boolean(
    spacesMap?.has_numbered_spaces &&
      scopedSpaces.length > 0 &&
      spacesReserved === 1 &&
      selectedSpaceId === null,
  );

  const reviewFloorName = useMemo(() => {
    if (selectedSlotDetail?.floor_name) return selectedSlotDetail.floor_name;
    if (selectedFloorId !== null && availability?.floors) {
      const match = availability.floors.find((fl) => fl.id === selectedFloorId);
      if (match) return match.name;
    }
    return availability?.selected_floor_name ?? (availability?.has_floors_zones ? 'Auto-Assigned' : 'Main Level');
  }, [selectedSlotDetail, selectedFloorId, availability]);

  const reviewZoneName = useMemo(() => {
    if (selectedSlotDetail?.zone_name) return selectedSlotDetail.zone_name;
    if (selectedZoneId !== null && availability?.floors) {
      for (const fl of availability.floors) {
        const zn = fl.zones.find((z) => z.id === selectedZoneId);
        if (zn) return zn.name;
      }
    }
    return availability?.selected_zone_name ?? (availability?.has_floors_zones ? 'Auto-Assigned' : 'General Pool');
  }, [selectedSlotDetail, selectedZoneId, availability]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#101828]/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="booking-modal-title"
    >
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Modal Header */}
        <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-slate-200 bg-white px-6 py-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#008C99]">
              <span>Reserve Parking</span>
              <span aria-hidden="true">·</span>
              <span>
                {step === 'configure'
                  ? 'Step 1 of 3: Floor, Zone, Slot & Review'
                  : step === 'hold'
                    ? 'Step 2 of 3: 10-Min Hold & Test Payment'
                    : 'Step 3 of 3: Confirmed QR Pass'}
              </span>
            </div>
            <h2 id="booking-modal-title" className="mt-1 text-lg font-bold text-[#101828]">
              {lot.name}
            </h2>
            <p className="text-xs text-slate-500">
              {lot.area} · {lot.address}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close booking dialog"
            className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-[#F5F7FA] hover:text-[#101828]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6">
          {step === 'configure' && (
            <div className="space-y-5">
              {/* Honest Inventory Separation Notice */}
              <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-[#F5F7FA] px-4 py-3 text-xs text-slate-600">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#008C99]" />
                <span>
                  <strong className="font-semibold text-[#101828]">
                    {selectedSpaceId !== null
                      ? `Individual Bay Reservation (${selectedSpaceCode || `Space #${selectedSpaceId}`}):`
                      : availability?.has_floors_zones
                        ? 'Floor & Zone Capacity Reservation:'
                        : 'General Capacity Reservation:'}
                  </strong>{' '}
                  Availability below uses confirmed bookable inventory minus overlapping holds and confirmed bookings—never AI-predicted forecasts.
                </span>
              </div>

              {/* Time Window */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="book-start" className="block text-xs font-semibold text-slate-700">
                    Arrival Date &amp; Time
                  </label>
                  <input
                    id="book-start"
                    type="datetime-local"
                    value={startTimeInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (!val) return;
                      setStartTimeInput(val);
                      const curStart = new Date(`${startTimeInput}:00`).getTime();
                      const curEnd = new Date(`${endTimeInput}:00`).getTime();
                      const prevDur = curEnd > curStart ? Math.round((curEnd - curStart) / 60000) : 120;
                      setEndTimeInput(addMinutesToLocalInput(val, Math.max(30, prevDur)));
                    }}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 font-mono text-xs font-medium text-[#101828] focus:border-[#00B8C8] focus:bg-white focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="book-end" className="block text-xs font-semibold text-slate-700">
                    Departure Date &amp; Time
                  </label>
                  <input
                    id="book-end"
                    type="datetime-local"
                    value={endTimeInput}
                    onChange={(e) => {
                      if (e.target.value) setEndTimeInput(e.target.value);
                    }}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 font-mono text-xs font-medium text-[#101828] focus:border-[#00B8C8] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              {/* Quick Duration Presets */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-slate-500">Quick duration:</span>
                {DURATION_PRESETS.map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => applyDurationPreset(mins)}
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-mono text-xs font-semibold text-[#101828] hover:border-[#00B8C8] hover:bg-[#F5F7FA]"
                  >
                    {mins / 60} hr{mins > 60 ? 's' : ''}
                  </button>
                ))}
              </div>

              {/* Vehicle Type, Plate, Spaces */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <span className="block text-xs font-semibold text-slate-700">Vehicle Type</span>
                  <div className="mt-1.5 grid grid-cols-2 gap-2">
                    {(['car', 'bike'] as const).map((vt) => {
                      const supported =
                        lot.supported_vehicles === 'both' || lot.supported_vehicles === vt;
                      return (
                        <button
                          key={vt}
                          type="button"
                          disabled={!supported}
                          onClick={() => setVehicleType(vt)}
                          className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold capitalize transition-colors ${
                            vehicleType === vt
                              ? 'border-[#101828] bg-[#101828] text-white'
                              : 'border-slate-200 bg-[#F5F7FA] text-slate-700 hover:bg-white'
                          } disabled:cursor-not-allowed disabled:opacity-40`}
                        >
                          {vt === 'car' ? <Car className="h-3.5 w-3.5" /> : <Bike className="h-3.5 w-3.5" />}
                          {vt}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label htmlFor="book-spaces" className="block text-xs font-semibold text-slate-700">
                    Spaces Required
                  </label>
                  <input
                    id="book-spaces"
                    type="number"
                    min={1}
                    max={selectedSpaceId !== null ? 1 : 20}
                    disabled={selectedSpaceId !== null}
                    value={selectedSpaceId !== null ? 1 : spacesReserved}
                    onChange={(e) => {
                      const n = Math.max(1, Math.min(20, Number(e.target.value) || 1));
                      setSpacesReserved(n);
                    }}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 font-mono text-xs font-semibold text-[#101828] focus:border-[#00B8C8] focus:bg-white focus:outline-none disabled:opacity-60"
                  />
                </div>

                <div>
                  <label htmlFor="book-plate" className="block text-xs font-semibold text-slate-700">
                    Vehicle No. (Optional)
                  </label>
                  <input
                    id="book-plate"
                    type="text"
                    maxLength={24}
                    value={vehicleNumber}
                    onChange={(e) => setVehicleNumber(e.target.value.toUpperCase())}
                    placeholder="e.g. UP16AB1234"
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 font-mono text-xs uppercase text-[#101828] placeholder:normal-case placeholder:text-slate-400 focus:border-[#00B8C8] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              {/* Live Time-Window Capacity Check */}
              <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#101828]">
                    Confirmed Window Inventory
                  </span>
                  {availability && (
                    <span className="font-mono text-xs text-slate-500 tabular-nums">
                      Owner Bookable Pool: {availability.bookable_capacity} spaces
                    </span>
                  )}
                </div>

                {availLoading ? (
                  <div className="mt-3 h-14 animate-pulse rounded-lg bg-slate-200/70" />
                ) : availError ? (
                  <div className="mt-3 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{availError}</span>
                  </div>
                ) : availability ? (
                  <div className="mt-3 space-y-3">
                    <div className="grid grid-cols-3 gap-3 text-center sm:text-left">
                      <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                        <span className="block text-[11px] text-slate-500">Available Now</span>
                        <span
                          className={`font-mono text-lg font-bold tabular-nums ${
                            availability.is_bookable ? 'text-[#16A34A]' : 'text-[#DC2626]'
                          }`}
                        >
                          {availability.available_bookable_spaces}
                        </span>
                      </div>
                      <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                        <span className="block text-[11px] text-slate-500">Peak Overlapping</span>
                        <span className="font-mono text-lg font-bold tabular-nums text-[#101828]">
                          {availability.max_overlapping_reserved}
                        </span>
                      </div>
                      <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                        <span className="block text-[11px] text-slate-500">Duration</span>
                        <span className="font-mono text-lg font-bold tabular-nums text-[#101828]">
                          {(availability.duration_minutes / 60).toFixed(1)} hr
                        </span>
                      </div>
                    </div>

                    {availability.has_floors_zones && (
                      <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-3.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 font-semibold text-[#101828]">
                            <Layers className="h-3.5 w-3.5 text-[#008C99]" />
                            <span>Floor &amp; Zone Selection</span>
                          </div>
                          <select
                            aria-label="Zone auto-assignment preference"
                            value={preference}
                            onChange={(e) => setPreference(e.target.value as PreferenceType)}
                            className="rounded border border-slate-200 bg-[#F5F7FA] px-2 py-1 text-[11px] font-semibold text-[#101828]"
                          >
                            <option value="best_match">Auto Priority: Best Match</option>
                            <option value="nearest">Auto Priority: Nearest Entrance</option>
                            <option value="cheapest">Auto Priority: Cheapest Rate</option>
                            <option value="best_availability">Auto Priority: Most Available</option>
                          </select>
                        </div>

                        {/* Step A: Floor Selection */}
                        <div className="space-y-1.5">
                          <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                            1. Select Floor
                          </span>
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedFloorId(null);
                                setSelectedZoneId(null);
                                setSelectedSpaceId(null);
                                setSelectedSpaceCode(null);
                              }}
                              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                                selectedFloorId === null
                                  ? 'border-[#00B8C8] bg-[#00D4E5]/10 text-[#101828]'
                                  : 'border-slate-200 bg-[#F5F7FA] text-slate-700 hover:bg-white'
                              }`}
                            >
                              Auto / All Floors ({availability.available_bookable_spaces} free)
                            </button>
                            {(availability.floors ?? []).map((fl) => {
                              const isFloorPicked = selectedFloorId === fl.id;
                              return (
                                <button
                                  key={fl.id}
                                  type="button"
                                  onClick={() => {
                                    setSelectedFloorId(fl.id);
                                    if (
                                      selectedZoneId !== null &&
                                      !fl.zones.some((z) => z.id === selectedZoneId)
                                    ) {
                                      setSelectedZoneId(null);
                                    }
                                    if (
                                      selectedSlotDetail &&
                                      selectedSlotDetail.floor_id !== fl.id
                                    ) {
                                      setSelectedSpaceId(null);
                                      setSelectedSpaceCode(null);
                                    }
                                  }}
                                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                                    isFloorPicked
                                      ? 'border-[#101828] bg-[#101828] text-white'
                                      : 'border-slate-200 bg-white text-[#101828] hover:border-[#00B8C8]'
                                  }`}
                                >
                                  {fl.name} ({fl.available_bookable_spaces} free)
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Step B: Zone Selection */}
                        <div className="space-y-2 border-t border-slate-100 pt-3">
                          <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                            2. Select Zone
                          </span>

                          {(!spacesMap?.has_numbered_spaces || selectedFloorId === null) && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedZoneId(null);
                                setSelectedSpaceId(null);
                                setSelectedSpaceCode(null);
                              }}
                              className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left transition-colors ${
                                selectedZoneId === null && selectedSpaceId === null
                                  ? 'border-[#00B8C8] bg-[#00D4E5]/10 text-[#101828]'
                                  : 'border-slate-200 bg-[#F5F7FA] text-slate-700 hover:bg-white'
                              }`}
                            >
                              <div>
                                <span className="font-semibold">
                                  {selectedFloorId === null
                                    ? 'Smart Auto-Assign Best Zone'
                                    : 'Any Eligible Zone on Selected Floor'}
                                </span>
                                {selectedZoneId === null &&
                                  selectedSpaceId === null &&
                                  availability.selected_floor_name &&
                                  availability.selected_zone_name && (
                                    <span className="block text-[11px] text-[#008C99]">
                                      Recommended: {availability.selected_floor_name} ·{' '}
                                      {availability.selected_zone_name}
                                    </span>
                                  )}
                              </div>
                              <span className="font-mono text-[11px] font-semibold">Auto</span>
                            </button>
                          )}

                          {(availability.floors ?? [])
                            .filter((fl) => selectedFloorId === null || fl.id === selectedFloorId)
                            .map((fl) => (
                              <div key={fl.id} className="space-y-1">
                                {selectedFloorId === null && (
                                  <p className="pt-1 text-[11px] font-semibold text-slate-500">
                                    {fl.name} ({fl.available_bookable_spaces} bookable)
                                  </p>
                                )}
                                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                                  {fl.zones.map((zn) => {
                                    const isPicked = selectedZoneId === zn.id;
                                    return (
                                      <button
                                        key={zn.id}
                                        type="button"
                                        disabled={!zn.is_eligible}
                                        onClick={() => {
                                          setSelectedFloorId(fl.id);
                                          setSelectedZoneId(zn.id);
                                          if (
                                            selectedSlotDetail &&
                                            selectedSlotDetail.zone_id !== zn.id
                                          ) {
                                            setSelectedSpaceId(null);
                                            setSelectedSpaceCode(null);
                                          }
                                        }}
                                        className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                                          isPicked
                                            ? 'border-[#101828] bg-[#101828] text-white'
                                            : 'border-slate-200 bg-white text-[#101828] hover:border-[#00B8C8]'
                                        } disabled:cursor-not-allowed disabled:opacity-45`}
                                      >
                                        <div className="flex items-center justify-between gap-2">
                                          <span className="font-semibold">
                                            {zn.name}
                                            {zn.is_recommended ? ' · Best' : ''}
                                          </span>
                                          <span className="font-mono text-[11px] font-semibold tabular-nums">
                                            ₹{zn.effective_price_per_hour}/hr
                                          </span>
                                        </div>
                                        <p
                                          className={`mt-0.5 text-[11px] tabular-nums ${
                                            isPicked ? 'text-slate-300' : 'text-slate-500'
                                          }`}
                                        >
                                          {zn.available_bookable_spaces}/{zn.bookable_capacity} free
                                          {zn.walking_distance_m !== null
                                            ? ` · ${zn.walking_distance_m}m`
                                            : ''}
                                          {zn.predicted_occupancy_rate !== null
                                            ? ` · ${Math.round(zn.predicted_occupancy_rate * 100)}% occ`
                                            : ' · Forecast Unknown'}
                                        </p>
                                        {!zn.is_eligible && zn.ineligible_reason && (
                                          <p className="mt-0.5 text-[10px] text-amber-700">
                                            {zn.ineligible_reason}
                                          </p>
                                        )}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            ))}
                        </div>
                      </div>
                    )}

                    {/* Step C: Interactive BookMyShow-Style Numbered Parking Layout */}
                    {spacesMap?.has_numbered_spaces && (
                      <div className="rounded-lg border border-slate-200 bg-white p-3.5 text-xs">
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 font-semibold text-[#101828]">
                            <Grid3X3 className="h-3.5 w-3.5 text-[#008C99]" />
                            <span>
                              3. Select Numbered Parking Slot{' '}
                              {selectedSpaceCode
                                ? `(Selected: ${selectedSpaceCode})`
                                : scopedSpaces.length > 0 && spacesReserved === 1
                                  ? '(Pick an Available Green Bay)'
                                  : '(Optional)'}
                            </span>
                          </div>
                          {selectedSpaceId !== null && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedSpaceId(null);
                                setSelectedSpaceCode(null);
                              }}
                              className="rounded border border-slate-200 bg-[#F5F7FA] px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-white"
                            >
                              Clear Bay ({selectedSpaceCode})
                            </button>
                          )}
                        </div>
                        <ParkingSlotGrid
                          data={spacesMap}
                          selectedSpaceId={selectedSpaceId}
                          selectedFloorId={selectedFloorId}
                          selectedZoneId={selectedZoneId}
                          onSelectFloor={(flId) => {
                            setSelectedFloorId(flId);
                            setSelectedZoneId(null);
                            setSelectedSpaceId(null);
                            setSelectedSpaceCode(null);
                          }}
                          onSelectZone={(znId) => {
                            setSelectedZoneId(znId);
                            setSelectedSpaceId(null);
                            setSelectedSpaceCode(null);
                          }}
                          hideFloorBar={Boolean(availability.has_floors_zones)}
                          hideZoneFilter={Boolean(availability.has_floors_zones)}
                          compact
                          durationMinutes={availability?.duration_minutes ?? initialDurationMinutes}
                          onSelectSpace={(slot: ParkingSpaceSlot | null) => {
                            if (slot) {
                              setSelectedSpaceId(slot.id);
                              setSelectedSpaceCode(slot.space_code);
                              setSelectedFloorId(slot.floor_id);
                              setSelectedZoneId(slot.zone_id);
                              setSpacesReserved(1);
                            } else {
                              setSelectedSpaceId(null);
                              setSelectedSpaceCode(null);
                            }
                          }}
                        />
                      </div>
                    )}

                    {!availability.is_bookable && availability.unavailable_reason && (
                      <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
                        <span>{availability.unavailable_reason}</span>
                      </div>
                    )}

                    {/* Loyalty & Reward Points Redemption Control */}
                    {authUser && (
                      <div className="rounded-lg border border-slate-200 bg-white p-3.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Award className="h-4 w-4 text-[#008C99]" />
                            <span className="font-semibold capitalize text-[#101828]">
                              {availability.pricing.membership_tier} Membership
                              {availability.pricing.membership_discount_pct > 0
                                ? ` (${availability.pricing.membership_discount_pct}% auto discount)`
                                : ''}
                            </span>
                          </div>
                          <span className="inline-flex items-center gap-1 font-mono font-semibold text-[#101828] tabular-nums">
                            <Coins className="h-3.5 w-3.5 text-[#008C99]" />
                            {authUser.reward_points_balance} pts available
                          </span>
                        </div>

                        {authUser.reward_points_balance >= 10 && maxRedeemablePts >= 10 ? (
                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                            <div className="flex items-center gap-2">
                              <label htmlFor="redeem-points-input" className="font-medium text-slate-700">
                                Redeem Points (100 pts = ₹10):
                              </label>
                              <input
                                id="redeem-points-input"
                                type="number"
                                min={0}
                                max={maxRedeemablePts}
                                value={redeemPoints}
                                onChange={(e) => {
                                  const val = Math.max(
                                    0,
                                    Math.min(maxRedeemablePts, Math.floor(Number(e.target.value) || 0)),
                                  );
                                  setRedeemPoints(val);
                                }}
                                className="w-24 rounded-md border border-slate-200 bg-[#F5F7FA] px-2.5 py-1 font-mono text-xs font-semibold text-[#101828] focus:border-[#00B8C8] focus:bg-white focus:outline-none"
                              />
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setRedeemPoints(0)}
                                className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-[#F5F7FA]"
                              >
                                Clear
                              </button>
                              <button
                                type="button"
                                onClick={() => setRedeemPoints(maxRedeemablePts)}
                                className="rounded border border-[#00B8C8] bg-[#00D4E5]/10 px-2 py-1 text-[11px] font-semibold text-[#008C99] hover:bg-[#00D4E5]/20"
                              >
                                Use Max ({maxRedeemablePts} pts)
                              </button>
                            </div>
                          </div>
                        ) : (
                          <p className="mt-2 text-[11px] text-slate-500">
                            {authUser.reward_points_balance < 10
                              ? 'Earn at least 10 reward points on completed stays to redeem credits toward parking charges.'
                              : 'Minimum 10 points required when eligible parking charge covers ₹1.00+.'}
                          </p>
                        )}

                        {invalidPartialPoints && (
                          <p className="mt-1.5 text-[11px] font-semibold text-[#DC2626]">
                            Enter 0 or at least 10 points to apply a reward credit.
                          </p>
                        )}
                      </div>
                    )}

                    {/* Transparent Price Breakdown */}
                    <div className="rounded-lg border border-slate-200 bg-white p-3.5 text-xs">
                      <div className="flex items-center justify-between text-slate-600">
                        <span>
                          Base Parking Charge (₹{availability.pricing.price_per_hour}/hr ×{' '}
                          {(availability.pricing.duration_minutes / 60).toFixed(2)}h ×{' '}
                          {availability.pricing.spaces_reserved}{' '}
                          {availability.pricing.spaces_reserved > 1 ? 'spaces' : 'space'})
                        </span>
                        <span className="font-mono font-semibold text-[#101828] tabular-nums">
                          ₹{availability.pricing.base_parking_amount_inr.toFixed(2)}
                        </span>
                      </div>
                      {availability.pricing.membership_discount_inr > 0 && (
                        <div className="mt-1.5 flex items-center justify-between text-[#16A34A]">
                          <span className="capitalize">
                            {availability.pricing.membership_tier} Tier Discount (
                            {availability.pricing.membership_discount_pct}%)
                          </span>
                          <span className="font-mono font-semibold tabular-nums">
                            -₹{availability.pricing.membership_discount_inr.toFixed(2)}
                          </span>
                        </div>
                      )}
                      {availability.pricing.points_discount_inr > 0 && (
                        <div className="mt-1.5 flex items-center justify-between text-[#008C99]">
                          <span>
                            Reward Points Credit ({availability.pricing.points_redeemed} pts)
                          </span>
                          <span className="font-mono font-semibold tabular-nums">
                            -₹{availability.pricing.points_discount_inr.toFixed(2)}
                          </span>
                        </div>
                      )}
                      <div className="mt-2 flex items-center justify-between text-slate-700">
                        <span>Net Parking Charge (Owner Payout)</span>
                        <span className="font-mono font-semibold text-[#101828] tabular-nums">
                          ₹{availability.pricing.parking_amount_inr.toFixed(2)}
                        </span>
                      </div>
                      <div className="mt-1.5 flex items-center justify-between text-slate-600">
                        <span>ParkPulse Convenience Fee ({availability.pricing.convenience_fee_label})</span>
                        <span className="font-mono font-semibold text-[#101828] tabular-nums">
                          ₹{availability.pricing.convenience_fee_inr.toFixed(2)}
                        </span>
                      </div>
                      <div className="mt-2.5 flex items-center justify-between border-t border-slate-200 pt-2.5 text-sm font-bold text-[#101828]">
                        <span>Total Payable (Test Mode)</span>
                        <span className="font-mono tabular-nums text-[#008C99]">
                          ₹{availability.pricing.total_amount_inr.toFixed(2)}
                        </span>
                      </div>
                      <p className="mt-1.5 text-[11px] text-slate-500">
                        Facility owner receives ₹{availability.pricing.owner_payout_inr.toFixed(2)} · ParkPulse fee ₹
                        {availability.pricing.parkpulse_revenue_inr.toFixed(2)} ·{' '}
                        <strong className="text-[#16A34A]">
                          Est. +{availability.pricing.estimated_points_earned} reward pts
                        </strong>{' '}
                        earned on stay completion.
                      </p>
                    </div>

                    {/* Free Cancellation Deadline & Policy */}
                    <div className="flex items-start gap-2 rounded-lg border border-cyan-200 bg-cyan-50/70 px-3.5 py-2.5 text-xs text-[#101828]">
                      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#008C99]" />
                      <div>
                        <p className="font-semibold">
                          Free cancellation until{' '}
                          <span className="font-mono text-[#008C99]">
                            {new Date(availability.free_cancellation_deadline).toLocaleString([], {
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>{' '}
                          ({availability.cancellation_policy.free_cancellation_minutes_before} min before arrival)
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-600">
                          Late cancellations incur {availability.cancellation_policy.late_cancellation_fee_pct}% of the parking charge (max ₹
                          {availability.cancellation_policy.late_cancellation_max_fee_inr.toFixed(0)}; convenience fee excluded from penalty).
                        </p>
                      </div>
                    </div>
                    {/* Booking Review Summary */}
                    <div className="rounded-lg border border-slate-200 bg-white p-3.5 text-xs">
                      <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                        <span className="font-bold text-[#101828]">Booking Review</span>
                        <span className="font-mono font-semibold text-[#008C99] tabular-nums">
                          ₹{availability.pricing.total_amount_inr.toFixed(2)} Total
                        </span>
                      </div>
                      <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                        <div>
                          <span className="block text-[11px] text-slate-500">Floor</span>
                          <span className="font-semibold text-[#101828]">{reviewFloorName}</span>
                        </div>
                        <div>
                          <span className="block text-[11px] text-slate-500">Zone</span>
                          <span className="font-semibold text-[#101828]">{reviewZoneName}</span>
                        </div>
                        <div>
                          <span className="block text-[11px] text-slate-500">Selected Slot</span>
                          <span className="font-mono font-semibold text-[#101828]">
                            {selectedSlotDetail
                              ? `Bay ${selectedSlotDetail.space_code}`
                              : `${spacesReserved} ${spacesReserved > 1 ? 'spaces' : 'space'} (Pool)`}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[11px] text-slate-500">Vehicle</span>
                          <span className="font-semibold capitalize text-[#101828]">
                            {vehicleType}
                            {vehicleNumber.trim() ? ` · ${vehicleNumber.trim().toUpperCase()}` : ''}
                          </span>
                        </div>
                      </div>
                      {selectedSlotDetail && (
                        <p className="mt-2 border-t border-slate-100 pt-2 text-[11px] text-blue-900">
                          Bay <span className="font-mono font-bold">{selectedSlotDetail.space_code}</span> ·{' '}
                          {selectedSlotDetail.vehicle_type === 'both'
                            ? 'Car & Bike compatible'
                            : `${selectedSlotDetail.vehicle_type.toUpperCase()} only`}{' '}
                          · ₹{selectedSlotDetail.effective_price_per_hour}/hr
                        </p>
                      )}
                    </div>
                  </div>
                ) : null}
              </div>

              {requiresIndividualSlotSelection && (
                <div className="flex items-start gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-950">
                  <Grid3X3 className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
                  <span>
                    This floor/zone uses numbered parking bays. Select any available{' '}
                    <strong className="text-[#15803D]">green</strong> slot in the layout above to review and hold your bay.
                  </span>
                </div>
              )}

              {isEmailUnverified && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950">
                  <p className="font-semibold">Verify your email address before booking</p>
                  <p className="mt-1 text-amber-900">
                    Confirm the verification link sent to <strong>{authUser?.email}</strong> to hold spaces and complete payment.
                  </p>
                  {resendVerifyFeedback && (
                    <p className="mt-1.5 font-medium text-[#101828]">{resendVerifyFeedback}</p>
                  )}
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={resendVerifyLoading}
                      onClick={handleModalResendVerification}
                      className="rounded-md border border-amber-300 bg-white px-2.5 py-1 font-semibold text-amber-950 hover:bg-amber-100 disabled:opacity-50"
                    >
                      {resendVerifyLoading ? 'Sending...' : 'Resend Verification Email'}
                    </button>
                    <button
                      type="button"
                      onClick={handleModalRefreshVerification}
                      className="rounded-md bg-[#101828] px-2.5 py-1 font-semibold text-white hover:bg-[#1D2939]"
                    >
                      I&apos;ve Verified — Refresh
                    </button>
                  </div>
                </div>
              )}

              {actionError && (
                <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{actionError}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-[#101828] hover:bg-[#F5F7FA]"
                >
                  Cancel
                </button>

                {!authUser ? (
                  <button
                    type="button"
                    onClick={onRequireAuth}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#101828] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#1D2939]"
                  >
                    <Lock className="h-3.5 w-3.5 text-[#00D4E5]" />
                    Sign In to Hold &amp; Book
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={
                      isEmailUnverified ||
                      actionLoading ||
                      availLoading ||
                      !availability?.is_bookable ||
                      invalidPartialPoints ||
                      requiresIndividualSlotSelection
                    }
                    onClick={handleCreateHold}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#101828] px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#1D2939] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Clock className="h-3.5 w-3.5 text-[#00D4E5]" />
                    {isEmailUnverified
                      ? 'Verify Email Required to Book'
                      : actionLoading
                        ? 'Reserving Hold...'
                        : requiresIndividualSlotSelection
                          ? 'Select a Numbered Slot to Continue'
                          : selectedSpaceId !== null
                            ? `Hold Bay ${selectedSpaceCode || `#${selectedSpaceId}`} for 10 Min & Continue`
                            : 'Hold Spaces for 10 Min & Continue'}
                  </button>
                )}
              </div>
            </div>
          )}

          {step === 'hold' && activeHold && (
            <div className="space-y-5">
              {/* Hold Status / Countdown Banner */}
              {isHoldStillValid ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#00B8C8]/40 bg-[#00D4E5]/10 px-4 py-3">
                  <div>
                    <p className="text-xs font-bold text-[#101828]">
                      Temporary Capacity Hold Active · Ref {activeHold.booking_reference}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-600">
                      {activeHold.spaces_reserved} {activeHold.spaces_reserved > 1 ? 'spaces' : 'space'} locked exclusively for you while completing checkout
                      {activeHold.floor_name && activeHold.zone_name
                        ? ` · ${activeHold.floor_name} — ${activeHold.zone_name}`
                        : ''}
                      {activeHold.space_code ? ` · Bay ${activeHold.space_code}` : ''}
                      .
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#101828] px-3 py-1.5 text-center text-white">
                    <span className="block text-[10px] uppercase tracking-wide text-slate-300">
                      Hold Expires
                    </span>
                    <span className="font-mono text-base font-bold tabular-nums text-[#00D4E5]">
                      {formatCountdown(holdCountdownMs)}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950">
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
                  <div>
                    <p className="font-semibold">
                      Hold {activeHold.status === 'failed' ? 'Released After Payment Failure' : activeHold.status === 'cancelled' ? 'Cancelled' : 'Expired'}
                    </p>
                    <p className="mt-0.5">
                      {paymentMessage || 'This temporary hold is no longer active and its reserved capacity has been released.'}
                    </p>
                  </div>
                </div>
              )}

              {/* Hold Summary & Breakdown */}
              <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-4 text-xs">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div>
                    <span className="text-slate-500">Arrival</span>
                    <p className="mt-0.5 font-mono font-semibold text-[#101828]">
                      {new Date(activeHold.start_time).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">Departure</span>
                    <p className="mt-0.5 font-mono font-semibold text-[#101828]">
                      {new Date(activeHold.end_time).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">Vehicle</span>
                    <p className="mt-0.5 font-semibold capitalize text-[#101828]">
                      {activeHold.vehicle_type}
                      {activeHold.vehicle_number ? ` · ${activeHold.vehicle_number}` : ''}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">Spaces</span>
                    <p className="mt-0.5 font-mono font-semibold text-[#101828]">
                      {activeHold.spaces_reserved}
                    </p>
                  </div>
                </div>

                <div className="mt-3 space-y-1.5 border-t border-slate-200 pt-3">
                  {activeHold.membership_discount_inr > 0 && (
                    <div className="flex justify-between text-[#16A34A]">
                      <span className="capitalize">
                        {activeHold.membership_tier_snapshot} Tier Discount (
                        {activeHold.membership_discount_pct}%)
                      </span>
                      <span className="font-mono font-semibold tabular-nums">
                        -₹{activeHold.membership_discount_inr.toFixed(2)}
                      </span>
                    </div>
                  )}
                  {activeHold.points_discount_inr > 0 && (
                    <div className="flex justify-between text-[#008C99]">
                      <span>Points Redeemed ({activeHold.points_redeemed} pts)</span>
                      <span className="font-mono font-semibold tabular-nums">
                        -₹{activeHold.points_discount_inr.toFixed(2)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between text-slate-600">
                    <span>Net Parking Charges (Owner Payout)</span>
                    <span className="font-mono font-semibold text-[#101828] tabular-nums">
                      ₹{activeHold.parking_amount_inr.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>ParkPulse Convenience Fee</span>
                    <span className="font-mono font-semibold text-[#101828] tabular-nums">
                      ₹{activeHold.convenience_fee_inr.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between border-t border-slate-200 pt-2 text-sm font-bold text-[#101828]">
                    <span>Total Payable</span>
                    <span className="font-mono tabular-nums text-[#008C99]">
                      ₹{activeHold.total_amount_inr.toFixed(2)}
                    </span>
                  </div>
                  <p className="pt-1 text-[11px] text-slate-600">
                    Free cancellation until{' '}
                    <span className="font-mono font-semibold text-[#101828]">
                      {new Date(activeHold.free_cancellation_deadline).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </p>
                </div>
              </div>

              {/* Razorpay & Test-Mode Payment Selector */}
              {isHoldStillValid && (
                <div className="space-y-4">
                  {paymentConfig?.razorpay_enabled && (
                    <div className="space-y-3 rounded-xl border border-cyan-200 bg-cyan-50/50 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <ShieldCheck className="h-4 w-4 text-[#008C99]" />
                          <span className="text-xs font-bold text-[#101828]">
                            Razorpay Checkout (Test Mode)
                          </span>
                        </div>
                        <span className="rounded border border-cyan-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-[#008C99]">
                          Server HMAC Verified
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600">
                        Creates a secure Razorpay test order in INR and verifies the checkout signature before confirming your QR pass.
                      </p>
                      <button
                        type="button"
                        disabled={actionLoading}
                        onClick={handleRazorpayCheckout}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#101828] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#1D2939] disabled:opacity-50"
                      >
                        <CreditCard className="h-4 w-4 text-[#00D4E5]" />
                        {actionLoading
                          ? 'Opening Razorpay...'
                          : `Pay ₹${activeHold.total_amount_inr.toFixed(2)} via Razorpay (Test Mode)`}
                      </button>
                    </div>
                  )}

                  {(paymentConfig?.fallback_simulated_enabled ?? true) ? (
                    <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-[#101828]">
                          {paymentConfig?.razorpay_enabled
                            ? 'Local Demonstration Fallback (Simulated Test Mode)'
                            : 'Simulated Payment Method (Test Mode)'}
                        </span>
                        <span className="rounded bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                          No real money charged
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        {[
                          { id: 'test_upi', label: 'Test UPI', icon: Smartphone },
                          { id: 'test_card', label: 'Test Card', icon: CreditCard },
                          { id: 'test_wallet', label: 'Test Wallet', icon: Wallet },
                        ].map(({ id, label, icon: Icon }) => (
                          <button
                            key={id}
                            type="button"
                            onClick={() => setPaymentMethod(id as PaymentMethodType)}
                            className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2.5 text-xs font-semibold transition-colors ${
                              paymentMethod === id
                                ? 'border-[#101828] bg-[#101828] text-white'
                                : 'border-slate-200 bg-[#F5F7FA] text-slate-700 hover:bg-white'
                            }`}
                          >
                            <Icon className="h-3.5 w-3.5" />
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    !paymentConfig?.razorpay_enabled && (
                      <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
                        <span>
                          {paymentConfig?.notice ||
                            'Simulated payments are disabled in production and Razorpay Test Mode keys are not configured.'}
                        </span>
                      </div>
                    )
                  )}
                </div>
              )}

              {paymentMessage && isHoldStillValid && (
                <div className="flex items-start gap-2 rounded-lg border border-slate-200 bg-[#F5F7FA] px-3.5 py-2.5 text-xs text-slate-700">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#008C99]" />
                  <span>{paymentMessage}</span>
                </div>
              )}

              {actionError && (
                <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{actionError}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
                {isHoldStillValid ? (
                  <>
                    <button
                      type="button"
                      disabled={actionLoading}
                      onClick={handleCancelHold}
                      className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-[#F5F7FA] disabled:opacity-50"
                    >
                      Cancel Hold
                    </button>

                    {(paymentConfig?.fallback_simulated_enabled ?? true) && (
                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          disabled={actionLoading}
                          onClick={() => handlePayment('fail')}
                          className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50"
                        >
                          Simulate Failure
                        </button>
                        <button
                          type="button"
                          disabled={actionLoading}
                          onClick={() => handlePayment('success')}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#101828] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D2939] disabled:opacity-50"
                        >
                          <ShieldCheck className="h-3.5 w-3.5 text-[#00D4E5]" />
                          {actionLoading ? 'Processing...' : 'Pay & Confirm (Test Success)'}
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="flex w-full items-center justify-end gap-3">
                    <button
                      type="button"
                      onClick={onClose}
                      className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-[#101828]"
                    >
                      Close
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveHold(null);
                        setPaymentMessage(null);
                        setActionError(null);
                        setStep('configure');
                      }}
                      className="rounded-lg bg-[#101828] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D2939]"
                    >
                      Start Fresh Hold
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {step === 'confirmed' && activeHold && (
            <div className="space-y-5">
              <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-950">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#16A34A]" />
                <div>
                  <h3 className="text-sm font-bold">
                    Reservation Confirmed (
                    {activeHold.payment_gateway === 'razorpay' ? 'Razorpay Test Mode' : 'Test Mode'})
                  </h3>
                  <p className="mt-0.5 text-xs text-emerald-900">
                    Booking <strong className="font-mono">{activeHold.booking_reference}</strong> is confirmed
                    {activeHold.payment_reference ? ` · Receipt ${activeHold.payment_reference}` : ''}
                    {activeHold.razorpay_order_id ? ` · Order ${activeHold.razorpay_order_id}` : ''}. Present this QR pass at the facility gate.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                {activeHold.qr_token && (
                  <QrCodeDisplay
                    value={activeHold.qr_token}
                    bookingReference={activeHold.booking_reference}
                    size={180}
                  />
                )}

                <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-[#F5F7FA] p-4 text-xs">
                  <div className="space-y-2.5">
                    <div>
                      <span className="text-slate-500">Booking Reference</span>
                      <p className="font-mono text-sm font-bold text-[#101828]">
                        {activeHold.booking_reference}
                      </p>
                    </div>
                    <div>
                      <span className="text-slate-500">Reserved Window</span>
                      <p className="font-mono font-semibold text-[#101828]">
                        {new Date(activeHold.start_time).toLocaleString([], {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}{' '}
                        →{' '}
                        {new Date(activeHold.end_time).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </p>
                    </div>
                    <div>
                      <span className="text-slate-500">Spaces &amp; Vehicle</span>
                      <p className="font-semibold capitalize text-[#101828]">
                        {activeHold.spaces_reserved}{' '}
                        {activeHold.spaces_reserved > 1 ? 'spaces' : 'space'} · {activeHold.vehicle_type}
                        {activeHold.vehicle_number ? ` (${activeHold.vehicle_number})` : ''}
                      </p>
                    </div>
                    {(activeHold.space_code || (activeHold.floor_name && activeHold.zone_name)) && (
                      <div>
                        <span className="text-slate-500">Allocated Location</span>
                        <p className="font-semibold text-[#101828]">
                          {activeHold.space_code ? `Bay ${activeHold.space_code}` : ''}
                          {activeHold.space_code && activeHold.floor_name ? ' · ' : ''}
                          {activeHold.floor_name && activeHold.zone_name
                            ? `${activeHold.floor_name} · ${activeHold.zone_name}`
                            : ''}
                          {activeHold.allocation_mode === 'auto_zone'
                            ? ' (Smart Auto-Assigned)'
                            : activeHold.allocation_mode === 'selected_zone'
                              ? ' (Selected)'
                              : activeHold.allocation_mode === 'numbered_space'
                                ? ' (Selected Bay)'
                                : ''}
                        </p>
                      </div>
                    )}
                    <div>
                      <span className="text-slate-500">Free Cancellation Until</span>
                      <p className="font-mono font-semibold text-[#008C99]">
                        {new Date(activeHold.free_cancellation_deadline).toLocaleString([], {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 space-y-1 border-t border-slate-200 pt-3">
                    {activeHold.membership_discount_inr > 0 && (
                      <div className="flex justify-between text-[#16A34A]">
                        <span className="capitalize">{activeHold.membership_tier_snapshot} Savings</span>
                        <span className="font-mono font-semibold tabular-nums">
                          -₹{activeHold.membership_discount_inr.toFixed(2)}
                        </span>
                      </div>
                    )}
                    {activeHold.points_discount_inr > 0 && (
                      <div className="flex justify-between text-[#008C99]">
                        <span>Points Credit ({activeHold.points_redeemed} pts)</span>
                        <span className="font-mono font-semibold tabular-nums">
                          -₹{activeHold.points_discount_inr.toFixed(2)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between text-slate-600">
                      <span>Parking Amount</span>
                      <span className="font-mono font-semibold tabular-nums">
                        ₹{activeHold.parking_amount_inr.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>Convenience Fee</span>
                      <span className="font-mono font-semibold tabular-nums">
                        ₹{activeHold.convenience_fee_inr.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between pt-1 text-sm font-bold text-[#101828]">
                      <span>Paid (Test Mode)</span>
                      <span className="font-mono text-[#008C99] tabular-nums">
                        ₹{activeHold.total_amount_inr.toFixed(2)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-[#101828] hover:bg-[#F5F7FA]"
                >
                  Done
                </button>
                <button
                  type="button"
                  onClick={onViewMyBookings}
                  className="rounded-lg bg-[#101828] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D2939]"
                >
                  Open My Bookings
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
