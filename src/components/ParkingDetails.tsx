import { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Bike,
  BookmarkCheck,
  CalendarClock,
  Car,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  DoorOpen,
  ExternalLink,
  Footprints,
  Grid3X3,
  Info,
  Layers,
  MapPin,
  Navigation,
} from 'lucide-react';
import { fetchLotDetail, fetchLotSpaces, fetchLotZones, fetchPrediction } from '../api/client';
import type {
  AuthUser,
  DiscoverLotItem,
  LotDetailResponse,
  LotSpacesMapResponse,
  LotZonesExplorerResponse,
  ParkingLot,
  ParkingSpaceSlot,
  ParkingZoneDetail,
  PredictResponse,
  PreferenceType,
  VehicleType,
} from '../types/parking';
import { BookingCheckoutModal } from './BookingCheckoutModal';
import { ParkingMap, formatDistanceLabel, type UserCoordinates } from './ParkingMap';
import { ParkingSlotGrid } from './ParkingSlotGrid';

export type SelectedLotContext = (ParkingLot | DiscoverLotItem) & {
  distance_m?: number;
  estimated_walking_minutes?: number;
  estimated_total_cost?: number;
  closes_before_departure?: boolean;
  confidence?: number | null;
  lower_bound_free_slots?: number | null;
  upper_bound_free_slots?: number | null;
  high_uncertainty?: boolean;
  uncertainty_warning?: string | null;
  bookable_capacity?: number;
};

interface ParkingDetailsProps {
  lot: SelectedLotContext;
  destinationCoords: UserCoordinates | null;
  authUser: AuthUser | null;
  initialDurationMinutes?: number;
  initialArrivalTime?: string | null;
  initialVehicleType?: VehicleType;
  backLabel: string;
  onBack: () => void;
  onBrowseDirectory: () => void;
  onOpenPredictionDashboard?: (lotId: number, arrivalTime?: string) => void;
  onRequireAuth: () => void;
  onViewMyBookings: () => void;
  onUserLoyaltyRefresh?: () => void;
}

const DURATION_CHOICES = [60, 120, 180, 240, 480];

function toArrivalInput(iso?: string | null): string {
  if (iso) return iso.slice(0, 16);
  const dt = new Date(Date.now() + 30 * 60 * 1000);
  dt.setMinutes(Math.ceil(dt.getMinutes() / 15) * 15, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

export function ParkingDetails({
  lot,
  destinationCoords,
  authUser,
  initialDurationMinutes = 120,
  initialArrivalTime,
  initialVehicleType = 'car',
  backLabel,
  onBack,
  onBrowseDirectory,
  onOpenPredictionDashboard,
  onRequireAuth,
  onViewMyBookings,
  onUserLoyaltyRefresh,
}: ParkingDetailsProps) {
  const [durationMinutes, setDurationMinutes] = useState<number>(initialDurationMinutes);
  const [arrivalInput, setArrivalInput] = useState<string>(() => toArrivalInput(initialArrivalTime));
  const [vehicleType, setVehicleType] = useState<VehicleType>(() => {
    if (lot.supported_vehicles === 'bike') return 'bike';
    if (lot.supported_vehicles === 'car') return 'car';
    return initialVehicleType === 'bike' ? 'bike' : 'car';
  });
  const [spacesRefreshNonce, setSpacesRefreshNonce] = useState<number>(0);
  const [detailData, setDetailData] = useState<LotDetailResponse | null>(null);
  const [loadingHistory, setLoadingHistory] = useState<boolean>(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [prediction, setPrediction] = useState<PredictResponse | null>(null);
  const [loadingPrediction, setLoadingPrediction] = useState<boolean>(true);
  const [predictionError, setPredictionError] = useState<string | null>(null);
  const [zonesData, setZonesData] = useState<LotZonesExplorerResponse | null>(null);
  const [zonesLoading, setZonesLoading] = useState<boolean>(false);
  const [zonePreference, setZonePreference] = useState<PreferenceType>('best_match');
  const [selectedEntrance, setSelectedEntrance] = useState<string>('');
  const [expandedFloors, setExpandedFloors] = useState<Record<number, boolean>>({});
  const [spacesData, setSpacesData] = useState<LotSpacesMapResponse | null>(null);
  const [spacesLoading, setSpacesLoading] = useState<boolean>(false);
  const [selectedSlot, setSelectedSlot] = useState<ParkingSpaceSlot | null>(null);
  const [bookingModalOpen, setBookingModalOpen] = useState<boolean>(false);
  const [preselectedFloorId, setPreselectedFloorId] = useState<number | null>(null);
  const [preselectedZoneId, setPreselectedZoneId] = useState<number | null>(null);
  const [preselectedSpaceId, setPreselectedSpaceId] = useState<number | null>(null);
  const [preselectedSpaceCode, setPreselectedSpaceCode] = useState<string | null>(null);

  useEffect(() => {
    setDurationMinutes(initialDurationMinutes);
  }, [initialDurationMinutes, lot.id]);

  useEffect(() => {
    if (lot.supported_vehicles === 'bike') setVehicleType('bike');
    else if (lot.supported_vehicles === 'car') setVehicleType('car');
    else setVehicleType(initialVehicleType === 'bike' ? 'bike' : 'car');
    setSelectedSlot(null);
  }, [initialVehicleType, lot.id, lot.supported_vehicles]);

  useEffect(() => {
    if (initialArrivalTime) {
      setArrivalInput(toArrivalInput(initialArrivalTime));
    }
  }, [initialArrivalTime, lot.id]);

  useEffect(() => {
    let active = true;
    setLoadingHistory(true);
    setHistoryError(null);
    fetchLotDetail(lot.id)
      .then((res) => {
        if (active) setDetailData(res);
      })
      .catch((err) => {
        if (active) {
          setHistoryError(err instanceof Error ? err.message : 'Unable to load 24h baseline history.');
        }
      })
      .finally(() => {
        if (active) setLoadingHistory(false);
      });
    return () => {
      active = false;
    };
  }, [lot.id]);

  useEffect(() => {
    let active = true;
    setLoadingPrediction(true);
    setPredictionError(null);
    const isoArg = arrivalInput.length === 16 ? `${arrivalInput}:00` : arrivalInput;
    fetchPrediction(lot.id, isoArg)
      .then((res) => {
        if (active) setPrediction(res);
      })
      .catch((err) => {
        if (active) {
          setPredictionError(err instanceof Error ? err.message : 'Unable to compute availability prediction.');
        }
      })
      .finally(() => {
        if (active) setLoadingPrediction(false);
      });
    return () => {
      active = false;
    };
  }, [lot.id, arrivalInput]);

  useEffect(() => {
    let active = true;
    setZonesLoading(true);
    const parsedStart = new Date(`${arrivalInput.slice(0, 16)}:00`);
    const nowMs = Date.now();
    const withinBookingHorizon =
      !Number.isNaN(parsedStart.getTime()) &&
      parsedStart.getTime() >= nowMs - 14 * 60 * 1000 &&
      parsedStart.getTime() <= nowMs + 29 * 24 * 3600 * 1000;

    let startParam: string | undefined;
    let endParam: string | undefined;
    if (withinBookingHorizon) {
      const endDt = new Date(parsedStart.getTime() + durationMinutes * 60 * 1000);
      const pad = (n: number) => String(n).padStart(2, '0');
      const fmt = (d: Date) =>
        `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`;
      startParam = fmt(parsedStart);
      endParam = fmt(endDt);
    }

    fetchLotZones(lot.id, {
      start_time: startParam,
      end_time: endParam,
      vehicle_type: vehicleType,
      spaces: 1,
      preference: zonePreference,
      entrance: selectedEntrance || null,
    })
      .then((res) => {
        if (!active) return;
        setZonesData(res);
        setExpandedFloors((prev) => {
          const next = { ...prev };
          for (const fl of res.floors) {
            if (next[fl.id] === undefined) next[fl.id] = true;
          }
          return next;
        });
      })
      .catch(() => {
        if (active) setZonesData(null);
      })
      .finally(() => {
        if (active) setZonesLoading(false);
      });

    return () => {
      active = false;
    };
  }, [lot.id, arrivalInput, durationMinutes, vehicleType, zonePreference, selectedEntrance, spacesRefreshNonce]);

  useEffect(() => {
    let active = true;
    setSpacesLoading(true);
    const parsedStart = new Date(`${arrivalInput.slice(0, 16)}:00`);
    const nowMs = Date.now();
    const withinBookingHorizon =
      !Number.isNaN(parsedStart.getTime()) &&
      parsedStart.getTime() >= nowMs - 14 * 60 * 1000 &&
      parsedStart.getTime() <= nowMs + 29 * 24 * 3600 * 1000;

    let startParam: string | undefined;
    let endParam: string | undefined;
    if (withinBookingHorizon) {
      const endDt = new Date(parsedStart.getTime() + durationMinutes * 60 * 1000);
      const pad = (n: number) => String(n).padStart(2, '0');
      const fmt = (d: Date) =>
        `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`;
      startParam = fmt(parsedStart);
      endParam = fmt(endDt);
    }

    fetchLotSpaces(lot.id, {
      start_time: startParam,
      end_time: endParam,
      vehicle_type: vehicleType,
    })
      .then((res) => {
        if (!active) return;
        setSpacesData(res);
        if (selectedSlot) {
          const match = res.spaces.find((sp) => sp.id === selectedSlot.id);
          if (!match || match.slot_state !== 'available') {
            setSelectedSlot(null);
          } else {
            setSelectedSlot(match);
          }
        }
      })
      .catch(() => {
        if (active) setSpacesData(null);
      })
      .finally(() => {
        if (active) setSpacesLoading(false);
      });

    return () => {
      active = false;
    };
  }, [lot.id, arrivalInput, durationMinutes, vehicleType, spacesRefreshNonce]);

  function openZoneBooking(zone?: ParkingZoneDetail) {
    if (zone) {
      setPreselectedFloorId(zone.floor_id);
      setPreselectedZoneId(zone.id);
      setPreselectedSpaceId(null);
      setPreselectedSpaceCode(null);
    } else if (selectedSlot && selectedSlot.slot_state === 'available') {
      setPreselectedFloorId(selectedSlot.floor_id);
      setPreselectedZoneId(selectedSlot.zone_id);
      setPreselectedSpaceId(selectedSlot.id);
      setPreselectedSpaceCode(selectedSlot.space_code);
    } else {
      setPreselectedFloorId(null);
      setPreselectedZoneId(null);
      setPreselectedSpaceId(null);
      setPreselectedSpaceCode(null);
    }
    setBookingModalOpen(true);
  }

  const estimatedCost = Number((lot.price_per_hour * (durationMinutes / 60)).toFixed(2));
  const activeFreeSlots = prediction ? prediction.predicted_free_slots : lot.latest_free_slots;
  const activeSource = prediction ? prediction.availability_source : lot.availability_source;
  const activeDataLabel = prediction ? prediction.data_label : lot.data_label;
  const activeUpdated = prediction ? prediction.last_updated : lot.latest_timestamp;
  const occRate = prediction ? prediction.predicted_occupancy_rate : lot.latest_occupancy_rate;
  const statusInfo =
    occRate === null
      ? { label: 'Unknown availability', textClass: 'text-slate-600', dotClass: 'bg-slate-400' }
      : occRate < 0.6
        ? { label: 'High availability', textClass: 'text-[#16A34A]', dotClass: 'bg-[#22C55E]' }
        : occRate < 0.85
          ? { label: 'Moderate availability', textClass: 'text-[#D97706]', dotClass: 'bg-[#F59E0B]' }
          : { label: 'Low availability', textClass: 'text-[#DC2626]', dotClass: 'bg-[#EF4444]' };

  const osmDirectionsUrl = destinationCoords
    ? `https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${destinationCoords.lat}%2C${destinationCoords.lng}%3B${lot.latitude}%2C${lot.longitude}`
    : `https://www.openstreetmap.org/?mlat=${lot.latitude}&mlon=${lot.longitude}#map=16/${lot.latitude}/${lot.longitude}`;

  const mapLot: ParkingLot = {
    id: lot.id,
    name: lot.name,
    address: lot.address,
    area: lot.area,
    lot_type: lot.lot_type,
    latitude: lot.latitude,
    longitude: lot.longitude,
    capacity: lot.capacity,
    price_per_hour: lot.price_per_hour,
    supported_vehicles: lot.supported_vehicles,
    opening_time: lot.opening_time,
    closing_time: lot.closing_time,
    is_24_hours: lot.is_24_hours,
    latest_occupied_slots: prediction?.predicted_occupied_slots ?? lot.latest_occupied_slots,
    latest_free_slots: activeFreeSlots,
    latest_occupancy_rate: occRate,
    availability_source: activeSource,
    data_label: activeDataLabel,
    latest_timestamp: activeUpdated,
  };

  return (
    <section className="mx-auto max-w-[1200px] px-6 py-10 sm:py-12">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#008C99] hover:text-[#101828]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          {backLabel}
        </button>

        <button
          type="button"
          onClick={onBrowseDirectory}
          className="text-xs font-medium text-slate-500 hover:text-[#101828]"
        >
          View All Greater Noida Lots
        </button>
      </div>

      {/* Header Card */}
      <div className="mt-4 rounded-xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div className="max-w-2xl">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="rounded bg-[#F5F7FA] px-2 py-0.5 font-semibold capitalize text-[#101828]">
                {lot.lot_type}
              </span>
              <span>{lot.area}</span>
              {lot.distance_m !== undefined && (
                <span className="inline-flex items-center gap-1 font-mono font-semibold text-[#008C99] tabular-nums">
                  · <Footprints className="h-3.5 w-3.5" />
                  {formatDistanceLabel(lot.distance_m)} (~{lot.estimated_walking_minutes ?? 1} min walk)
                </span>
              )}
            </div>

            <div className="mt-2.5 flex items-center gap-2.5">
              <span
                className={`h-3 w-3 shrink-0 rounded-full ${statusInfo.dotClass}`}
                role="img"
                aria-label={statusInfo.label}
              />
              <h1 className="text-2xl font-bold tracking-tight text-[#101828] sm:text-3xl">
                {lot.name}
              </h1>
            </div>
            <p className="mt-2 flex items-start gap-1.5 text-sm text-slate-600">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
              <span>{lot.address}</span>
            </p>

            {lot.closes_before_departure && (
              <div className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900">
                <AlertCircle className="h-4 w-4 text-[#F59E0B]" />
                <span>Facility closes at {lot.closing_time}, before your planned stay ends.</span>
              </div>
            )}
          </div>

          {/* Primary Actions */}
          <div className="flex flex-col gap-2.5 sm:min-w-[230px]">
            <button
              type="button"
              onClick={() => openZoneBooking()}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#00D4E5] px-4 py-2.5 text-xs font-bold text-[#101828] transition-colors hover:bg-[#00B8C8]"
            >
              <BookmarkCheck className="h-4 w-4" />
              Reserve Parking
            </button>

            <a
              href={osmDirectionsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#101828] px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#1D2939]"
            >
              <Navigation className="h-3.5 w-3.5 text-[#00D4E5]" />
              Open Route in OpenStreetMap
              <ExternalLink className="h-3 w-3 opacity-75" />
            </a>
            {onOpenPredictionDashboard && (
              <button
                type="button"
                onClick={() => onOpenPredictionDashboard(lot.id, arrivalInput)}
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-[#101828] transition-colors hover:border-[#00D4E5]"
              >
                <BarChart3 className="h-3.5 w-3.5 text-[#008C99]" />
                Open AI Prediction Dashboard
              </button>
            )}
            <p className="text-[11px] leading-snug text-slate-500">
              {prediction?.data_source_explanation ||
                'Evaluated on simulated historical parking data. Predictions may differ from actual availability.'}
            </p>
          </div>
        </div>

        {/* Target Arrival Time & Vehicle Type Selector */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-5">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <label htmlFor="details-arrival-time" className="text-xs font-semibold text-slate-600">
                Booking Arrival Time
              </label>
              <div className="relative flex items-center">
                <CalendarClock className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  id="details-arrival-time"
                  type="datetime-local"
                  value={arrivalInput}
                  onChange={(e) => {
                    if (e.target.value) setArrivalInput(e.target.value);
                  }}
                  className="rounded-lg border border-slate-200 bg-[#F5F7FA] py-1.5 pl-8 pr-3 font-mono text-xs font-medium text-[#101828] focus:border-[#00B8C8] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-600">Vehicle Type</span>
              <div className="inline-flex rounded-lg border border-slate-200 bg-[#F5F7FA] p-0.5">
                {(['car', 'bike'] as const).map((vt) => {
                  const supported = lot.supported_vehicles === 'both' || lot.supported_vehicles === vt;
                  const active = vehicleType === vt;
                  return (
                    <button
                      key={vt}
                      type="button"
                      disabled={!supported}
                      onClick={() => setVehicleType(vt)}
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold capitalize transition-colors ${
                        active
                          ? 'bg-[#101828] text-white'
                          : 'text-slate-600 hover:text-[#101828]'
                      } disabled:cursor-not-allowed disabled:opacity-40`}
                    >
                      {vt === 'car' ? <Car className="h-3 w-3" /> : <Bike className="h-3 w-3" />}
                      {vt}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="text-xs text-slate-500">
            Data distinction:{' '}
            <strong className="font-semibold text-[#101828]">{activeSource}</strong> · {activeDataLabel}
          </div>
        </div>

        {prediction?.high_uncertainty && (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
            <span>
              {prediction.uncertainty_warning ||
                'High forecast uncertainty for this arrival horizon; treat free slot estimates cautiously.'}
            </span>
          </div>
        )}

        {predictionError && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-800">
            {predictionError}
          </div>
        )}

        {/* Key Metrics Grid */}
        <div className="mt-6 grid grid-cols-1 gap-4 border-t border-slate-100 pt-6 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-slate-200 bg-[#F5F7FA] p-4">
            <span className="text-xs text-slate-500">
              {activeSource === 'Live' ? 'Live Free Spaces' : 'Predicted Free Spaces'}
            </span>
            <div className={`mt-1 font-mono text-2xl font-bold tabular-nums ${statusInfo.textClass}`}>
              {loadingPrediction
                ? 'Loading...'
                : activeFreeSlots !== null
                  ? `${activeFreeSlots} / ${lot.capacity}`
                  : 'Unknown'}
            </div>
            <p className="mt-1 text-xs font-medium text-slate-700">
              {statusInfo.label} · <span className="font-semibold">{activeSource}</span> ({activeDataLabel})
            </p>
            {prediction && prediction.lower_bound_free_slots !== null && prediction.upper_bound_free_slots !== null && (
              <p className="mt-0.5 font-mono text-[11px] text-slate-600 tabular-nums">
                Range: {prediction.lower_bound_free_slots}–{prediction.upper_bound_free_slots} slots ·{' '}
                {Math.round(prediction.confidence * 100)}% conf
              </p>
            )}
            {activeUpdated && (
              <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                Updated: {new Date(activeUpdated).toLocaleString()}
              </p>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 bg-[#F5F7FA] p-4">
            <span className="text-xs text-slate-500">Capacity &amp; Bookable Pool</span>
            <div className="mt-1 font-mono text-2xl font-bold text-[#101828] tabular-nums">
              {lot.capacity} slots
            </div>
            {detailData?.lot.bookable_capacity !== undefined && (
              <p className="mt-0.5 font-mono text-xs font-semibold text-[#008C99] tabular-nums">
                {detailData.lot.bookable_capacity} owner bookable spaces
              </p>
            )}
            <div className="mt-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
              {lot.supported_vehicles === 'bike' ? (
                <Bike className="h-3.5 w-3.5 text-[#008C99]" />
              ) : (
                <Car className="h-3.5 w-3.5 text-[#008C99]" />
              )}
              <span>
                {lot.supported_vehicles === 'both'
                  ? 'Car & Bike compatible'
                  : lot.supported_vehicles === 'car'
                    ? 'Car only'
                    : 'Bike (Two-wheeler) only'}
              </span>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-[#F5F7FA] p-4">
            <span className="text-xs text-slate-500">Operating Hours</span>
            <div className="mt-1 font-mono text-2xl font-bold text-[#101828] tabular-nums">
              {lot.is_24_hours ? '24 Hours' : `${lot.opening_time} – ${lot.closing_time}`}
            </div>
            <p className="mt-1 flex items-center gap-1 text-xs text-slate-600">
              <Clock className="h-3.5 w-3.5 text-slate-400" />
              {lot.is_24_hours ? 'Open round-the-clock' : 'Closes nightly outside listed hours'}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-[#F5F7FA] p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-slate-500">Estimated Total Cost</span>
              <select
                aria-label="Parking duration for cost estimate"
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(Number(e.target.value))}
                className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-[#101828]"
              >
                {!DURATION_CHOICES.includes(durationMinutes) && (
                  <option value={durationMinutes}>{durationMinutes} min</option>
                )}
                {DURATION_CHOICES.map((d) => (
                  <option key={d} value={d}>
                    {d / 60} hr{d > 60 ? 's' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="mt-1 font-mono text-2xl font-bold text-[#101828] tabular-nums">
              Rs {estimatedCost.toFixed(0)}
            </div>
            <p className="mt-1 font-mono text-xs text-slate-600 tabular-nums">
              Rs {lot.price_per_hour}/hr × {(durationMinutes / 60).toFixed(1)} hr
            </p>
          </div>
        </div>
      </div>

      {/* Multi-Level Floor & Zone Explorer (shown when facility defines floors/zones) */}
      {(zonesLoading || zonesData?.has_floors_zones) && (
        <div className="mt-6 rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-[#008C99]">
                <Layers className="h-4 w-4" />
                <span>Multi-Level Floor &amp; Zone Availability</span>
              </div>
              <h2 className="mt-1 text-lg font-bold text-[#101828]">
                Browse Floors &amp; Parking Zones
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Confirmed bookable spaces reflect active reservations; AI zone forecasts stay Unknown until sufficient zone telemetry exists.
              </p>
            </div>

            {zonesData && (
              <div className="flex flex-wrap items-center gap-2.5">
                {zonesData.entrances.length > 0 && (
                  <select
                    aria-label="Filter by entrance gate"
                    value={selectedEntrance}
                    onChange={(e) => setSelectedEntrance(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-1.5 text-xs font-medium text-[#101828]"
                  >
                    <option value="">All Entrances</option>
                    {zonesData.entrances.map((ent) => (
                      <option key={ent.name} value={ent.name}>
                        Near {ent.name}
                      </option>
                    ))}
                  </select>
                )}
                <select
                  aria-label="Zone recommendation preference"
                  value={zonePreference}
                  onChange={(e) => setZonePreference(e.target.value as PreferenceType)}
                  className="rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-1.5 text-xs font-medium text-[#101828]"
                >
                  <option value="best_match">Smart Match</option>
                  <option value="nearest">Nearest Entrance</option>
                  <option value="cheapest">Lowest Rate</option>
                  <option value="best_availability">Most Available Spaces</option>
                </select>
              </div>
            )}
          </div>

          {zonesLoading && !zonesData ? (
            <div className="mt-4 space-y-3">
              {[1, 2].map((i) => (
                <div key={i} className="h-24 animate-pulse rounded-lg bg-slate-100" />
              ))}
            </div>
          ) : zonesData ? (
            <div className="mt-4 space-y-4">
              {/* Recommended Zone & AI Insights Banner */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                {zonesData.recommended_zone_id && (
                  <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-cyan-200 bg-cyan-50/70 px-4 py-3.5 lg:col-span-7">
                    <div>
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[#008C99]">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Recommended Zone</span>
                      </div>
                      <p className="mt-1 text-sm font-bold text-[#101828]">
                        {zonesData.recommended_floor_name} · {zonesData.recommended_zone_name}
                      </p>
                      {zonesData.recommendation_reasons.length > 0 && (
                        <p className="mt-0.5 text-xs text-slate-600">
                          {zonesData.recommendation_reasons.join(' · ')}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPreselectedFloorId(zonesData.recommended_floor_id ?? null);
                        setPreselectedZoneId(zonesData.recommended_zone_id ?? null);
                        setPreselectedSpaceId(null);
                        setPreselectedSpaceCode(null);
                        setBookingModalOpen(true);
                      }}
                      className="rounded-lg bg-[#101828] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1D2939]"
                    >
                      Reserve Recommended Zone
                    </button>
                  </div>
                )}

                <div
                  className={`rounded-xl border border-slate-200 bg-[#F5F7FA] px-4 py-3.5 text-xs ${
                    zonesData.recommended_zone_id ? 'lg:col-span-5' : 'lg:col-span-12'
                  }`}
                >
                  <p className="font-semibold text-[#101828]">
                    Zone Demand Insights ({zonesData.ai_insights.facility_forecast_source})
                  </p>
                  <p className="mt-1 leading-relaxed text-slate-600">
                    {zonesData.ai_insights.summary_message}
                  </p>
                  {(zonesData.ai_insights.crowded_floors.length > 0 ||
                    zonesData.ai_insights.less_crowded_alternatives.length > 0) && (
                    <p className="mt-1.5 text-[11px] text-slate-500">
                      {zonesData.ai_insights.crowded_floors.length > 0
                        ? `Busy floors: ${zonesData.ai_insights.crowded_floors.join(', ')}`
                        : ''}
                      {zonesData.ai_insights.crowded_floors.length > 0 &&
                      zonesData.ai_insights.less_crowded_alternatives.length > 0
                        ? ' · '
                        : ''}
                      {zonesData.ai_insights.less_crowded_alternatives.length > 0
                        ? `Calmer options: ${zonesData.ai_insights.less_crowded_alternatives.join(', ')}`
                        : ''}
                    </p>
                  )}
                </div>
              </div>

              {/* Floor & Zone Breakdown */}
              <div className="space-y-3">
                {zonesData.floors.map((floor) => {
                  const expanded = expandedFloors[floor.id] ?? true;
                  return (
                    <div key={floor.id} className="rounded-xl border border-slate-200 bg-white">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedFloors((prev) => ({ ...prev, [floor.id]: !expanded }))
                        }
                        className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-left hover:bg-[#F5F7FA]/70"
                      >
                        <div className="flex items-center gap-2.5">
                          {expanded ? (
                            <ChevronDown className="h-4 w-4 text-slate-500" />
                          ) : (
                            <ChevronRight className="h-4 w-4 text-slate-500" />
                          )}
                          <div>
                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                              <span className="text-sm font-bold text-[#101828]">{floor.name}</span>
                              {floor.floor_code && <span>· {floor.floor_code}</span>}
                              {floor.entrance_gate && (
                                <span className="inline-flex items-center gap-1">
                                  · <DoorOpen className="h-3 w-3" /> {floor.entrance_gate}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-4 font-mono text-xs tabular-nums">
                          <span className="font-semibold text-[#008C99]">
                            {floor.available_bookable_spaces} / {floor.bookable_capacity} bookable
                          </span>
                          <span className="text-slate-500">
                            {floor.predicted_occupancy_rate !== null
                              ? `${Math.round(floor.predicted_occupancy_rate * 100)}% est. occ`
                              : 'AI Forecast: Unknown'}
                          </span>
                        </div>
                      </button>

                      {expanded && floor.zones.length > 0 && (
                        <div className="divide-y divide-slate-100 border-t border-slate-100">
                          {floor.zones.map((zone) => (
                            <div
                              key={zone.id}
                              className="flex flex-wrap items-center justify-between gap-4 px-4 py-3 text-xs"
                            >
                              <div className="min-w-[220px] flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-bold text-[#101828]">{zone.name}</span>
                                  {zone.zone_code && (
                                    <span className="font-mono text-[11px] text-slate-500">
                                      {zone.zone_code}
                                    </span>
                                  )}
                                  {zone.is_recommended && (
                                    <span className="font-semibold text-[#008C99]">
                                      · Recommended
                                    </span>
                                  )}
                                </div>
                                <p className="mt-0.5 text-slate-500">
                                  <span className="capitalize">
                                    {zone.supported_vehicles === 'both'
                                      ? 'Car & Bike'
                                      : `${zone.supported_vehicles} only`}
                                  </span>
                                  {' · '}
                                  {zone.effective_is_24_hours
                                    ? '24h'
                                    : `${zone.effective_opening_time}–${zone.effective_closing_time}`}
                                  {zone.entrance_name ? ` · ${zone.entrance_name}` : ''}
                                  {zone.walking_distance_m !== null
                                    ? ` (${zone.walking_distance_m}m walk)`
                                    : ''}
                                </p>
                                {!zone.is_eligible_for_request && zone.ineligible_reason && (
                                  <p className="mt-0.5 font-medium text-[#D97706]">
                                    {zone.ineligible_reason}
                                  </p>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-5 font-mono tabular-nums">
                                <div className="text-right">
                                  <span className="block text-[11px] text-slate-400">Confirmed</span>
                                  <span
                                    className={`font-bold ${
                                      zone.available_bookable_spaces > 0 && zone.is_eligible_for_request
                                        ? 'text-[#16A34A]'
                                        : 'text-slate-500'
                                    }`}
                                  >
                                    {zone.available_bookable_spaces} / {zone.bookable_capacity}
                                  </span>
                                </div>
                                <div className="text-right">
                                  <span className="block text-[11px] text-slate-400">AI Forecast</span>
                                  <span className="font-semibold text-[#101828]">
                                    {zone.forecast.predicted_occupancy_rate !== null
                                      ? `${Math.round(zone.forecast.predicted_occupancy_rate * 100)}% occ`
                                      : 'Unknown'}
                                  </span>
                                </div>
                                <div className="text-right">
                                  <span className="block text-[11px] text-slate-400">Rate</span>
                                  <span className="font-bold text-[#101828]">
                                    ₹{zone.effective_price_per_hour}/hr
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  disabled={!zone.is_eligible_for_request}
                                  onClick={() => openZoneBooking(zone)}
                                  className="rounded-lg bg-[#101828] px-3 py-1.5 font-sans text-xs font-semibold text-white hover:bg-[#1D2939] disabled:cursor-not-allowed disabled:opacity-40"
                                >
                                  Reserve Zone
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* BookMyShow-Style Visual Parking Slot Selection (only if owner configured numbered bays) */}
      {(spacesLoading || spacesData?.has_numbered_spaces) && spacesData && spacesData.has_numbered_spaces && (
        <div className="mt-6 rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-[#008C99]">
                <Grid3X3 className="h-4 w-4" />
                <span>Interactive Bay Selection</span>
              </div>
              <h2 className="mt-1 text-lg font-bold text-[#101828]">
                Choose Your Numbered Parking Space
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Live bay states reflect real holds and confirmed bookings for your arrival time and duration.
              </p>
            </div>

            {selectedSlot && (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-cyan-200 bg-cyan-50/70 px-4 py-2.5 text-xs">
                <div>
                  <span className="font-bold text-[#101828]">
                    Space {selectedSlot.space_code}
                  </span>
                  <span className="ml-2 font-mono font-semibold text-[#008C99] tabular-nums">
                    ₹{selectedSlot.effective_price_per_hour}/hr
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => openZoneBooking()}
                  className="rounded-lg bg-[#101828] px-3.5 py-1.5 font-semibold text-white hover:bg-[#1D2939]"
                >
                  Reserve Space {selectedSlot.space_code}
                </button>
              </div>
            )}
          </div>

          <div className="mt-4">
            <ParkingSlotGrid
              data={spacesData}
              selectedSpaceId={selectedSlot?.id ?? null}
              onSelectSpace={setSelectedSlot}
              durationMinutes={durationMinutes}
            />
          </div>
        </div>
      )}

      {/* Location Map & 24h Baseline Table */}
      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <ParkingMap
            lots={[mapLot]}
            userCoords={destinationCoords}
            focusedLotId={lot.id}
            onSelectLot={() => {}}
            onInspectLot={() => {}}
            onRequestLiveGps={() => {}}
            inspectLabel="Selected Facility"
            heightClass="h-[360px] w-full bg-slate-100"
          />
          <p className="mt-2 font-mono text-xs text-slate-500 tabular-nums">
            Coordinates: {lot.latitude.toFixed(5)}, {lot.longitude.toFixed(5)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-[#101828]">Recent 24h Occupancy Log</h2>
              <p className="text-xs text-slate-500">
                {detailData
                  ? `${detailData.availability_source} · ${detailData.data_label}`
                  : 'Baseline · Simulated data'}
              </p>
            </div>
            <Info className="h-4 w-4 shrink-0 text-[#008C99]" />
          </div>

          {historyError && (
            <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
              {historyError}
            </div>
          )}

          {loadingHistory ? (
            <div className="mt-4 space-y-2">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div key={idx} className="h-7 animate-pulse rounded bg-slate-100" />
              ))}
            </div>
          ) : detailData && detailData.recent_24h.length > 0 ? (
            <div className="mt-4 max-h-[310px] overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-white">
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 font-semibold">Time</th>
                    <th className="py-2 text-right font-semibold">Free</th>
                    <th className="py-2 text-right font-semibold">Occupied</th>
                    <th className="py-2 text-right font-semibold">Source</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {detailData.recent_24h
                    .slice(-16)
                    .reverse()
                    .map((pt) => (
                      <tr key={pt.timestamp}>
                        <td className="py-1.5 text-slate-700">
                          {new Date(pt.timestamp).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </td>
                        <td className="py-1.5 text-right font-semibold text-[#16A34A]">
                          {pt.free_slots}
                        </td>
                        <td className="py-1.5 text-right text-[#101828]">
                          {pt.occupied_slots} ({(pt.occupancy_rate * 100).toFixed(0)}%)
                        </td>
                        <td className="py-1.5 text-right capitalize text-slate-500">
                          {pt.source_type}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mt-4 text-xs text-slate-500">No historical baseline records available.</p>
          )}
        </div>
      </div>

      {bookingModalOpen && (
        <BookingCheckoutModal
          lot={{
            ...lot,
            bookable_capacity: detailData?.lot.bookable_capacity ?? lot.bookable_capacity,
          }}
          authUser={authUser}
          initialArrivalTime={arrivalInput}
          initialDurationMinutes={durationMinutes}
          initialVehicleType={vehicleType}
          initialFloorId={preselectedFloorId}
          initialZoneId={preselectedZoneId}
          initialSpaceId={preselectedSpaceId}
          initialSpaceCode={preselectedSpaceCode}
          initialPreference={zonePreference}
          onClose={() => {
            setBookingModalOpen(false);
            setSpacesRefreshNonce((n) => n + 1);
          }}
          onRequireAuth={() => {
            setBookingModalOpen(false);
            onRequireAuth();
          }}
          onBookingConfirmed={() => {
            setSpacesRefreshNonce((n) => n + 1);
          }}
          onViewMyBookings={() => {
            setBookingModalOpen(false);
            setSpacesRefreshNonce((n) => n + 1);
            onViewMyBookings();
          }}
          onUserLoyaltyRefresh={onUserLoyaltyRefresh}
        />
      )}
    </section>
  );
}
