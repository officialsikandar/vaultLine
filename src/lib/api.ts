import type {
  ChatMessage,
  InviteInfo,
  PublicInviteMeta,
  SavedSessionSummary,
  ServiceHealthStatus,
  WorkspacePayload,
} from '../types.ts';

const SAVED_TOKENS_KEY = 'vaultline_saved_session_tokens';

export function getSavedSessionTokens(): string[] {
  try {
    const raw = window.localStorage.getItem(SAVED_TOKENS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((t): t is string => typeof t === 'string' && t.length > 8);
  } catch {
    return [];
  }
}

export function rememberSessionToken(token: string) {
  try {
    const current = getSavedSessionTokens().filter((t) => t !== token);
    const updated = [token, ...current].slice(0, 20);
    window.localStorage.setItem(SAVED_TOKENS_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage quota errors
  }
}

export function forgetSessionToken(token: string) {
  try {
    const updated = getSavedSessionTokens().filter((t) => t !== token);
    window.localStorage.setItem(SAVED_TOKENS_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage errors
  }
}

async function parseJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed with status ${res.status}`;
    throw new Error(msg);
  }
  return data as T;
}

export async function fetchHealth(): Promise<ServiceHealthStatus> {
  const res = await fetch('/api/health');
  return res.json() as Promise<ServiceHealthStatus>;
}

export async function createRoom(input: {
  email: string;
  chatUsername: string;
  title?: string;
}): Promise<{
  room: { id: string; roomCode: string; title: string };
  session: { sessionToken: string };
  redirectPath: string;
}> {
  const res = await fetch('/api/rooms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return parseJson(res);
}

export async function lookupSavedSessions(sessionTokens: string[]): Promise<SavedSessionSummary[]> {
  if (sessionTokens.length === 0) return [];
  const res = await fetch('/api/sessions/lookup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionTokens }),
  });
  const data = await parseJson<{ sessions: SavedSessionSummary[] }>(res);
  return data.sessions;
}

export async function fetchWorkspace(sessionToken: string): Promise<WorkspacePayload> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionToken)}`);
  return parseJson<WorkspacePayload>(res);
}

export async function fetchOlderMessages(
  sessionToken: string,
  beforeCursor: string,
  limit = 20
): Promise<{
  messages: ChatMessage[];
  hasMoreOlder: boolean;
  nextCursor: string | null;
}> {
  const params = new URLSearchParams({
    before: beforeCursor,
    limit: String(limit),
  });
  const res = await fetch(
    `/api/sessions/${encodeURIComponent(sessionToken)}/messages?${params.toString()}`
  );
  return parseJson(res);
}

export async function postMessage(
  sessionToken: string,
  body: string,
  messageId: string
): Promise<{ message: Omit<ChatMessage, 'isSelf'> & { senderSessionToken: string } }> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionToken)}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ body, messageId }),
  });
  return parseJson(res);
}

export async function createInvite(
  sessionToken: string,
  input: { password: string; label?: string }
): Promise<{ invite: InviteInfo; invitePath: string }> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(sessionToken)}/invites`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return parseJson(res);
}

export async function revokeInvite(sessionToken: string, inviteToken: string): Promise<void> {
  const res = await fetch(
    `/api/sessions/${encodeURIComponent(sessionToken)}/invites/${encodeURIComponent(inviteToken)}/revoke`,
    { method: 'PATCH' }
  );
  await parseJson(res);
}

export async function revokeParticipant(sessionToken: string, targetSessionToken: string): Promise<void> {
  const res = await fetch(
    `/api/sessions/${encodeURIComponent(sessionToken)}/participants/${encodeURIComponent(targetSessionToken)}/revoke`,
    { method: 'PATCH' }
  );
  await parseJson(res);
}

export async function inspectInvite(inviteToken: string): Promise<PublicInviteMeta> {
  const res = await fetch(`/api/invites/${encodeURIComponent(inviteToken)}`);
  return parseJson<PublicInviteMeta>(res);
}

export async function unlockInvite(
  inviteToken: string,
  input: { password: string; chatUsername: string; email: string }
): Promise<{ sessionToken: string; redirectPath: string; roomTitle: string }> {
  const res = await fetch(`/api/invites/${encodeURIComponent(inviteToken)}/unlock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  return parseJson(res);
}
