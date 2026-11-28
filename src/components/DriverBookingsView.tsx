import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Award,
  CalendarClock,
  CheckCircle2,
  Clock,
  Coins,
  CreditCard,
  MapPin,
  QrCode,
  RefreshCw,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import {
  cancelBooking,
  fetchCancellationPreview,
  fetchMyBookings,
  fetchMyPayments,
  fetchPaymentConfig,
  payBooking,
} from '../api/client';
import type {
  AuthUser,
  BookingRecord,
  CancellationPreviewResponse,
  DriverBookingsListResponse,
  PaymentConfigResponse,
  PaymentHistoryResponse,
} from '../types/parking';
import { runRazorpayCheckoutFlow } from '../utils/razorpayCheckout';
import { QrCodeDisplay } from './QrCodeDisplay';

interface DriverBookingsViewProps {
  authUser: AuthUser | null;
  authLoading: boolean;
  onRequireAuth: () => void;
  onBackToHome: () => void;
  onInspectLot: (lotId: number) => void;
  onOpenRewards?: () => void;
  onUserLoyaltyRefresh?: () => void;
}

type CategoryTab = 'all' | 'active' | 'upcoming' | 'completed' | 'cancelled' | 'payments';

const STATUS_STYLE: Record<string, { label: string; badgeClass: string }> = {
  held: { label: 'Temporary Hold', badgeClass: 'border-amber-300 bg-amber-50 text-amber-900' },
  confirmed: { label: 'Confirmed', badgeClass: 'border-cyan-300 bg-cyan-50 text-[#008C99]' },
  checked_in: { label: 'Checked In', badgeClass: 'border-emerald-300 bg-emerald-50 text-[#16A34A]' },
  completed: { label: 'Completed', badgeClass: 'border-slate-200 bg-slate-100 text-slate-700' },
  cancelled: { label: 'Cancelled', badgeClass: 'border-slate-200 bg-slate-100 text-slate-600' },
  no_show: { label: 'No-Show', badgeClass: 'border-rose-300 bg-rose-50 text-rose-800' },
  expired: { label: 'Hold Expired', badgeClass: 'border-slate-200 bg-slate-100 text-slate-600' },
  failed: { label: 'Payment Failed', badgeClass: 'border-red-200 bg-red-50 text-red-700' },
};

export function DriverBookingsView({
  authUser,
  authLoading,
  onRequireAuth,
  onBackToHome,
  onInspectLot,
  onOpenRewards,
  onUserLoyaltyRefresh,
}: DriverBookingsViewProps) {
  const [data, setData] = useState<DriverBookingsListResponse | null>(null);
  const [paymentsData, setPaymentsData] = useState<PaymentHistoryResponse | null>(null);
  const [paymentConfig, setPaymentConfig] = useState<PaymentConfigResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<CategoryTab>('all');
  const [qrBooking, setQrBooking] = useState<BookingRecord | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // Cancellation preview modal state
  const [cancelTarget, setCancelTarget] = useState<BookingRecord | null>(null);
  const [cancelPreview, setCancelPreview] = useState<CancellationPreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [confirmingCancel, setConfirmingCancel] = useState(false);

  async function loadBookings() {
    if (!authUser) return;
    setLoading(true);
    setPaymentsLoading(true);
    setError(null);
    try {
      const [bookingsRes, paymentsRes] = await Promise.all([
        fetchMyBookings(),
        fetchMyPayments(),
      ]);
      setData(bookingsRes);
      setPaymentsData(paymentsRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load bookings.');
    } finally {
      setLoading(false);
      setPaymentsLoading(false);
    }
  }

  useEffect(() => {
    fetchPaymentConfig()
      .then((cfg) => setPaymentConfig(cfg))
      .catch(() => setPaymentConfig(null));
  }, []);

  useEffect(() => {
    if (authUser) {
      loadBookings();
    } else {
      setData(null);
      setPaymentsData(null);
    }
  }, [authUser]);

  const hasHeldBooking = useMemo(
    () => (data?.bookings ?? []).some((b) => b.status === 'held'),
    [data],
  );

  useEffect(() => {
    if (!hasHeldBooking) return;
    const interval = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(interval);
  }, [hasHeldBooking]);

  const filteredBookings = useMemo(() => {
    const rows = data?.bookings ?? [];
    if (activeTab === 'all' || activeTab === 'payments') return rows;
    return rows.filter((b) => b.display_category === activeTab);
  }, [data, activeTab]);

  async function handleQuickCompleteHold(booking: BookingRecord, outcome: 'success' | 'fail') {
    setBusyId(booking.id);
    setError(null);
    try {
      const updated = await payBooking(booking.id, {
        payment_method: 'test_upi',
        simulate_outcome: outcome,
      });
      await loadBookings();
      onUserLoyaltyRefresh?.();
      if (updated.status === 'confirmed') {
        setQrBooking(updated);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process payment.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleRazorpayPayHold(booking: BookingRecord) {
    setBusyId(booking.id);
    setError(null);
    try {
      const result = await runRazorpayCheckoutFlow(booking.id);
      await loadBookings();
      onUserLoyaltyRefresh?.();
      if (result.status === 'confirmed') {
        setQrBooking(result.booking);
      } else if (result.status === 'failed') {
        setError(result.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to launch Razorpay Test Mode checkout.');
    } finally {
      setBusyId(null);
    }
  }

  async function openCancelPreviewModal(booking: BookingRecord) {
    setCancelTarget(booking);
    setCancelPreview(null);
    setPreviewError(null);
    setCancelReason('');
    setPreviewLoading(true);
    try {
      const preview = await fetchCancellationPreview(booking.id);
      setCancelPreview(preview);
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Unable to load refund calculation.');
    } finally {
      setPreviewLoading(false);
    }
  }

  async function handleConfirmCancel() {
    if (!cancelTarget) return;
    setConfirmingCancel(true);
    setPreviewError(null);
    try {
      await cancelBooking(cancelTarget.id, cancelReason.trim() || 'Cancelled by driver');
      setCancelTarget(null);
      setCancelPreview(null);
      await loadBookings();
      onUserLoyaltyRefresh?.();
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Unable to cancel booking.');
    } finally {
      setConfirmingCancel(false);
    }
  }

  if (authLoading) {
    return (
      <section className="mx-auto max-w-[1200px] px-6 py-16">
        <div className="rounded-2xl border border-slate-200 bg-white p-8">
          <div className="h-6 w-52 animate-pulse rounded bg-slate-200" />
          <div className="mt-4 h-4 w-80 animate-pulse rounded bg-slate-100" />
        </div>
      </section>
    );
  }

  if (!authUser) {
    return (
      <section className="mx-auto max-w-[760px] px-6 py-16">
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center sm:p-10">
          <CalendarClock className="mx-auto h-10 w-10 text-[#008C99]" />
          <h1 className="mt-4 text-2xl font-bold text-[#101828]">Sign In to View Your Reservations</h1>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-600">
            Access your active temporary holds, confirmed QR parking passes, cancellation deadlines, and simulated refund history.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onRequireAuth}
              className="rounded-lg bg-[#101828] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#1D2939]"
            >
              Sign In / Register
            </button>
            <button
              type="button"
              onClick={onBackToHome}
              className="rounded-lg border border-slate-200 bg-white px-5 py-2.5 text-sm font-semibold text-[#101828] hover:bg-[#F5F7FA]"
            >
              Explore Parking Lots
            </button>
          </div>
        </div>
      </section>
    );
  }

  const summary = data?.summary;
  const policy = data?.policy;

  return (
    <section className="mx-auto max-w-[1200px] px-6 py-10 sm:py-12">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <button
            type="button"
            onClick={onBackToHome}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#008C99] hover:text-[#101828]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Parking Search
          </button>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-[#101828] sm:text-3xl">
            My Parking Reservations
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Signed in as {authUser.name} ({authUser.email}) ·{' '}
            {paymentConfig?.razorpay_enabled
              ? 'Razorpay Test Mode & test refunds active'
              : 'All payments & refunds run in Test Mode'}
          </p>
        </div>

        <button
          type="button"
          onClick={loadBookings}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-[#101828] hover:bg-[#F5F7FA]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Membership & Rewards Strip */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-cyan-200 bg-cyan-50/60 px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-bold capitalize text-[#101828]">
            <Award className="h-3.5 w-3.5 text-[#008C99]" />
            {authUser.membership_tier} Tier
          </span>
          <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-[#101828] tabular-nums">
            <Coins className="h-3.5 w-3.5 text-[#008C99]" />
            {authUser.reward_points_balance} reward points
          </span>
          <span className="text-slate-600">
            Earn 1 pt per ₹10 parking on stay completion · 100 pts = ₹10.00 credit
          </span>
        </div>
        {onOpenRewards && (
          <button
            type="button"
            onClick={onOpenRewards}
            className="rounded-lg bg-[#101828] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1D2939]"
          >
            Open Rewards Hub
          </button>
        )}
      </div>

      {/* Policy Banner */}
      {policy && (
        <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-slate-200 bg-[#F5F7FA] px-4 py-3 text-xs text-slate-700">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#008C99]" />
          <span>
            <strong className="font-semibold text-[#101828]">Cancellation &amp; No-Show Policy:</strong>{' '}
            {policy.policy_summary}
          </span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Active / Holds</p>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#008C99]">
            {summary?.active_count ?? 0}
          </p>
          <p className="mt-1 text-xs text-slate-500">Pending holds &amp; live stays</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Upcoming</p>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#101828]">
            {summary?.upcoming_count ?? 0}
          </p>
          <p className="mt-1 text-xs text-slate-500">Confirmed QR passes ready</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Completed</p>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#16A34A]">
            {summary?.completed_count ?? 0}
          </p>
          <p className="mt-1 text-xs text-slate-500">Checked-out stays</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Net Test-Mode Spend</p>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#101828]">
            ₹{(summary?.total_spent_inr ?? 0).toFixed(2)}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            Refunded: ₹{(summary?.total_refunded_inr ?? 0).toFixed(2)} (Test Mode)
          </p>
        </div>
      </div>

      {error && (
        <div className="mt-6 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Filter Tabs */}
      <div className="mt-6 flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-white p-1.5">
        {(
          [
            ['all', 'All Reservations'],
            ['active', 'Active'],
            ['upcoming', 'Upcoming'],
            ['completed', 'Completed'],
            ['cancelled', 'Cancelled / No-Show'],
            ['payments', 'Payment History'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setActiveTab(key)}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
              activeTab === key
                ? 'bg-[#101828] text-white'
                : 'text-slate-600 hover:bg-[#F5F7FA] hover:text-[#101828]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Payment History Tab View */}
      {activeTab === 'payments' ? (
        <div className="mt-6 space-y-5">
          {paymentsLoading && !paymentsData ? (
            <div className="h-44 animate-pulse rounded-xl border border-slate-200 bg-white" />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs font-medium text-slate-500">Total Charged</p>
                  <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[#101828]">
                    ₹{(paymentsData?.summary.total_charged_inr ?? 0).toFixed(2)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {paymentsData?.summary.succeeded_charges_count ?? 0} succeeded charges
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs font-medium text-slate-500">Total Refunded</p>
                  <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[#16A34A]">
                    ₹{(paymentsData?.summary.total_refunded_inr ?? 0).toFixed(2)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {paymentsData?.summary.refunds_count ?? 0} refunds processed
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs font-medium text-slate-500">Net Paid</p>
                  <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[#008C99]">
                    ₹{(paymentsData?.summary.net_paid_inr ?? 0).toFixed(2)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500">Charges minus refunds</p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs font-medium text-slate-500">Failed Attempts</p>
                  <p className="mt-1 font-mono text-xl font-bold tabular-nums text-[#DC2626]">
                    {paymentsData?.summary.failed_charges_count ?? 0}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {paymentsData?.summary.total_transactions ?? 0} total ledger events
                  </p>
                </div>
              </div>

              {(paymentsData?.transactions.length ?? 0) === 0 ? (
                <div className="rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center">
                  <CreditCard className="mx-auto h-8 w-8 text-slate-400" />
                  <h2 className="mt-3 text-base font-bold text-[#101828]">No payment transactions yet</h2>
                  <p className="mt-1 text-xs text-slate-500">
                    Razorpay Test Mode orders, captures, failures, and cancellation refunds will appear here.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
                  <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                    <thead className="bg-[#F5F7FA] text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      <tr>
                        <th className="px-4 py-3">Date</th>
                        <th className="px-4 py-3">Booking</th>
                        <th className="px-4 py-3">Type &amp; Gateway</th>
                        <th className="px-4 py-3">Gateway IDs</th>
                        <th className="px-4 py-3 text-right">Amount</th>
                        <th className="px-4 py-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {paymentsData!.transactions.map((tx) => (
                        <tr key={tx.id} className="hover:bg-[#F5F7FA]/60">
                          <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-slate-600">
                            {new Date(tx.created_at).toLocaleString([], {
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-mono font-semibold text-[#101828]">{tx.booking_reference}</p>
                            <p className="text-[11px] text-slate-500">{tx.lot_name}</p>
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-semibold capitalize text-[#101828]">
                              {tx.transaction_type} ·{' '}
                              {tx.gateway === 'razorpay' ? 'Razorpay Test' : 'Simulated Test'}
                            </p>
                            <p className="font-mono text-[11px] text-slate-500">{tx.payment_method}</p>
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-slate-600">
                            <p>{tx.payment_reference}</p>
                            {tx.gateway_order_id && (
                              <p className="text-slate-400">Order: {tx.gateway_order_id}</p>
                            )}
                            {tx.gateway_refund_id && (
                              <p className="text-[#16A34A]">Refund: {tx.gateway_refund_id}</p>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right font-mono font-bold tabular-nums text-[#101828]">
                            {tx.transaction_type === 'refund' ? '-' : ''}₹{tx.total_amount_inr.toFixed(2)}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                                tx.status.includes('succeeded') || tx.status.includes('refunded')
                                  ? 'border-emerald-200 bg-emerald-50 text-[#16A34A]'
                                  : tx.status.includes('failed')
                                    ? 'border-red-200 bg-red-50 text-red-700'
                                    : 'border-slate-200 bg-slate-50 text-slate-600'
                              }`}
                            >
                              {tx.status}
                            </span>
                            {tx.failure_reason && (
                              <p className="mt-1 max-w-[220px] text-[11px] text-red-600">{tx.failure_reason}</p>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      ) : (
      /* Bookings List */
      <div className="mt-6 space-y-4">
        {loading && !data ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-32 animate-pulse rounded-xl border border-slate-200 bg-white" />
            ))}
          </div>
        ) : filteredBookings.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white px-6 py-14 text-center">
            <CalendarClock className="mx-auto h-8 w-8 text-slate-400" />
            <h2 className="mt-3 text-base font-bold text-[#101828]">No reservations in this view</h2>
            <p className="mt-1 text-xs text-slate-500">
              Select any Greater Noida facility from search or the lot directory to reserve bookable spaces.
            </p>
            <button
              type="button"
              onClick={onBackToHome}
              className="mt-5 rounded-lg bg-[#101828] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D2939]"
            >
              Find Parking
            </button>
          </div>
        ) : (
          filteredBookings.map((booking) => {
            const st = STATUS_STYLE[booking.status] ?? {
              label: booking.status,
              badgeClass: 'border-slate-200 bg-slate-100 text-slate-700',
            };
            const holdRemainingSec =
              booking.status === 'held' && booking.hold_expires_at
                ? Math.max(0, Math.floor((new Date(booking.hold_expires_at).getTime() - nowMs) / 1000))
                : 0;
            const canCancel = booking.status === 'held' || booking.status === 'confirmed';
            const canShowQr =
              Boolean(booking.qr_token) &&
              (booking.status === 'confirmed' || booking.status === 'checked_in');

            return (
              <article
                key={booking.id}
                className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono font-bold text-[#101828]">
                        {booking.booking_reference}
                      </span>
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${st.badgeClass}`}
                      >
                        {st.label}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-500">
                        {booking.payment_gateway === 'razorpay' ? 'Razorpay Test Mode' : 'Test Mode'}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => onInspectLot(booking.lot_id)}
                      className="mt-2 text-left text-base font-bold text-[#101828] hover:text-[#008C99]"
                    >
                      {booking.lot_name}
                    </button>
                    <p className="mt-0.5 flex items-center gap-1 text-xs text-slate-500">
                      <MapPin className="h-3.5 w-3.5 shrink-0" />
                      {booking.lot_area} · {booking.lot_address}
                    </p>
                    {(booking.space_code || (booking.floor_name && booking.zone_name)) && (
                      <p className="mt-1 text-xs font-semibold text-[#008C99]">
                        {booking.space_code ? `Bay ${booking.space_code}` : ''}
                        {booking.space_code && booking.floor_name ? ' · ' : ''}
                        {booking.floor_name && booking.zone_name
                          ? `${booking.floor_name} · ${booking.zone_name}`
                          : ''}
                        {booking.allocation_mode === 'auto_zone'
                          ? ' · Smart Auto-Assigned'
                          : booking.allocation_mode === 'selected_zone'
                            ? ' · Selected Zone'
                            : booking.allocation_mode === 'numbered_space'
                              ? ' · Selected Bay'
                              : ''}
                      </p>
                    )}
                  </div>

                  <div className="text-left sm:text-right">
                    <span className="text-[11px] text-slate-500">Total (Test Mode)</span>
                    <div className="font-mono text-xl font-bold tabular-nums text-[#101828]">
                      ₹{booking.total_amount_inr.toFixed(2)}
                    </div>
                    <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                      Parking ₹{booking.parking_amount_inr.toFixed(2)} + Fee ₹
                      {booking.convenience_fee_inr.toFixed(2)}
                    </p>
                    {(booking.membership_discount_inr > 0 ||
                      booking.points_discount_inr > 0 ||
                      booking.points_earned > 0) && (
                      <p className="mt-0.5 font-mono text-[11px] text-[#008C99] tabular-nums">
                        {booking.membership_discount_inr > 0
                          ? `Tier -₹${booking.membership_discount_inr.toFixed(2)}`
                          : ''}
                        {booking.membership_discount_inr > 0 && booking.points_discount_inr > 0
                          ? ' · '
                          : ''}
                        {booking.points_discount_inr > 0
                          ? `Pts -₹${booking.points_discount_inr.toFixed(2)} (${booking.points_redeemed} pts)`
                          : ''}
                        {booking.points_earned > 0
                          ? `${
                              booking.membership_discount_inr > 0 || booking.points_discount_inr > 0
                                ? ' · '
                                : ''
                            }+${booking.points_earned} pts earned`
                          : ''}
                      </p>
                    )}
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-[#F5F7FA] p-3.5 text-xs sm:grid-cols-4">
                  <div>
                    <span className="text-slate-500">Arrival</span>
                    <p className="mt-0.5 font-mono font-semibold text-[#101828]">
                      {new Date(booking.start_time).toLocaleString([], {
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
                      {new Date(booking.end_time).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">Spaces &amp; Vehicle</span>
                    <p className="mt-0.5 font-semibold capitalize text-[#101828]">
                      {booking.spaces_reserved}{' '}
                      {booking.spaces_reserved > 1 ? 'spaces' : 'space'} · {booking.vehicle_type}
                      {booking.vehicle_number ? ` (${booking.vehicle_number})` : ''}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">
                      {booking.status === 'confirmed' ? 'Free Cancel Deadline' : 'Receipt / Gate Log'}
                    </span>
                    <p className="mt-0.5 font-mono font-semibold text-[#101828]">
                      {booking.status === 'confirmed'
                        ? new Date(booking.free_cancellation_deadline).toLocaleString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : booking.checked_in_at
                          ? `In ${new Date(booking.checked_in_at).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}`
                          : booking.payment_reference ?? 'Awaiting payment'}
                    </p>
                  </div>
                </div>

                {/* Refund / Cancellation Fee Callout for Cancelled or No-Show */}
                {(booking.status === 'cancelled' || booking.status === 'no_show') &&
                  (booking.payment_reference || booking.refund_reference || booking.cancellation_fee_inr > 0) && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
                      <div className="space-y-0.5">
                        <p className="font-semibold text-[#101828]">
                          {booking.status === 'no_show'
                            ? 'No-Show Policy Applied'
                            : booking.cancelled_by === 'owner'
                              ? 'Cancelled by Facility Owner (Zero Customer Penalty)'
                              : booking.cancellation_type === 'late'
                                ? 'Late Cancellation Applied'
                                : 'Free Cancellation Applied'}
                        </p>
                        {booking.refund_reference && (
                          <p className="font-mono text-[11px] text-slate-500">
                            Refund Ref: {booking.refund_reference} (
                            {booking.razorpay_refund_id ? 'Razorpay Test Mode' : 'Simulated Test Mode'})
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums">
                        <div>
                          <span className="text-[11px] text-slate-500">Penalty Fee</span>
                          <p className="font-bold text-[#101828]">
                            ₹{booking.cancellation_fee_inr.toFixed(2)}
                          </p>
                        </div>
                        <div>
                          <span className="text-[11px] text-slate-500">Test Refund</span>
                          <p className="font-bold text-[#16A34A]">
                            ₹{booking.refund_amount_inr.toFixed(2)}
                          </p>
                        </div>
                      </div>
                    </div>
                  )}

                {/* Actions */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-slate-500">
                    {booking.status === 'held' && holdRemainingSec > 0 && (
                      <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-amber-800">
                        <Clock className="h-3.5 w-3.5" />
                        Hold expires in {String(Math.floor(holdRemainingSec / 60)).padStart(2, '0')}:
                        {String(holdRemainingSec % 60).padStart(2, '0')}
                      </span>
                    )}
                    {booking.status === 'confirmed' && (
                      <span
                        className={`inline-flex items-center gap-1.5 font-medium ${
                          booking.is_free_cancellation_available ? 'text-[#008C99]' : 'text-amber-700'
                        }`}
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        {booking.is_free_cancellation_available
                          ? `Free cancellation available until ${new Date(
                              booking.free_cancellation_deadline,
                            ).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                          : 'Within 30 min of arrival · Late cancellation fee applies'}
                      </span>
                    )}
                    {booking.cancellation_reason && (
                      <span>Reason: {booking.cancellation_reason}</span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {booking.status === 'held' && holdRemainingSec > 0 && paymentConfig?.razorpay_enabled && (
                      <button
                        type="button"
                        disabled={busyId === booking.id}
                        onClick={() => handleRazorpayPayHold(booking)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#101828] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1D2939] disabled:opacity-50"
                      >
                        <CreditCard className="h-3.5 w-3.5 text-[#00D4E5]" />
                        {busyId === booking.id ? 'Opening Razorpay...' : 'Pay via Razorpay (Test)'}
                      </button>
                    )}

                    {booking.status === 'held' &&
                      holdRemainingSec > 0 &&
                      (paymentConfig?.fallback_simulated_enabled ?? true) && (
                        <button
                          type="button"
                          disabled={busyId === booking.id}
                          onClick={() => handleQuickCompleteHold(booking, 'success')}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-[#101828] hover:bg-[#F5F7FA] disabled:opacity-50"
                        >
                          <CreditCard className="h-3.5 w-3.5 text-[#008C99]" />
                          {busyId === booking.id ? 'Processing...' : 'Complete Test Payment'}
                        </button>
                      )}

                    {canShowQr && (
                      <button
                        type="button"
                        onClick={() => setQrBooking(booking)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#101828] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1D2939]"
                      >
                        <QrCode className="h-3.5 w-3.5 text-[#00D4E5]" />
                        View QR Pass
                      </button>
                    )}

                    {canCancel && (
                      <button
                        type="button"
                        disabled={busyId === booking.id}
                        onClick={() => openCancelPreviewModal(booking)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-[#F5F7FA] disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })
        )}
      </div>
      )}

      {/* Cancel Booking & Refund Preview Modal */}
      {cancelTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#101828]/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-preview-title"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-[#008C99]">
                  {cancelTarget.booking_reference} · Refund Preview
                </p>
                <h2 id="cancel-preview-title" className="mt-1 text-lg font-bold text-[#101828]">
                  Cancel Reservation at {cancelTarget.lot_name}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                aria-label="Close cancel modal"
                className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-[#F5F7FA]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {previewLoading ? (
              <div className="mt-5 h-32 animate-pulse rounded-xl bg-slate-100" />
            ) : previewError && !cancelPreview ? (
              <div className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{previewError}</span>
              </div>
            ) : cancelPreview ? (
              <div className="mt-4 space-y-4">
                <div
                  className={`rounded-xl border px-4 py-3 text-xs ${
                    cancelPreview.is_free_cancellation
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                      : 'border-amber-300 bg-amber-50 text-amber-950'
                  }`}
                >
                  <p className="font-bold">
                    {cancelPreview.cancellation_type === 'hold_cancelled'
                      ? 'Unpaid Temporary Hold'
                      : cancelPreview.is_free_cancellation
                        ? 'Eligible for Free Cancellation'
                        : 'Late Cancellation Fee Applies'}
                  </p>
                  <p className="mt-0.5">{cancelPreview.policy_note}</p>
                  <p className="mt-1 font-mono text-[11px]">
                    Free deadline:{' '}
                    {new Date(cancelPreview.free_cancellation_deadline).toLocaleString([], {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </p>
                </div>

                {cancelPreview.status === 'confirmed' && (
                  <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-4 text-xs">
                    <div className="flex justify-between text-slate-600">
                      <span>Parking Charge Paid</span>
                      <span className="font-mono font-semibold text-[#101828] tabular-nums">
                        ₹{cancelPreview.parking_amount_inr.toFixed(2)}
                      </span>
                    </div>
                    <div className="mt-1.5 flex justify-between text-slate-600">
                      <span>ParkPulse Convenience Fee</span>
                      <span className="font-mono font-semibold text-[#101828] tabular-nums">
                        ₹{cancelPreview.convenience_fee_inr.toFixed(2)}
                      </span>
                    </div>
                    <div className="mt-1.5 flex justify-between text-slate-600">
                      <span>
                        Cancellation Fee ({cancelPreview.late_fee_rate_pct}% on parking charge, max ₹
                        {cancelPreview.late_fee_max_inr.toFixed(0)})
                      </span>
                      <span className="font-mono font-semibold text-[#DC2626] tabular-nums">
                        -₹{cancelPreview.cancellation_fee_inr.toFixed(2)}
                      </span>
                    </div>
                    {!cancelPreview.is_free_cancellation && cancelPreview.convenience_fee_inr > 0 && (
                      <div className="mt-1.5 flex justify-between text-slate-500">
                        <span>Convenience Fee Retained (Non-refundable on late cancel)</span>
                        <span className="font-mono tabular-nums">
                          -₹{cancelPreview.convenience_fee_inr.toFixed(2)}
                        </span>
                      </div>
                    )}
                    <div className="mt-2.5 flex justify-between border-t border-slate-200 pt-2.5 text-sm font-bold text-[#101828]">
                      <span>Simulated Refund Total (Test Mode)</span>
                      <span className="font-mono text-[#16A34A] tabular-nums">
                        ₹{cancelPreview.refund_amount_inr.toFixed(2)}
                      </span>
                    </div>
                  </div>
                )}

                <div>
                  <label htmlFor="driver-cancel-reason" className="block text-xs font-semibold text-slate-700">
                    Reason (Optional)
                  </label>
                  <input
                    id="driver-cancel-reason"
                    type="text"
                    maxLength={200}
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="e.g. Change of travel plans"
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-2 text-xs text-[#101828] focus:border-[#00B8C8] focus:bg-white focus:outline-none"
                  />
                </div>

                {previewError && (
                  <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{previewError}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-200 pt-4">
                  <button
                    type="button"
                    onClick={() => setCancelTarget(null)}
                    className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-[#101828] hover:bg-[#F5F7FA]"
                  >
                    Keep Reservation
                  </button>
                  <button
                    type="button"
                    disabled={!cancelPreview.can_cancel || confirmingCancel}
                    onClick={handleConfirmCancel}
                    className="rounded-lg bg-[#DC2626] px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    {confirmingCancel
                      ? 'Cancelling...'
                      : cancelPreview.status === 'confirmed'
                        ? `Confirm Cancel & Refund ₹${cancelPreview.refund_amount_inr.toFixed(2)}`
                        : 'Confirm Hold Cancellation'}
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* QR Pass Modal */}
      {qrBooking && qrBooking.qr_token && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#101828]/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#16A34A]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Verified Booking Pass</span>
                </div>
                <h2 className="mt-1 text-lg font-bold text-[#101828]">{qrBooking.lot_name}</h2>
                <p className="font-mono text-xs text-slate-500">{qrBooking.booking_reference}</p>
              </div>
              <button
                type="button"
                onClick={() => setQrBooking(null)}
                aria-label="Close QR pass"
                className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-[#F5F7FA]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4">
              <QrCodeDisplay
                value={qrBooking.qr_token}
                bookingReference={qrBooking.booking_reference}
                size={210}
              />
              <p className="mt-2.5 text-center text-xs text-slate-600">
                {qrBooking.status === 'checked_in'
                  ? 'Currently Checked In · Present this same QR pass at the exit gate to complete checkout.'
                  : 'Present this opaque pass at the entrance gate for Check-In and again at exit for Check-Out.'}
              </p>
            </div>

            <div className="mt-4 space-y-1.5 rounded-xl border border-slate-200 bg-[#F5F7FA] p-3.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Entry Window</span>
                <span className="font-mono font-semibold text-[#101828]">
                  {new Date(qrBooking.start_time).toLocaleString([], {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Spaces Reserved</span>
                <span className="font-mono font-semibold text-[#101828]">
                  {qrBooking.spaces_reserved} ({qrBooking.vehicle_type})
                </span>
              </div>
              {qrBooking.floor_name && qrBooking.zone_name && (
                <div className="flex justify-between">
                  <span className="text-slate-500">Floor &amp; Zone</span>
                  <span className="font-semibold text-[#101828]">
                    {qrBooking.floor_name} · {qrBooking.zone_name}
                  </span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-slate-500">Free Cancellation Until</span>
                <span className="font-mono font-semibold text-[#008C99]">
                  {new Date(qrBooking.free_cancellation_deadline).toLocaleString([], {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
