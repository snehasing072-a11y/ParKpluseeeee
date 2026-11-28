import { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Bike,
  Car,
  ChevronDown,
  ChevronUp,
  Clock,
  Footprints,
  Info,
  MapPin,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type {
  DiscoverLotItem,
  DiscoverParams,
  DiscoverResponse,
  PreferenceType,
} from '../types/parking';
import { ParkingMap, formatDistanceLabel, type UserCoordinates } from './ParkingMap';

interface SearchResultsProps {
  data: DiscoverResponse | null;
  params: DiscoverParams;
  loading: boolean;
  error: string | null;
  onParamsChange: (next: DiscoverParams) => void;
  onSelectLotDetails: (lot: DiscoverLotItem) => void;
  onBackToSearch: () => void;
  onRetry: () => void;
}

const DISTANCE_OPTIONS = [300, 500, 800, 1200, 2000, 5000];

const PREFERENCE_OPTIONS: { value: PreferenceType; label: string }[] = [
  { value: 'best_match', label: 'Best Match' },
  { value: 'cheapest', label: 'Cheapest' },
  { value: 'nearest', label: 'Nearest' },
  { value: 'best_availability', label: 'Best Availability' },
];

function getStatusMeta(status: DiscoverLotItem['availability_status']) {
  if (status === 'high') {
    return {
      label: 'High availability',
      shortLabel: 'High',
      dotClass: 'bg-[#22C55E]',
      textClass: 'text-[#16A34A]',
      badgeClass: 'bg-emerald-50 text-[#15803D] border-emerald-200',
    };
  }
  if (status === 'moderate') {
    return {
      label: 'Moderate availability',
      shortLabel: 'Moderate',
      dotClass: 'bg-[#F59E0B]',
      textClass: 'text-[#B45309]',
      badgeClass: 'bg-amber-50 text-[#B45309] border-amber-200',
    };
  }
  if (status === 'low') {
    return {
      label: 'Low availability',
      shortLabel: 'Low',
      dotClass: 'bg-[#EF4444]',
      textClass: 'text-[#DC2626]',
      badgeClass: 'bg-red-50 text-[#B91C1C] border-red-200',
    };
  }
  return {
    label: 'Unknown availability',
    shortLabel: 'Unknown',
    dotClass: 'bg-slate-400',
    textClass: 'text-slate-600',
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
  };
}

export function SearchResults({
  data,
  params,
  loading,
  error,
  onParamsChange,
  onSelectLotDetails,
  onBackToSearch,
  onRetry,
}: SearchResultsProps) {
  const [focusedLotId, setFocusedLotId] = useState<number | null>(null);
  const [expandedScoreIds, setExpandedScoreIds] = useState<Record<number, boolean>>({});

  function toggleScoreBreakdown(lotId: number) {
    setExpandedScoreIds((prev) => ({ ...prev, [lotId]: !prev[lotId] }));
  }

  const destinationCoords: UserCoordinates | null = useMemo(() => {
    if (!data?.geocoding) return null;
    return {
      lat: data.geocoding.latitude,
      lng: data.geocoding.longitude,
      label: data.geocoding.display_name,
      isLiveGps: data.geocoding.source === 'user_coordinates',
    };
  }, [data]);

  const activeVehicle = (params.vehicle_type || data?.query.vehicle_type || 'car') as 'car' | 'bike' | 'all';
  const activeWalk = params.max_walking_distance_m ?? data?.query.max_walking_distance_m ?? 800;
  const activePref = (params.preference || data?.query.preference || 'best_match') as PreferenceType;
  const activeAvail = (params.availability_filter || data?.query.availability_filter || 'all') as 'all' | 'high' | 'moderate';
  const activeSort = (params.sort_by || data?.query.sort_by || 'preference') as 'preference' | 'distance' | 'price' | 'availability';

  return (
    <section className="mx-auto max-w-[1200px] px-6 py-10 sm:py-12">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <button
            type="button"
            onClick={onBackToSearch}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#008C99] hover:text-[#101828]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Search Planner
          </button>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-[#101828] sm:text-3xl">
            Parking Discovery Results
          </h1>
          {data && (
            <p className="mt-1 text-sm text-slate-600">
              Near <strong className="text-[#101828]">{data.geocoding.display_name}</strong> · Arrival{' '}
              <span className="font-mono text-xs text-slate-700 tabular-nums">
                {new Date(data.query.arrival_time).toLocaleString()}
              </span>{' '}
              · {data.query.duration_minutes} min stay
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={onBackToSearch}
          className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-[#101828] hover:border-[#00D4E5]"
        >
          Modify Search
        </button>
      </div>

      {/* Interactive Filter & Sort Toolbar */}
      <div className="mt-6 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-slate-500">
          <SlidersHorizontal className="h-3.5 w-3.5 text-[#008C99]" />
          <span>Refine Discovery Results</span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <span className="mb-1 block text-[11px] font-semibold text-slate-500">Vehicle Type</span>
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-slate-200 bg-[#F5F7FA] p-1">
              {[
                { value: 'car', label: 'Car', Icon: Car },
                { value: 'bike', label: 'Bike', Icon: Bike },
                { value: 'all', label: 'All', Icon: null },
              ].map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    setFocusedLotId(null);
                    onParamsChange({ ...params, vehicle_type: opt.value as 'car' | 'bike' | 'all' });
                  }}
                  className={`inline-flex items-center justify-center gap-1 rounded-md py-1.5 text-xs font-semibold transition-colors ${
                    activeVehicle === opt.value
                      ? 'bg-white text-[#101828] shadow-xs'
                      : 'text-slate-600 hover:text-[#101828]'
                  }`}
                >
                  {opt.Icon && <opt.Icon className="h-3 w-3" />}
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="filter-walk" className="mb-1 block text-[11px] font-semibold text-slate-500">
              Max Walking Distance
            </label>
            <select
              id="filter-walk"
              value={activeWalk}
              onChange={(e) => {
                setFocusedLotId(null);
                onParamsChange({ ...params, max_walking_distance_m: Number(e.target.value) });
              }}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-[#101828] focus:border-[#00B8C8] focus:outline-none"
            >
              {DISTANCE_OPTIONS.map((dist) => (
                <option key={dist} value={dist}>
                  Within {dist >= 1000 ? `${(dist / 1000).toFixed(1)} km` : `${dist} m`}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="filter-pref" className="mb-1 block text-[11px] font-semibold text-slate-500">
              Preference Mode
            </label>
            <select
              id="filter-pref"
              value={activePref}
              onChange={(e) =>
                onParamsChange({ ...params, preference: e.target.value as PreferenceType })
              }
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-[#101828] focus:border-[#00B8C8] focus:outline-none"
            >
              {PREFERENCE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="filter-avail" className="mb-1 block text-[11px] font-semibold text-slate-500">
              Availability Filter
            </label>
            <select
              id="filter-avail"
              value={activeAvail}
              onChange={(e) =>
                onParamsChange({
                  ...params,
                  availability_filter: e.target.value as 'all' | 'high' | 'moderate',
                })
              }
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-[#101828] focus:border-[#00B8C8] focus:outline-none"
            >
              <option value="all">All Availability</option>
              <option value="high">High Only (&gt;40% free)</option>
              <option value="moderate">Moderate or High</option>
            </select>
          </div>

          <div>
            <label htmlFor="filter-sort" className="mb-1 block text-[11px] font-semibold text-slate-500">
              Sort By
            </label>
            <select
              id="filter-sort"
              value={activeSort}
              onChange={(e) =>
                onParamsChange({
                  ...params,
                  sort_by: e.target.value as 'preference' | 'distance' | 'price' | 'availability',
                })
              }
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-[#101828] focus:border-[#00B8C8] focus:outline-none"
            >
              <option value="preference">Preference Default</option>
              <option value="distance">Nearest Distance</option>
              <option value="price">Lowest Estimated Cost</option>
              <option value="availability">Most Free Spaces</option>
            </select>
          </div>
        </div>
      </div>

      {/* Error State */}
      {error && (
        <div className="mt-6 rounded-xl border border-red-200 bg-red-50 p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#EF4444]" />
              <div>
                <h2 className="text-sm font-bold text-red-900">Unable to complete parking discovery</h2>
                <p className="mt-1 text-xs text-red-800">{error}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onBackToSearch}
                className="rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-900 hover:bg-red-100"
              >
                Edit Destination
              </button>
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#101828] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1D2939]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Loading State */}
      {loading && (
        <div className="mt-6 space-y-6">
          <div className="h-[360px] animate-pulse rounded-xl border border-slate-200 bg-slate-200/70" />
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="h-52 animate-pulse rounded-xl border border-slate-200 bg-white"
              />
            ))}
          </div>
        </div>
      )}

      {/* Results Content */}
      {!loading && !error && data && (
        <div className="mt-6 space-y-6">
          {/* Geocoding Fallback / Expansion Notices */}
          {data.geocoding.is_fallback && (
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />
              <div>
                <p className="font-semibold">
                  Approximate Destination Reference ({data.geocoding.source.replaceAll('_', ' ')})
                </p>
                <p className="mt-0.5 text-amber-800">
                  {data.geocoding.warning ||
                    'Exact Nominatim geocoding was unavailable; distances are calculated from an approximate Greater Noida area centroid.'}
                </p>
              </div>
            </div>
          )}

          {data.radius_expanded && (
            <div className="flex items-start gap-2.5 rounded-xl border border-cyan-200 bg-cyan-50/80 px-4 py-3 text-xs text-[#101828]">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#008C99]" />
              <div>
                <p className="font-semibold">Search Radius Automatically Expanded</p>
                <p className="mt-0.5 text-slate-700">{data.message}</p>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <div className="flex flex-wrap items-center gap-2">
              <MapPin className="h-3.5 w-3.5 text-[#008C99]" />
              <span>{data.message}</span>
              {!data.geocoding.is_fallback && (
                <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-600">
                  {data.geocoding.source}
                  {data.geocoding.cached ? ' · cached' : ''}
                </span>
              )}
            </div>
            <div className="font-mono text-[11px] text-slate-500">
              {data.excluded_closed_count > 0 && `${data.excluded_closed_count} closed at arrival · `}
              {data.excluded_vehicle_count > 0 && `${data.excluded_vehicle_count} incompatible vehicle`}
            </div>
          </div>

          {/* Phase 8 AI Recommendation Summary */}
          {data.recommendation_summary && data.results.length > 0 && (
            <div className="rounded-xl border border-cyan-200/80 bg-gradient-to-r from-cyan-50/70 via-white to-slate-50 p-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-[#008C99]" />
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-[#008C99]">
                        AI Parking Advisor
                      </span>
                      {data.recommendation_summary.personalized_for_user && (
                        <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-[#15803D]">
                          Personalized{data.recommendation_summary.driver_tier ? ` · ${data.recommendation_summary.driver_tier.toUpperCase()}` : ''}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs font-medium text-[#101828]">
                      {data.recommendation_summary.summary_text}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {data.recommendation_summary.best_value_lot_id && (
                    <button
                      type="button"
                      onClick={() => setFocusedLotId(data.recommendation_summary!.best_value_lot_id!)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#101828] hover:border-[#00B8C8]"
                    >
                      Best Value: {data.recommendation_summary.best_value_lot_name}
                    </button>
                  )}
                  {data.recommendation_summary.nearest_lot_id && (
                    <button
                      type="button"
                      onClick={() => setFocusedLotId(data.recommendation_summary!.nearest_lot_id!)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#101828] hover:border-[#00B8C8]"
                    >
                      Nearest: {data.recommendation_summary.nearest_lot_name}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Interactive Leaflet Map */}
          {data.results.length > 0 && (
            <ParkingMap
              lots={data.results}
              userCoords={destinationCoords}
              focusedLotId={focusedLotId}
              onSelectLot={(lotId) => setFocusedLotId(lotId)}
              onInspectLot={(lotId) => {
                const found = data.results.find((r) => r.id === lotId);
                if (found) onSelectLotDetails(found);
              }}
              onRequestLiveGps={() => {}}
              radiusMeters={data.effective_radius_m}
              inspectLabel="View Details"
              heightClass="h-[340px] w-full bg-slate-100 sm:h-[380px]"
            />
          )}

          {/* Empty State */}
          {data.results.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
              <p className="text-base font-semibold text-[#101828]">{data.message}</p>
              <p className="mt-1.5 text-xs text-slate-500">
                Try switching to All Vehicles, clearing the availability filter, or choosing an earlier daytime arrival.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  onClick={() =>
                    onParamsChange({
                      ...params,
                      vehicle_type: 'all',
                      availability_filter: 'all',
                      max_walking_distance_m: 5000,
                    })
                  }
                  className="rounded-lg bg-[#101828] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D2939]"
                >
                  Show All Open Lots
                </button>
                <button
                  type="button"
                  onClick={onBackToSearch}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-[#101828] hover:border-[#00D4E5]"
                >
                  Change Arrival Time
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {data.results.map((lot) => {
                const meta = getStatusMeta(lot.availability_status);
                const isFocused = focusedLotId === lot.id;
                const rec = lot.recommendation;
                const scoreExpanded = Boolean(expandedScoreIds[lot.id]);
                const effectiveCost =
                  lot.member_estimated_total_cost !== null && lot.member_estimated_total_cost !== undefined
                    ? lot.member_estimated_total_cost
                    : lot.estimated_total_cost;
                const hasMemberDiscount =
                  (lot.member_discount_pct ?? 0) > 0 &&
                  lot.member_estimated_total_cost !== null &&
                  lot.member_estimated_total_cost !== undefined &&
                  lot.member_estimated_total_cost < lot.estimated_total_cost;
                return (
                  <article
                    key={lot.id}
                    className={`flex flex-col justify-between rounded-xl border bg-white p-5 transition-colors ${
                      isFocused
                        ? 'border-[#00B8C8] ring-2 ring-[#00D4E5]/20'
                        : rec?.badge === 'Top AI Pick'
                          ? 'border-[#00B8C8]/60 hover:border-[#00B8C8]'
                          : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                        <span className="inline-flex items-center gap-1 font-mono font-semibold text-[#008C99] tabular-nums">
                          <Footprints className="h-3.5 w-3.5" />
                          {formatDistanceLabel(lot.distance_m)} (~{lot.estimated_walking_minutes} min walk)
                        </span>
                        <div className="flex items-center gap-1.5">
                          {rec && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#101828] tabular-nums">
                              {Math.round(rec.overall_score_pct)}% match
                            </span>
                          )}
                          <span className="capitalize">{lot.lot_type}</span>
                        </div>
                      </div>

                      {rec?.badge && (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-semibold ${
                              rec.badge === 'Top AI Pick'
                                ? 'border-cyan-200 bg-cyan-50 text-[#007A87]'
                                : rec.badge === 'Best Value'
                                  ? 'border-emerald-200 bg-emerald-50 text-[#15803D]'
                                  : 'border-slate-200 bg-slate-50 text-slate-700'
                            }`}
                          >
                            <Sparkles className="h-3 w-3" />
                            {rec.badge}
                          </span>
                          {lot.occupancy_trend && lot.occupancy_trend !== 'unknown' && (
                            <span
                              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium ${
                                lot.occupancy_trend === 'filling_fast' || lot.demand_level === 'surging'
                                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                                  : lot.occupancy_trend === 'easing'
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                    : 'border-slate-200 bg-white text-slate-600'
                              }`}
                            >
                              {lot.occupancy_trend === 'filling_fast' ? (
                                <TrendingUp className="h-3 w-3" />
                              ) : lot.occupancy_trend === 'easing' ? (
                                <TrendingDown className="h-3 w-3" />
                              ) : null}
                              {lot.occupancy_trend === 'filling_fast'
                                ? 'Filling fast'
                                : lot.occupancy_trend === 'easing'
                                  ? 'Demand easing'
                                  : 'Steady demand'}
                            </span>
                          )}
                        </div>
                      )}

                      <div className="mt-2.5 flex items-center gap-2">
                        <span
                          className={`h-2.5 w-2.5 shrink-0 rounded-full ${meta.dotClass}`}
                          role="img"
                          aria-label={meta.label}
                          title={meta.label}
                        />
                        <h3 className="text-base font-semibold text-[#101828]">{lot.name}</h3>
                      </div>
                      <p className="mt-1 text-xs text-slate-500">
                        {lot.address}
                        {(lot.floors_count ?? 0) > 0
                          ? ` · ${lot.floors_count} ${lot.floors_count === 1 ? 'floor' : 'floors'}, ${lot.zones_count ?? 0} zones`
                          : ''}
                      </p>

                      {lot.closes_before_departure && (
                        <div className="mt-2 inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                          <Clock className="h-3 w-3" />
                          Closes at {lot.closing_time} (before planned departure)
                        </div>
                      )}

                      {rec && rec.reasons.length > 0 && (
                        <ul className="mt-2.5 space-y-1 text-[11px] text-slate-600">
                          {rec.reasons.slice(0, 2).map((reason, idx) => (
                            <li key={idx} className="flex items-start gap-1.5">
                              <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-[#00B8C8]" />
                              <span>{reason}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="mt-4 border-t border-slate-100 pt-4">
                      <div className="grid grid-cols-3 gap-2 text-xs">
                        <div>
                          <span className="block text-slate-500">Est. Total</span>
                          <div className="flex items-baseline gap-1">
                            <span className="font-mono font-bold text-[#101828] tabular-nums">
                              Rs {effectiveCost.toFixed(0)}
                            </span>
                            {hasMemberDiscount && (
                              <span className="font-mono text-[10px] text-slate-400 line-through">
                                Rs {lot.estimated_total_cost.toFixed(0)}
                              </span>
                            )}
                          </div>
                          <span className="block text-[11px] text-slate-400">
                            Rs {lot.price_per_hour}/hr
                            {lot.price_delta_pct !== null && lot.price_delta_pct !== undefined && Math.abs(lot.price_delta_pct) >= 5
                              ? ` · ${lot.price_delta_pct > 0 ? '+' : ''}${Math.round(lot.price_delta_pct)}% avg`
                              : ''}
                          </span>
                        </div>
                        <div>
                          <span className="block text-slate-500">Availability</span>
                          <span className={`font-mono font-semibold tabular-nums ${meta.textClass}`}>
                            {lot.latest_free_slots !== null
                              ? `${lot.latest_free_slots} / ${lot.capacity}`
                              : 'Unknown'}
                          </span>
                          <span className="block text-[11px] text-slate-400">
                            {meta.shortLabel}
                            {lot.lower_bound_free_slots !== null &&
                            lot.lower_bound_free_slots !== undefined &&
                            lot.upper_bound_free_slots !== null &&
                            lot.upper_bound_free_slots !== undefined
                              ? ` · ${lot.lower_bound_free_slots}–${lot.upper_bound_free_slots}`
                              : ''}
                          </span>
                        </div>
                        <div>
                          <span className="block text-slate-500">Vehicles</span>
                          <span className="font-semibold capitalize text-[#101828]">
                            {lot.supported_vehicles === 'both' ? 'Car & Bike' : lot.supported_vehicles}
                          </span>
                          <span className="block text-[11px] text-slate-400">
                            {lot.is_24_hours ? '24h' : `${lot.opening_time}–${lot.closing_time}`}
                          </span>
                        </div>
                      </div>

                      {lot.high_uncertainty && (
                        <div className="mt-2.5 flex items-center gap-1.5 rounded border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-900">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#D97706]" />
                          <span>
                            High uncertainty (
                            {lot.confidence != null ? `${Math.round(lot.confidence * 100)}% conf` : 'wide range'})
                          </span>
                        </div>
                      )}

                      {rec && (
                        <div className="mt-2.5">
                          <button
                            type="button"
                            onClick={() => toggleScoreBreakdown(lot.id)}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#008C99] hover:text-[#101828]"
                          >
                            {scoreExpanded ? 'Hide score breakdown' : 'Why this recommendation'}
                            {scoreExpanded ? (
                              <ChevronUp className="h-3 w-3" />
                            ) : (
                              <ChevronDown className="h-3 w-3" />
                            )}
                          </button>

                          {scoreExpanded && (
                            <div className="mt-2 space-y-1.5 rounded-lg border border-slate-100 bg-slate-50 p-2.5 text-[11px]">
                              {[
                                { label: 'Availability', val: rec.availability_score },
                                { label: 'Walk Distance', val: rec.distance_score },
                                { label: 'Price Value', val: rec.price_score },
                                { label: 'Demand Stability', val: rec.demand_stability_score },
                                ...(rec.personalization_score > 0
                                  ? [{ label: 'Personal Fit', val: rec.personalization_score }]
                                  : []),
                              ].map((row) => (
                                <div key={row.label} className="flex items-center gap-2">
                                  <span className="w-24 shrink-0 text-slate-600">{row.label}</span>
                                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200">
                                    <div
                                      className="h-full rounded-full bg-[#00B8C8]"
                                      style={{ width: `${Math.max(4, Math.min(100, row.val))}%` }}
                                    />
                                  </div>
                                  <span className="w-8 text-right font-mono text-slate-700 tabular-nums">
                                    {Math.round(row.val)}
                                  </span>
                                </div>
                              ))}
                              {rec.reasons.length > 2 && (
                                <ul className="mt-1.5 space-y-0.5 border-t border-slate-200 pt-1.5 text-slate-600">
                                  {rec.reasons.slice(2).map((r, i) => (
                                    <li key={i}>• {r}</li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs">
                        <span className="text-[11px] text-slate-500">
                          <strong className="font-semibold text-[#101828]">{lot.availability_source}</strong> ·{' '}
                          {lot.confidence != null
                            ? `${Math.round(lot.confidence * 100)}% conf`
                            : lot.data_label}
                        </span>

                        <div className="flex items-center gap-3 shrink-0">
                          <button
                            type="button"
                            onClick={() => setFocusedLotId(lot.id)}
                            className="font-semibold text-slate-600 hover:text-[#101828]"
                          >
                            Map
                          </button>
                          <button
                            type="button"
                            onClick={() => onSelectLotDetails(lot)}
                            className="rounded-md bg-[#101828] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1D2939]"
                          >
                            View Details
                          </button>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
