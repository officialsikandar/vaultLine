import React, { useEffect, useState } from 'react';
import { Lock, Eye, EyeOff, ArrowRight, ShieldAlert } from 'lucide-react';
import { inspectInvite, rememberSessionToken, unlockInvite } from '../lib/api.ts';
import type { PublicInviteMeta } from '../types.ts';

interface InviteGateViewProps {
  inviteToken: string;
  onUnlocked: (sessionToken: string) => void;
  onNavigateHome: () => void;
}

export function InviteGateView({
  inviteToken,
  onUnlocked,
  onNavigateHome,
}: InviteGateViewProps) {
  const [meta, setMeta] = useState<PublicInviteMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [chatUsername, setChatUsername] = useState('');
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    inspectInvite(inviteToken)
      .then((data) => {
        if (active) setMeta(data);
      })
      .catch((err: unknown) => {
        if (active) setLoadError(err instanceof Error ? err.message : 'Unable to load invite.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [inviteToken]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (!password) {
      setSubmitError('Please enter the access password.');
      return;
    }
    if (chatUsername.trim().length < 2) {
      setSubmitError('Chat username must be at least 2 characters.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setSubmitError('Please enter a valid email address.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await unlockInvite(inviteToken, {
        password,
        chatUsername: chatUsername.trim(),
        email: email.trim(),
      });
      rememberSessionToken(res.sessionToken);
      onUnlocked(res.sessionToken);
    } catch (err: unknown) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to unlock room.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-[calc(100vh-69px)] max-w-xl items-center px-6 py-12">
      <div className="w-full rounded-xl border border-slate-200 bg-white p-8">
        {loading ? (
          <div className="space-y-4">
            <div className="h-6 w-48 rounded bg-slate-100 animate-pulse" />
            <div className="h-4 w-72 rounded bg-slate-100 animate-pulse" />
            <div className="h-11 w-full rounded-lg bg-slate-100 animate-pulse mt-6" />
            <div className="h-11 w-full rounded-lg bg-slate-100 animate-pulse" />
            <div className="h-11 w-full rounded-lg bg-slate-100 animate-pulse" />
          </div>
        ) : loadError || !meta || meta.revoked || meta.isFull ? (
          <div className="text-center py-4">
            <ShieldAlert className="mx-auto h-8 w-8 text-red-600 mb-3" />
            <h1 className="text-xl font-bold text-slate-900">
              {meta?.revoked
                ? 'Invite Link Revoked'
                : meta?.isFull
                ? 'Room Capacity Reached'
                : 'Invite Unavailable'}
            </h1>
            <p className="mt-2 text-sm text-slate-600">
              {meta?.revoked
                ? 'The room owner has revoked this invite link. Request a new protected link to join.'
                : meta?.isFull
                ? `This room already has ${meta.activeUsersCount} of ${meta.maxUsers} users joined.`
                : loadError || 'This invite link is invalid or has expired.'}
            </p>
            <button
              type="button"
              onClick={onNavigateHome}
              className="mt-6 min-h-10 rounded-lg bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Return Home
            </button>
          </div>
        ) : (
          <>
            <div className="mb-6">
              <div className="flex items-center gap-2 text-xs font-medium text-blue-700 mb-2">
                <Lock className="h-3.5 w-3.5" />
                <span>Password-Protected Private Invite</span>
              </div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 text-balance">
                {meta.roomTitle}
              </h1>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span>Shared by {meta.ownerUsername}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{meta.roomCode}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">
                  {meta.activeUsersCount} / {meta.maxUsers} users
                </span>
                {meta.label && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{meta.label}</span>
                  </>
                )}
              </div>
              <p className="mt-3 text-sm text-slate-600">
                Verify the shared password below. Once verified, you will receive your own unique
                personal URL synced to the conversation history.
              </p>
            </div>

            <form onSubmit={handleUnlock} noValidate className="space-y-4">
              <div>
                <label htmlFor="gate-password" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Room Access Password
                </label>
                <div className="relative">
                  <input
                    id="gate-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password shared with you"
                    required
                    autoFocus
                    className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/15"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="gate-username" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Your Chat Username
                </label>
                <input
                  id="gate-username"
                  type="text"
                  value={chatUsername}
                  onChange={(e) => setChatUsername(e.target.value)}
                  placeholder="How your name appears in chat"
                  required
                  maxLength={60}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/15"
                />
              </div>

              <div>
                <label htmlFor="gate-email" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Your Email Address
                </label>
                <input
                  id="gate-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@domain.com"
                  required
                  className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/15"
                />
              </div>

              {submitError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                  {submitError}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60 transition-colors cursor-pointer"
              >
                <span>{submitting ? 'Verifying & Creating Unique Link...' : 'Unlock & Open My Unique Link'}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
