import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Award,
  Coins,
  Crown,
  Gift,
  History,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { fetchLoyaltyPolicy, fetchMyLoyaltyProfile } from '../api/client';
import type {
  AuthUser,
  CustomerLoyaltyProfileResponse,
  LoyaltyPolicySummary,
} from '../types/parking';

interface RewardsHubViewProps {
  authUser: AuthUser | null;
  authLoading: boolean;
  onRequireAuth: () => void;
  onBackToHome: () => void;
  onInspectLot: (lotId: number) => void;
  onProfileSynced?: (userPartial: { membership_tier: string; reward_points_balance: number }) => void;
}

const TIER_STYLES: Record<
  string,
  { badge: string; accent: string; ring: string; bar: string }
> = {
  bronze: {
    badge: 'border-amber-300 bg-amber-50 text-amber-900',
    accent: 'text-amber-800',
    ring: 'border-amber-200',
    bar: 'bg-amber-600',
  },
  silver: {
    badge: 'border-slate-300 bg-slate-100 text-slate-800',
    accent: 'text-slate-700',
    ring: 'border-slate-300',
    bar: 'bg-slate-600',
  },
  gold: {
    badge: 'border-yellow-400 bg-yellow-50 text-yellow-900',
    accent: 'text-yellow-800',
    ring: 'border-yellow-300',
    bar: 'bg-yellow-500',
  },
  platinum: {
    badge: 'border-cyan-300 bg-cyan-50 text-[#008C99]',
    accent: 'text-[#008C99]',
    ring: 'border-[#00B8C8]/50',
    bar: 'bg-[#00B8C8]',
  },
};

const ENTRY_TYPE_META: Record<string, { label: string; badgeClass: string }> = {
  earn_completed: {
    label: 'Points Earned',
    badgeClass: 'border-emerald-200 bg-emerald-50 text-[#16A34A]',
  },
  redeem_hold: {
    label: 'Points Redeemed',
    badgeClass: 'border-amber-200 bg-amber-50 text-amber-900',
  },
  redeem_restore: {
    label: 'Points Restored',
    badgeClass: 'border-cyan-200 bg-cyan-50 text-[#008C99]',
  },
  tier_upgrade: {
    label: 'Tier Upgrade',
    badgeClass: 'border-indigo-200 bg-indigo-50 text-indigo-800',
  },
};

export function RewardsHubView({
  authUser,
  authLoading,
  onRequireAuth,
  onBackToHome,
  onInspectLot,
  onProfileSynced,
}: RewardsHubViewProps) {
  const [profile, setProfile] = useState<CustomerLoyaltyProfileResponse | null>(null);
  const [publicPolicy, setPublicPolicy] = useState<LoyaltyPolicySummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadRewards() {
    setLoading(true);
    setError(null);
    try {
      if (authUser) {
        const res = await fetchMyLoyaltyProfile();
        setProfile(res);
        setPublicPolicy(res.policy);
        onProfileSynced?.({
          membership_tier: res.membership_tier,
          reward_points_balance: res.reward_points_balance,
        });
      } else {
        setProfile(null);
        const pol = await fetchLoyaltyPolicy();
        setPublicPolicy(pol);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load rewards and membership details.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!authLoading) {
      loadRewards();
    }
  }, [authUser?.id, authLoading]);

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

  const activePolicy = profile?.policy ?? publicPolicy;
  const tierKey = (profile?.membership_tier || 'bronze').toLowerCase();
  const tierStyle = TIER_STYLES[tierKey] ?? TIER_STYLES.bronze;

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
            Rewards &amp; Membership Tiers
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Earn points on completed parking stays, unlock automatic tier discounts, and redeem credits toward future bookings.
          </p>
        </div>

        <button
          type="button"
          onClick={loadRewards}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-[#101828] hover:bg-[#F5F7FA]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="mt-6 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {!authUser ? (
        <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
          <div className="flex flex-wrap items-center justify-between gap-6">
            <div className="max-w-xl">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#008C99]">
                <Crown className="h-4 w-4" />
                <span>ParkPulse Loyalty Program</span>
              </div>
              <h2 className="mt-2 text-xl font-bold text-[#101828]">
                Sign In to Track Your Membership Tier &amp; Points Wallet
              </h2>
              <p className="mt-2 text-xs leading-relaxed text-slate-600">
                New accounts start at Bronze with basic reward points and upgrade automatically to Silver, Gold, and Platinum as you complete reservations.
              </p>
            </div>
            <button
              type="button"
              onClick={onRequireAuth}
              className="rounded-lg bg-[#101828] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#1D2939]"
            >
              Sign In / Register
            </button>
          </div>
        </div>
      ) : profile ? (
        <>
          {/* Top Membership & Wallet Cards */}
          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Membership Tier & Progress */}
            <div className={`rounded-2xl border bg-white p-6 lg:col-span-7 ${tierStyle.ring}`}>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-bold uppercase tracking-wide ${tierStyle.badge}`}
                  >
                    <Award className="h-3.5 w-3.5" />
                    {profile.tier_label} Member
                  </span>
                  <h2 className="mt-3 text-xl font-bold text-[#101828]">
                    {profile.discount_pct > 0
                      ? `${profile.discount_pct}% Automatic Parking Discount`
                      : 'Basic Reward Points Active'}
                  </h2>
                  <p className="mt-1 text-xs text-slate-500">
                    {profile.completed_bookings_count} eligible completed{' '}
                    {profile.completed_bookings_count === 1 ? 'booking' : 'bookings'}
                    {profile.membership_upgraded_at
                      ? ` · Upgraded ${new Date(profile.membership_upgraded_at).toLocaleDateString()}`
                      : ''}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] px-4 py-3 text-right">
                  <span className="block text-[11px] font-medium text-slate-500">
                    Total Loyalty Savings
                  </span>
                  <span className="font-mono text-xl font-bold tabular-nums text-[#16A34A]">
                    ₹{profile.total_loyalty_savings_inr.toFixed(2)}
                  </span>
                  <span className="block font-mono text-[10px] text-slate-500 tabular-nums">
                    Tier ₹{profile.total_tier_savings_inr.toFixed(2)} + Pts ₹
                    {profile.total_points_savings_inr.toFixed(2)}
                  </span>
                </div>
              </div>

              {/* Tier Progress Bar */}
              <div className="mt-6 rounded-xl border border-slate-200 bg-[#F5F7FA] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  {profile.next_tier_label ? (
                    <>
                      <span className="font-semibold text-[#101828]">
                        Progress to {profile.next_tier_label} Tier
                      </span>
                      <span className="font-mono font-semibold text-[#008C99] tabular-nums">
                        {profile.bookings_to_next_tier} more completed{' '}
                        {profile.bookings_to_next_tier === 1 ? 'booking' : 'bookings'} needed (
                        {profile.completed_bookings_count}/{profile.next_tier_min_bookings})
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="font-semibold text-[#101828]">
                        Highest Membership Tier Unlocked
                      </span>
                      <span className="font-mono font-semibold text-[#008C99]">
                        Platinum · {profile.discount_pct}% max discount
                      </span>
                    </>
                  )}
                </div>

                <div className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className={`h-full rounded-full transition-all ${tierStyle.bar}`}
                    style={{ width: `${Math.min(100, Math.max(4, profile.progress_pct))}%` }}
                  />
                </div>

                <div className="mt-2.5 flex items-center gap-1.5 text-[11px] text-slate-600">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#008C99]" />
                  <span>
                    Downgrade protection active: existing members keep their earned tier even if qualification thresholds adjust.
                  </span>
                </div>
              </div>
            </div>

            {/* Reward Points Wallet */}
            <div className="rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#008C99]">
                    <Coins className="h-4 w-4" />
                    Reward Points Wallet
                  </span>
                  <div className="mt-2 font-mono text-3xl font-bold tabular-nums text-[#101828]">
                    {profile.reward_points_balance}{' '}
                    <span className="text-base font-semibold text-slate-500">pts</span>
                  </div>
                  <p className="mt-1 font-mono text-xs font-semibold text-[#16A34A] tabular-nums">
                    Redeemable value: ₹{profile.points_value_inr.toFixed(2)}
                  </p>
                </div>
                <Gift className="h-7 w-7 text-[#00B8C8]" />
              </div>

              <div className="mt-5 grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-3">
                  <span className="text-slate-500">Lifetime Earned</span>
                  <p className="mt-1 font-mono text-base font-bold text-[#101828] tabular-nums">
                    +{profile.lifetime_points_earned} pts
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-3">
                  <span className="text-slate-500">Lifetime Redeemed</span>
                  <p className="mt-1 font-mono text-base font-bold text-[#101828] tabular-nums">
                    {profile.lifetime_points_redeemed} pts
                  </p>
                </div>
              </div>

              <p className="mt-4 text-[11px] leading-relaxed text-slate-500">
                Points can be applied directly during checkout on parking charges. ParkPulse convenience fees are excluded from discounts and point earning.
              </p>
            </div>
          </div>

          {/* Retention & Favorite Facilities */}
          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-5">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#008C99]">
                <TrendingUp className="h-4 w-4" />
                <span>Retention &amp; Activity Summary</span>
              </div>
              <h2 className="mt-1.5 text-base font-bold text-[#101828]">
                {profile.retention.status_label}
              </h2>

              <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-3.5">
                  <span className="text-slate-500">Last 30 Days</span>
                  <p className="mt-1 font-mono text-xl font-bold text-[#101828] tabular-nums">
                    {profile.retention.bookings_last_30_days}
                  </p>
                  <span className="text-[11px] text-slate-500">confirmed/completed stays</span>
                </div>
                <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-3.5">
                  <span className="text-slate-500">Last Booking</span>
                  <p className="mt-1 font-mono text-xl font-bold text-[#101828] tabular-nums">
                    {profile.retention.days_since_last_booking === null
                      ? '—'
                      : profile.retention.days_since_last_booking === 0
                        ? 'Today'
                        : `${profile.retention.days_since_last_booking}d ago`}
                  </p>
                  <span className="text-[11px] text-slate-500">recency indicator</span>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-6 lg:col-span-7">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-[#101828]">Favorite Parking Facilities</h2>
                  <p className="text-xs text-slate-500">
                    Your most frequently booked Greater Noida locations for fast repeat reservations.
                  </p>
                </div>
                <Sparkles className="h-4 w-4 text-[#008C99]" />
              </div>

              {profile.retention.favorite_facilities.length === 0 ? (
                <div className="mt-4 rounded-xl border border-slate-200 bg-[#F5F7FA] px-4 py-6 text-center text-xs text-slate-500">
                  Complete your first parking reservation to build your quick-rebook favorites list.
                </div>
              ) : (
                <div className="mt-4 space-y-2.5">
                  {profile.retention.favorite_facilities.map((fav) => (
                    <div
                      key={fav.lot_id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-[#F5F7FA] px-4 py-3"
                    >
                      <div>
                        <p className="text-xs font-bold text-[#101828]">{fav.lot_name}</p>
                        <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500">
                          <MapPin className="h-3 w-3 shrink-0" />
                          <span>{fav.lot_area}</span>
                          <span>·</span>
                          <span className="font-mono font-semibold text-[#008C99]">
                            {fav.visit_count} {fav.visit_count === 1 ? 'visit' : 'visits'}
                          </span>
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onInspectLot(fav.lot_id)}
                        className="rounded-lg bg-[#101828] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1D2939]"
                      >
                        Inspect &amp; Rebook
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      ) : null}

      {/* Configurable Membership Tiers & Policy Matrix */}
      {activePolicy && (
        <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-[#101828]">
                Membership Tiers &amp; Reward Rules
              </h2>
              <p className="mt-1 text-xs text-slate-500">{activePolicy.policy_summary}</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-[#F5F7FA] px-3 py-1.5 font-mono text-[11px] text-slate-700">
              Earn: 1 pt / ₹{activePolicy.inr_per_point_earned.toFixed(0)} · Redeem: 100 pts = ₹
              {activePolicy.inr_per_100_points_redeemed.toFixed(2)} (min {activePolicy.min_redeem_points} pts)
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {activePolicy.tiers.map((tier) => {
              const isCurrent = profile?.membership_tier === tier.tier;
              const style = TIER_STYLES[tier.tier] ?? TIER_STYLES.bronze;
              return (
                <div
                  key={tier.tier}
                  className={`rounded-xl border p-4 ${
                    isCurrent ? 'border-[#00B8C8] bg-cyan-50/40' : 'border-slate-200 bg-[#F5F7FA]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`rounded-md border px-2 py-0.5 text-[11px] font-bold ${style.badge}`}
                    >
                      {tier.label}
                    </span>
                    {isCurrent && (
                      <span className="text-[11px] font-bold text-[#008C99]">Current Tier</span>
                    )}
                  </div>
                  <div className="mt-3 font-mono text-xl font-bold text-[#101828]">
                    {tier.discount_pct > 0 ? `${tier.discount_pct}% Off` : 'Base Earn'}
                  </div>
                  <p className="mt-1 text-xs font-medium text-slate-700">{tier.benefits}</p>
                  <p className="mt-2 font-mono text-[11px] text-slate-500">
                    {tier.min_completed_bookings === 0
                      ? 'Default on registration'
                      : `${tier.min_completed_bookings}+ completed bookings`}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Reward Points & Tier Activity Ledger */}
      {authUser && profile && (
        <div className="mt-6 rounded-2xl border border-slate-200 bg-white">
          <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-6 py-4">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-[#008C99]" />
              <div>
                <h2 className="text-base font-bold text-[#101828]">
                  Reward Points &amp; Tier Activity History
                </h2>
                <p className="text-xs text-slate-500">
                  Chronological ledger of points earned on checkout, redemptions, restorations, and automatic tier upgrades.
                </p>
              </div>
            </div>
          </div>

          {profile.transactions.length === 0 ? (
            <div className="px-6 py-10 text-center text-xs text-slate-500">
              No loyalty transactions yet. Complete a confirmed reservation to earn your first reward points.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-[#F5F7FA] font-semibold text-slate-600">
                    <th className="px-6 py-3">Timestamp</th>
                    <th className="px-4 py-3">Activity</th>
                    <th className="px-4 py-3">Booking</th>
                    <th className="px-4 py-3">Details</th>
                    <th className="px-4 py-3 text-right">Points</th>
                    <th className="px-6 py-3 text-right">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {profile.transactions.map((tx) => {
                    const meta = ENTRY_TYPE_META[tx.entry_type] ?? {
                      label: tx.entry_type,
                      badgeClass: 'border-slate-200 bg-slate-100 text-slate-700',
                    };
                    return (
                      <tr key={tx.id} className="hover:bg-[#F5F7FA]/70">
                        <td className="px-6 py-3 font-mono text-slate-600 tabular-nums">
                          {new Date(tx.created_at).toLocaleString()}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
                          >
                            {meta.label}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-mono font-semibold text-[#101828]">
                          {tx.booking_reference ?? '—'}
                        </td>
                        <td className="px-4 py-3 text-slate-700">{tx.description}</td>
                        <td
                          className={`px-4 py-3 text-right font-mono font-bold tabular-nums ${
                            tx.points_delta > 0
                              ? 'text-[#16A34A]'
                              : tx.points_delta < 0
                                ? 'text-amber-700'
                                : 'text-slate-500'
                          }`}
                        >
                          {tx.points_delta > 0 ? `+${tx.points_delta}` : tx.points_delta}
                        </td>
                        <td className="px-6 py-3 text-right font-mono font-semibold text-[#101828] tabular-nums">
                          {tx.balance_after} pts
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
