import React, { useEffect, useState } from 'react';
import { ArrowRight, RefreshCw, AlertTriangle, ExternalLink, Trash2 } from 'lucide-react';
import {
  createRoom,
  fetchHealth,
  forgetSessionToken,
  getSavedSessionTokens,
  lookupSavedSessions,
  rememberSessionToken,
} from '../lib/api.ts';
import type { SavedSessionSummary, ServiceHealthStatus } from '../types.ts';

interface EntryWorkspaceProps {
  onOpenSession: (sessionToken: string) => void;
  savedSectionRef: React.RefObject<HTMLDivElement | null>;
  emailInputRef: React.RefObject<HTMLInputElement | null>;
}

function formatRelativeTime(isoDate: string): string {
  const diffMs = Date.now() - new Date(isoDate).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function EntryWorkspace({
  onOpenSession,
  savedSectionRef,
  emailInputRef,
}: EntryWorkspaceProps) {
  const [email, setEmail] = useState('');
  const [chatUsername, setChatUsername] = useState('');
  const [title, setTitle] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [health, setHealth] = useState<ServiceHealthStatus | null>(null);
  const [savedSessions, setSavedSessions] = useState<SavedSessionSummary[]>([]);
  const [loadingSaved, setLoadingSaved] = useState(true);
  const [savedError, setSavedError] = useState<string | null>(null);

  const loadWorkspaceStatus = async () => {
    setLoadingSaved(true);
    setSavedError(null);
    try {
      const h = await fetchHealth();
      setHealth(h);
      if (h.ok) {
        const tokens = getSavedSessionTokens();
        if (tokens.length > 0) {
          const rows = await lookupSavedSessions(tokens);
          setSavedSessions(rows);
        } else {
          setSavedSessions([]);
        }
      } else {
        setSavedSessions([]);
      }
    } catch (err: unknown) {
      setSavedError(err instanceof Error ? err.message : 'Unable to reach chat service.');
    } finally {
      setLoadingSaved(false);
    }
  };

  useEffect(() => {
    loadWorkspaceStatus();
  }, []);

  const handleLaunchRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setFormError('Please enter a valid email address.');
      return;
    }
    if (chatUsername.trim().length < 2) {
      setFormError('Chat username must be at least 2 characters.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await createRoom({
        email: email.trim(),
        chatUsername: chatUsername.trim(),
        title: title.trim() || undefined,
      });
      rememberSessionToken(res.session.sessionToken);
      onOpenSession(res.session.sessionToken);
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Unable to open chat room.');
      fetchHealth().then(setHealth).catch(() => undefined);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRemoveSaved = (token: string) => {
    forgetSessionToken(token);
    setSavedSessions((prev) => prev.filter((item) => item.sessionToken !== token));
  };

  return (
    <main className="mx-auto max-w-7xl px-6 py-10">
      {health && !health.ok && (
        <div className="mb-8 flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 text-amber-700 shrink-0" />
            <div>
              <h2 className="text-sm font-semibold text-amber-950">
                Chat Sync Service Unavailable
              </h2>
              <p className="mt-1 text-xs text-amber-900">
                Unable to reach the chat sync service right now. Please try reconnecting in a moment.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={loadWorkspaceStatus}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100/60 transition-colors shrink-0 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry Connection
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-start">
        <section className="lg:col-span-6 rounded-xl border border-slate-200 bg-white p-8">
          <div className="mb-6">
            <p className="text-xs font-medium text-blue-700 mb-2">
              Instant Private Workspace
            </p>
            <h1 className="text-3xl font-bold tracking-tight text-slate-900 text-balance">
              Open a private chat room in seconds
            </h1>
            <p className="mt-2.5 text-sm leading-relaxed text-slate-600">
              Enter your email and chat username to start immediately. Share password-protected
              invites whenever you are ready—every recipient receives their own unique link synced
              in real time.
            </p>
          </div>

          <form onSubmit={handleLaunchRoom} noValidate className="space-y-4">
            <div>
              <label htmlFor="entry-email" className="block text-xs font-medium text-slate-700 mb-1.5">
                Email Address
              </label>
              <input
                ref={emailInputRef}
                id="entry-email"
                name="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@domain.com"
                required
                className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/15"
              />
            </div>

            <div>
              <label htmlFor="entry-username" className="block text-xs font-medium text-slate-700 mb-1.5">
                Chat Username
              </label>
              <input
                id="entry-username"
                name="chat_username"
                type="text"
                value={chatUsername}
                onChange={(e) => setChatUsername(e.target.value)}
                placeholder="e.g. Aarav, Priya_Design"
                required
                maxLength={60}
                className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/15"
              />
            </div>

            <div>
              <label htmlFor="entry-title" className="block text-xs font-medium text-slate-700 mb-1.5">
                Room Title (Optional)
              </label>
              <input
                id="entry-title"
                name="room_title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Project Handoff, Private Support"
                maxLength={120}
                className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/15"
              />
            </div>

            {formError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                {formError}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <span>{submitting ? 'Opening Chat Room...' : 'Open Chat Room'}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          <div className="mt-7 border-t border-slate-200 pt-5 grid grid-cols-1 gap-4 sm:grid-cols-3 text-xs text-slate-600">
            <div>
              <p className="font-semibold text-slate-900">01. Instant Launch</p>
              <p className="mt-1">Creates your private room and unique owner link immediately.</p>
            </div>
            <div>
              <p className="font-semibold text-slate-900">02. Password Gate</p>
              <p className="mt-1">Set a password when sharing so unverified visitors cannot view history.</p>
            </div>
            <div>
              <p className="font-semibold text-slate-900">03. Unique Guest URL</p>
              <p className="mt-1">Every second user gets a personal link after password verification.</p>
            </div>
          </div>
        </section>

        <section ref={savedSectionRef} className="lg:col-span-6 space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-7">
            <div className="flex items-center justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Your Saved Unique Links
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Active room status and message counts synced in real time
                </p>
              </div>
              <button
                type="button"
                onClick={loadWorkspaceStatus}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer shrink-0"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </button>
            </div>

            <div className="mt-4">
              {loadingSaved ? (
                <div className="space-y-3">
                  <div className="h-16 rounded-lg bg-slate-100 animate-pulse" />
                  <div className="h-16 rounded-lg bg-slate-100 animate-pulse" />
                </div>
              ) : savedError ? (
                <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
                  {savedError}
                </div>
              ) : savedSessions.length === 0 ? (
                <div className="py-10 text-center">
                  <p className="text-sm font-medium text-slate-800">No active room links saved yet</p>
                  <p className="mt-1 text-xs text-slate-500 max-w-sm mx-auto">
                    Launch a new chat room on the left or open an invite link shared with you to see
                    your synced sessions here.
                  </p>
                  <button
                    type="button"
                    onClick={() => emailInputRef.current?.focus()}
                    className="mt-4 inline-flex min-h-9 items-center rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    Start First Chat
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {savedSessions.map((item) => (
                    <div
                      key={item.sessionToken}
                      className="flex items-center justify-between gap-4 py-3.5 first:pt-1 last:pb-1"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenSession(item.sessionToken)}
                            className="truncate text-sm font-semibold text-slate-900 hover:text-blue-700 transition-colors cursor-pointer text-left"
                          >
                            {item.roomTitle}
                          </button>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <span className="font-medium text-slate-700">{item.chatUsername}</span>
                          <span aria-hidden="true">·</span>
                          <span>{item.role === 'owner' ? 'Owner' : 'Guest'}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{item.roomCode}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{item.messageCount} msgs</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{formatRelativeTime(item.lastActivityAt)}</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => onOpenSession(item.sessionToken)}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <span>Open</span>
                          <ExternalLink className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveSaved(item.sessionToken)}
                          aria-label={`Remove ${item.roomTitle} from saved links`}
                          className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-red-600 transition-colors cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white px-6 py-5">
            <h3 className="text-sm font-semibold text-slate-900">Isolated Parallel Rooms & Limits</h3>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              Every room operates in an isolated channel so messages never conflict across parallel
              rooms—even when using the same email. Up to 50 users can join a single room, and each
              email can connect to up to 20 active rooms.
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
