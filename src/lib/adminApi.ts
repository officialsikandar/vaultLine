const ADMIN_TOKEN_KEY = 'vaultline_ops_admin_token';

export interface AdminStatusResponse {
  needsSetup: boolean;
  authenticated: boolean;
  adminId: string | null;
}

export interface AdminOverviewMetrics {
  totalRooms: number;
  totalOnlineUsers: number;
  totalUniqueUsers: number;
  totalMessages: number;
}

export interface AdminRoomSummary {
  id: string;
  roomCode: string;
  title: string;
  ownerEmail: string;
  ownerUsername: string;
  activeUsersCount: number;
  onlineUsersCount: number;
  maxUsers: number;
  invitesCount: number;
  messageCount: number;
  createdAt: string;
  lastActivityAt: string;
}

export interface AdminUserSessionRef {
  sessionToken: string;
  roomId: string;
  roomTitle: string;
  roomCode: string;
  role: 'owner' | 'guest';
  chatUsername: string;
  online: boolean;
  revoked: boolean;
  joinedAt: string;
}

export interface AdminUserDirectoryItem {
  email: string;
  usernames: string[];
  activeRoomsCount: number;
  maxRoomsPerEmail: number;
  onlineNow: boolean;
  messageCount: number;
  lastSeenAt: string;
  sessions: AdminUserSessionRef[];
}

export interface AdminOverviewPayload {
  metrics: AdminOverviewMetrics;
  rooms: AdminRoomSummary[];
  users: AdminUserDirectoryItem[];
}

export interface AdminRoomParticipant {
  id: string;
  sessionToken: string;
  inviteToken: string | null;
  role: 'owner' | 'guest';
  email: string;
  chatUsername: string;
  revoked: boolean;
  online: boolean;
  joinedAt: string;
  lastSeenAt: string;
}

export interface AdminRoomInvite {
  inviteToken: string;
  label: string;
  password: string | null;
  usedCount: number;
  revoked: boolean;
  createdAt: string;
}

export interface AdminRoomMessage {
  cursorId?: string;
  messageId: string;
  senderUsername: string;
  senderEmail: string;
  senderRole: 'owner' | 'guest';
  body: string;
  createdAt: string;
}

export interface AdminRoomDetailPayload {
  room: {
    id: string;
    roomCode: string;
    title: string;
    ownerEmail: string;
    ownerUsername: string;
    createdAt: string;
    lastActivityAt: string;
    maxUsers: number;
    totalMessageCount?: number;
  };
  participants: AdminRoomParticipant[];
  invites: AdminRoomInvite[];
  messages: AdminRoomMessage[];
  pagination?: {
    hasMoreOlder: boolean;
    nextCursor: string | null;
    pageSize: number;
  };
}

export function getAdminToken(): string {
  try {
    return window.sessionStorage.getItem(ADMIN_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setAdminToken(token: string) {
  try {
    if (token) {
      window.sessionStorage.setItem(ADMIN_TOKEN_KEY, token);
    } else {
      window.sessionStorage.removeItem(ADMIN_TOKEN_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

async function adminFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const token = getAdminToken();
  const headers = new Headers(options.headers || {});
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return data as T;
}

export function fetchAdminStatus(): Promise<AdminStatusResponse> {
  return adminFetch<AdminStatusResponse>('/api/ops/status');
}

export function setupAdminAccount(input: {
  adminId: string;
  password: string;
}): Promise<{ adminToken: string; adminId: string }> {
  return adminFetch('/api/ops/setup', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function loginAdminAccount(input: {
  adminId: string;
  password: string;
}): Promise<{ adminToken: string; adminId: string }> {
  return adminFetch('/api/ops/login', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function logoutAdminAccount(): Promise<{ ok: boolean }> {
  return adminFetch('/api/ops/logout', { method: 'POST' });
}

export function fetchAdminOverview(): Promise<AdminOverviewPayload> {
  return adminFetch<AdminOverviewPayload>('/api/ops/overview');
}

export function fetchAdminRoomDetail(roomId: string): Promise<AdminRoomDetailPayload> {
  return adminFetch<AdminRoomDetailPayload>(`/api/ops/rooms/${encodeURIComponent(roomId)}`);
}

export function fetchAdminOlderMessages(
  roomId: string,
  beforeCursor: string,
  limit = 20
): Promise<{
  messages: AdminRoomMessage[];
  hasMoreOlder: boolean;
  nextCursor: string | null;
}> {
  const params = new URLSearchParams({
    before: beforeCursor,
    limit: String(limit),
  });
  return adminFetch(`/api/ops/rooms/${encodeURIComponent(roomId)}/messages?${params.toString()}`);
}

export function adminRevokeInvite(inviteToken: string): Promise<{ ok: boolean }> {
  return adminFetch(`/api/ops/invites/${encodeURIComponent(inviteToken)}/revoke`, {
    method: 'PATCH',
  });
}

export function adminRevokeSession(sessionToken: string): Promise<{ ok: boolean }> {
  return adminFetch(`/api/ops/sessions/${encodeURIComponent(sessionToken)}/revoke`, {
    method: 'PATCH',
  });
}
