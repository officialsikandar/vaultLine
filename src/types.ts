export interface ServiceHealthStatus {
  ok: boolean;
  connected: boolean;
  error: string | null;
  timestamp: string;
}

export interface RoomInfo {
  id: string;
  roomCode: string;
  title: string;
  ownerUsername: string;
  createdAt: string;
  lastActivityAt: string;
}

export interface SessionInfo {
  id: string;
  sessionToken: string;
  role: 'owner' | 'guest';
  email: string;
  chatUsername: string;
  joinedAt: string;
}

export interface ParticipantInfo {
  id: string;
  sessionToken?: string;
  role: 'owner' | 'guest';
  chatUsername: string;
  email?: string;
  revoked: boolean;
  joinedAt: string;
  lastSeenAt: string;
  online: boolean;
  isSelf: boolean;
}

export interface InviteInfo {
  inviteToken: string;
  label: string;
  usedCount: number;
  revoked: boolean;
  createdAt: string;
}

export interface ChatMessage {
  cursorId?: string;
  messageId: string;
  senderUsername: string;
  senderRole: 'owner' | 'guest';
  body: string;
  createdAt: string;
  isSelf: boolean;
  pending?: boolean;
}

export interface MessagePaginationInfo {
  hasMoreOlder: boolean;
  nextCursor: string | null;
  pageSize: number;
}

export interface WorkspacePayload {
  room: RoomInfo;
  currentSession: SessionInfo;
  participants: ParticipantInfo[];
  invites: InviteInfo[];
  messages: ChatMessage[];
  pagination?: MessagePaginationInfo;
  limits?: {
    maxUsersPerRoom: number;
    maxRoomsPerEmail: number;
  };
}

export interface SavedSessionSummary {
  sessionToken: string;
  role: 'owner' | 'guest';
  chatUsername: string;
  email: string;
  joinedAt: string;
  roomId: string;
  roomCode: string;
  roomTitle: string;
  lastActivityAt: string;
  messageCount: number;
}

export interface PublicInviteMeta {
  inviteToken: string;
  valid: boolean;
  revoked: boolean;
  label: string;
  roomTitle: string;
  roomCode: string;
  ownerUsername: string;
  createdAt: string;
  activeUsersCount: number;
  maxUsers: number;
  isFull: boolean;
}
