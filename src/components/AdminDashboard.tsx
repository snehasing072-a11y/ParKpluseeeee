import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Building2,
  CalendarClock,
  IndianRupee,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  fetchAdminOverview,
  fetchAdminUsers,
  updateAdminFacilityStatus,
  updateAdminIncidentStatus,
  updateAdminUser,
} from '../api/client';
import type { AdminOverviewResponse, AdminUserRow, AuthUser } from '../types/parking';
import { AuthView } from './AuthView';

interface AdminDashboardProps {
  authUser: AuthUser | null;
  authLoading: boolean;
  onAuthenticated: (user: AuthUser) => void;
  onBackToHome: () => void;
  onFacilitiesChanged?: () => void;
}

type AdminTab = 'overview' | 'facilities' | 'cancellations' | 'users';
type TrendGrain = 'daily' | 'weekly' | 'monthly';

function formatInr(amount: number | null | undefined): string {
  const val = Number(amount ?? 0);
  return `₹${val.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

function statusBadgeClass(status: string): string {
  switch (status) {
    case 'completed':
    case 'confirmed':
    case 'resolved':
    case 'succeeded':
    case 'razorpay_captured':
    case 'simulated_succeeded':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'checked_in':
    case 'under_review':
    case 'held':
      return 'bg-cyan-50 text-cyan-800 border-cyan-200';
    case 'cancelled':
    case 'no_show':
    case 'failed':
    case 'razorpay_failed':
    case 'simulated_failed':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export function AdminDashboard({
  authUser,
  authLoading,
  onAuthenticated,
  onBackToHome,
  onFacilitiesChanged,
}: AdminDashboardProps) {
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [trendGrain, setTrendGrain] = useState<TrendGrain>('daily');

  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState<'all' | 'driver' | 'owner' | 'admin'>('all');
  const [userStatusFilter, setUserStatusFilter] = useState<'all' | 'active' | 'suspended'>('all');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  async function loadAdminData() {
    setLoading(true);
    setError(null);
    try {
      const [ov, usr] = await Promise.all([fetchAdminOverview(), fetchAdminUsers()]);
      setOverview(ov);
      setUsers(usr);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load platform administration analytics.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (authUser?.role === 'admin') {
      loadAdminData();
    } else {
      setOverview(null);
      setUsers([]);
    }
  }, [authUser]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      if (userRoleFilter !== 'all') {
        if (userRoleFilter === 'driver' && !['driver', 'user'].includes(u.role)) return false;
        if (userRoleFilter !== 'driver' && u.role !== userRoleFilter) return false;
      }
      if (userStatusFilter === 'active' && !u.is_active) return false;
      if (userStatusFilter === 'suspended' && u.is_active) return false;
      if (q) {
        return u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
      }
      return true;
    });
  }, [users, userSearch, userRoleFilter, userStatusFilter]);

  const activeTrendSeries = useMemo(() => {
    if (!overview) return [];
    if (trendGrain === 'weekly') {
      return overview.weekly_trends.map((p) => ({
        label: p.period.slice(5),
        total_bookings: p.total_bookings,
        completed_bookings: p.completed_bookings,
        cancelled_bookings: p.cancelled_bookings,
        revenue_inr: p.revenue_inr,
        refunds_inr: p.refunds_inr,
      }));
    }
    if (trendGrain === 'monthly') {
      return overview.monthly_trends.map((p) => ({
        label: p.period,
        total_bookings: p.total_bookings,
        completed_bookings: p.completed_bookings,
        cancelled_bookings: p.cancelled_bookings,
        revenue_inr: p.revenue_inr,
        refunds_inr: p.refunds_inr,
      }));
    }
    return overview.booking_trends.map((p) => ({
      label: p.date.slice(5),
      total_bookings: p.total_bookings,
      completed_bookings: p.completed_bookings,
      cancelled_bookings: p.cancelled_bookings,
      revenue_inr: p.revenue_inr,
      refunds_inr: p.refunds_inr,
    }));
  }, [overview, trendGrain]);

  const topFacilitiesChart = useMemo(() => {
    if (!overview) return [];
    return overview.facility_performance.slice(0, 8).map((f) => ({
      name: f.lot_name.length > 18 ? `${f.lot_name.slice(0, 16)}…` : f.lot_name,
      revenue_inr: f.gross_revenue_inr,
      bookings: f.total_bookings,
    }));
  }, [overview]);

  async function handleToggleFacility(lotId: number, nextActive: boolean) {
    setBusyKey(`lot-${lotId}`);
    setActionMessage(null);
    setError(null);
    try {
      const resp = await updateAdminFacilityStatus(lotId, nextActive);
      setActionMessage(resp.message);
      await loadAdminData();
      onFacilitiesChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update facility status.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleToggleUserStatus(row: AdminUserRow) {
    setBusyKey(`user-status-${row.id}`);
    setActionMessage(null);
    setError(null);
    try {
      const updated = await updateAdminUser(row.id, { is_active: !row.is_active });
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      setActionMessage(`${updated.name} is now ${updated.is_active ? 'active' : 'suspended'}.`);
      const ov = await fetchAdminOverview();
      setOverview(ov);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update user status.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleChangeUserRole(row: AdminUserRow, nextRole: 'driver' | 'owner' | 'admin') {
    if (row.role === nextRole) return;
    setBusyKey(`user-role-${row.id}`);
    setActionMessage(null);
    setError(null);
    try {
      const updated = await updateAdminUser(row.id, { role: nextRole });
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      setActionMessage(`Updated ${updated.name}'s role to ${updated.role}.`);
      const ov = await fetchAdminOverview();
      setOverview(ov);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update user role.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleUpdateIncidentStatus(
    incidentId: number,
    nextStatus: 'recorded' | 'under_review' | 'resolved',
  ) {
    setBusyKey(`inc-${incidentId}`);
    setActionMessage(null);
    setError(null);
    try {
      const resp = await updateAdminIncidentStatus(incidentId, nextStatus);
      setActionMessage(resp.message);
      const ov = await fetchAdminOverview();
      setOverview(ov);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update incident status.');
    } finally {
      setBusyKey(null);
    }
  }

  if (authLoading) {
    return (
      <section className="mx-auto max-w-[1200px] px-6 py-16">
        <div className="rounded-2xl border border-slate-200 bg-white p-8">
          <div className="h-6 w-56 animate-pulse rounded bg-slate-200" />
          <div className="mt-4 h-4 w-80 animate-pulse rounded bg-slate-100" />
        </div>
      </section>
    );
  }

  if (!authUser) {
    return (
      <AuthView
        initialMode="login"
        initialRole="driver"
        notice="Platform Administration requires an administrator account."
        onAuthenticated={onAuthenticated}
        onBackToHome={onBackToHome}
      />
    );
  }

  if (authUser.role !== 'admin') {
    return (
      <section className="mx-auto max-w-[900px] px-6 py-14">
        <div className="rounded-2xl border border-rose-200 bg-white p-8 shadow-sm">
          <div className="flex items-start gap-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
              <ShieldAlert className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-[#101828]">Administrator Access Required</h1>
              <p className="mt-2 text-sm text-slate-600">
                Signed in as <span className="font-semibold text-[#101828]">{authUser.email}</span> ({authUser.role}). Platform governance and financial analytics are restricted to administrator accounts.
              </p>
              <button
                type="button"
                onClick={onBackToHome}
                className="mt-5 rounded-lg bg-[#101828] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1D2939]"
              >
                Return to Home
              </button>
            </div>
          </div>
        </div>
      </section>
    );
  }

  const summary = overview?.summary;

  return (
    <section className="mx-auto max-w-[1200px] px-6 py-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#008C99]">
            <ShieldCheck className="h-4 w-4" />
            Platform Administration &amp; Governance
          </div>
          <h1 className="mt-1 text-3xl font-extrabold tracking-tight text-[#101828]">
            ParkPulse Control Center
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Real-time marketplace metrics, revenue ledger, occupancy insights, facility governance, and user oversight.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={loadAdminData}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-[#101828] hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh Data
          </button>
        </div>
      </div>

      {error && (
        <div className="mt-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {error}
        </div>
      )}
      {actionMessage && (
        <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {actionMessage}
        </div>
      )}

      {/* Top KPI Grid */}
      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-slate-500">
            <span>Registered Accounts</span>
            <Users className="h-4 w-4 text-[#008C99]" />
          </div>
          <div className="mt-2 text-2xl font-extrabold text-[#101828] tabular-nums">
            {summary ? summary.total_drivers_count + summary.total_owners_count : '—'}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {summary
              ? `${summary.active_drivers_count}/${summary.total_drivers_count} drivers · ${summary.active_owners_count}/${summary.total_owners_count} owners`
              : 'Loading users…'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-slate-500">
            <span>Facilities &amp; Capacity</span>
            <Building2 className="h-4 w-4 text-[#008C99]" />
          </div>
          <div className="mt-2 text-2xl font-extrabold text-[#101828] tabular-nums">
            {summary ? `${summary.active_facilities} / ${summary.total_facilities}` : '—'}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {summary ? `${summary.total_capacity_slots.toLocaleString('en-IN')} total parking slots` : 'Loading facilities…'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-slate-500">
            <span>Bookings Lifecycle</span>
            <CalendarClock className="h-4 w-4 text-[#008C99]" />
          </div>
          <div className="mt-2 text-2xl font-extrabold text-[#101828] tabular-nums">
            {summary ? summary.total_bookings.toLocaleString('en-IN') : '—'}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {summary
              ? `${summary.active_bookings} active · ${summary.completed_bookings} done · ${summary.cancelled_bookings} cancelled`
              : 'Loading bookings…'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-slate-500">
            <span>Gross Booking Value</span>
            <IndianRupee className="h-4 w-4 text-[#008C99]" />
          </div>
          <div className="mt-2 text-2xl font-extrabold text-[#101828] tabular-nums">
            {summary ? formatInr(summary.gross_booking_volume_inr) : '—'}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {summary
              ? `Platform fee: ${formatInr(summary.platform_convenience_fee_inr)} · Refunds: ${formatInr(summary.total_refunded_inr)}`
              : 'Loading ledger…'}
          </p>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="mt-6 flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {(
          [
            ['overview', 'Overview & Trends'],
            ['facilities', 'Facilities & Occupancy'],
            ['cancellations', 'Cancellations & Issues'],
            ['users', 'Bookings & Users'],
          ] as [AdminTab, string][]
        ).map(([tabKey, label]) => (
          <button
            key={tabKey}
            type="button"
            onClick={() => setActiveTab(tabKey)}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
              activeTab === tabKey
                ? 'bg-[#101828] text-white'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {!overview && loading ? (
        <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
          Loading platform analytics…
        </div>
      ) : null}

      {overview && activeTab === 'overview' && (
        <div className="mt-6 space-y-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-[#101828]">Booking &amp; Revenue Trends</h2>
                <p className="text-xs text-slate-500">
                  Booking volume and settled revenue across daily, weekly, and monthly windows.
                </p>
              </div>
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1">
                {(['daily', 'weekly', 'monthly'] as TrendGrain[]).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setTrendGrain(g)}
                    className={`rounded-md px-3 py-1 text-xs font-semibold capitalize ${
                      trendGrain === g
                        ? 'bg-white text-[#101828] shadow-sm'
                        : 'text-slate-600 hover:text-[#101828]'
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div>
                <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Bookings Volume
                </h3>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={activeTrendSeries}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748B' }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} />
                      <Tooltip />
                      <Bar dataKey="total_bookings" name="Total Bookings" fill="#101828" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="completed_bookings" name="Completed" fill="#00B8C8" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="cancelled_bookings" name="Cancelled" fill="#F43F5E" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div>
                <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Gross Revenue vs Refunds (₹)
                </h3>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={activeTrendSeries}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748B' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                      <Tooltip />
                      <Area
                        type="monotone"
                        dataKey="revenue_inr"
                        name="Revenue (₹)"
                        stroke="#008C99"
                        fill="#00D4E5"
                        fillOpacity={0.2}
                      />
                      <Area
                        type="monotone"
                        dataKey="refunds_inr"
                        name="Refunds (₹)"
                        stroke="#E11D48"
                        fill="#FB7185"
                        fillOpacity={0.18}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          </div>

          {/* Financial Ledger & Payment Status */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-5">
              <h2 className="text-lg font-bold text-[#101828]">Financial Settlement Summary</h2>
              <div className="mt-4 space-y-3 text-sm">
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="text-slate-600">Gross Booking Value</span>
                  <span className="font-bold text-[#101828] tabular-nums">
                    {formatInr(overview.summary.gross_booking_volume_inr)}
                  </span>
                </div>
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="text-slate-600">Platform Fee Revenue (Net)</span>
                  <span className="font-bold text-[#008C99] tabular-nums">
                    {formatInr(overview.summary.platform_convenience_fee_inr)}
                  </span>
                </div>
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="text-slate-600">Owner Earnings Ledger (Net)</span>
                  <span className="font-bold text-[#101828] tabular-nums">
                    {formatInr(overview.summary.owner_payout_net_inr)}
                  </span>
                </div>
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="text-slate-600">Total Refunded</span>
                  <span className="font-bold text-rose-700 tabular-nums">
                    {formatInr(overview.summary.total_refunded_inr)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-600">Cancellation &amp; No-Show Fees</span>
                  <span className="font-semibold text-[#101828] tabular-nums">
                    {formatInr(overview.cancellation_analytics.total_cancellation_fees_inr)}
                  </span>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-7">
              <h2 className="text-lg font-bold text-[#101828]">Payment Gateway &amp; Status Breakdown</h2>
              {overview.payment_status_breakdown.length === 0 ? (
                <p className="mt-4 text-sm text-slate-500">No payment transactions recorded yet.</p>
              ) : (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2 pr-3">Gateway</th>
                        <th className="py-2 pr-3 text-right">Count</th>
                        <th className="py-2 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {overview.payment_status_breakdown.map((p) => (
                        <tr key={`${p.status}-${p.gateway}`}>
                          <td className="py-2.5 pr-3">
                            <span className={`inline-block rounded-md border px-2 py-0.5 text-xs font-semibold ${statusBadgeClass(p.status)}`}>
                              {p.status}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 text-slate-700">{p.gateway}</td>
                          <td className="py-2.5 pr-3 text-right font-semibold tabular-nums">{p.count}</td>
                          <td className="py-2.5 text-right font-semibold tabular-nums">{formatInr(p.total_amount_inr)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {overview && activeTab === 'facilities' && (
        <div className="mt-6 space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-bold text-[#101828]">Hourly Occupancy &amp; Peak Demand</h2>
                  <p className="text-xs text-slate-500">
                    Derived from {overview.demand_insights.total_historical_records.toLocaleString('en-IN')} historical telemetry records.
                  </p>
                </div>
                {overview.demand_insights.peak_hour_label && (
                  <div className="rounded-lg bg-cyan-50 px-3 py-1.5 text-xs font-semibold text-cyan-900">
                    Peak: {overview.demand_insights.peak_hour_label} ({overview.demand_insights.peak_hour_occupancy_pct}%)
                    {overview.demand_insights.platform_avg_occupancy_pct !== null &&
                      ` · Avg: ${overview.demand_insights.platform_avg_occupancy_pct}%`}
                  </div>
                )}
              </div>

              <div className="mt-4 h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={overview.demand_insights.hourly_occupancy_profile}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="hour_label" tick={{ fontSize: 11, fill: '#64748B' }} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#64748B' }} unit="%" />
                    <Tooltip />
                    <Area
                      type="monotone"
                      dataKey="avg_occupancy_pct"
                      name="Avg Occupancy %"
                      stroke="#008C99"
                      fill="#00B8C8"
                      fillOpacity={0.22}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-5">
              <h2 className="text-lg font-bold text-[#101828]">Facility Revenue Comparison</h2>
              <p className="text-xs text-slate-500">Top facilities by gross booking volume.</p>
              <div className="mt-4 h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={topFacilitiesChart} layout="vertical" margin={{ left: 10, right: 16 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis type="number" tick={{ fontSize: 11, fill: '#64748B' }} />
                    <YAxis type="category" dataKey="name" width={110} tick={{ fontSize: 11, fill: '#334155' }} />
                    <Tooltip />
                    <Bar dataKey="revenue_inr" name="Gross Revenue (₹)" fill="#101828" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-white p-6">
              <h2 className="text-lg font-bold text-[#101828]">Popular Locations &amp; Area Demand</h2>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                      <th className="py-2 pr-3">Area</th>
                      <th className="py-2 pr-3 text-right">Lots</th>
                      <th className="py-2 pr-3 text-right">Capacity</th>
                      <th className="py-2 pr-3 text-right">Avg Occ</th>
                      <th className="py-2 text-right">Bookings</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {overview.demand_insights.area_demand.map((a) => (
                      <tr key={a.area}>
                        <td className="py-2.5 pr-3 font-medium text-[#101828]">{a.area}</td>
                        <td className="py-2.5 pr-3 text-right tabular-nums">{a.facilities_count}</td>
                        <td className="py-2.5 pr-3 text-right tabular-nums">{a.total_capacity}</td>
                        <td className="py-2.5 pr-3 text-right tabular-nums">
                          {a.avg_occupancy_pct !== null ? `${a.avg_occupancy_pct}%` : '—'}
                        </td>
                        <td className="py-2.5 text-right font-semibold tabular-nums">{a.total_bookings}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-6">
              <h2 className="text-lg font-bold text-[#101828]">Floor &amp; Zone Utilization</h2>
              {overview.floor_zone_utilization.length === 0 ? (
                <p className="mt-4 text-sm text-slate-500">No multi-floor or zone configurations created yet.</p>
              ) : (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                        <th className="py-2 pr-3">Facility</th>
                        <th className="py-2 pr-3 text-right">Floors</th>
                        <th className="py-2 pr-3 text-right">Active Zones</th>
                        <th className="py-2 pr-3 text-right">Bookable</th>
                        <th className="py-2 text-right">Active Bookings</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {overview.floor_zone_utilization.map((fz) => (
                        <tr key={fz.lot_id}>
                          <td className="py-2.5 pr-3 font-medium text-[#101828]">{fz.lot_name}</td>
                          <td className="py-2.5 pr-3 text-right tabular-nums">{fz.floors_count}</td>
                          <td className="py-2.5 pr-3 text-right tabular-nums">
                            {fz.active_zones_count}/{fz.zones_count}
                          </td>
                          <td className="py-2.5 pr-3 text-right tabular-nums">
                            {fz.zone_bookable_capacity}/{fz.zone_total_capacity}
                          </td>
                          <td className="py-2.5 text-right font-semibold tabular-nums">{fz.active_zone_bookings}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-6">
            <h2 className="text-lg font-bold text-[#101828]">Facility Performance &amp; Governance</h2>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <th className="py-2 pr-3">Facility</th>
                    <th className="py-2 pr-3">Owner</th>
                    <th className="py-2 pr-3 text-right">Cap</th>
                    <th className="py-2 pr-3 text-right">Bookings</th>
                    <th className="py-2 pr-3 text-right">Gross Rev</th>
                    <th className="py-2 pr-3 text-right">Avg Occ</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {overview.facility_performance.map((f) => (
                    <tr key={f.lot_id}>
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold text-[#101828]">{f.lot_name}</div>
                        <div className="text-xs text-slate-500">
                          {f.area} · {f.lot_type} · {formatInr(f.price_per_hour)}/hr
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 text-slate-700">{f.owner_name ?? 'Platform Seeded'}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{f.capacity}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">
                        {f.total_bookings} ({f.completed_bookings}✓ / {f.cancelled_bookings}✕)
                      </td>
                      <td className="py-2.5 pr-3 text-right font-semibold tabular-nums">{formatInr(f.gross_revenue_inr)}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">
                        {f.avg_occupancy_pct !== null ? `${f.avg_occupancy_pct}%` : '—'}
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`inline-block rounded-md border px-2 py-0.5 text-xs font-semibold ${
                            f.is_active
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-rose-200 bg-rose-50 text-rose-700'
                          }`}
                        >
                          {f.is_active ? 'Active' : 'Suspended'}
                        </span>
                      </td>
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          disabled={busyKey === `lot-${f.lot_id}`}
                          onClick={() => handleToggleFacility(f.lot_id, !f.is_active)}
                          className="rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-[#101828] hover:bg-slate-50 disabled:opacity-50"
                        >
                          {f.is_active ? 'Suspend' : 'Activate'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {overview && activeTab === 'cancellations' && (
        <div className="mt-6 space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="text-xs font-semibold uppercase text-slate-500">Cancellation Rate</div>
              <div className="mt-2 text-2xl font-extrabold text-[#101828] tabular-nums">
                {overview.cancellation_analytics.cancellation_rate_pct}%
              </div>
              <p className="mt-1 text-xs text-slate-500">
                {overview.cancellation_analytics.total_cancellations} cancelled bookings
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="text-xs font-semibold uppercase text-slate-500">No-Show Rate</div>
              <div className="mt-2 text-2xl font-extrabold text-[#101828] tabular-nums">
                {overview.cancellation_analytics.no_show_rate_pct}%
              </div>
              <p className="mt-1 text-xs text-slate-500">
                {overview.cancellation_analytics.total_no_shows} no-show reservations
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="text-xs font-semibold uppercase text-slate-500">Refunds Issued</div>
              <div className="mt-2 text-2xl font-extrabold text-rose-700 tabular-nums">
                {formatInr(overview.cancellation_analytics.total_refunds_inr)}
              </div>
              <p className="mt-1 text-xs text-slate-500">Across cancellations &amp; incidents</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="text-xs font-semibold uppercase text-slate-500">Cancellation Fees</div>
              <div className="mt-2 text-2xl font-extrabold text-[#101828] tabular-nums">
                {formatInr(overview.cancellation_analytics.total_cancellation_fees_inr)}
              </div>
              <p className="mt-1 text-xs text-slate-500">
                {overview.cancellation_analytics.incidents_count} reported incidents
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-5">
              <h2 className="text-lg font-bold text-[#101828]">Cancellation Breakdown by Type</h2>
              {overview.cancellation_analytics.breakdown_by_type.length === 0 ? (
                <p className="mt-4 text-sm text-slate-500">No cancellations or no-shows recorded.</p>
              ) : (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                        <th className="py-2 pr-3">Type</th>
                        <th className="py-2 pr-3 text-right">Count</th>
                        <th className="py-2 pr-3 text-right">Refunded</th>
                        <th className="py-2 text-right">Fee</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {overview.cancellation_analytics.breakdown_by_type.map((b) => (
                        <tr key={b.cancellation_type}>
                          <td className="py-2.5 pr-3 font-medium text-[#101828]">{b.cancellation_type}</td>
                          <td className="py-2.5 pr-3 text-right tabular-nums">{b.count}</td>
                          <td className="py-2.5 pr-3 text-right tabular-nums">{formatInr(b.refund_amount_inr)}</td>
                          <td className="py-2.5 text-right tabular-nums">{formatInr(b.fee_amount_inr)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-7">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-amber-600" />
                <h2 className="text-lg font-bold text-[#101828]">Suspicious Activity Signals</h2>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Flags derived strictly from repeated payment failures, frequent no-shows, or excessive cancellations.
              </p>
              {overview.suspicious_activities.length === 0 ? (
                <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
                  No suspicious user activity signals currently triggered.
                </div>
              ) : (
                <div className="mt-4 space-y-3">
                  {overview.suspicious_activities.map((sig, idx) => (
                    <div
                      key={`${sig.user_id}-${sig.signal_type}-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/50 p-3.5"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-[#101828]">{sig.user_name}</span>
                          <span className="text-xs text-slate-500">{sig.user_email}</span>
                          <span
                            className={`rounded border px-2 py-0.5 text-[11px] font-semibold uppercase ${
                              sig.severity === 'high'
                                ? 'border-rose-200 bg-rose-50 text-rose-700'
                                : 'border-amber-200 bg-amber-100 text-amber-800'
                            }`}
                          >
                            {sig.severity}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-700">{sig.detail}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setUserSearch(sig.user_email);
                          setActiveTab('users');
                        }}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#101828] hover:bg-slate-50"
                      >
                        Review Account
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-6">
            <h2 className="text-lg font-bold text-[#101828]">Reported Incidents &amp; Facility Issues</h2>
            {overview.reported_issues.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500">No facility cancellation incidents logged.</p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                      <th className="py-2 pr-3">Booking</th>
                      <th className="py-2 pr-3">Facility</th>
                      <th className="py-2 pr-3">Type &amp; Reason</th>
                      <th className="py-2 pr-3 text-right">Refund</th>
                      <th className="py-2 text-right">Review Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {overview.reported_issues.map((inc) => (
                      <tr key={inc.id}>
                        <td className="py-2.5 pr-3 font-mono text-xs font-semibold text-[#101828]">
                          {inc.booking_reference ?? `#${inc.booking_id}`}
                        </td>
                        <td className="py-2.5 pr-3 font-medium text-[#101828]">{inc.lot_name}</td>
                        <td className="py-2.5 pr-3">
                          <div className="text-xs font-semibold text-slate-700">{inc.incident_type}</div>
                          <div className="text-xs text-slate-500">{inc.reason}</div>
                        </td>
                        <td className="py-2.5 pr-3 text-right tabular-nums">{formatInr(inc.refund_amount_inr)}</td>
                        <td className="py-2.5 text-right">
                          <select
                            aria-label={`Incident ${inc.id} status`}
                            disabled={busyKey === `inc-${inc.id}`}
                            value={inc.status}
                            onChange={(e) =>
                              handleUpdateIncidentStatus(
                                inc.id,
                                e.target.value as 'recorded' | 'under_review' | 'resolved',
                              )
                            }
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-[#101828]"
                          >
                            <option value="recorded">Recorded</option>
                            <option value="under_review">Under Review</option>
                            <option value="resolved">Resolved</option>
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {overview && activeTab === 'users' && (
        <div className="mt-6 space-y-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-[#101828]">User &amp; Owner Governance</h2>
                <p className="text-xs text-slate-500">
                  Manage driver, owner, and administrator accounts. Self-suspension and self-demotion are blocked.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Search name or email…"
                    className="rounded-lg border border-slate-200 bg-white py-1.5 pl-9 pr-3 text-sm text-[#101828]"
                  />
                </div>
                <select
                  aria-label="Filter role"
                  value={userRoleFilter}
                  onChange={(e) => setUserRoleFilter(e.target.value as 'all' | 'driver' | 'owner' | 'admin')}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-[#101828]"
                >
                  <option value="all">All Roles</option>
                  <option value="driver">Drivers</option>
                  <option value="owner">Owners</option>
                  <option value="admin">Admins</option>
                </select>
                <select
                  aria-label="Filter status"
                  value={userStatusFilter}
                  onChange={(e) => setUserStatusFilter(e.target.value as 'all' | 'active' | 'suspended')}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-[#101828]"
                >
                  <option value="all">All Statuses</option>
                  <option value="active">Active</option>
                  <option value="suspended">Suspended</option>
                </select>
              </div>
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <th className="py-2 pr-3">Account</th>
                    <th className="py-2 pr-3">Role</th>
                    <th className="py-2 pr-3">Email</th>
                    <th className="py-2 pr-3">Tier &amp; Points</th>
                    <th className="py-2 pr-3 text-right">Bookings / Lots</th>
                    <th className="py-2 pr-3 text-right">Total Spent</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredUsers.map((u) => {
                    const isSelf = u.id === authUser.id;
                    return (
                      <tr key={u.id}>
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold text-[#101828]">
                            {u.name} {isSelf ? <span className="text-xs text-[#008C99]">(You)</span> : null}
                          </div>
                          <div className="text-xs text-slate-500">{u.email}</div>
                        </td>
                        <td className="py-2.5 pr-3">
                          <select
                            aria-label={`Role for ${u.email}`}
                            disabled={isSelf || busyKey === `user-role-${u.id}`}
                            value={u.role === 'user' ? 'driver' : u.role}
                            onChange={(e) =>
                              handleChangeUserRole(u, e.target.value as 'driver' | 'owner' | 'admin')
                            }
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-[#101828] disabled:bg-slate-100"
                          >
                            <option value="driver">Driver</option>
                            <option value="owner">Owner</option>
                            <option value="admin">Admin</option>
                          </select>
                        </td>
                        <td className="py-2.5 pr-3">
                          <span
                            className={`inline-block rounded-md border px-2 py-0.5 text-xs font-semibold ${
                              u.email_verified
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'border-amber-200 bg-amber-50 text-amber-800'
                            }`}
                          >
                            {u.email_verified ? 'Verified' : 'Unverified'}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 text-xs text-slate-700 capitalize">
                          {u.membership_tier} · {u.reward_points_balance} pts
                        </td>
                        <td className="py-2.5 pr-3 text-right tabular-nums">
                          {u.bookings_count} / {u.owned_lots_count}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-semibold tabular-nums">
                          {formatInr(u.total_spent_inr)}
                        </td>
                        <td className="py-2.5 pr-3">
                          <span
                            className={`inline-block rounded-md border px-2 py-0.5 text-xs font-semibold ${
                              u.is_active
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'border-rose-200 bg-rose-50 text-rose-700'
                            }`}
                          >
                            {u.is_active ? 'Active' : 'Suspended'}
                          </span>
                        </td>
                        <td className="py-2.5 text-right">
                          <button
                            type="button"
                            disabled={isSelf || busyKey === `user-status-${u.id}`}
                            onClick={() => handleToggleUserStatus(u)}
                            className="rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-[#101828] hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {u.is_active ? 'Suspend' : 'Activate'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-6">
            <div className="flex items-center gap-2">
              <Activity className="h-5 w-5 text-[#008C99]" />
              <h2 className="text-lg font-bold text-[#101828]">Recent Marketplace Bookings Monitor</h2>
            </div>
            {overview.recent_bookings.length === 0 ? (
              <p className="mt-4 text-sm text-slate-500">No bookings recorded yet.</p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                      <th className="py-2 pr-3">Reference</th>
                      <th className="py-2 pr-3">Driver</th>
                      <th className="py-2 pr-3">Facility</th>
                      <th className="py-2 pr-3">Vehicle</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3 text-right">Amount</th>
                      <th className="py-2 text-right">Refund</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {overview.recent_bookings.map((b) => (
                      <tr key={b.id}>
                        <td className="py-2.5 pr-3 font-mono text-xs font-semibold text-[#101828]">
                          {b.booking_reference}
                        </td>
                        <td className="py-2.5 pr-3">
                          <div className="font-medium text-[#101828]">{b.driver_name}</div>
                          <div className="text-xs text-slate-500">{b.driver_email}</div>
                        </td>
                        <td className="py-2.5 pr-3 text-slate-700">{b.lot_name}</td>
                        <td className="py-2.5 pr-3 uppercase text-xs text-slate-600">{b.vehicle_type}</td>
                        <td className="py-2.5 pr-3">
                          <span className={`inline-block rounded-md border px-2 py-0.5 text-xs font-semibold ${statusBadgeClass(b.status)}`}>
                            {b.status}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 text-right font-semibold tabular-nums">
                          {formatInr(b.total_amount_inr)}
                        </td>
                        <td className="py-2.5 text-right tabular-nums text-rose-700">
                          {b.refund_amount_inr > 0 ? formatInr(b.refund_amount_inr) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
