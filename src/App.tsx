import { Suspense, lazy, useEffect, useState } from 'react';
import {
  discoverParkingLots,
  fetchAuthSession,
  fetchLots,
  fetchRecentSearches,
  logoutAccount,
  resendVerificationEmail,
} from './api/client';
import { AuthView } from './components/AuthView';
import { Footer } from './components/Footer';
import { LandingSections } from './components/LandingSections';
import { LotDirectory } from './components/LotDirectory';
import { Navbar } from './components/Navbar';
import { ParkingDetails, type SelectedLotContext } from './components/ParkingDetails';
import { haversineMeters, type UserCoordinates } from './components/ParkingMap';
import { SearchForm } from './components/SearchForm';
import { SearchResults } from './components/SearchResults';
import { VerifyEmailView } from './components/VerifyEmailView';
import heroParkingImg from './assets/images/hero_parking_plaza_1794584550117.jpg';
import type { AuthResponse, AuthUser, DiscoverParams, DiscoverResponse, SearchRecord } from './types/parking';

const AdminDashboard = lazy(() =>
  import('./components/AdminDashboard').then((m) => ({ default: m.AdminDashboard })),
);
const DriverBookingsView = lazy(() =>
  import('./components/DriverBookingsView').then((m) => ({ default: m.DriverBookingsView })),
);
const OwnerDashboard = lazy(() =>
  import('./components/OwnerDashboard').then((m) => ({ default: m.OwnerDashboard })),
);
const PredictionDashboard = lazy(() =>
  import('./components/PredictionDashboard').then((m) => ({ default: m.PredictionDashboard })),
);
const RewardsHubView = lazy(() =>
  import('./components/RewardsHubView').then((m) => ({ default: m.RewardsHubView })),
);

function ViewLoadingFallback() {
  return (
    <section className="mx-auto max-w-[1200px] px-6 py-16">
      <div className="rounded-2xl border border-slate-200 bg-white p-8">
        <div className="h-6 w-48 animate-pulse rounded bg-slate-200" />
        <div className="mt-4 h-4 w-72 animate-pulse rounded bg-slate-100" />
      </div>
    </section>
  );
}

function readInitialVerifyRoute(): { isVerifyRoute: boolean; token: string | null } {
  if (typeof window === 'undefined') {
    return { isVerifyRoute: false, token: null };
  }
  const cleanPath = window.location.pathname.replace(/\/+$/, '');
  const params = new URLSearchParams(window.location.search);
  const queryToken = params.get('token') || params.get('verify_token');
  const isVerifyRoute = cleanPath === '/verify-email' || params.has('verify_token');
  return {
    isVerifyRoute,
    token: isVerifyRoute && queryToken ? queryToken.trim() : null,
  };
}

export default function App() {
  const [initialVerifyRoute] = useState(readInitialVerifyRoute);
  const [verifyInitialToken, setVerifyInitialToken] = useState<string | null>(
    initialVerifyRoute.token,
  );
  const [recentSearches, setRecentSearches] = useState<SearchRecord[]>([]);
  const [heroImageFailed, setHeroImageFailed] = useState(false);
  const [userCoords, setUserCoords] = useState<UserCoordinates | null>(null);

  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [verifyBannerSending, setVerifyBannerSending] = useState(false);
  const [verifyBannerMessage, setVerifyBannerMessage] = useState<string | null>(null);
  const [verifyBannerError, setVerifyBannerError] = useState<string | null>(null);

  const [activeView, setActiveView] = useState<
    | 'home'
    | 'results'
    | 'details'
    | 'dashboard'
    | 'auth'
    | 'owner'
    | 'admin'
    | 'bookings'
    | 'rewards'
    | 'verify-email'
  >(() => (initialVerifyRoute.isVerifyRoute ? 'verify-email' : 'home'));
  const [postAuthRedirect, setPostAuthRedirect] = useState<'details' | 'bookings' | 'rewards' | null>(
    null,
  );
  const [detailsReturnView, setDetailsReturnView] = useState<'home' | 'results'>('home');
  const [selectedLot, setSelectedLot] = useState<SelectedLotContext | null>(null);
  const [dashboardLotId, setDashboardLotId] = useState<number | null>(null);
  const [dashboardArrivalTime, setDashboardArrivalTime] = useState<string | null>(null);

  const [discoverParams, setDiscoverParams] = useState<DiscoverParams>({});
  const [discoverData, setDiscoverData] = useState<DiscoverResponse | null>(null);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [discoverError, setDiscoverError] = useState<string | null>(null);

  useEffect(() => {
    fetchRecentSearches(5)
      .then(setRecentSearches)
      .catch(() => {
        // Non-blocking on initial landing load
      });

    if (initialVerifyRoute.isVerifyRoute && window.location.search) {
      window.history.replaceState({}, '', '/verify-email');
    }

    fetchAuthSession()
      .then((session) => {
        setAuthUser(session.authenticated ? session.user : null);
      })
      .catch(() => {
        setAuthUser(null);
      })
      .finally(() => {
        setAuthLoading(false);
      });
  }, [initialVerifyRoute.isVerifyRoute]);

  function refreshAuthSession() {
    fetchAuthSession()
      .then((session) => {
        if (session.authenticated && session.user) {
          setAuthUser(session.user);
        }
      })
      .catch(() => {
        // Ignore transient session refresh failure
      });
  }

  async function runDiscovery(nextParams: DiscoverParams) {
    setDiscoverParams(nextParams);
    setActiveView('results');
    setDiscoverLoading(true);
    setDiscoverError(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });

    try {
      const response = await discoverParkingLots(nextParams);
      setDiscoverData(response);
    } catch (err) {
      setDiscoverError(err instanceof Error ? err.message : 'Unable to load discovery results.');
    } finally {
      setDiscoverLoading(false);
    }
  }

  function handleSearchSavedOrSelected(record: SearchRecord) {
    setRecentSearches((prev) => [record, ...prev.filter((r) => r.id !== record.id)].slice(0, 5));
    runDiscovery({
      search_id: record.id,
      vehicle_type: record.vehicle_type,
      max_walking_distance_m: record.max_walking_distance_m,
      duration_minutes: record.duration_minutes,
      preference: record.preference,
      availability_filter: 'all',
      sort_by: 'preference',
    });
  }

  function navigateHome(sectionId?: string) {
    setActiveView('home');
    if (sectionId) {
      setTimeout(() => {
        if (sectionId === 'top') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }, 40);
    }
  }

  function scrollToSearch() {
    setActiveView('home');
    setTimeout(() => {
      const el = document.getElementById('search-form-card');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        document.getElementById('destination')?.focus();
      }
    }, 40);
  }

  function openLotDetails(lot: SelectedLotContext, returnTo: 'home' | 'results') {
    let enriched: SelectedLotContext = lot;
    const refCoords =
      returnTo === 'results' && discoverData?.geocoding
        ? {
            lat: discoverData.geocoding.latitude,
            lng: discoverData.geocoding.longitude,
          }
        : userCoords
          ? { lat: userCoords.lat, lng: userCoords.lng }
          : null;

    if (enriched.distance_m === undefined && refCoords) {
      const dist = Math.round(
        haversineMeters(refCoords.lat, refCoords.lng, enriched.latitude, enriched.longitude),
      );
      enriched = {
        ...enriched,
        distance_m: dist,
        estimated_walking_minutes: dist > 0 ? Math.max(1, Math.round(dist / 78)) : 1,
      };
    }

    setSelectedLot(enriched);
    setDetailsReturnView(returnTo);
    setActiveView('details');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  const activeDetailsCoords: UserCoordinates | null =
    detailsReturnView === 'results' && discoverData?.geocoding
      ? {
          lat: discoverData.geocoding.latitude,
          lng: discoverData.geocoding.longitude,
          label: discoverData.geocoding.display_name,
          isLiveGps: discoverData.geocoding.source === 'user_coordinates',
        }
      : userCoords;

  function openPredictionDashboard(lotId?: number | null, arrivalTime?: string | null) {
    if (lotId !== undefined) setDashboardLotId(lotId);
    if (arrivalTime !== undefined) setDashboardArrivalTime(arrivalTime);
    setActiveView('dashboard');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function inspectLotById(lotId: number) {
    const fromDiscover = discoverData?.results.find((r) => r.id === lotId);
    if (fromDiscover) {
      openLotDetails(fromDiscover, 'results');
      return;
    }
    try {
      const lots = await fetchLots();
      const matched = lots.find((l) => l.id === lotId);
      if (matched) {
        openLotDetails(matched, 'home');
      }
    } catch {
      navigateHome('lot-directory');
    }
  }

  function handleAuthenticated(user: AuthUser, authResp?: AuthResponse) {
    setAuthUser(user);
    setAuthNotice(null);
    setVerifyBannerMessage(
      authResp?.verification_email_sent ? authResp.message ?? null : null,
    );
    setVerifyBannerError(authResp?.verification_delivery_error ?? null);
    if (postAuthRedirect === 'details' && selectedLot) {
      setPostAuthRedirect(null);
      setActiveView('details');
    } else if (postAuthRedirect === 'bookings') {
      setPostAuthRedirect(null);
      setActiveView('bookings');
    } else if (postAuthRedirect === 'rewards') {
      setPostAuthRedirect(null);
      setActiveView('rewards');
    } else if (user.role === 'admin') {
      setPostAuthRedirect(null);
      setActiveView('admin');
    } else if (user.role === 'owner') {
      setPostAuthRedirect(null);
      setActiveView('owner');
    } else {
      setPostAuthRedirect(null);
      setActiveView('home');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleBannerResendVerification() {
    setVerifyBannerSending(true);
    setVerifyBannerMessage(null);
    setVerifyBannerError(null);
    try {
      const res = await resendVerificationEmail();
      if (res.sent) {
        setVerifyBannerMessage(res.message || 'Verification email sent. Please check your inbox.');
      } else {
        setVerifyBannerError(res.error || res.message || 'Unable to send verification email.');
      }
    } catch (err) {
      setVerifyBannerError(err instanceof Error ? err.message : 'Unable to send verification email.');
    } finally {
      setVerifyBannerSending(false);
    }
  }

  async function handleLogout() {
    await logoutAccount();
    setAuthUser(null);
    setPostAuthRedirect(null);
    setVerifyBannerMessage(null);
    setVerifyBannerError(null);
    if (activeView === 'owner' || activeView === 'admin' || activeView === 'bookings' || activeView === 'rewards') {
      setActiveView('home');
    }
  }

  async function handleSwitchToOwnerAccount() {
    await logoutAccount();
    setAuthUser(null);
    setAuthNotice('Sign in with or register a Parking Owner account to manage your parking facilities.');
    setActiveView('auth');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  return (
    <div id="top" className="min-h-screen bg-[#F5F7FA] text-[#101828]">
      <Navbar
        activeView={activeView}
        hasResults={Boolean(discoverData || discoverLoading || discoverError)}
        authUser={authUser}
        onNavigateHome={navigateHome}
        onNavigateResults={() => {
          setActiveView('results');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onNavigateDashboard={() =>
          openPredictionDashboard(
            selectedLot?.id ?? discoverData?.results[0]?.id ?? 1,
            discoverData?.query.arrival_time ?? null,
          )
        }
        onNavigateBookings={() => {
          setActiveView('bookings');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onNavigateRewards={() => {
          setActiveView('rewards');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onNavigateOwner={() => {
          setActiveView('owner');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onNavigateAdmin={() => {
          setActiveView('admin');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onNavigateAuth={() => {
          setPostAuthRedirect(null);
          setAuthNotice(null);
          setActiveView('auth');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onLogout={handleLogout}
        onSearchClick={scrollToSearch}
      />

      {authUser && authUser.email_verified === false && activeView !== 'verify-email' && (
        <div className="border-b border-amber-200 bg-amber-50">
          <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-3 px-6 py-2.5 text-xs text-amber-950">
            <div>
              <span className="font-semibold">Email verification required:</span>{' '}
              <span>
                Verify <strong>{authUser.email}</strong> before creating parking holds, completing payments, or listing facilities.
              </span>
              {verifyBannerMessage && (
                <span className="ml-2 font-semibold text-emerald-700">{verifyBannerMessage}</span>
              )}
              {verifyBannerError && (
                <span className="ml-2 font-semibold text-red-700">{verifyBannerError}</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={verifyBannerSending}
                onClick={handleBannerResendVerification}
                className="rounded-md border border-amber-300 bg-white px-2.5 py-1 font-semibold text-amber-950 hover:bg-amber-100 disabled:opacity-50"
              >
                {verifyBannerSending ? 'Sending...' : 'Resend Email'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setVerifyInitialToken(null);
                  setActiveView('verify-email');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="rounded-md border border-amber-300 bg-white px-2.5 py-1 font-semibold text-amber-950 hover:bg-amber-100"
              >
                Enter Token
              </button>
              <button
                type="button"
                onClick={refreshAuthSession}
                className="rounded-md bg-[#101828] px-2.5 py-1 font-semibold text-white hover:bg-[#1D2939]"
              >
                Refresh Status
              </button>
            </div>
          </div>
        </div>
      )}

      <main>
        {activeView === 'verify-email' && (
          <VerifyEmailView
            initialToken={verifyInitialToken}
            authUser={authUser}
            onVerified={(verifiedUser) => {
              setAuthUser(verifiedUser);
              setVerifyBannerMessage(null);
              setVerifyBannerError(null);
            }}
            onContinue={() => {
              if (authUser?.role === 'owner') {
                setActiveView('owner');
              } else if (authUser?.role === 'admin') {
                setActiveView('admin');
              } else {
                navigateHome('top');
              }
            }}
            onBackToHome={() => navigateHome('top')}
          />
        )}

        {activeView === 'auth' && (
          <AuthView
            initialMode="login"
            initialRole={authNotice ? 'owner' : 'driver'}
            notice={authNotice}
            onAuthenticated={handleAuthenticated}
            onOpenVerifyEmail={() => {
              setVerifyInitialToken(null);
              setActiveView('verify-email');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onBackToHome={() => navigateHome('top')}
          />
        )}

        {activeView === 'owner' && (
          <Suspense fallback={<ViewLoadingFallback />}>
            <OwnerDashboard
              authUser={authUser}
              authLoading={authLoading}
              onAuthenticated={handleAuthenticated}
              onSwitchToOwnerAccount={handleSwitchToOwnerAccount}
              onOpenVerifyEmail={() => {
                setVerifyInitialToken(null);
                setActiveView('verify-email');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onBackToHome={() => navigateHome('top')}
            />
          </Suspense>
        )}

        {activeView === 'admin' && (
          <Suspense fallback={<ViewLoadingFallback />}>
            <AdminDashboard
              authUser={authUser}
              authLoading={authLoading}
              onAuthenticated={handleAuthenticated}
              onBackToHome={() => navigateHome('top')}
            />
          </Suspense>
        )}

        {activeView === 'dashboard' && (
          <Suspense fallback={<ViewLoadingFallback />}>
            <PredictionDashboard
              initialLotId={dashboardLotId}
              initialArrivalTime={dashboardArrivalTime}
              onBackToHome={() => navigateHome('top')}
              onInspectLot={(lotId) => inspectLotById(lotId)}
            />
          </Suspense>
        )}

        {activeView === 'results' && (
          <SearchResults
            data={discoverData}
            params={discoverParams}
            loading={discoverLoading}
            error={discoverError}
            onParamsChange={(next) => runDiscovery(next)}
            onSelectLotDetails={(lot) => openLotDetails(lot, 'results')}
            onBackToSearch={scrollToSearch}
            onRetry={() => runDiscovery(discoverParams)}
          />
        )}

        {activeView === 'bookings' && (
          <Suspense fallback={<ViewLoadingFallback />}>
            <DriverBookingsView
              authUser={authUser}
              authLoading={authLoading}
              onRequireAuth={() => {
                setPostAuthRedirect('bookings');
                setAuthNotice('Sign in or create an account to view and manage your parking reservations.');
                setActiveView('auth');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onBackToHome={() => navigateHome('top')}
              onInspectLot={(lotId) => inspectLotById(lotId)}
              onOpenRewards={() => {
                setActiveView('rewards');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onUserLoyaltyRefresh={refreshAuthSession}
            />
          </Suspense>
        )}

        {activeView === 'rewards' && (
          <Suspense fallback={<ViewLoadingFallback />}>
            <RewardsHubView
              authUser={authUser}
              authLoading={authLoading}
              onRequireAuth={() => {
                setPostAuthRedirect('rewards');
                setAuthNotice('Sign in or create an account to view your membership tier and reward points wallet.');
                setActiveView('auth');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onBackToHome={() => navigateHome('top')}
              onInspectLot={(lotId) => inspectLotById(lotId)}
              onProfileSynced={(partial) => {
                setAuthUser((prev) => (prev ? { ...prev, ...partial } : prev));
              }}
            />
          </Suspense>
        )}

        {activeView === 'details' && selectedLot && (
          <ParkingDetails
            lot={selectedLot}
            destinationCoords={activeDetailsCoords}
            authUser={authUser}
            initialDurationMinutes={
              detailsReturnView === 'results' ? discoverData?.query.duration_minutes ?? 120 : 120
            }
            initialArrivalTime={
              detailsReturnView === 'results' ? discoverData?.query.arrival_time ?? null : null
            }
            initialVehicleType={
              detailsReturnView === 'results' && discoverParams.vehicle_type === 'bike'
                ? 'bike'
                : 'car'
            }
            backLabel={
              detailsReturnView === 'results' ? 'Back to Search Results' : 'Back to Lot Directory'
            }
            onBack={() => {
              if (detailsReturnView === 'results') {
                setActiveView('results');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              } else {
                navigateHome('lot-directory');
              }
            }}
            onBrowseDirectory={() => navigateHome('lot-directory')}
            onOpenPredictionDashboard={(lotId, arrivalTime) =>
              openPredictionDashboard(lotId, arrivalTime ?? null)
            }
            onRequireAuth={() => {
              setPostAuthRedirect('details');
              setAuthNotice(`Sign in or register a driver account to hold and reserve parking at ${selectedLot.name}.`);
              setActiveView('auth');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onViewMyBookings={() => {
              setActiveView('bookings');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onUserLoyaltyRefresh={refreshAuthSession}
          />
        )}

        {activeView === 'home' && (
          <>
            <section className="mx-auto max-w-[1200px] px-6 pb-16 pt-10 sm:pt-14">
              <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-start">
                <div className="space-y-6 lg:col-span-6">
                  <div>
                    <h1
                      className="text-4xl font-extrabold tracking-tight text-[#101828] sm:text-5xl"
                      style={{ textWrap: 'balance' }}
                    >
                      Find Your Parking Before You Arrive.
                    </h1>
                    <p className="mt-4 max-w-xl text-base leading-relaxed text-slate-600 sm:text-lg">
                      ParkPulse predicts slot availability across Greater Noida markets, transit hubs, campuses, and malls—combining transparent occupancy forecasts with walking distance and pricing preferences.
                    </p>
                  </div>

                  <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                    {!heroImageFailed ? (
                      <img
                        src={heroParkingImg}
                        alt="Modern smart parking plaza with electric cyan wayfinding markers"
                        referrerPolicy="no-referrer"
                        onError={() => setHeroImageFailed(true)}
                        className="aspect-video w-full object-cover"
                      />
                    ) : (
                      <div className="flex aspect-video w-full flex-col items-center justify-center bg-[#101828] p-6 text-center text-white">
                        <span className="text-sm font-semibold text-[#00D4E5]">ParkPulse Urban Mobility</span>
                        <span className="mt-1 text-xs text-slate-300">Greater Noida Parking Intelligence</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="lg:col-span-6">
                  <SearchForm
                    onSearchSaved={handleSearchSavedOrSelected}
                    onOpenResults={handleSearchSavedOrSelected}
                    onCoordinatesDetected={(detected) => {
                      setUserCoords(detected);
                    }}
                    recentSearches={recentSearches}
                  />
                </div>
              </div>
            </section>

            <LandingSections />
            <LotDirectory
              userCoords={userCoords}
              onUserCoordsChange={setUserCoords}
              onSelectLotDetails={(lot) => openLotDetails(lot, 'home')}
            />
          </>
        )}
      </main>

      <Footer onNavigateHome={navigateHome} />
    </div>
  );
}
