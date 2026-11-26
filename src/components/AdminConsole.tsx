import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Ban,
  Check,
  Copy,
  Eye,
  EyeOff,
  Lock,
  LogOut,
  RefreshCw,
  Search,
  UserX,
  Users,
} from 'lucide-react';
import {
  adminRevokeInvite,
  adminRevokeSession,
  fetchAdminOlderMessages,
  fetchAdminOverview,
  fetchAdminRoomDetail,
  fetchAdminStatus,
  getAdminToken,
  loginAdminAccount,
  logoutAdminAccount,
  setAdminToken,
  setupAdminAccount,
  type AdminOverviewPayload,
  type AdminRoomDetailPayload,
  type AdminRoomMessage,
} from '../lib/adminApi.ts';

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export default function AdminConsole() {
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [adminIdDisplay, setAdminIdDisplay] = useState<string | null>(null);

  const [adminIdInput, setAdminIdInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [tab, setTab] = useState<'rooms' | 'users'>('rooms');
  const [overview, setOverview] = useState<AdminOverviewPayload | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [roomDetail, setRoomDetail] = useState<AdminRoomDetailPayload | null>(null);
  const [roomLoading, setRoomLoading] = useState(false);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [hasMoreOlder, setHasMoreOlder] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);

  const [revealedInvites, setRevealedInvites] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [expandedUserEmail, setExpandedUserEmail] = useState<string | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const selectedRoomIdRef = useRef<string | null>(null);
  const hasPaginatedRef = useRef(false);
  const loadingOlderRef = useRef(false);
  const pendingPrependScrollRef = useRef<{ prevHeight: number; prevTop: number } | null>(null);
  const pendingBottomScrollRef = useRef<'instant' | 'smooth' | null>(null);
  selectedRoomIdRef.current = selectedRoomId;

  const checkStatus = useCallback(async () => {
    setCheckingAuth(true);
    try {
      const status = await fetchAdminStatus();
      setNeedsSetup(status.needsSetup);
      setAuthenticated(status.authenticated);
      setAdminIdDisplay(status.adminId);
      if (!status.authenticated) {
        setAdminToken('');
      }
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : 'Unable to verify admin service.');
    } finally {
      setCheckingAuth(false);
    }
  }, []);

  useEffect(() => {
    checkStatus();
  }, [checkStatus]);

  const loadOverview = useCallback(async () => {
    setOverviewLoading(true);
    setOverviewError(null);
    try {
      const data = await fetchAdminOverview();
      setOverview(data);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to load overview.';
      if (msg.toLowerCase().includes('authentication')) {
        setAdminToken('');
        setAuthenticated(false);
      } else {
        setOverviewError(msg);
      }
    } finally {
      setOverviewLoading(false);
    }
  }, []);

  const loadRoomDetail = useCallback(async (roomId: string) => {
    setRoomLoading(true);
    setRoomError(null);
    try {
      const data = await fetchAdminRoomDetail(roomId);
      if (selectedRoomIdRef.current === roomId) {
        setRoomDetail((prev) => {
          if (!prev || prev.room.id !== roomId) {
            pendingBottomScrollRef.current = 'instant';
            setHasMoreOlder(Boolean(data.pagination?.hasMoreOlder));
            setNextCursor(data.pagination?.nextCursor ?? null);
            return data;
          }

          if (hasPaginatedRef.current) {
            const existingIds = new Set(prev.messages.map((m) => m.messageId));
            const freshTail = data.messages.filter((m) => !existingIds.has(m.messageId));
            if (freshTail.length > 0) {
              const el = scrollContainerRef.current;
              const nearBottom = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 120;
              if (nearBottom) {
                pendingBottomScrollRef.current = 'smooth';
              }
            }
            return {
              ...data,
              messages: [...prev.messages, ...freshTail],
            };
          }

          setHasMoreOlder(Boolean(data.pagination?.hasMoreOlder));
          setNextCursor(data.pagination?.nextCursor ?? null);
          return data;
        });
      }
    } catch (err: unknown) {
      if (selectedRoomIdRef.current === roomId) {
        setRoomError(err instanceof Error ? err.message : 'Unable to load room details.');
      }
    } finally {
      if (selectedRoomIdRef.current === roomId) {
        setRoomLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (authenticated) {
      loadOverview();
    }
  }, [authenticated, loadOverview]);

  useEffect(() => {
    hasPaginatedRef.current = false;
    loadingOlderRef.current = false;
    pendingPrependScrollRef.current = null;
    pendingBottomScrollRef.current = null;
    setHasMoreOlder(false);
    setNextCursor(null);
    setLoadingOlder(false);
    setOlderError(null);

    if (!authenticated || !selectedRoomId) {
      setRoomDetail(null);
      setWsConnected(false);
      return;
    }

    loadRoomDetail(selectedRoomId);

    const token = getAdminToken();
    if (!token) return;

    let closedByEffect = false;
    let reconnectTimer: number | null = null;
    let activeSocket: WebSocket | null = null;

    const connect = () => {
      if (closedByEffect) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(
        `${protocol}//${window.location.host}/ws-admin?adminToken=${encodeURIComponent(
          token
        )}&roomId=${encodeURIComponent(selectedRoomId)}`
      );
      activeSocket = socket;

      socket.onopen = () => {
        setWsConnected(true);
      };

      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data as string) as {
            type?: string;
            roomId?: string;
            message?: AdminRoomMessage;
            onlineParticipantIds?: string[];
            revokedParticipantId?: string;
          };

          if (data.roomId && data.roomId !== selectedRoomId) return;

          if (data.type === 'message:new' && data.message) {
            const incoming = data.message;
            const el = scrollContainerRef.current;
            const nearBottom = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 120;

            setRoomDetail((prev) => {
              if (!prev || prev.room.id !== selectedRoomId) return prev;
              if (prev.messages.some((m) => m.messageId === incoming.messageId)) {
                return prev;
              }
              if (nearBottom) {
                pendingBottomScrollRef.current = 'smooth';
              }
              return {
                ...prev,
                room: {
                  ...prev.room,
                  totalMessageCount: (prev.room.totalMessageCount ?? prev.messages.length) + 1,
                },
                messages: [...prev.messages, incoming],
              };
            });
          } else if (data.type === 'presence:update' && Array.isArray(data.onlineParticipantIds)) {
            const onlineSet = new Set(data.onlineParticipantIds);
            setRoomDetail((prev) => {
              if (!prev || prev.room.id !== selectedRoomId) return prev;
              return {
                ...prev,
                participants: prev.participants.map((p) => ({
                  ...p,
                  online: !p.revoked && onlineSet.has(p.id),
                  revoked: data.revokedParticipantId === p.id ? true : p.revoked,
                })),
              };
            });
          } else if (data.type === 'admin:room_updated') {
            loadRoomDetail(selectedRoomId);
          }
        } catch {
          // Ignore malformed WS events
        }
      };

      socket.onclose = (ev) => {
        setWsConnected(false);
        if (closedByEffect || ev.code === 4003 || ev.code === 4001) return;
        reconnectTimer = window.setTimeout(connect, 2000);
      };
    };

    connect();

    return () => {
      closedByEffect = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (activeSocket) activeSocket.close();
    };
  }, [authenticated, selectedRoomId, loadRoomDetail]);

  const loadOlderMessages = useCallback(async () => {
    if (!selectedRoomId || !hasMoreOlder || !nextCursor || loadingOlderRef.current) return;
    const requestedRoomId = selectedRoomId;
    const cursorToFetch = nextCursor;

    loadingOlderRef.current = true;
    setLoadingOlder(true);
    setOlderError(null);

    try {
      const res = await fetchAdminOlderMessages(requestedRoomId, cursorToFetch, 20);
      if (selectedRoomIdRef.current !== requestedRoomId) return;

      const el = scrollContainerRef.current;
      if (el) {
        pendingPrependScrollRef.current = {
          prevHeight: el.scrollHeight,
          prevTop: el.scrollTop,
        };
      }

      hasPaginatedRef.current = true;
      setHasMoreOlder(res.hasMoreOlder);
      setNextCursor(res.nextCursor);

      if (res.messages.length > 0) {
        setRoomDetail((prev) => {
          if (!prev || prev.room.id !== requestedRoomId) return prev;
          const existingIds = new Set(prev.messages.map((m) => m.messageId));
          const olderUnique = res.messages.filter((m) => !existingIds.has(m.messageId));
          if (olderUnique.length === 0) return prev;
          return {
            ...prev,
            messages: [...olderUnique, ...prev.messages],
          };
        });
      }
    } catch (err: unknown) {
      if (selectedRoomIdRef.current === requestedRoomId) {
        setOlderError(err instanceof Error ? err.message : 'Could not load older messages.');
      }
    } finally {
      if (selectedRoomIdRef.current === requestedRoomId) {
        loadingOlderRef.current = false;
        setLoadingOlder(false);
      }
    }
  }, [selectedRoomId, hasMoreOlder, nextCursor]);

  const handleRoomMessagesScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    if (el.scrollTop <= 60 && hasMoreOlder && !loadingOlderRef.current && nextCursor) {
      loadOlderMessages();
    }
  };

  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    if (pendingPrependScrollRef.current) {
      const { prevHeight, prevTop } = pendingPrependScrollRef.current;
      pendingPrependScrollRef.current = null;
      el.scrollTop = el.scrollHeight - prevHeight + prevTop;
      return;
    }

    if (pendingBottomScrollRef.current) {
      const mode = pendingBottomScrollRef.current;
      pendingBottomScrollRef.current = null;
      if (mode === 'instant') {
        el.scrollTop = el.scrollHeight;
      } else {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      }
    }
  }, [roomDetail?.messages]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);

    if (adminIdInput.trim().length < 3) {
      setAuthError('Admin ID must be at least 3 characters.');
      return;
    }
    if (passwordInput.length < (needsSetup ? 6 : 1)) {
      setAuthError(
        needsSetup ? 'Password must be at least 6 characters.' : 'Please enter your password.'
      );
      return;
    }
    if (needsSetup && passwordInput !== confirmPasswordInput) {
      setAuthError('Passwords do not match.');
      return;
    }

    setAuthSubmitting(true);
    try {
      const res = needsSetup
        ? await setupAdminAccount({ adminId: adminIdInput.trim(), password: passwordInput })
        : await loginAdminAccount({ adminId: adminIdInput.trim(), password: passwordInput });

      setAdminToken(res.adminToken);
      setAdminIdDisplay(res.adminId);
      setNeedsSetup(false);
      setAuthenticated(true);
      setPasswordInput('');
      setConfirmPasswordInput('');
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogout = async () => {
    await logoutAdminAccount().catch(() => undefined);
    setAdminToken('');
    setAuthenticated(false);
    setOverview(null);
    setSelectedRoomId(null);
    setRoomDetail(null);
  };

  const handleCopy = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const handleRevokeInvite = async (inviteToken: string) => {
    if (!selectedRoomId) return;
    setActionBusy(inviteToken);
    try {
      await adminRevokeInvite(inviteToken);
      await loadRoomDetail(selectedRoomId);
    } finally {
      setActionBusy(null);
    }
  };

  const handleRevokeSession = async (sessionToken: string) => {
    if (!selectedRoomId) return;
    setActionBusy(sessionToken);
    try {
      await adminRevokeSession(sessionToken);
      await loadRoomDetail(selectedRoomId);
    } finally {
      setActionBusy(null);
    }
  };

  const filteredRooms = useMemo(() => {
    if (!overview) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return overview.rooms;
    return overview.rooms.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        r.roomCode.toLowerCase().includes(q) ||
        r.ownerEmail.toLowerCase().includes(q) ||
        r.ownerUsername.toLowerCase().includes(q)
    );
  }, [overview, searchQuery]);

  const filteredUsers = useMemo(() => {
    if (!overview) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return overview.users;
    return overview.users.filter(
      (u) =>
        u.email.toLowerCase().includes(q) ||
        u.usernames.some((name) => name.toLowerCase().includes(q))
    );
  }, [overview, searchQuery]);

  if (checkingAuth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-6">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-8 space-y-4">
          <div className="h-6 w-40 rounded bg-slate-100 animate-pulse" />
          <div className="h-10 w-full rounded-lg bg-slate-100 animate-pulse" />
          <div className="h-10 w-full rounded-lg bg-slate-100 animate-pulse" />
        </div>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-6 py-12">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-8">
          <div className="mb-6">
            <div className="flex items-center gap-2 text-xs font-medium text-blue-700 mb-2">
              <Lock className="h-3.5 w-3.5" />
              <span>Private Operations Console</span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {needsSetup ? 'Set Up Admin Credentials' : 'Admin Sign In'}
            </h1>
            <p className="mt-1.5 text-sm text-slate-600">
              {needsSetup
                ? 'Create your Admin ID and password to secure the operations dashboard.'
                : 'Enter your Admin ID and password to monitor rooms, users, and live chats.'}
            </p>
          </div>

          <form onSubmit={handleAuthSubmit} noValidate className="space-y-4">
            <div>
              <label htmlFor="ops-admin-id" className="block text-xs font-medium text-slate-700 mb-1.5">
                Admin ID
              </label>
              <input
                id="ops-admin-id"
                type="text"
                value={adminIdInput}
                onChange={(e) => setAdminIdInput(e.target.value)}
                placeholder="e.g. admin_sikandar"
                autoFocus
                className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/15"
              />
            </div>

            <div>
              <label htmlFor="ops-password" className="block text-xs font-medium text-slate-700 mb-1.5">
                Password
              </label>
              <div className="relative">
                <input
                  id="ops-password"
                  type={showLoginPassword ? 'text' : 'password'}
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder={needsSetup ? 'At least 6 characters' : 'Enter admin password'}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/15"
                />
                <button
                  type="button"
                  onClick={() => setShowLoginPassword((prev) => !prev)}
                  aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                  className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  {showLoginPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {needsSetup && (
              <div>
                <label
                  htmlFor="ops-confirm-password"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Confirm Password
                </label>
                <input
                  id="ops-confirm-password"
                  type={showLoginPassword ? 'text' : 'password'}
                  value={confirmPasswordInput}
                  onChange={(e) => setConfirmPasswordInput(e.target.value)}
                  placeholder="Re-enter admin password"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/15"
                />
              </div>
            )}

            {authError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                {authError}
              </div>
            )}

            <button
              type="submit"
              disabled={authSubmitting}
              className="min-h-11 w-full rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-60 transition-colors cursor-pointer"
            >
              {authSubmitting
                ? 'Authenticating...'
                : needsSetup
                ? 'Create Admin & Open Console'
                : 'Sign In to Console'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-6 py-3.5">
          <button
            type="button"
            onClick={() => {
              setSelectedRoomId(null);
              loadOverview();
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            VaultLine Admin
          </button>

          <nav className="flex items-center gap-6 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => {
                setSelectedRoomId(null);
                setTab('rooms');
              }}
              className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                !selectedRoomId && tab === 'rooms'
                  ? 'text-blue-700 font-semibold'
                  : 'hover:text-slate-900'
              }`}
            >
              All Rooms
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedRoomId(null);
                setTab('users');
              }}
              className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                !selectedRoomId && tab === 'users'
                  ? 'text-blue-700 font-semibold'
                  : 'hover:text-slate-900'
              }`}
            >
              Users Directory
            </button>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden sm:inline text-xs text-slate-500">
              {adminIdDisplay}
            </span>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-6 py-8">
        {selectedRoomId ? (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-6 py-4">
              <div className="flex items-center gap-4 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedRoomId(null);
                    loadOverview();
                  }}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer shrink-0"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back
                </button>
                <div className="min-w-0">
                  <h1 className="truncate text-lg font-bold text-slate-900">
                    {roomDetail?.room.title || 'Loading room...'}
                  </h1>
                  {roomDetail && (
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono tabular-nums">{roomDetail.room.roomCode}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        Owner: {roomDetail.room.ownerUsername} ({roomDetail.room.ownerEmail})
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            wsConnected ? 'bg-emerald-600' : 'bg-amber-500'
                          }`}
                        />
                        <span>{wsConnected ? 'Live Stream Active' : 'Connecting Stream'}</span>
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => loadRoomDetail(selectedRoomId)}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer shrink-0"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh Room
              </button>
            </div>

            {roomError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-5 py-3 text-xs text-red-700">
                {roomError}
              </div>
            )}

            {roomLoading && !roomDetail ? (
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <div className="lg:col-span-7 h-[560px] rounded-xl border border-slate-200 bg-white animate-pulse" />
                <div className="lg:col-span-5 h-[560px] rounded-xl border border-slate-200 bg-white animate-pulse" />
              </div>
            ) : (
              roomDetail && (
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                  {/* Left: Live Chat Monitor (mirrors user chat view) */}
                  <section className="lg:col-span-7 flex h-[640px] flex-col rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <div className="flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-5 py-3.5">
                      <div className="min-w-0">
                        <h2 className="truncate text-sm font-bold text-slate-900">
                          {roomDetail.room.title}
                        </h2>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <span className="font-mono tabular-nums">{roomDetail.room.roomCode}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {roomDetail.room.totalMessageCount ?? roomDetail.messages.length} messages
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1.5">
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                wsConnected ? 'bg-emerald-600' : 'bg-amber-500'
                              }`}
                            />
                            <span>{wsConnected ? 'Live Sync Active' : 'Connecting'}</span>
                          </span>
                        </div>
                      </div>

                      <div className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 shrink-0 tabular-nums">
                        <Users className="h-3.5 w-3.5 text-blue-700" />
                        <span>
                          {roomDetail.participants.filter((p) => !p.revoked && p.online).length} active
                        </span>
                        <span className="text-slate-300" aria-hidden="true">
                          /
                        </span>
                        <span className="font-mono text-slate-500">
                          {roomDetail.participants.filter((p) => !p.revoked).length}/
                          {roomDetail.room.maxUsers}
                        </span>
                      </div>
                    </div>

                    <div
                      ref={scrollContainerRef}
                      onScroll={handleRoomMessagesScroll}
                      className="flex-1 overflow-y-auto bg-slate-50/40 px-4 py-6 sm:px-6"
                    >
                      <div className="mx-auto max-w-3xl space-y-4">
                        {loadingOlder && (
                          <div className="py-2 text-center text-xs text-slate-500">
                            Loading older messages...
                          </div>
                        )}
                        {olderError && (
                          <div className="py-1 text-center text-xs text-red-600">
                            {olderError}{' '}
                            <button
                              type="button"
                              onClick={loadOlderMessages}
                              className="font-semibold underline cursor-pointer"
                            >
                              Retry
                            </button>
                          </div>
                        )}
                        {roomDetail.messages.length === 0 ? (
                          <div className="rounded-xl border border-slate-200 bg-white px-6 py-10 text-center">
                            <p className="text-sm font-semibold text-slate-900">
                              No messages in this room yet
                            </p>
                            <p className="mt-1.5 text-xs text-slate-500 max-w-md mx-auto">
                              New messages sent by the owner or guests will appear here live as they
                              happen.
                            </p>
                          </div>
                        ) : (
                          roomDetail.messages.map((m) => {
                            const isOwnerMsg = m.senderRole === 'owner';
                            return (
                              <div
                                key={m.messageId}
                                className={`flex flex-col ${isOwnerMsg ? 'items-end' : 'items-start'}`}
                              >
                                <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 px-1">
                                  <span className="font-medium text-slate-700">
                                    {m.senderUsername}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-slate-500">{m.senderEmail}</span>
                                  <span aria-hidden="true">·</span>
                                  <span>{isOwnerMsg ? 'Owner' : 'Guest'}</span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">
                                    {formatTime(m.createdAt)}
                                  </span>
                                </div>

                                <div
                                  className={`max-w-[82%] rounded-xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                                    isOwnerMsg
                                      ? 'bg-slate-900 text-white'
                                      : 'border border-slate-200 bg-white text-slate-900'
                                  }`}
                                >
                                  {m.body}
                                </div>
                              </div>
                            );
                          })
                        )}
                        <div ref={messagesEndRef} />
                      </div>
                    </div>

                    <div className="border-t border-slate-200 bg-white px-5 py-3 text-xs text-slate-500 flex items-center justify-between gap-3">
                      <span>Read-only live room monitor</span>
                      <span>Owner messages on right · Guest messages on left</span>
                    </div>
                  </section>

                  {/* Right: Passwords, Invite Links & Room Users */}
                  <section className="lg:col-span-5 flex flex-col gap-6">
                    <div className="rounded-xl border border-slate-200 bg-white p-5">
                      <div className="flex items-center justify-between border-b border-slate-200 pb-3 mb-3">
                        <h2 className="text-sm font-semibold text-slate-900">
                          Invite Links & Passwords
                        </h2>
                        <span className="font-mono text-xs tabular-nums text-slate-500">
                          {roomDetail.invites.length} total
                        </span>
                      </div>

                      {roomDetail.invites.length === 0 ? (
                        <p className="text-xs text-slate-500 py-2">
                          No share invite links have been generated for this room yet.
                        </p>
                      ) : (
                        <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 pr-1">
                          {roomDetail.invites.map((inv) => {
                            const fullInviteUrl = `${window.location.origin}/invite/${inv.inviteToken}`;
                            const revealed = Boolean(revealedInvites[inv.inviteToken]);
                            return (
                              <div key={inv.inviteToken} className="py-3 first:pt-0 last:pb-0 space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-semibold text-slate-900 truncate">
                                    {inv.label || 'Protected Invite'}
                                  </span>
                                  <div className="flex items-center gap-2 text-xs tabular-nums shrink-0">
                                    <span className="text-slate-500">{inv.usedCount} used</span>
                                    <span aria-hidden="true" className="text-slate-300">
                                      ·
                                    </span>
                                    <span
                                      className={
                                        inv.revoked ? 'text-red-600 font-medium' : 'text-emerald-700 font-medium'
                                      }
                                    >
                                      {inv.revoked ? 'Revoked' : 'Active'}
                                    </span>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    readOnly
                                    value={fullInviteUrl}
                                    aria-label="Invite URL"
                                    className="w-full rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] text-slate-700"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleCopy(`inv-${inv.inviteToken}`, fullInviteUrl)}
                                    className="inline-flex h-8 w-8 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 shrink-0 cursor-pointer"
                                    title="Copy invite link"
                                  >
                                    {copiedKey === `inv-${inv.inviteToken}` ? (
                                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                                    ) : (
                                      <Copy className="h-3.5 w-3.5" />
                                    )}
                                  </button>
                                </div>

                                <div className="flex items-center justify-between gap-2 text-xs">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span className="text-slate-500 shrink-0">Password:</span>
                                    {inv.password ? (
                                      <>
                                        <span className="font-mono text-slate-900 truncate">
                                          {revealed ? inv.password : '••••••••'}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setRevealedInvites((prev) => ({
                                              ...prev,
                                              [inv.inviteToken]: !prev[inv.inviteToken],
                                            }))
                                          }
                                          className="text-slate-500 hover:text-slate-900 cursor-pointer"
                                          aria-label={revealed ? 'Hide password' : 'Show password'}
                                        >
                                          {revealed ? (
                                            <EyeOff className="h-3.5 w-3.5" />
                                          ) : (
                                            <Eye className="h-3.5 w-3.5" />
                                          )}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleCopy(`pw-${inv.inviteToken}`, inv.password!)
                                          }
                                          className="text-blue-700 hover:text-blue-800 font-medium cursor-pointer"
                                        >
                                          {copiedKey === `pw-${inv.inviteToken}` ? 'Copied' : 'Copy'}
                                        </button>
                                      </>
                                    ) : (
                                      <span className="text-slate-400 italic">
                                        Protected (legacy hash)
                                      </span>
                                    )}
                                  </div>

                                  {!inv.revoked && (
                                    <button
                                      type="button"
                                      disabled={actionBusy === inv.inviteToken}
                                      onClick={() => handleRevokeInvite(inv.inviteToken)}
                                      className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:text-red-700 cursor-pointer shrink-0"
                                    >
                                      <Ban className="h-3 w-3" />
                                      Revoke
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-5">
                      <div className="flex items-center justify-between border-b border-slate-200 pb-3 mb-3">
                        <h2 className="text-sm font-semibold text-slate-900">
                          Participants & Personal Links
                        </h2>
                        <span className="font-mono text-xs tabular-nums text-slate-500">
                          {roomDetail.participants.filter((p) => !p.revoked).length} /{' '}
                          {roomDetail.room.maxUsers}
                        </span>
                      </div>

                      <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 pr-1">
                        {roomDetail.participants.map((p) => {
                          const personalUrl = `${window.location.origin}/s/${p.sessionToken}`;
                          return (
                            <div key={p.id} className="py-3 first:pt-0 last:pb-0 space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span
                                      className={`h-2 w-2 rounded-full shrink-0 ${
                                        p.revoked
                                          ? 'bg-red-500'
                                          : p.online
                                          ? 'bg-emerald-600'
                                          : 'bg-slate-300'
                                      }`}
                                    />
                                    <span className="text-xs font-semibold text-slate-900 truncate">
                                      {p.chatUsername}
                                    </span>
                                    <span className="text-[11px] text-slate-500">
                                      · {p.role === 'owner' ? 'Owner' : 'Guest'}
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-slate-500 pl-4 truncate">
                                    {p.email} · Last seen {formatTime(p.lastSeenAt)}
                                  </p>
                                </div>

                                {!p.revoked && p.role === 'guest' && (
                                  <button
                                    type="button"
                                    disabled={actionBusy === p.sessionToken}
                                    onClick={() => handleRevokeSession(p.sessionToken)}
                                    className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-red-600 hover:bg-red-50 cursor-pointer shrink-0"
                                  >
                                    <UserX className="h-3 w-3" />
                                    Revoke
                                  </button>
                                )}
                                {p.revoked && (
                                  <span className="text-[11px] font-medium text-red-600 shrink-0">
                                    Revoked
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-1.5 pl-4">
                                <input
                                  type="text"
                                  readOnly
                                  value={personalUrl}
                                  aria-label="Personal session URL"
                                  className="w-full rounded border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] text-slate-600"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleCopy(`sess-${p.id}`, personalUrl)}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 shrink-0 cursor-pointer"
                                  title="Copy user's unique link"
                                >
                                  {copiedKey === `sess-${p.id}` ? (
                                    <Check className="h-3 w-3 text-emerald-600" />
                                  ) : (
                                    <Copy className="h-3 w-3" />
                                  )}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </section>
                </div>
              )
            )}
          </div>
        ) : (
          <div className="space-y-6">
            {/* 4-Column Metric Strip */}
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="text-xs font-medium text-slate-500">Total Rooms</p>
                <p className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900">
                  {overview ? overview.metrics.totalRooms : '—'}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="text-xs font-medium text-slate-500">Live Online Users</p>
                <p className="mt-1.5 text-2xl font-bold tabular-nums text-emerald-700">
                  {overview ? overview.metrics.totalOnlineUsers : '—'}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="text-xs font-medium text-slate-500">Registered Emails</p>
                <p className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900">
                  {overview ? overview.metrics.totalUniqueUsers : '—'}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <p className="text-xs font-medium text-slate-500">Total Messages</p>
                <p className="mt-1.5 text-2xl font-bold tabular-nums text-slate-900">
                  {overview ? overview.metrics.totalMessages : '—'}
                </p>
              </div>
            </div>

            {overviewError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-5 py-3 text-xs text-red-700">
                {overviewError}
              </div>
            )}

            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="flex flex-col gap-3 border-b border-slate-200 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h1 className="text-base font-bold text-slate-900">
                    {tab === 'rooms' ? 'All Private Rooms' : 'Users Directory'}
                  </h1>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {tab === 'rooms'
                      ? 'Select any room to inspect live chats, invite passwords, and personal links.'
                      : 'All participant emails, usernames, active room counts (max 20), and live presence.'}
                  </p>
                </div>

                <div className="flex items-center gap-2.5">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={
                        tab === 'rooms' ? 'Filter rooms or owner...' : 'Filter email or username...'
                      }
                      className="min-h-9 w-56 rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={loadOverview}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer shrink-0"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${overviewLoading ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                </div>
              </div>

              {overviewLoading && !overview ? (
                <div className="p-6 space-y-3">
                  <div className="h-12 rounded bg-slate-100 animate-pulse" />
                  <div className="h-12 rounded bg-slate-100 animate-pulse" />
                  <div className="h-12 rounded bg-slate-100 animate-pulse" />
                </div>
              ) : tab === 'rooms' ? (
                filteredRooms.length === 0 ? (
                  <div className="py-14 text-center text-xs text-slate-500">
                    No matching rooms found.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                        <tr>
                          <th className="px-6 py-3 font-semibold">Room</th>
                          <th className="px-4 py-3 font-semibold">Owner</th>
                          <th className="px-4 py-3 font-semibold text-right">Users</th>
                          <th className="px-4 py-3 font-semibold text-right">Invites</th>
                          <th className="px-4 py-3 font-semibold text-right">Messages</th>
                          <th className="px-4 py-3 font-semibold">Last Activity</th>
                          <th className="px-6 py-3 font-semibold text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredRooms.map((r) => (
                          <tr key={r.id} className="hover:bg-slate-50/70">
                            <td className="px-6 py-3.5">
                              <div className="font-semibold text-slate-900">{r.title}</div>
                              <div className="font-mono text-[11px] text-slate-500">{r.roomCode}</div>
                            </td>
                            <td className="px-4 py-3.5">
                              <div className="font-medium text-slate-800">{r.ownerUsername}</div>
                              <div className="text-[11px] text-slate-500">{r.ownerEmail}</div>
                            </td>
                            <td className="px-4 py-3.5 text-right tabular-nums">
                              <span className="font-semibold text-emerald-700">
                                {r.onlineUsersCount} live
                              </span>
                              <span className="text-slate-400"> · </span>
                              <span className="text-slate-700">
                                {r.activeUsersCount}/{r.maxUsers}
                              </span>
                            </td>
                            <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-700">
                              {r.invitesCount}
                            </td>
                            <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-700">
                              {r.messageCount}
                            </td>
                            <td className="px-4 py-3.5 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                              {formatDateTime(r.lastActivityAt)}
                            </td>
                            <td className="px-6 py-3.5 text-right">
                              <button
                                type="button"
                                onClick={() => setSelectedRoomId(r.id)}
                                className="min-h-8 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 transition-colors cursor-pointer whitespace-nowrap"
                              >
                                Inspect Live
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              ) : filteredUsers.length === 0 ? (
                <div className="py-14 text-center text-xs text-slate-500">
                  No matching users found.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-6 py-3 font-semibold">Email</th>
                        <th className="px-4 py-3 font-semibold">Usernames</th>
                        <th className="px-4 py-3 font-semibold text-right">Active Rooms</th>
                        <th className="px-4 py-3 font-semibold text-right">Messages</th>
                        <th className="px-4 py-3 font-semibold">Status</th>
                        <th className="px-4 py-3 font-semibold">Last Seen</th>
                        <th className="px-6 py-3 font-semibold text-right">Rooms</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredUsers.map((u) => {
                        const expanded = expandedUserEmail === u.email;
                        return (
                          <React.Fragment key={u.email}>
                            <tr className="hover:bg-slate-50/70">
                              <td className="px-6 py-3.5 font-medium text-slate-900">{u.email}</td>
                              <td className="px-4 py-3.5 text-slate-700">
                                {u.usernames.join(', ')}
                              </td>
                              <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-800">
                                {u.activeRoomsCount} / {u.maxRoomsPerEmail}
                              </td>
                              <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-700">
                                {u.messageCount}
                              </td>
                              <td className="px-4 py-3.5">
                                <span
                                  className={
                                    u.onlineNow
                                      ? 'font-semibold text-emerald-700'
                                      : 'text-slate-500'
                                  }
                                >
                                  {u.onlineNow ? 'Online now' : 'Offline'}
                                </span>
                              </td>
                              <td className="px-4 py-3.5 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                                {formatDateTime(u.lastSeenAt)}
                              </td>
                              <td className="px-6 py-3.5 text-right">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedUserEmail(expanded ? null : u.email)
                                  }
                                  className="min-h-8 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                                >
                                  {expanded ? 'Hide Rooms' : `View Rooms (${u.sessions.length})`}
                                </button>
                              </td>
                            </tr>
                            {expanded && (
                              <tr className="bg-slate-50/80">
                                <td colSpan={7} className="px-6 py-3">
                                  <div className="space-y-2">
                                    {u.sessions.map((s) => (
                                      <div
                                        key={s.sessionToken}
                                        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5"
                                      >
                                        <div className="flex flex-wrap items-center gap-2 text-xs">
                                          <span className="font-semibold text-slate-900">
                                            {s.roomTitle}
                                          </span>
                                          <span className="font-mono text-slate-500">
                                            {s.roomCode}
                                          </span>
                                          <span aria-hidden="true">·</span>
                                          <span>as {s.chatUsername}</span>
                                          <span aria-hidden="true">·</span>
                                          <span>{s.role === 'owner' ? 'Owner' : 'Guest'}</span>
                                          <span aria-hidden="true">·</span>
                                          <span
                                            className={
                                              s.revoked
                                                ? 'text-red-600'
                                                : s.online
                                                ? 'text-emerald-700 font-medium'
                                                : 'text-slate-500'
                                            }
                                          >
                                            {s.revoked
                                              ? 'Revoked'
                                              : s.online
                                              ? 'Active now'
                                              : 'Offline'}
                                          </span>
                                        </div>
                                        <button
                                          type="button"
                                          onClick={() => setSelectedRoomId(s.roomId)}
                                          className="min-h-7 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-50 cursor-pointer"
                                        >
                                          Inspect Room
                                        </button>
                                      </div>
                                    ))}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
