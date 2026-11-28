import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CalendarClock,
  Edit3,
  Grid3X3,
  Layers,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Users,
} from 'lucide-react';
import {
  fetchAuthSession,
  fetchOwnerDashboard,
  fetchOwnerRetention,
  resendVerificationEmail,
  toggleOwnerFacilityStatus,
} from '../api/client';
import type {
  AuthUser,
  OwnerDashboardResponse,
  OwnerFacility,
  OwnerRetentionResponse,
} from '../types/parking';
import { AuthView } from './AuthView';
import { FacilityFormModal } from './FacilityFormModal';
import { OwnerBookingsPanel } from './OwnerBookingsPanel';
import { OwnerFloorsZonesPanel } from './OwnerFloorsZonesPanel';
import { OwnerSpacesPanel } from './OwnerSpacesPanel';

interface OwnerDashboardProps {
  authUser: AuthUser | null;
  authLoading: boolean;
  onAuthenticated: (user: AuthUser) => void;
  onSwitchToOwnerAccount: () => Promise<void>;
  onOpenVerifyEmail?: () => void;
  onBackToHome: () => void;
  onFacilitiesChanged?: () => void;
}

export function OwnerDashboard({
  authUser,
  authLoading,
  onAuthenticated,
  onSwitchToOwnerAccount,
  onOpenVerifyEmail,
  onBackToHome,
  onFacilitiesChanged,
}: OwnerDashboardProps) {
  const [dashboard, setDashboard] = useState<OwnerDashboardResponse | null>(null);
  const [retention, setRetention] = useState<OwnerRetentionResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [activeWorkspaceTab, setActiveWorkspaceTab] = useState<
    'facilities' | 'floors' | 'spaces' | 'reservations' | 'ledger'
  >('facilities');
  const [selectedFloorLotId, setSelectedFloorLotId] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingFacility, setEditingFacility] = useState<OwnerFacility | null>(null);
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [resendingVerify, setResendingVerify] = useState(false);
  const [verifyNotice, setVerifyNotice] = useState<string | null>(null);

  async function loadDashboard() {
    setLoading(true);
    setError(null);
    try {
      const [data, retentionData] = await Promise.all([
        fetchOwnerDashboard(),
        fetchOwnerRetention().catch(() => null),
      ]);
      setDashboard(data);
      if (retentionData) {
        setRetention(retentionData);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load owner dashboard.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (authUser?.role === 'owner') {
      loadDashboard();
    } else {
      setDashboard(null);
      setRetention(null);
    }
  }, [authUser]);

  const filteredFacilities = useMemo(() => {
    const list = dashboard?.facilities ?? [];
    const q = searchQuery.trim().toLowerCase();
    return list.filter((item) => {
      if (statusFilter === 'active' && !item.is_active) return false;
      if (statusFilter === 'inactive' && item.is_active) return false;
      if (q) {
        return (
          item.name.toLowerCase().includes(q) ||
          item.area.toLowerCase().includes(q) ||
          item.address.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [dashboard, searchQuery, statusFilter]);

  async function handleToggleStatus(facility: OwnerFacility) {
    setTogglingId(facility.id);
    setError(null);
    try {
      await toggleOwnerFacilityStatus(facility.id, !facility.is_active);
      await loadDashboard();
      onFacilitiesChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update listing status.');
    } finally {
      setTogglingId(null);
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
        initialRole="owner"
        notice="Owner Portal is protected. Sign in or create a Parking Owner account to list and manage facilities."
        onAuthenticated={onAuthenticated}
        onBackToHome={onBackToHome}
      />
    );
  }

  if (authUser.role !== 'owner') {
    return (
      <section className="mx-auto max-w-[760px] px-6 py-16">
        <div className="rounded-2xl border border-slate-200 bg-white p-8 sm:p-10">
          <div className="flex items-start gap-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-[#101828]">Parking Owner Access Required</h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                You are currently signed in as <strong className="font-semibold text-[#101828]">{authUser.name}</strong> ({authUser.email}) with a{' '}
                <strong className="font-semibold text-[#101828]">Driver</strong> account. Owner facility management is restricted to Parking Owner accounts.
              </p>
              <div className="mt-6 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onSwitchToOwnerAccount}
                  className="whitespace-nowrap rounded-lg bg-[#101828] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#1D2939]"
                >
                  Sign Out &amp; Use Owner Account
                </button>
                <button
                  type="button"
                  onClick={onBackToHome}
                  className="whitespace-nowrap rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-[#101828] hover:bg-[#F5F7FA]"
                >
                  Return to Driver Search
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>
    );
  }

  const summary = dashboard?.summary;
  const isOwnerEmailUnverified = authUser.email_verified === false;

  async function handleOwnerResendVerification() {
    setResendingVerify(true);
    setVerifyNotice(null);
    try {
      const res = await resendVerificationEmail();
      setVerifyNotice(
        res.sent
          ? res.message || 'Verification email sent. Check your inbox.'
          : res.error || res.message || 'Unable to send verification email.',
      );
    } catch (err) {
      setVerifyNotice(err instanceof Error ? err.message : 'Unable to send verification email.');
    } finally {
      setResendingVerify(false);
    }
  }

  async function handleOwnerRefreshVerification() {
    try {
      const session = await fetchAuthSession();
      if (session.authenticated && session.user) {
        onAuthenticated(session.user);
        setVerifyNotice(
          session.user.email_verified
            ? 'Email verified! Facility listing is now unlocked.'
            : 'Email is still pending verification.',
        );
      }
    } catch {
      setVerifyNotice('Could not refresh verification status.');
    }
  }

  return (
    <section className="mx-auto max-w-[1200px] px-6 py-10 sm:py-12">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className="font-semibold text-[#008C99]">Owner Portal</span>
            <span aria-hidden="true">·</span>
            <span>{authUser.name}</span>
            <span aria-hidden="true">·</span>
            <span>{authUser.email}</span>
          </div>
          <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-[#101828] sm:text-3xl">
            Parking Facility Dashboard
          </h1>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={loadDashboard}
            disabled={loading}
            className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-[#101828] hover:bg-[#F5F7FA]"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            disabled={isOwnerEmailUnverified}
            title={
              isOwnerEmailUnverified
                ? 'Verify your email address before adding a parking facility.'
                : undefined
            }
            onClick={() => {
              setEditingFacility(null);
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-lg bg-[#101828] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#1D2939] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="h-4 w-4 text-[#00D4E5]" />
            Add Facility
          </button>
        </div>
      </div>

      {isOwnerEmailUnverified && (
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-5 py-4 text-xs text-amber-950">
          <div>
            <p className="text-sm font-bold">Verify your email address to list parking facilities</p>
            <p className="mt-1 text-amber-900">
              Confirm the verification email sent to <strong>{authUser.email}</strong> before publishing new facilities on ParkPulse.
            </p>
            {verifyNotice && <p className="mt-1.5 font-semibold text-[#101828]">{verifyNotice}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={resendingVerify}
              onClick={handleOwnerResendVerification}
              className="rounded-lg border border-amber-300 bg-white px-3 py-2 font-semibold text-amber-950 hover:bg-amber-100 disabled:opacity-50"
            >
              {resendingVerify ? 'Sending...' : 'Resend Verification Email'}
            </button>
            {onOpenVerifyEmail && (
              <button
                type="button"
                onClick={onOpenVerifyEmail}
                className="rounded-lg border border-amber-300 bg-white px-3 py-2 font-semibold text-amber-950 hover:bg-amber-100"
              >
                Enter Token
              </button>
            )}
            <button
              type="button"
              onClick={handleOwnerRefreshVerification}
              className="rounded-lg bg-[#101828] px-3 py-2 font-semibold text-white hover:bg-[#1D2939]"
            >
              Refresh Status
            </button>
          </div>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mt-6 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* 4-Card KPI Strip */}
      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Listed Facilities</p>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#101828]">
            {loading && !summary ? '—' : summary?.total_facilities ?? 0}
          </p>
          <p className="mt-1.5 text-xs tabular-nums text-slate-500">
            {summary
              ? `${summary.active_facilities} active · ${summary.inactive_facilities} inactive · ${summary.total_floors ?? 0} floors · ${summary.total_zones ?? 0} zones`
              : 'Loading facility counts'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Total Parking Capacity</p>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#101828]">
            {loading && !summary ? '—' : `${summary?.total_capacity ?? 0} slots`}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">
            Combined physical capacity across your lots
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Bookable Capacity</p>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#008C99]">
            {loading && !summary ? '—' : `${summary?.total_bookable_capacity ?? 0} slots`}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">
            Configured for general capacity reservations
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Reservations &amp; Owner Earnings</p>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#101828]">
            {summary?.booking_stats.total_bookings ?? 0}{' '}
            <span className="text-sm font-semibold text-[#16A34A]">
              · ₹{(summary?.booking_stats.total_revenue_inr ?? 0).toFixed(0)}
            </span>
          </p>
          <p className="mt-1.5 text-xs tabular-nums text-slate-500">
            {summary?.booking_stats.upcoming_bookings ?? 0} upcoming ·{' '}
            {summary?.booking_stats.occupied_spaces ?? 0} spaces occupied
          </p>
        </div>
      </div>

      {/* Workspace Tabs */}
      <div className="mt-6 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-1.5">
        {(
          [
            ['facilities', 'Facilities'],
            ['floors', 'Floors & Zones'],
            ['spaces', 'Numbered Spaces'],
            ['reservations', 'Reservations & QR Gate'],
            ['ledger', 'Revenue Ledger'],
          ] as const
        ).map(([tabKey, tabLabel]) => (
          <button
            key={tabKey}
            type="button"
            onClick={() => setActiveWorkspaceTab(tabKey)}
            className={`whitespace-nowrap rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
              activeWorkspaceTab === tabKey
                ? 'bg-[#101828] text-white'
                : 'text-slate-600 hover:bg-[#F5F7FA] hover:text-[#101828]'
            }`}
          >
            {tabLabel}
          </button>
        ))}
      </div>

      {activeWorkspaceTab === 'floors' ? (
        <OwnerFloorsZonesPanel
          facilities={dashboard?.facilities ?? []}
          selectedLotId={selectedFloorLotId}
          onSelectLotId={(id) => setSelectedFloorLotId(id)}
          onStructureChanged={() => {
            loadDashboard();
            onFacilitiesChanged?.();
          }}
        />
      ) : activeWorkspaceTab === 'spaces' ? (
        <OwnerSpacesPanel
          facilities={dashboard?.facilities ?? []}
          selectedLotId={selectedFloorLotId}
          onSelectLotId={(id) => setSelectedFloorLotId(id)}
          onSpacesChanged={() => {
            loadDashboard();
            onFacilitiesChanged?.();
          }}
        />
      ) : activeWorkspaceTab !== 'facilities' ? (
        <OwnerBookingsPanel
          mode={activeWorkspaceTab}
          facilities={dashboard?.facilities ?? []}
          onBookingsUpdated={loadDashboard}
        />
      ) : (
        <>
          {/* Facilities Management Table */}
          <div className="mt-6 rounded-2xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-base font-bold text-[#101828]">Your Parking Facilities</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Edit details, adjust bookable capacity, or pause/activate public listings.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by name or sector..."
                className="w-56 rounded-lg border border-slate-200 bg-[#F5F7FA] py-1.5 pl-8 pr-3 text-xs text-[#101828] placeholder:text-slate-400 focus:border-[#00B8C8] focus:bg-white focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-[#F5F7FA] p-1">
              {(['all', 'active', 'inactive'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setStatusFilter(tab)}
                  className={`whitespace-nowrap rounded-md px-3 py-1 text-xs font-semibold capitalize transition-colors ${
                    statusFilter === tab
                      ? 'bg-white text-[#101828] shadow-sm'
                      : 'text-slate-600 hover:text-[#101828]'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>
        </div>

        {loading && !dashboard ? (
          <div className="space-y-3 p-6">
            {[1, 2, 3].map((row) => (
              <div key={row} className="h-12 animate-pulse rounded-lg bg-slate-100" />
            ))}
          </div>
        ) : filteredFacilities.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#F5F7FA] text-[#101828]">
              <Building2 className="h-6 w-6 text-[#008C99]" />
            </div>
            <h3 className="mt-4 text-base font-bold text-[#101828]">
              {(dashboard?.facilities.length ?? 0) === 0
                ? 'No parking facilities listed yet'
                : 'No facilities match your filter'}
            </h3>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
              {(dashboard?.facilities.length ?? 0) === 0
                ? 'Add your first parking lot with location coordinates, total capacity, bookable capacity, hourly rate, and operating hours.'
                : 'Try clearing the search query or switching the active status filter.'}
            </p>
            {(dashboard?.facilities.length ?? 0) === 0 && (
              <button
                type="button"
                disabled={isOwnerEmailUnverified}
                onClick={() => {
                  setEditingFacility(null);
                  setModalOpen(true);
                }}
                className="mt-5 inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-[#101828] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1D2939] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Plus className="h-4 w-4 text-[#00D4E5]" />
                {isOwnerEmailUnverified ? 'Verify Email to Add Facility' : 'Add Your First Facility'}
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-[#F5F7FA] text-xs font-semibold text-slate-600">
                  <th className="px-6 py-3">Facility</th>
                  <th className="px-4 py-3">Type &amp; Vehicles</th>
                  <th className="px-4 py-3">Operating Hours</th>
                  <th className="px-4 py-3 text-right">Capacity</th>
                  <th className="px-4 py-3 text-right">Bookable</th>
                  <th className="px-4 py-3 text-right">Hourly Rate</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-6 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredFacilities.map((lot) => (
                  <tr key={lot.id} className="transition-colors hover:bg-[#F5F7FA]/70">
                    <td className="px-6 py-3.5">
                      <p className="font-semibold text-[#101828]">{lot.name}</p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {lot.area} · {lot.address}
                        {(lot.floors_count ?? 0) > 0
                          ? ` · ${lot.floors_count} ${lot.floors_count === 1 ? 'floor' : 'floors'}, ${lot.zones_count ?? 0} zones`
                          : ' · Single general pool'}
                      </p>
                    </td>
                    <td className="px-4 py-3.5 text-xs text-slate-600">
                      <span className="capitalize">{lot.lot_type}</span>
                      <span aria-hidden="true"> · </span>
                      <span>
                        {lot.supported_vehicles === 'both'
                          ? 'Car & Bike'
                          : lot.supported_vehicles === 'car'
                            ? 'Car Only'
                            : 'Bike Only'}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-xs tabular-nums text-slate-600">
                      {lot.is_24_hours ? 'Open 24 Hours' : `${lot.opening_time} – ${lot.closing_time}`}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-xs font-semibold tabular-nums text-[#101828]">
                      {lot.capacity}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-xs font-semibold tabular-nums text-[#008C99]">
                      {lot.bookable_capacity}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-xs font-semibold tabular-nums text-[#101828]">
                      ₹{lot.price_per_hour}/hr
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                          lot.is_active ? 'text-[#16A34A]' : 'text-slate-500'
                        }`}
                      >
                        <span
                          className={`h-2 w-2 rounded-full ${
                            lot.is_active ? 'bg-[#16A34A]' : 'bg-slate-400'
                          }`}
                          aria-hidden="true"
                        />
                        {lot.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="px-6 py-3.5 text-right">
                      <div className="inline-flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedFloorLotId(lot.id);
                            setActiveWorkspaceTab('floors');
                          }}
                          className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#008C99] hover:border-[#00B8C8] hover:bg-[#F5F7FA]"
                        >
                          <Layers className="h-3 w-3" />
                          Floors
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedFloorLotId(lot.id);
                            setActiveWorkspaceTab('spaces');
                          }}
                          className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#101828] hover:border-[#00B8C8] hover:bg-[#F5F7FA]"
                        >
                          <Grid3X3 className="h-3 w-3 text-[#008C99]" />
                          Bays
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingFacility(lot);
                            setModalOpen(true);
                          }}
                          className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#101828] hover:bg-[#F5F7FA]"
                        >
                          <Edit3 className="h-3 w-3" />
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={togglingId === lot.id}
                          onClick={() => handleToggleStatus(lot)}
                          className={`whitespace-nowrap rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                            lot.is_active
                              ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                              : 'border-[#00B8C8] bg-[#00D4E5]/10 text-[#008C99] hover:bg-[#00D4E5]/20'
                          }`}
                        >
                          {togglingId === lot.id
                            ? 'Updating...'
                            : lot.is_active
                              ? 'Deactivate'
                              : 'Activate'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Live Booking Activity Summary Card */}
      <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F5F7FA] text-[#101828]">
              <CalendarClock className="h-5 w-5 text-[#008C99]" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#101828]">Booking Activity &amp; Capacity Holds</h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                {summary?.booking_stats.empty_state_message ??
                  'No reservations yet. Driver bookings, temporary holds, and test-mode ledger earnings will appear here once drivers book your facilities.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 text-xs tabular-nums text-slate-600">
            <div>
              <span className="block text-slate-400">Active / Holds</span>
              <span className="font-mono text-sm font-semibold text-[#101828]">
                {summary?.booking_stats.active_reservations ?? 0}
              </span>
            </div>
            <div>
              <span className="block text-slate-400">Upcoming</span>
              <span className="font-mono text-sm font-semibold text-[#101828]">
                {summary?.booking_stats.upcoming_bookings ?? 0}
              </span>
            </div>
            <div>
              <span className="block text-slate-400">Owner Earnings</span>
              <span className="font-mono text-sm font-semibold text-[#16A34A]">
                ₹{(summary?.booking_stats.total_revenue_inr ?? 0).toFixed(2)}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setActiveWorkspaceTab('reservations')}
              className="rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-1.5 text-xs font-semibold text-[#101828] hover:border-[#00B8C8]"
            >
              Manage Reservations
            </button>
          </div>
        </div>
      </div>

      {/* Customer Retention & Loyalty Mix Summary */}
      <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F5F7FA] text-[#101828]">
              <Users className="h-5 w-5 text-[#008C99]" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[#101828]">
                Customer Retention &amp; Membership Mix
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                {retention?.empty_state_message ||
                  'Repeat customer bookings and driver membership tier distribution across your facilities will appear here.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 text-xs tabular-nums text-slate-600">
            <div>
              <span className="block text-slate-400">Unique Drivers</span>
              <span className="font-mono text-sm font-semibold text-[#101828]">
                {retention?.total_unique_drivers ?? 0}
              </span>
            </div>
            <div>
              <span className="block text-slate-400">Repeat Drivers</span>
              <span className="font-mono text-sm font-semibold text-[#008C99]">
                {retention?.repeat_drivers_count ?? 0}
              </span>
            </div>
            <div>
              <span className="block text-slate-400">Repeat Rate</span>
              <span className="font-mono text-sm font-semibold text-[#16A34A]">
                {(retention?.repeat_booking_rate_pct ?? 0).toFixed(1)}%
              </span>
            </div>
          </div>
        </div>

        {retention && retention.total_unique_drivers > 0 && (
          <div className="mt-5 grid grid-cols-1 gap-4 border-t border-slate-100 pt-4 lg:grid-cols-12">
            <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-4 lg:col-span-5">
              <span className="text-xs font-semibold text-[#101828]">
                Driver Tier Breakdown
              </span>
              <div className="mt-3 grid grid-cols-2 gap-2.5 text-xs">
                {(['bronze', 'silver', 'gold', 'platinum'] as const).map((tierName) => (
                  <div
                    key={tierName}
                    className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2"
                  >
                    <span className="font-medium capitalize text-slate-700">{tierName}</span>
                    <span className="font-mono font-bold text-[#101828] tabular-nums">
                      {retention.tier_breakdown?.[tierName] ?? 0}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-4 lg:col-span-7">
              <span className="text-xs font-semibold text-[#101828]">
                Top Repeat Facilities
              </span>
              {retention.top_repeat_facilities.length === 0 ? (
                <p className="mt-3 text-xs text-slate-500">No facility booking data yet.</p>
              ) : (
                <div className="mt-2.5 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-1.5 font-semibold">Facility</th>
                        <th className="py-1.5 text-right font-semibold">Bookings</th>
                        <th className="py-1.5 text-right font-semibold">Repeat Drivers</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/70">
                      {retention.top_repeat_facilities.map((row) => (
                        <tr key={row.lot_id}>
                          <td className="py-2 font-medium text-[#101828]">{row.lot_name}</td>
                          <td className="py-2 text-right font-mono tabular-nums text-slate-700">
                            {row.total_bookings}
                          </td>
                          <td className="py-2 text-right font-mono font-semibold tabular-nums text-[#008C99]">
                            {row.repeat_drivers}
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
      </div>
        </>
      )}

      {modalOpen && (
        <FacilityFormModal
          facility={editingFacility}
          onClose={() => {
            setModalOpen(false);
            setEditingFacility(null);
          }}
          onSaved={async () => {
            setModalOpen(false);
            setEditingFacility(null);
            await loadDashboard();
            onFacilitiesChanged?.();
          }}
        />
      )}
    </section>
  );
}
