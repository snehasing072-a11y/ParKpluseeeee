import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Info,
  RefreshCw,
} from 'lucide-react';
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { fetchDashboardMetrics } from '../api/client';
import type { DashboardMetricsResponse } from '../types/parking';

interface PredictionDashboardProps {
  initialLotId?: number | null;
  initialArrivalTime?: string | null;
  onBackToHome: () => void;
  onInspectLot?: (lotId: number) => void;
}

function defaultArrivalInputValue(initialIso?: string | null): string {
  if (initialIso) {
    return initialIso.slice(0, 16);
  }
  const dt = new Date(Date.now() + 2 * 60 * 60 * 1000);
  dt.setMinutes(0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

export function PredictionDashboard({
  initialLotId,
  initialArrivalTime,
  onBackToHome,
  onInspectLot,
}: PredictionDashboardProps) {
  const [selectedLotId, setSelectedLotId] = useState<number>(initialLotId || 1);
  const [arrivalInput, setArrivalInput] = useState<string>(() =>
    defaultArrivalInputValue(initialArrivalTime),
  );
  const [data, setData] = useState<DashboardMetricsResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadSeq, setReloadSeq] = useState<number>(0);

  useEffect(() => {
    if (initialLotId && initialLotId > 0) {
      setSelectedLotId(initialLotId);
    }
  }, [initialLotId]);

  useEffect(() => {
    if (initialArrivalTime) {
      setArrivalInput(initialArrivalTime.slice(0, 16));
    }
  }, [initialArrivalTime]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    const isoArg = arrivalInput.length === 16 ? `${arrivalInput}:00` : arrivalInput;
    fetchDashboardMetrics(selectedLotId, isoArg)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Unable to load prediction analytics.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [selectedLotId, arrivalInput, reloadSeq]);

  const forecastChartData = useMemo(() => {
    if (!data) return [];
    return data.forecast_24h.map((pt) => {
      const low = pt.lower_occupancy_pct ?? 0;
      const high = pt.upper_occupancy_pct ?? low;
      return {
        ...pt,
        uncertainty_base: low,
        uncertainty_span: Math.max(0, Number((high - low).toFixed(1))),
      };
    });
  }, [data]);

  const selectedPred = data?.selected_prediction;
  const metrics = data?.model_metrics;
  const quality = data?.dataset_quality;

  return (
    <section className="mx-auto max-w-[1200px] px-6 py-10 sm:py-12">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-start justify-between gap-6">
        <div>
          <button
            type="button"
            onClick={onBackToHome}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#008C99] hover:text-[#101828]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Overview
          </button>
          <h1
            className="mt-2 text-2xl font-bold tracking-tight text-[#101828] sm:text-3xl"
            style={{ textWrap: 'balance' }}
          >
            AI Availability Prediction Dashboard
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            LightGBM point &amp; quantile forecasting evaluated strictly against chronological historical baselines.
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="dash-lot-select" className="mb-1 block text-xs font-semibold text-slate-600">
              Parking Facility
            </label>
            <select
              id="dash-lot-select"
              value={selectedLotId}
              onChange={(e) => setSelectedLotId(Number(e.target.value))}
              className="min-w-[240px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-[#101828] focus:border-[#00B8C8] focus:outline-none"
            >
              {data?.all_lots.map((lot) => (
                <option key={lot.id} value={lot.id}>
                  {lot.name} ({lot.area})
                </option>
              )) || <option value={selectedLotId}>Lot #{selectedLotId}</option>}
            </select>
          </div>

          <div>
            <label htmlFor="dash-arrival-input" className="mb-1 block text-xs font-semibold text-slate-600">
              Target Arrival Time
            </label>
            <div className="relative flex items-center">
              <CalendarClock className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
              <input
                id="dash-arrival-input"
                type="datetime-local"
                value={arrivalInput}
                onChange={(e) => {
                  if (e.target.value) setArrivalInput(e.target.value);
                }}
                className="rounded-lg border border-slate-200 bg-white py-2 pl-8 pr-3 font-mono text-xs font-medium text-[#101828] focus:border-[#00B8C8] focus:outline-none"
              />
            </div>
          </div>

          {onInspectLot && data && (
            <button
              type="button"
              onClick={() => onInspectLot(data.lot.id)}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-[#101828] transition-colors hover:border-[#00D4E5]"
            >
              Inspect Lot Details
            </button>
          )}
        </div>
      </div>

      {/* Required Simulation & Evaluation Disclosure Notice */}
      <div className="mt-6 flex items-start gap-2.5 rounded-xl border border-cyan-200 bg-cyan-50/70 px-4 py-3 text-xs text-[#101828]">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#008C99]" />
        <p className="font-medium">
          {data?.evaluation_notice ||
            'Evaluated on simulated historical parking data. Predictions may differ from actual availability.'}
        </p>
      </div>

      {/* High Uncertainty Warning Banner */}
      {!loading && selectedPred?.high_uncertainty && (
        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
          <div>
            <p className="font-semibold">High Forecast Uncertainty — Treat Estimate Cautiously</p>
            <p className="mt-0.5 text-amber-900">
              {selectedPred.uncertainty_warning ||
                'Confidence is below 60% due to wide prediction intervals or extended forecast horizon.'}
            </p>
          </div>
        </div>
      )}

      {/* Error State */}
      {error && (
        <div className="mt-6 rounded-xl border border-red-200 bg-red-50 p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-bold text-red-900">Unable to load prediction dashboard</h2>
              <p className="mt-1 text-xs text-red-800">{error}</p>
            </div>
            <button
              type="button"
              onClick={() => setReloadSeq((s) => s + 1)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#101828] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1D2939]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
          </div>
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && (
        <div className="mt-6 space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white" />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="h-80 animate-pulse rounded-xl border border-slate-200 bg-white" />
            <div className="h-80 animate-pulse rounded-xl border border-slate-200 bg-white" />
          </div>
        </div>
      )}

      {/* Main Analytics Content */}
      {!loading && !error && data && selectedPred && metrics && quality && (
        <div className="mt-6 space-y-6">
          {/* Row 1: Prediction KPIs for Selected Lot & Target Time */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <span className="text-xs font-medium text-slate-500">Expected Free Spaces</span>
              <div className="mt-1.5 font-mono text-2xl font-bold text-[#101828] tabular-nums">
                {selectedPred.predicted_free_slots !== null
                  ? `${selectedPred.predicted_free_slots} / ${selectedPred.capacity}`
                  : 'Unknown'}
              </div>
              <p className="mt-1.5 text-xs text-slate-600">
                Source: <span className="font-semibold text-[#008C99]">{selectedPred.availability_source}</span> ·{' '}
                {selectedPred.data_label}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <span className="text-xs font-medium text-slate-500">Predicted Occupancy &amp; Range</span>
              <div className="mt-1.5 font-mono text-2xl font-bold text-[#101828] tabular-nums">
                {selectedPred.predicted_occupancy_rate !== null
                  ? `${(selectedPred.predicted_occupancy_rate * 100).toFixed(1)}%`
                  : 'Unknown'}
              </div>
              <p className="mt-1.5 font-mono text-xs text-slate-600 tabular-nums">
                {selectedPred.lower_bound_free_slots !== null && selectedPred.upper_bound_free_slots !== null
                  ? `Free range: ${selectedPred.lower_bound_free_slots}–${selectedPred.upper_bound_free_slots} slots (10th–90th pct)`
                  : 'Insufficient historical depth'}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <span className="text-xs font-medium text-slate-500">Confidence &amp; Uncertainty</span>
              <div
                className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${
                  selectedPred.high_uncertainty ? 'text-[#D97706]' : 'text-[#16A34A]'
                }`}
              >
                {Math.round(selectedPred.confidence * 100)}%
              </div>
              <p className="mt-1.5 font-mono text-xs text-slate-600 tabular-nums">
                {selectedPred.high_uncertainty ? 'High uncertainty (<60%)' : 'Nominal interval'} · Width{' '}
                {(selectedPred.uncertainty_interval_width * 100).toFixed(1)}%
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <span className="text-xs font-medium text-slate-500">Model Evaluation Status</span>
              <div className="mt-1.5 flex items-center gap-2 text-lg font-bold text-[#101828]">
                {metrics.model_beats_baseline ? (
                  <>
                    <CheckCircle2 className="h-5 w-5 shrink-0 text-[#16A34A]" />
                    <span>LightGBM Active</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="h-5 w-5 shrink-0 text-[#D97706]" />
                    <span>Baseline Fallback</span>
                  </>
                )}
              </div>
              <p className="mt-1.5 text-xs text-slate-600">
                {metrics.model_beats_baseline
                  ? `Beats baseline by ${metrics.mae_improvement_pct.toFixed(1)}% MAE`
                  : 'Baseline served until model outperforms'}
              </p>
            </div>
          </div>

          {/* Row 2: Model Accuracy (MAE & RMSE) + Dataset Quality Summary */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-[#101828]">Held-Out Chronological Test Benchmark</h2>
                  <p className="text-xs text-slate-500">
                    {metrics.model_name} · {metrics.train_sample_count.toLocaleString()} train /{' '}
                    {metrics.test_sample_count.toLocaleString()} test intervals
                  </p>
                </div>
                <span className="font-mono text-xs font-semibold text-[#008C99]">
                  {metrics.active_source} active
                </span>
              </div>

              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 font-semibold">Metric (Occupancy Rate)</th>
                      <th className="py-2 text-right font-semibold">LightGBM</th>
                      <th className="py-2 text-right font-semibold">Historical Baseline</th>
                      <th className="py-2 text-right font-semibold">Delta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                    <tr>
                      <td className="py-2.5 font-sans font-semibold text-[#101828]">
                        MAE (Mean Absolute Error)
                      </td>
                      <td className="py-2.5 text-right font-bold text-[#101828]">
                        {metrics.mae.toFixed(5)}
                      </td>
                      <td className="py-2.5 text-right text-slate-600">
                        {metrics.baseline_mae.toFixed(5)}
                      </td>
                      <td
                        className={`py-2.5 text-right font-semibold ${
                          metrics.mae < metrics.baseline_mae ? 'text-[#16A34A]' : 'text-[#D97706]'
                        }`}
                      >
                        {metrics.mae < metrics.baseline_mae ? `-${metrics.mae_improvement_pct.toFixed(2)}% error` : 'No gain'}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2.5 font-sans font-semibold text-[#101828]">
                        RMSE (Root Mean Squared Error)
                      </td>
                      <td className="py-2.5 text-right font-bold text-[#101828]">
                        {metrics.rmse.toFixed(5)}
                      </td>
                      <td className="py-2.5 text-right text-slate-600">
                        {metrics.baseline_rmse.toFixed(5)}
                      </td>
                      <td
                        className={`py-2.5 text-right font-semibold ${
                          metrics.rmse < metrics.baseline_rmse ? 'text-[#16A34A]' : 'text-[#D97706]'
                        }`}
                      >
                        {metrics.rmse < metrics.baseline_rmse ? `-${metrics.rmse_improvement_pct.toFixed(2)}% error` : 'No gain'}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p className="mt-3 text-xs text-slate-500">{selectedPred.data_source_explanation}</p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5">
              <h2 className="text-base font-bold text-[#101828]">Dataset Quality Inspection</h2>
              <p className="text-xs text-slate-500">
                Verified before model training across {quality.lots_present}/{quality.expected_lots} facilities
              </p>
              <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
                <div>
                  <dt className="text-slate-500">Total Historical Rows</dt>
                  <dd className="mt-0.5 font-mono font-bold text-[#101828] tabular-nums">
                    {quality.total_records.toLocaleString()}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Span &amp; Per Lot</dt>
                  <dd className="mt-0.5 font-mono font-bold text-[#101828] tabular-nums">
                    {quality.span_days} days ({quality.min_records_per_lot} ea)
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Missing / Duplicates</dt>
                  <dd className="mt-0.5 font-mono font-bold text-[#16A34A] tabular-nums">
                    {quality.missing_values_count} null / {quality.duplicate_records_count} dup
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Mean / Std Occupancy</dt>
                  <dd className="mt-0.5 font-mono font-bold text-[#101828] tabular-nums">
                    {quality.occupancy_rate_mean !== null ? `${(quality.occupancy_rate_mean * 100).toFixed(1)}%` : '—'} ±{' '}
                    {quality.occupancy_rate_std !== null ? `${(quality.occupancy_rate_std * 100).toFixed(1)}%` : '—'}
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          {/* Row 3: 24h Occupancy + Uncertainty Interval & 24h Expected Free Spaces */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="text-base font-bold text-[#101828]">
                24-Hour Predicted Occupancy &amp; Uncertainty Band
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {data.lot.name} · Solid line: point prediction · Shaded area: 10th–90th percentile interval
              </p>
              <div className="mt-4 h-[290px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={forecastChartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="hour_label" tick={{ fontSize: 11, fill: '#64748B' }} interval={2} />
                    <YAxis
                      domain={[0, 100]}
                      tickFormatter={(v) => `${v}%`}
                      tick={{ fontSize: 11, fill: '#64748B' }}
                    />
                    <Tooltip
                      contentStyle={{ fontSize: '12px', borderRadius: '8px', borderColor: '#E2E8F0' }}
                      formatter={(val, name) => {
                        if (name === 'uncertainty_base') return null;
                        if (name === 'uncertainty_span') return [`${val}% band width`, 'Uncertainty Band'];
                        return [`${val}%`, String(name)];
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Area
                      type="monotone"
                      dataKey="uncertainty_base"
                      stackId="band"
                      stroke="none"
                      fill="transparent"
                      legendType="none"
                      name="uncertainty_base"
                    />
                    <Area
                      type="monotone"
                      dataKey="uncertainty_span"
                      stackId="band"
                      stroke="none"
                      fill="#00D4E5"
                      fillOpacity={0.22}
                      name="10th–90th Uncertainty Interval"
                    />
                    <Line
                      type="monotone"
                      dataKey="predicted_occupancy_pct"
                      stroke="#101828"
                      strokeWidth={2.5}
                      dot={{ r: 2.5, fill: '#00B8C8' }}
                      name="Predicted Occupancy (%)"
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="text-base font-bold text-[#101828]">
                Expected Free Parking Spaces Over 24 Hours
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Capacity: {data.lot.capacity} total slots · Upper/lower bounds shown on hover
              </p>
              <div className="mt-4 h-[290px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={data.forecast_24h} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="hour_label" tick={{ fontSize: 11, fill: '#64748B' }} interval={2} />
                    <YAxis domain={[0, data.lot.capacity]} tick={{ fontSize: 11, fill: '#64748B' }} />
                    <Tooltip
                      contentStyle={{ fontSize: '12px', borderRadius: '8px', borderColor: '#E2E8F0' }}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar
                      dataKey="predicted_free_slots"
                      fill="#00B8C8"
                      radius={[4, 4, 0, 0]}
                      name="Expected Free Slots"
                    />
                    <Line
                      type="monotone"
                      dataKey="lower_free_slots"
                      stroke="#D97706"
                      strokeWidth={1.5}
                      strokeDasharray="4 3"
                      dot={false}
                      name="Conservative Lower Bound"
                    />
                    <Line
                      type="monotone"
                      dataKey="upper_free_slots"
                      stroke="#16A34A"
                      strokeWidth={1.5}
                      strokeDasharray="4 3"
                      dot={false}
                      name="Optimistic Upper Bound"
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Row 4: Actual vs Predicted (Held-out Test Split) & Weekday vs Weekend Pattern */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="text-base font-bold text-[#101828]">
                Actual vs Predicted Occupancy (Held-Out Test Window)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Last 24h of unseen chronological test data comparing actual, LightGBM, and historical baseline
              </p>
              {data.actual_vs_predicted.length > 0 ? (
                <div className="mt-4 h-[290px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={data.actual_vs_predicted} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#64748B' }} interval={3} />
                      <YAxis domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11, fill: '#64748B' }} />
                      <Tooltip
                        contentStyle={{ fontSize: '12px', borderRadius: '8px', borderColor: '#E2E8F0' }}
                        formatter={(val) => `${val}%`}
                      />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Line
                        type="monotone"
                        dataKey="actual_occupancy_pct"
                        stroke="#101828"
                        strokeWidth={2.5}
                        dot={false}
                        name="Actual Occupancy"
                      />
                      <Line
                        type="monotone"
                        dataKey="predicted_occupancy_pct"
                        stroke="#00B8C8"
                        strokeWidth={2}
                        dot={false}
                        name="LightGBM Predicted"
                      />
                      <Line
                        type="monotone"
                        dataKey="baseline_occupancy_pct"
                        stroke="#94A3B8"
                        strokeWidth={1.75}
                        strokeDasharray="4 4"
                        dot={false}
                        name="Historical Baseline"
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="mt-4 flex h-[240px] items-center justify-center rounded-lg border border-dashed border-slate-200 text-xs text-slate-500">
                  Held-out test series is available when Python LightGBM evaluation runs.
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="text-base font-bold text-[#101828]">
                Historical Weekday vs Weekend Demand Profile
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Mean occupancy % across 24 hours computed from historical_occupancy records
              </p>
              <div className="mt-4 h-[290px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data.daily_pattern} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="hour_label" tick={{ fontSize: 11, fill: '#64748B' }} interval={2} />
                    <YAxis domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11, fill: '#64748B' }} />
                    <Tooltip
                      contentStyle={{ fontSize: '12px', borderRadius: '8px', borderColor: '#E2E8F0' }}
                      formatter={(val) => `${val}%`}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Line
                      type="monotone"
                      dataKey="weekday_pct"
                      stroke="#101828"
                      strokeWidth={2.25}
                      dot={false}
                      name="Weekday Average (%)"
                    />
                    <Line
                      type="monotone"
                      dataKey="weekend_pct"
                      stroke="#00B8C8"
                      strokeWidth={2.25}
                      dot={false}
                      name="Weekend Average (%)"
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
