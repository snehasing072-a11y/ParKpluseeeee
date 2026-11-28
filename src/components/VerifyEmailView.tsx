import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  MailCheck,
  RefreshCw,
} from 'lucide-react';
import { resendVerificationEmail, verifyEmailToken } from '../api/client';
import type { AuthUser, ResendVerificationResponse } from '../types/parking';

interface VerifyEmailViewProps {
  initialToken?: string | null;
  authUser: AuthUser | null;
  onVerified: (user: AuthUser) => void;
  onContinue: () => void;
  onBackToHome: () => void;
}

function extractTokenInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.includes('token=')) {
    try {
      const parsed = trimmed.startsWith('http')
        ? new URL(trimmed)
        : new URL(trimmed, 'http://localhost');
      const tokenParam = parsed.searchParams.get('token');
      if (tokenParam) return tokenParam.trim();
    } catch {
      // Fallback to manual split if URL parsing fails
      const match = trimmed.match(/[?&]token=([^&#]+)/i);
      if (match?.[1]) return decodeURIComponent(match[1]).trim();
    }
  }
  return trimmed;
}

export function VerifyEmailView({
  initialToken = null,
  authUser,
  onVerified,
  onContinue,
  onBackToHome,
}: VerifyEmailViewProps) {
  const [tokenInput, setTokenInput] = useState(initialToken ?? '');
  const [verifying, setVerifying] = useState(Boolean(initialToken));
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifiedUser, setVerifiedUser] = useState<AuthUser | null>(null);
  const [verifiedMessage, setVerifiedMessage] = useState<string | null>(null);

  const [resendEmailInput, setResendEmailInput] = useState(authUser?.email ?? '');
  const [resending, setResending] = useState(false);
  const [resendResult, setResendResult] = useState<ResendVerificationResponse | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);

  const autoSubmittedTokenRef = useRef<string | null>(null);

  async function runVerification(rawToken: string) {
    const cleanToken = extractTokenInput(rawToken);
    if (cleanToken.length < 16) {
      setVerifying(false);
      setVerifyError('Paste a valid email verification token or link.');
      return;
    }
    setVerifying(true);
    setVerifyError(null);
    try {
      const res = await verifyEmailToken(cleanToken);
      setVerifiedUser(res.user);
      setVerifiedMessage(res.message || 'Email address verified successfully.');
      onVerified(res.user);
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'Unable to verify this email token.');
    } finally {
      setVerifying(false);
    }
  }

  useEffect(() => {
    if (authUser?.email && !resendEmailInput) {
      setResendEmailInput(authUser.email);
    }
  }, [authUser?.email, resendEmailInput]);

  useEffect(() => {
    const cleaned = extractTokenInput(initialToken ?? '');
    if (!cleaned || autoSubmittedTokenRef.current === cleaned) {
      return;
    }
    autoSubmittedTokenRef.current = cleaned;
    setTokenInput(cleaned);
    runVerification(cleaned);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialToken]);

  async function handleTokenSubmit(e: FormEvent) {
    e.preventDefault();
    await runVerification(tokenInput);
  }

  async function handleResend() {
    setResending(true);
    setResendError(null);
    setResendResult(null);
    try {
      const emailToSend = authUser ? undefined : resendEmailInput.trim().toLowerCase();
      const res = await resendVerificationEmail(emailToSend);
      setResendResult(res);
      if (!res.sent && res.error) {
        setResendError(res.error);
      }
    } catch (err) {
      setResendError(err instanceof Error ? err.message : 'Failed to resend verification email.');
    } finally {
      setResending(false);
    }
  }

  const alreadyVerified = Boolean(verifiedUser || authUser?.email_verified);
  const displayUser = verifiedUser ?? authUser;

  return (
    <section className="mx-auto max-w-[720px] px-6 py-12 sm:py-16">
      <button
        type="button"
        onClick={onBackToHome}
        className="mb-6 inline-flex items-center gap-2 text-sm font-medium text-slate-600 transition-colors hover:text-[#101828]"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to ParkPulse
      </button>

      <div className="rounded-2xl border border-slate-200 bg-white p-8">
        <div className="flex items-start gap-4">
          <div
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${
              alreadyVerified ? 'bg-emerald-50 text-emerald-600' : 'bg-[#00D4E5]/15 text-[#008C99]'
            }`}
          >
            {alreadyVerified ? (
              <CheckCircle2 className="h-6 w-6" />
            ) : (
              <MailCheck className="h-6 w-6" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-bold tracking-tight text-[#101828]">
              {alreadyVerified ? 'Email Verified' : 'Verify Your Email Address'}
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
              {alreadyVerified
                ? 'Your account email is verified. You can reserve parking slots, complete payments, and manage facilities.'
                : 'Driver and Parking Owner accounts require a verified email address before creating parking holds, completing payments, or listing new facilities.'}
            </p>
          </div>
        </div>

        {verifying && (
          <div className="mt-6 flex items-center gap-3 rounded-xl border border-cyan-200 bg-cyan-50/70 px-4 py-3 text-sm text-[#101828]">
            <RefreshCw className="h-4 w-4 animate-spin text-[#008C99]" />
            <span>Verifying your email link...</span>
          </div>
        )}

        {alreadyVerified && !verifying && (
          <div className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50 p-5">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
              <div>
                <p className="text-sm font-semibold text-emerald-950">
                  {verifiedMessage || 'Your email address is verified.'}
                </p>
                {displayUser && (
                  <p className="mt-1 text-xs text-emerald-800">
                    Account: <strong>{displayUser.email}</strong> ({displayUser.role === 'owner' ? 'Parking Owner' : displayUser.role})
                  </p>
                )}
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={onContinue}
                className="rounded-lg bg-[#101828] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D2939]"
              >
                Continue to ParkPulse
              </button>
            </div>
          </div>
        )}

        {verifyError && (
          <div
            role="alert"
            className="mt-6 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{verifyError}</span>
          </div>
        )}

        {!alreadyVerified && (
          <form onSubmit={handleTokenSubmit} className="mt-6 space-y-3 rounded-xl border border-slate-200 bg-[#F5F7FA] p-5">
            <label htmlFor="verify-token-input" className="flex items-center gap-2 text-xs font-semibold text-[#101828]">
              <KeyRound className="h-3.5 w-3.5 text-[#008C99]" />
              Verification Token or Link
            </label>
            <p className="text-xs text-slate-500">
              Open the link in your verification email, or paste the verification link or token below.
            </p>
            <div className="flex flex-col gap-2.5 sm:flex-row">
              <input
                id="verify-token-input"
                type="text"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder="Paste verification token or https://.../verify-email?token=..."
                className="flex-1 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-xs text-[#101828] placeholder:font-sans placeholder:text-slate-400 focus:border-[#00B8C8] focus:outline-none"
              />
              <button
                type="submit"
                disabled={verifying || tokenInput.trim().length < 8}
                className="whitespace-nowrap rounded-lg bg-[#101828] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#1D2939] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {verifying ? 'Verifying...' : 'Verify Email'}
              </button>
            </div>
          </form>
        )}

        {!alreadyVerified && (
          <div className="mt-6 space-y-3 rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-bold text-[#101828]">Need a fresh verification link?</h2>
            <p className="text-xs text-slate-600">
              Requesting a new verification link invalidates any previous unused link for your account.
            </p>

            {!authUser && (
              <div>
                <label htmlFor="resend-email-input" className="block text-xs font-semibold text-slate-700">
                  Account Email Address
                </label>
                <input
                  id="resend-email-input"
                  type="email"
                  value={resendEmailInput}
                  onChange={(e) => setResendEmailInput(e.target.value)}
                  placeholder="you@example.com"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-[#F5F7FA] px-3.5 py-2 text-xs text-[#101828] focus:border-[#00B8C8] focus:bg-white focus:outline-none"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={resending || (!authUser && !resendEmailInput.trim().includes('@'))}
                onClick={handleResend}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-[#101828] hover:border-[#00B8C8] hover:bg-[#F5F7FA] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${resending ? 'animate-spin' : ''}`} />
                {resending ? 'Sending...' : 'Resend Verification Email'}
              </button>
              {authUser && (
                <span className="text-xs text-slate-500">
                  Sending to <strong className="text-[#101828]">{authUser.email}</strong>
                </span>
              )}
            </div>

            {resendResult?.sent && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
                {resendResult.message}
              </div>
            )}

            {(resendError || (resendResult && !resendResult.sent)) && (
              <div
                role="alert"
                className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
              >
                <p className="font-semibold">{resendResult?.message || 'Verification email could not be sent.'}</p>
                {resendError && <p className="mt-1">{resendError}</p>}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
