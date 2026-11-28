import type { AuthUser } from '../types/parking';

interface NavbarProps {
  activeView:
    | 'home'
    | 'results'
    | 'details'
    | 'dashboard'
    | 'auth'
    | 'owner'
    | 'admin'
    | 'bookings'
    | 'rewards'
    | 'verify-email';
  hasResults: boolean;
  authUser: AuthUser | null;
  onNavigateHome: (sectionId?: string) => void;
  onNavigateResults: () => void;
  onNavigateDashboard: () => void;
  onNavigateBookings: () => void;
  onNavigateRewards: () => void;
  onNavigateOwner: () => void;
  onNavigateAdmin: () => void;
  onNavigateAuth: () => void;
  onLogout: () => void;
  onSearchClick: () => void;
}

export function Navbar({
  activeView,
  hasResults,
  authUser,
  onNavigateHome,
  onNavigateResults,
  onNavigateDashboard,
  onNavigateBookings,
  onNavigateRewards,
  onNavigateOwner,
  onNavigateAdmin,
  onNavigateAuth,
  onLogout,
  onSearchClick,
}: NavbarProps) {
  const firstName = authUser ? authUser.name.split(/\s+/)[0] : '';

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-8 px-6 py-4">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onNavigateHome('top');
          }}
          className="whitespace-nowrap shrink-0 text-xl font-bold tracking-tight text-[#101828]"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          Park<span className="text-[#00B8C8]">Pulse</span>
        </a>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          <a
            href="#how-it-works"
            onClick={(e) => {
              e.preventDefault();
              onNavigateHome('how-it-works');
            }}
            className="whitespace-nowrap shrink-0 transition-colors hover:text-[#101828]"
          >
            How It Works
          </a>
          <a
            href="#lot-directory"
            onClick={(e) => {
              e.preventDefault();
              onNavigateHome('lot-directory');
            }}
            className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#101828] ${
              activeView === 'home' ? '' : 'text-slate-600'
            }`}
          >
            Lot Directory
          </a>
          <button
            type="button"
            onClick={onNavigateDashboard}
            className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#101828] ${
              activeView === 'dashboard' ? 'font-semibold text-[#008C99]' : ''
            }`}
          >
            AI Predictions
          </button>
          {hasResults && (
            <button
              type="button"
              onClick={onNavigateResults}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#101828] ${
                activeView === 'results' ? 'font-semibold text-[#008C99]' : ''
              }`}
            >
              Search Results
            </button>
          )}
          {authUser && (
            <button
              type="button"
              onClick={onNavigateBookings}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#101828] ${
                activeView === 'bookings' ? 'font-semibold text-[#008C99]' : ''
              }`}
            >
              My Bookings
            </button>
          )}
          <button
            type="button"
            onClick={onNavigateRewards}
            className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#101828] ${
              activeView === 'rewards' ? 'font-semibold text-[#008C99]' : ''
            }`}
          >
            {authUser ? `Rewards (${authUser.reward_points_balance} pts)` : 'Rewards'}
          </button>
          <button
            type="button"
            onClick={onNavigateOwner}
            className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#101828] ${
              activeView === 'owner' ? 'font-semibold text-[#008C99]' : ''
            }`}
          >
            Owner Portal
          </button>
          {authUser?.role === 'admin' && (
            <button
              type="button"
              onClick={onNavigateAdmin}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#101828] ${
                activeView === 'admin' ? 'font-semibold text-[#008C99]' : ''
              }`}
            >
              Admin
            </button>
          )}
          {!authUser ? (
            <button
              type="button"
              onClick={onNavigateAuth}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-[#101828] ${
                activeView === 'auth' ? 'font-semibold text-[#008C99]' : ''
              }`}
            >
              Sign In
            </button>
          ) : (
            <button
              type="button"
              onClick={onLogout}
              title={`Signed in as ${authUser.name} (${authUser.role})`}
              className="whitespace-nowrap shrink-0 transition-colors hover:text-[#101828]"
            >
              Sign Out ({firstName})
            </button>
          )}
        </nav>

        <div className="flex items-center gap-2.5 shrink-0">
          {authUser && activeView !== 'bookings' && (
            <button
              type="button"
              onClick={onNavigateBookings}
              className="md:hidden whitespace-nowrap shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-[#101828]"
            >
              Bookings
            </button>
          )}
          {activeView !== 'rewards' && (
            <button
              type="button"
              onClick={onNavigateRewards}
              className="md:hidden whitespace-nowrap shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-[#101828]"
            >
              Rewards
            </button>
          )}
          {activeView !== 'owner' && (
            <button
              type="button"
              onClick={onNavigateOwner}
              className="md:hidden whitespace-nowrap shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-[#101828]"
            >
              Owner
            </button>
          )}
          {authUser?.role === 'admin' && activeView !== 'admin' && (
            <button
              type="button"
              onClick={onNavigateAdmin}
              className="md:hidden whitespace-nowrap shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-[#101828]"
            >
              Admin
            </button>
          )}
          {!authUser ? (
            <button
              type="button"
              onClick={onNavigateAuth}
              className="md:hidden whitespace-nowrap shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-[#101828]"
            >
              Sign In
            </button>
          ) : (
            <button
              type="button"
              onClick={onLogout}
              className="md:hidden whitespace-nowrap shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-[#101828]"
            >
              Sign Out
            </button>
          )}
          <button
            type="button"
            onClick={onSearchClick}
            className="whitespace-nowrap shrink-0 rounded-lg bg-[#101828] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1D2939] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#00D4E5]"
          >
            Search Parking
          </button>
        </div>
      </div>
    </header>
  );
}
