import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Copy,
  Check,
  Send,
  Lock,
  ShieldAlert,
  RefreshCw,
  PanelLeft,
  X,
  UserX,
  Ban,
  Users,
} from 'lucide-react';
import {
  fetchOlderMessages,
  fetchWorkspace,
  postMessage,
  rememberSessionToken,
  revokeInvite,
  revokeParticipant,
} from '../lib/api.ts';
import type { ChatMessage, InviteInfo, WorkspacePayload } from '../types.ts';
import { ShareModal } from './ShareModal.tsx';
import { UsersListModal } from './UsersListModal.tsx';

interface ChatWorkspaceProps {
  sessionToken: string;
  onNavigateHome: () => void;
  shareModalOpen: boolean;
  onOpenShareModal: () => void;
  onCloseShareModal: () => void;
  onRoleChange: (role: 'owner' | 'guest' | null) => void;
}

function formatMessageTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function ChatWorkspace({
  sessionToken,
  onNavigateHome,
  shareModalOpen,
  onOpenShareModal,
  onCloseShareModal,
  onRoleChange,
}: ChatWorkspaceProps) {
  const [workspace, setWorkspace] = useState<WorkspacePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [wsState, setWsState] = useState<'connecting' | 'connected' | 'reconnecting'>('connecting');
  const [typingUsers, setTypingUsers] = useState<Record<string, string>>({});

  const [draft, setDraft] = useState('');
  const [sendError, setSendError] = useState<string | null>(null);
  const [copiedSelfLink, setCopiedSelfLink] = useState(false);
  const [copiedInviteToken, setCopiedInviteToken] = useState<string | null>(null);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [usersModalOpen, setUsersModalOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState<string | null>(null);

  const [hasMoreOlder, setHasMoreOlder] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);
  const isTypingSentRef = useRef(false);
  const activeSessionRef = useRef<string>(sessionToken);
  const activeRoomIdRef = useRef<string | null>(null);
  const hasPaginatedRef = useRef(false);
  const loadingOlderRef = useRef(false);
  const pendingPrependScrollRef = useRef<{ prevHeight: number; prevTop: number } | null>(null);
  const pendingBottomScrollRef = useRef<'instant' | 'smooth' | null>(null);

  activeSessionRef.current = sessionToken;
  activeRoomIdRef.current = workspace?.room.id ?? null;

  const loadWorkspace = useCallback(async () => {
    const requestedToken = sessionToken;
    setError(null);
    try {
      const data = await fetchWorkspace(requestedToken);
      if (activeSessionRef.current !== requestedToken) return;
      rememberSessionToken(requestedToken);

      setWorkspace((prev) => {
        if (!prev || prev.currentSession.sessionToken !== requestedToken) {
          pendingBottomScrollRef.current = 'instant';
          setHasMoreOlder(Boolean(data.pagination?.hasMoreOlder));
          setNextCursor(data.pagination?.nextCursor ?? null);
          return data;
        }

        // Resync without wiping older messages the user already scrolled up to load
        if (hasPaginatedRef.current) {
          const existingIds = new Set(prev.messages.map((m) => m.messageId));
          const freshTail = data.messages.filter((m) => !existingIds.has(m.messageId));
          const byId = new Map(data.messages.map((m) => [m.messageId, m]));
          const updatedExisting = prev.messages.map((m) => byId.get(m.messageId) ?? m);
          if (freshTail.length > 0) {
            const el = scrollContainerRef.current;
            const nearBottom = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 120;
            if (nearBottom) {
              pendingBottomScrollRef.current = 'smooth';
            }
          }
          return {
            ...data,
            messages: [...updatedExisting, ...freshTail],
          };
        }

        setHasMoreOlder(Boolean(data.pagination?.hasMoreOlder));
        setNextCursor(data.pagination?.nextCursor ?? null);
        return data;
      });
      onRoleChange(data.currentSession.role);
    } catch (err: unknown) {
      if (activeSessionRef.current !== requestedToken) return;
      onRoleChange(null);
      setError(err instanceof Error ? err.message : 'Unable to load chat workspace.');
    } finally {
      if (activeSessionRef.current === requestedToken) {
        setLoading(false);
      }
    }
  }, [sessionToken, onRoleChange]);

  useEffect(() => {
    hasPaginatedRef.current = false;
    loadingOlderRef.current = false;
    pendingPrependScrollRef.current = null;
    pendingBottomScrollRef.current = null;
    setHasMoreOlder(false);
    setNextCursor(null);
    setLoadingOlder(false);
    setOlderError(null);
    setWorkspace(null);
    setTypingUsers({});
    setDraft('');
    setUsersModalOpen(false);
    setLoading(true);
    onRoleChange(null);
    loadWorkspace();
  }, [loadWorkspace, onRoleChange]);

  // WebSocket real-time synchronization
  useEffect(() => {
    let closedByEffect = false;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const connect = () => {
      if (closedByEffect) return;
      setWsState(attempt === 0 ? 'connecting' : 'reconnecting');

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(
        `${protocol}//${window.location.host}/ws?sessionToken=${encodeURIComponent(sessionToken)}`
      );
      wsRef.current = socket;

      socket.onopen = () => {
        attempt = 0;
        setWsState('connected');
        // Resync room state on every fresh WS connection / reconnect
        loadWorkspace();
      };

      socket.onmessage = (event) => {
        if (socket !== wsRef.current || activeSessionRef.current !== sessionToken) return;
        try {
          const data = JSON.parse(event.data as string) as {
            type?: string;
            roomId?: string;
            message?: {
              cursorId?: string;
              messageId: string;
              senderUsername: string;
              senderRole: 'owner' | 'guest';
              body: string;
              createdAt: string;
              senderSessionToken?: string;
            };
            onlineParticipantIds?: string[];
            revokedParticipantId?: string;
            participant?: {
              id: string;
              role: 'owner' | 'guest';
              chatUsername: string;
              joinedAt: string;
              revoked: boolean;
              online: boolean;
            };
            participantId?: string;
            chatUsername?: string;
            isTyping?: boolean;
            reason?: string;
          };

          if (data.roomId && activeRoomIdRef.current && data.roomId !== activeRoomIdRef.current) {
            return;
          }

          if (data.type === 'message:new' && data.message) {
            const incoming = data.message;
            const el = scrollContainerRef.current;
            const nearBottom = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 120;

            setWorkspace((prev) => {
              if (!prev || (data.roomId && data.roomId !== prev.room.id)) return prev;
              const isSelf = incoming.senderSessionToken === prev.currentSession.sessionToken;
              const nextMsg: ChatMessage = {
                cursorId: incoming.cursorId,
                messageId: incoming.messageId,
                senderUsername: incoming.senderUsername,
                senderRole: incoming.senderRole,
                body: incoming.body,
                createdAt: incoming.createdAt,
                isSelf,
                pending: false,
              };

              const existsIdx = prev.messages.findIndex((m) => m.messageId === incoming.messageId);
              if (existsIdx >= 0) {
                const updated = [...prev.messages];
                updated[existsIdx] = nextMsg;
                return { ...prev, messages: updated };
              }
              if (nearBottom || isSelf) {
                pendingBottomScrollRef.current = 'smooth';
              }
              return { ...prev, messages: [...prev.messages, nextMsg] };
            });
          } else if (data.type === 'presence:update' && Array.isArray(data.onlineParticipantIds)) {
            const onlineSet = new Set(data.onlineParticipantIds);
            setWorkspace((prev) => {
              if (!prev || (data.roomId && data.roomId !== prev.room.id)) return prev;
              return {
                ...prev,
                participants: prev.participants.map((p) => ({
                  ...p,
                  online: !p.revoked && onlineSet.has(p.id),
                  revoked: data.revokedParticipantId === p.id ? true : p.revoked,
                })),
              };
            });
          } else if (data.type === 'participant:joined' && data.participant) {
            loadWorkspace();
          } else if (data.type === 'typing:update' && data.participantId && data.chatUsername) {
            if (data.roomId && activeRoomIdRef.current && data.roomId !== activeRoomIdRef.current) {
              return;
            }
            setTypingUsers((prev) => {
              const next = { ...prev };
              if (data.isTyping) {
                next[data.participantId!] = data.chatUsername!;
              } else {
                delete next[data.participantId!];
              }
              return next;
            });
          } else if (data.type === 'session:revoked') {
            setError(data.reason || 'Your unique link access has been revoked by the room owner.');
            closedByEffect = true;
          }
        } catch {
          // Ignore malformed WS payloads
        }
      };

      socket.onclose = (ev) => {
        wsRef.current = null;
        if (closedByEffect || ev.code === 4003 || ev.code === 4001) {
          if (ev.code === 4003) {
            setError('Access for this unique link has been revoked.');
          }
          return;
        }
        attempt += 1;
        setWsState('reconnecting');
        const delayMs = Math.min(8000, 1000 * Math.pow(1.5, Math.min(attempt, 6)));
        reconnectTimer = window.setTimeout(connect, delayMs);
      };
    };

    connect();

    return () => {
      closedByEffect = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [sessionToken, loadWorkspace]);

  const loadOlderMessages = useCallback(async () => {
    if (!hasMoreOlder || !nextCursor || loadingOlderRef.current) return;
    const requestedToken = sessionToken;
    const cursorToFetch = nextCursor;

    loadingOlderRef.current = true;
    setLoadingOlder(true);
    setOlderError(null);

    try {
      const res = await fetchOlderMessages(requestedToken, cursorToFetch, 20);
      if (activeSessionRef.current !== requestedToken) return;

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
        setWorkspace((prev) => {
          if (!prev || prev.currentSession.sessionToken !== requestedToken) return prev;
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
      if (activeSessionRef.current === requestedToken) {
        setOlderError(err instanceof Error ? err.message : 'Could not load older messages.');
      }
    } finally {
      if (activeSessionRef.current === requestedToken) {
        loadingOlderRef.current = false;
        setLoadingOlder(false);
      }
    }
  }, [hasMoreOlder, nextCursor, sessionToken]);

  const handleMessagesScroll = () => {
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
  }, [workspace?.messages]);

  const personalUrl = useMemo(() => {
    return `${window.location.origin}/s/${sessionToken}`;
  }, [sessionToken]);

  const emitTyping = (isTyping: boolean) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'typing:state', isTyping }));
    }
  };

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (!isTypingSentRef.current && val.trim().length > 0) {
      isTypingSentRef.current = true;
      emitTyping(true);
    }
    if (typingTimeoutRef.current !== null) {
      window.clearTimeout(typingTimeoutRef.current);
    }
    typingTimeoutRef.current = window.setTimeout(() => {
      if (isTypingSentRef.current) {
        isTypingSentRef.current = false;
        emitTyping(false);
      }
    }, 1500);
  };

  const handleSendMessage = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!workspace) return;
    const text = draft.trim();
    if (!text) return;

    setSendError(null);
    setDraft('');
    if (isTypingSentRef.current) {
      isTypingSentRef.current = false;
      emitTyping(false);
    }

    const messageId = crypto.randomUUID();
    const optimisticMsg: ChatMessage = {
      messageId,
      senderUsername: workspace.currentSession.chatUsername,
      senderRole: workspace.currentSession.role,
      body: text,
      createdAt: new Date().toISOString(),
      isSelf: true,
      pending: true,
    };

    pendingBottomScrollRef.current = 'smooth';
    setWorkspace((prev) => (prev ? { ...prev, messages: [...prev.messages, optimisticMsg] } : prev));

    try {
      const socket = wsRef.current;
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'message:send', body: text, messageId }));
      } else {
        const res = await postMessage(sessionToken, text, messageId);
        setWorkspace((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            messages: prev.messages.map((m) =>
              m.messageId === messageId
                ? {
                    cursorId: res.message.cursorId,
                    messageId: res.message.messageId,
                    senderUsername: res.message.senderUsername,
                    senderRole: res.message.senderRole,
                    body: res.message.body,
                    createdAt: res.message.createdAt,
                    isSelf: true,
                    pending: false,
                  }
                : m
            ),
          };
        });
      }
    } catch (err: unknown) {
      setSendError(err instanceof Error ? err.message : 'Message failed to send. Please try again.');
      setWorkspace((prev) =>
        prev
          ? { ...prev, messages: prev.messages.filter((m) => m.messageId !== messageId) }
          : prev
      );
      setDraft(text);
    }
  };

  const handleCopySelfLink = async () => {
    await navigator.clipboard.writeText(personalUrl);
    setCopiedSelfLink(true);
    setTimeout(() => setCopiedSelfLink(false), 1800);
  };

  const handleCopyInviteLink = async (inviteToken: string) => {
    await navigator.clipboard.writeText(`${window.location.origin}/invite/${inviteToken}`);
    setCopiedInviteToken(inviteToken);
    setTimeout(() => setCopiedInviteToken(null), 1800);
  };

  const handleRevokeInvite = async (inviteToken: string) => {
    setActionBusy(inviteToken);
    try {
      await revokeInvite(sessionToken, inviteToken);
      setWorkspace((prev) =>
        prev
          ? {
              ...prev,
              invites: prev.invites.map((inv) =>
                inv.inviteToken === inviteToken ? { ...inv, revoked: true } : inv
              ),
            }
          : prev
      );
    } finally {
      setActionBusy(null);
    }
  };

  const handleRevokeParticipant = async (targetSessionToken: string) => {
    setActionBusy(targetSessionToken);
    try {
      await revokeParticipant(sessionToken, targetSessionToken);
      await loadWorkspace();
    } finally {
      setActionBusy(null);
    }
  };

  const handleInviteCreated = (invite: InviteInfo) => {
    setWorkspace((prev) => (prev ? { ...prev, invites: [invite, ...prev.invites] } : prev));
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-7xl px-6 py-8">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="hidden lg:block lg:col-span-3 h-[540px] rounded-xl border border-slate-200 bg-white animate-pulse" />
          <div className="lg:col-span-9 h-[540px] rounded-xl border border-slate-200 bg-white animate-pulse" />
        </div>
      </div>
    );
  }

  if (error || !workspace) {
    return (
      <main className="mx-auto flex min-h-[calc(100vh-69px)] max-w-lg items-center px-6 py-12">
        <div className="w-full rounded-xl border border-slate-200 bg-white p-8 text-center">
          <ShieldAlert className="mx-auto h-8 w-8 text-red-600 mb-3" />
          <h1 className="text-xl font-bold text-slate-900">Unable to Open Private Chat</h1>
          <p className="mt-2 text-sm text-slate-600">
            {error || 'This unique session link could not be verified or has expired.'}
          </p>
          <div className="mt-6 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={loadWorkspace}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry Sync
            </button>
            <button
              type="button"
              onClick={onNavigateHome}
              className="min-h-10 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Start New Room
            </button>
          </div>
        </div>
      </main>
    );
  }

  const isOwner = workspace.currentSession.role === 'owner';
  const activeTypingNames = Object.values(typingUsers);
  const activeParticipants = workspace.participants.filter((p) => !p.revoked);
  const onlineCount = activeParticipants.filter((p) => p.online).length;
  const maxUsers = workspace.limits?.maxUsersPerRoom ?? 50;

  const sidebarContent = (
    <div className="flex h-full flex-col divide-y divide-slate-200">
      <div className="p-5">
        <div className="flex items-center justify-between gap-2 mb-2">
          <h2 className="text-xs font-semibold text-slate-900">Your Unique Personal Link</h2>
          <span className="text-xs font-medium text-blue-700">
            {isOwner ? 'Owner' : 'Guest'}
          </span>
        </div>
        <p className="text-xs text-slate-500 mb-3">
          Bookmark or reopen this URL anytime to restore your synced history.
        </p>
        <div className="flex items-center gap-2">
          <input
            type="text"
            readOnly
            value={personalUrl}
            aria-label="Your unique session URL"
            className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-[11px] text-slate-700 focus:outline-none"
          />
          <button
            type="button"
            onClick={handleCopySelfLink}
            aria-label="Copy your unique personal link"
            className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors shrink-0 cursor-pointer"
          >
            {copiedSelfLink ? (
              <Check className="h-3.5 w-3.5 text-emerald-600" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      <div className="p-5">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-xs font-semibold text-slate-900">Participants</h2>
          <span className="font-mono text-xs tabular-nums text-slate-500">
            {activeParticipants.length} / {maxUsers}
          </span>
        </div>
        <ul className="space-y-3">
          {workspace.participants.map((p) => (
            <li key={p.id} className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium text-slate-900">
                    {p.chatUsername}
                    {p.isSelf ? ' (You)' : ''}
                  </span>
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                  <span>{p.role === 'owner' ? 'Owner' : 'Guest'}</span>
                  <span aria-hidden="true">·</span>
                  <span className={p.revoked ? 'text-red-600' : p.online ? 'text-emerald-700 font-medium' : 'text-slate-500'}>
                    {p.revoked ? 'Revoked' : p.online ? 'Connected' : 'Offline'}
                  </span>
                </div>
                {p.email && (
                  <p className="truncate text-[11px] text-slate-400 mt-0.5">{p.email}</p>
                )}
              </div>

              {isOwner && p.role === 'guest' && !p.revoked && p.sessionToken && (
                <button
                  type="button"
                  disabled={actionBusy === p.sessionToken}
                  onClick={() => handleRevokeParticipant(p.sessionToken!)}
                  title="Revoke guest's unique link"
                  aria-label={`Revoke access for ${p.chatUsername}`}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-red-50 hover:text-red-600 transition-colors shrink-0 cursor-pointer"
                >
                  <UserX className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>

      {isOwner && (
        <div className="flex-1 overflow-y-auto p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-xs font-semibold text-slate-900">Protected Invite Links</h2>
            <button
              type="button"
              onClick={onOpenShareModal}
              className="text-xs font-semibold text-blue-700 hover:text-blue-800 cursor-pointer"
            >
              + New
            </button>
          </div>

          {workspace.invites.length === 0 ? (
            <p className="text-xs text-slate-500">
              No invite links generated yet. Use Share Private Link to set a password and invite someone.
            </p>
          ) : (
            <ul className="space-y-3">
              {workspace.invites.map((inv) => (
                <li
                  key={inv.inviteToken}
                  className="rounded-lg border border-slate-200 bg-slate-50/70 p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-slate-800">
                      {inv.label || 'Protected Invite'}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-slate-500 shrink-0">
                      {inv.usedCount} used
                    </span>
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-slate-500 truncate">
                    /invite/{inv.inviteToken}
                  </div>
                  <div className="mt-2.5 flex items-center justify-between gap-2">
                    {inv.revoked ? (
                      <span className="text-xs font-medium text-red-600">Revoked</span>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => handleCopyInviteLink(inv.inviteToken)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 cursor-pointer"
                        >
                          {copiedInviteToken === inv.inviteToken ? (
                            <>
                              <Check className="h-3 w-3" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              Copy Link
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={actionBusy === inv.inviteToken}
                          onClick={() => handleRevokeInvite(inv.inviteToken)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-red-600 cursor-pointer"
                        >
                          <Ban className="h-3 w-3" />
                          Revoke
                        </button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="mx-auto flex h-[calc(100vh-69px)] max-w-7xl px-4 py-4 sm:px-6 sm:py-6">
      <div className="flex w-full overflow-hidden rounded-xl border border-slate-200 bg-white">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:block w-72 shrink-0 border-r border-slate-200 bg-white overflow-y-auto">
          {sidebarContent}
        </aside>

        {/* Mobile Drawer */}
        {mobileSidebarOpen && (
          <div className="fixed inset-0 z-40 flex lg:hidden">
            <div
              className="fixed inset-0 bg-slate-900/40"
              onClick={() => setMobileSidebarOpen(false)}
            />
            <aside className="relative z-50 flex w-80 max-w-full flex-col bg-white border-r border-slate-200 overflow-y-auto">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
                <span className="text-sm font-semibold text-slate-900">Room Details</span>
                <button
                  type="button"
                  onClick={() => setMobileSidebarOpen(false)}
                  aria-label="Close room details"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {sidebarContent}
            </aside>
          </div>
        )}

        {/* Main Chat Area */}
        <section className="flex min-w-0 flex-1 flex-col bg-slate-50/40">
          <div className="flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-5 py-3.5">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileSidebarOpen(true)}
                aria-label="Open room details"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 lg:hidden shrink-0 cursor-pointer"
              >
                <PanelLeft className="h-4 w-4" />
              </button>
              <div className="min-w-0">
                <h1 className="truncate text-base font-bold text-slate-900">
                  {workspace.room.title}
                </h1>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span className="font-mono tabular-nums">{workspace.room.roomCode}</span>
                  <span aria-hidden="true">·</span>
                  <span>Signed in as {workspace.currentSession.chatUsername}</span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        wsState === 'connected'
                          ? 'bg-emerald-600'
                          : wsState === 'reconnecting'
                          ? 'bg-amber-500'
                          : 'bg-slate-400'
                      }`}
                    />
                    <span>
                      {wsState === 'connected'
                        ? 'Live Sync Active'
                        : wsState === 'reconnecting'
                        ? 'Reconnecting'
                        : 'Connecting'}
                    </span>
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setUsersModalOpen(true)}
                aria-label={`View active users (${onlineCount} online, ${activeParticipants.length} of ${maxUsers} joined)`}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Users className="h-4 w-4 text-blue-700 shrink-0" />
                <span className="font-semibold tabular-nums text-slate-900">{onlineCount}</span>
                <span className="text-slate-500 hidden sm:inline">active</span>
                <span className="text-slate-300 hidden md:inline" aria-hidden="true">
                  /
                </span>
                <span className="font-mono tabular-nums text-slate-500 hidden md:inline">
                  {activeParticipants.length}/{maxUsers}
                </span>
              </button>

              {isOwner ? (
                <button
                  type="button"
                  onClick={onOpenShareModal}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Lock className="h-3.5 w-3.5" />
                  Share Private Link
                </button>
              ) : (
                <div className="hidden sm:flex items-center gap-1.5 text-xs font-medium text-slate-600 shrink-0 pl-1">
                  <Lock className="h-3.5 w-3.5 text-slate-500" />
                  <span>Guest Session</span>
                </div>
              )}
            </div>
          </div>

          {/* Messages Stream */}
          <div
            ref={scrollContainerRef}
            onScroll={handleMessagesScroll}
            className="flex-1 overflow-y-auto px-4 py-6 sm:px-8"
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

              {workspace.messages.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white px-6 py-10 text-center">
                  <p className="text-sm font-semibold text-slate-900">
                    Your private chat room is ready
                  </p>
                  <p className="mt-1.5 text-xs text-slate-500 max-w-md mx-auto">
                    Send your first message below. All messages sync in real time across your
                    private session links.
                    {isOwner ? ' Click Share Private Link anytime to invite someone with a password.' : ''}
                  </p>
                </div>
              ) : (
                workspace.messages.map((msg) => (
                  <div
                    key={msg.messageId}
                    className={`flex flex-col ${msg.isSelf ? 'items-end' : 'items-start'}`}
                  >
                    <div className="mb-1 flex items-center gap-2 text-xs text-slate-500 px-1">
                      <span className="font-medium text-slate-700">
                        {msg.senderUsername}
                        {msg.isSelf ? ' (You)' : ''}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{msg.senderRole === 'owner' ? 'Owner' : 'Guest'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {msg.pending ? 'Saving...' : formatMessageTime(msg.createdAt)}
                      </span>
                    </div>

                    <div
                      className={`max-w-[82%] rounded-xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                        msg.isSelf
                          ? 'bg-slate-900 text-white'
                          : 'border border-slate-200 bg-white text-slate-900'
                      }`}
                    >
                      {msg.body}
                    </div>
                  </div>
                ))
              )}

              {activeTypingNames.length > 0 && (
                <div className="text-xs text-slate-500 italic px-1">
                  {activeTypingNames.join(', ')} {activeTypingNames.length === 1 ? 'is' : 'are'} typing...
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>
          </div>

          {/* Composer */}
          <div className="border-t border-slate-200 bg-white px-4 py-3.5 sm:px-8">
            <div className="mx-auto max-w-3xl">
              {sendError && (
                <div className="mb-2.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {sendError}
                </div>
              )}
              <form onSubmit={handleSendMessage} className="flex items-end gap-3">
                <textarea
                  rows={1}
                  value={draft}
                  onChange={(e) => handleDraftChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      handleSendMessage();
                    }
                  }}
                  placeholder="Write a private message... (Enter to send, Shift+Enter for new line)"
                  className="max-h-36 min-h-[44px] flex-1 resize-none rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/15"
                />
                <button
                  type="submit"
                  disabled={!draft.trim()}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-45 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>Send</span>
                  <Send className="h-3.5 w-3.5" />
                </button>
              </form>
            </div>
          </div>
        </section>
      </div>

      {isOwner && (
        <ShareModal
          open={shareModalOpen}
          onClose={onCloseShareModal}
          sessionToken={sessionToken}
          roomTitle={workspace.room.title}
          onInviteCreated={handleInviteCreated}
        />
      )}

      <UsersListModal
        open={usersModalOpen}
        onClose={() => setUsersModalOpen(false)}
        roomTitle={workspace.room.title}
        participants={workspace.participants}
        maxUsers={maxUsers}
        isOwner={isOwner}
        actionBusy={actionBusy}
        onRevokeParticipant={handleRevokeParticipant}
      />
    </div>
  );
}
