import express, { type Request, type Response, type NextFunction } from 'express';
import mongoose from 'mongoose';
import crypto from 'node:crypto';
import {
  ensureDbConnected,
  getDbStatus,
  RoomModel,
  ShareInviteModel,
  ParticipantSessionModel,
  MessageModel,
  AdminAccountModel,
  AdminSessionModel,
} from './db.ts';
import {
  decryptSecret,
  encryptSecret,
  generateRoomCode,
  generateToken,
  hashPassword,
  isValidEmail,
  normalizeEmail,
  verifyPassword,
} from './crypto.ts';

export const MAX_ROOMS_PER_EMAIL = 20;
export const MAX_USERS_PER_ROOM = 50;
export const MESSAGE_PAGE_SIZE = 20;

export interface RealtimeHooks {
  getOnlineParticipantIds: (roomId: string) => string[];
  broadcastToRoom: (roomId: string, event: unknown, adminEvent?: unknown) => void;
  broadcastToAdminWatchers: (roomId: string, event: unknown) => void;
  closeSessionSockets: (sessionToken: string, reason: string) => void;
}

const NOOP_HOOKS: RealtimeHooks = {
  getOnlineParticipantIds: () => [],
  broadcastToRoom: () => undefined,
  broadcastToAdminWatchers: () => undefined,
  closeSessionSockets: () => undefined,
};

export async function getDistinctActiveRoomIdsForEmail(email: string): Promise<string[]> {
  const ids = await ParticipantSessionModel.distinct('roomId', {
    email: normalizeEmail(email),
    revoked: false,
  });
  return ids.map((id) => String(id));
}

export function getEnvAdminCredentials(): { adminId: string; password: string } | null {
  const id = process.env.ADMIN_ID?.trim().toLowerCase();
  const pw = process.env.ADMIN_PASSWORD?.trim();
  if (id && pw) {
    return { adminId: id, password: pw };
  }
  return null;
}

export function timingSafeStringMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function verifyAdminBearerToken(token: string) {
  if (!token) return null;
  return AdminSessionModel.findOne({
    token,
    expiresAt: { $gt: new Date() },
  }).lean();
}

export function createApiApp(hooks: RealtimeHooks = NOOP_HOOKS) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  async function requireDb(_req: Request, res: Response, next: NextFunction) {
    const status = await ensureDbConnected();
    if (!status.connected) {
      res.status(503).json({
        error: 'Chat sync service is temporarily unavailable. Please try again.',
        code: 'SERVICE_UNAVAILABLE',
      });
      return;
    }
    next();
  }

  async function requireAdmin(req: Request, res: Response, next: NextFunction) {
    const dbStatus = await ensureDbConnected();
    if (!dbStatus.connected) {
      res.status(503).json({ error: 'Service temporarily unavailable.' });
      return;
    }
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const session = await verifyAdminBearerToken(token);
    if (!session) {
      res.status(401).json({ error: 'Admin authentication required.' });
      return;
    }
    (req as Request & { adminId?: string }).adminId = session.adminId;
    next();
  }

  app.get('/api/health', async (_req, res) => {
    await ensureDbConnected();
    const status = getDbStatus();
    res.json({
      ok: status.connected,
      connected: status.connected,
      timestamp: new Date().toISOString(),
    });
  });

  // Create a new private chat room & owner unique session link
  app.post('/api/rooms', requireDb, async (req, res) => {
    try {
      const rawEmail = String(req.body?.email || '');
      const rawUsername = String(req.body?.chatUsername || '');
      const rawTitle = String(req.body?.title || '');

      if (!isValidEmail(rawEmail)) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }

      const chatUsername = rawUsername.trim();
      if (chatUsername.length < 2 || chatUsername.length > 60) {
        res.status(400).json({ error: 'Chat username must be between 2 and 60 characters.' });
        return;
      }

      const email = normalizeEmail(rawEmail);
      const activeRooms = await getDistinctActiveRoomIdsForEmail(email);
      if (activeRooms.length >= MAX_ROOMS_PER_EMAIL) {
        res.status(403).json({
          error: `Limit reached: One email address can join a maximum of ${MAX_ROOMS_PER_EMAIL} active rooms.`,
          code: 'MAX_ROOMS_PER_EMAIL_EXCEEDED',
        });
        return;
      }

      const title = rawTitle.trim().slice(0, 120) || `${chatUsername}'s Private Room`;
      const roomCode = generateRoomCode();
      const sessionToken = generateToken(20);

      const room = await RoomModel.create({
        roomCode,
        title,
        ownerEmail: email,
        ownerUsername: chatUsername,
      });

      const session = await ParticipantSessionModel.create({
        sessionToken,
        roomId: room._id,
        inviteToken: null,
        role: 'owner',
        email,
        chatUsername,
      });

      res.status(201).json({
        room: {
          id: room._id.toString(),
          roomCode: room.roomCode,
          title: room.title,
          ownerEmail: room.ownerEmail,
          ownerUsername: room.ownerUsername,
          createdAt: room.createdAt,
        },
        session: {
          sessionToken: session.sessionToken,
          role: session.role,
          email: session.email,
          chatUsername: session.chatUsername,
          joinedAt: session.joinedAt,
        },
        redirectPath: `/s/${session.sessionToken}`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to create chat room.';
      res.status(500).json({ error: message });
    }
  });

  // Lookup live summaries for saved unique session links stored in this browser
  app.post('/api/sessions/lookup', requireDb, async (req, res) => {
    try {
      const tokens = Array.isArray(req.body?.sessionTokens)
        ? req.body.sessionTokens
            .filter((t: unknown): t is string => typeof t === 'string' && t.length > 8 && t.length < 128)
            .slice(0, 20)
        : [];

      if (tokens.length === 0) {
        res.json({ sessions: [] });
        return;
      }

      const sessions = await ParticipantSessionModel.find({
        sessionToken: { $in: tokens },
        revoked: false,
      }).lean();

      const roomIds = sessions.map((s) => s.roomId);
      const rooms = await RoomModel.find({ _id: { $in: roomIds } }).lean();
      const roomMap = new Map(rooms.map((r) => [r._id.toString(), r]));

      const counts = await MessageModel.aggregate<{ _id: unknown; count: number }>([
        { $match: { roomId: { $in: roomIds } } },
        { $group: { _id: '$roomId', count: { $sum: 1 } } },
      ]);
      const countMap = new Map(counts.map((c) => [String(c._id), c.count]));

      const results = sessions
        .map((s) => {
          const room = roomMap.get(s.roomId.toString());
          if (!room) return null;
          return {
            sessionToken: s.sessionToken,
            role: s.role,
            chatUsername: s.chatUsername,
            email: s.email,
            joinedAt: s.joinedAt,
            roomId: room._id.toString(),
            roomCode: room.roomCode,
            roomTitle: room.title,
            lastActivityAt: room.lastActivityAt,
            messageCount: countMap.get(room._id.toString()) ?? 0,
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
        .sort((a, b) => new Date(b.lastActivityAt).getTime() - new Date(a.lastActivityAt).getTime());

      res.json({ sessions: results });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to look up sessions.';
      res.status(500).json({ error: message });
    }
  });

  // Load synced room, latest 20 messages, participants, and owner invites for a unique session link
  app.get('/api/sessions/:sessionToken', requireDb, async (req, res) => {
    try {
      const { sessionToken } = req.params;
      const session = await ParticipantSessionModel.findOne({ sessionToken }).lean();
      if (!session) {
        res.status(404).json({ error: 'This unique chat link does not exist.' });
        return;
      }
      if (session.revoked) {
        res.status(403).json({ error: 'Access for this unique link has been revoked by the room owner.' });
        return;
      }

      const room = await RoomModel.findById(session.roomId).lean();
      if (!room) {
        res.status(404).json({ error: 'Chat room no longer exists.' });
        return;
      }

      const now = new Date();
      await ParticipantSessionModel.updateOne(
        { _id: session._id },
        { $set: { lastSeenAt: now } }
      );

      const [recentMessagesDesc, participants, invites] = await Promise.all([
        MessageModel.find({ roomId: room._id })
          .sort({ createdAt: -1, _id: -1 })
          .limit(MESSAGE_PAGE_SIZE + 1)
          .lean(),
        ParticipantSessionModel.find({ roomId: room._id }).sort({ joinedAt: 1 }).lean(),
        session.role === 'owner'
          ? ShareInviteModel.find({ roomId: room._id }).sort({ createdAt: -1 }).lean()
          : Promise.resolve([]),
      ]);
      const hasMoreOlder = recentMessagesDesc.length > MESSAGE_PAGE_SIZE;
      const messages = recentMessagesDesc.slice(0, MESSAGE_PAGE_SIZE).reverse();

      const wsOnlineIds = new Set(hooks.getOnlineParticipantIds(room._id.toString()));

      res.json({
        room: {
          id: room._id.toString(),
          roomCode: room.roomCode,
          title: room.title,
          ownerUsername: room.ownerUsername,
          createdAt: room.createdAt,
          lastActivityAt: room.lastActivityAt,
        },
        currentSession: {
          id: session._id.toString(),
          sessionToken: session.sessionToken,
          role: session.role,
          email: session.email,
          chatUsername: session.chatUsername,
          joinedAt: session.joinedAt,
        },
        participants: participants.map((p) => ({
          id: p._id.toString(),
          sessionToken:
            session.role === 'owner' || p.sessionToken === session.sessionToken ? p.sessionToken : undefined,
          role: p.role,
          chatUsername: p.chatUsername,
          email: session.role === 'owner' ? p.email : undefined,
          revoked: p.revoked,
          joinedAt: p.joinedAt,
          lastSeenAt: p.lastSeenAt,
          online: !p.revoked && wsOnlineIds.has(p._id.toString()),
          isSelf: p.sessionToken === session.sessionToken,
        })),
        invites: invites.map((inv) => ({
          inviteToken: inv.inviteToken,
          label: inv.label,
          usedCount: inv.usedCount,
          revoked: inv.revoked,
          createdAt: inv.createdAt,
        })),
        messages: messages.map((m) => ({
          cursorId: m._id.toString(),
          messageId: m.messageId,
          senderUsername: m.senderUsername,
          senderRole: m.senderRole,
          body: m.body,
          createdAt: m.createdAt,
          isSelf: m.senderSessionToken === session.sessionToken,
        })),
        pagination: {
          hasMoreOlder,
          nextCursor: messages.length > 0 ? messages[0]._id.toString() : null,
          pageSize: MESSAGE_PAGE_SIZE,
        },
        limits: {
          maxUsersPerRoom: MAX_USERS_PER_ROOM,
          maxRoomsPerEmail: MAX_ROOMS_PER_EMAIL,
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to load chat workspace.';
      res.status(500).json({ error: message });
    }
  });

  // Load older paginated messages for a session (20 at a time on scroll up)
  app.get('/api/sessions/:sessionToken/messages', requireDb, async (req, res) => {
    try {
      const { sessionToken } = req.params;
      const beforeCursor = String(req.query.before || '').trim();
      const rawLimit = Number(req.query.limit || MESSAGE_PAGE_SIZE);
      const limit = Number.isFinite(rawLimit)
        ? Math.min(Math.max(1, Math.floor(rawLimit)), 50)
        : MESSAGE_PAGE_SIZE;

      const session = await ParticipantSessionModel.findOne({ sessionToken }).lean();
      if (!session || session.revoked) {
        res.status(403).json({ error: 'Session is invalid or revoked.' });
        return;
      }

      if (!beforeCursor || !mongoose.Types.ObjectId.isValid(beforeCursor)) {
        res.json({ messages: [], hasMoreOlder: false, nextCursor: null });
        return;
      }

      const anchor = await MessageModel.findOne({
        _id: beforeCursor,
        roomId: session.roomId,
      }).lean();

      if (!anchor) {
        res.json({ messages: [], hasMoreOlder: false, nextCursor: null });
        return;
      }

      const rowsDesc = await MessageModel.find({
        roomId: session.roomId,
        $or: [
          { createdAt: { $lt: anchor.createdAt } },
          { createdAt: anchor.createdAt, _id: { $lt: anchor._id } },
        ],
      })
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1)
        .lean();

      const hasMoreOlder = rowsDesc.length > limit;
      const page = rowsDesc.slice(0, limit).reverse();

      res.json({
        messages: page.map((m) => ({
          cursorId: m._id.toString(),
          messageId: m.messageId,
          senderUsername: m.senderUsername,
          senderRole: m.senderRole,
          body: m.body,
          createdAt: m.createdAt,
          isSelf: m.senderSessionToken === session.sessionToken,
        })),
        hasMoreOlder,
        nextCursor: page.length > 0 ? page[0]._id.toString() : null,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to load older messages.';
      res.status(500).json({ error: message });
    }
  });

  // Post a message via REST (persists to DB + broadcasts to any connected WebSocket room)
  app.post('/api/sessions/:sessionToken/messages', requireDb, async (req, res) => {
    try {
      const { sessionToken } = req.params;
      const bodyText = String(req.body?.body || '').trim();
      const rawMessageId =
        typeof req.body?.messageId === 'string' && req.body.messageId.trim()
          ? req.body.messageId.trim().slice(0, 128)
          : crypto.randomUUID();

      if (!bodyText || bodyText.length > 4000) {
        res.status(400).json({ error: 'Message must be between 1 and 4000 characters.' });
        return;
      }

      const session = await ParticipantSessionModel.findOne({ sessionToken }).lean();
      if (!session || session.revoked) {
        res.status(403).json({ error: 'Session is invalid or revoked.' });
        return;
      }

      const existing = await MessageModel.findOne({
        messageId: rawMessageId,
        roomId: session.roomId,
      }).lean();
      if (existing) {
        res.status(200).json({
          message: {
            cursorId: existing._id.toString(),
            messageId: existing.messageId,
            senderUsername: existing.senderUsername,
            senderRole: existing.senderRole,
            body: existing.body,
            createdAt: existing.createdAt,
            senderSessionToken: existing.senderSessionToken,
          },
        });
        return;
      }

      const created = await MessageModel.create({
        messageId: rawMessageId,
        roomId: session.roomId,
        senderSessionToken: session.sessionToken,
        senderUsername: session.chatUsername,
        senderEmail: session.email,
        senderRole: session.role,
        body: bodyText,
      });

      await RoomModel.updateOne(
        { _id: session.roomId },
        { $set: { lastActivityAt: created.createdAt } }
      );

      const payload = {
        cursorId: created._id.toString(),
        messageId: created.messageId,
        senderUsername: created.senderUsername,
        senderRole: created.senderRole,
        body: created.body,
        createdAt: created.createdAt,
        senderSessionToken: created.senderSessionToken,
      };

      hooks.broadcastToRoom(
        session.roomId.toString(),
        {
          type: 'message:new',
          roomId: session.roomId.toString(),
          message: payload,
        },
        {
          type: 'message:new',
          roomId: session.roomId.toString(),
          message: { ...payload, senderEmail: created.senderEmail },
        }
      );

      res.status(201).json({ message: payload });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to send message.';
      res.status(500).json({ error: message });
    }
  });

  // Owner creates a new password-protected share invite link
  app.post('/api/sessions/:sessionToken/invites', requireDb, async (req, res) => {
    try {
      const { sessionToken } = req.params;
      const password = String(req.body?.password || '');
      const label = String(req.body?.label || '').trim().slice(0, 80);

      if (password.trim().length < 4 || password.length > 200) {
        res.status(400).json({ error: 'Share password must be between 4 and 200 characters.' });
        return;
      }

      const session = await ParticipantSessionModel.findOne({ sessionToken }).lean();
      if (!session || session.revoked || session.role !== 'owner') {
        res.status(403).json({ error: 'Only the room owner can generate protected invite links.' });
        return;
      }

      const inviteToken = generateToken(18);
      const passwordHash = hashPassword(password);
      const passwordEncrypted = encryptSecret(password);

      const invite = await ShareInviteModel.create({
        inviteToken,
        roomId: session.roomId,
        label,
        passwordHash,
        passwordEncrypted,
        createdBySessionToken: session.sessionToken,
      });

      hooks.broadcastToAdminWatchers(session.roomId.toString(), {
        type: 'admin:room_updated',
        roomId: session.roomId.toString(),
      });

      res.status(201).json({
        invite: {
          inviteToken: invite.inviteToken,
          label: invite.label,
          usedCount: invite.usedCount,
          revoked: invite.revoked,
          createdAt: invite.createdAt,
        },
        invitePath: `/invite/${invite.inviteToken}`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to generate share link.';
      res.status(500).json({ error: message });
    }
  });

  // Owner revokes an invite link
  app.patch('/api/sessions/:sessionToken/invites/:inviteToken/revoke', requireDb, async (req, res) => {
    try {
      const { sessionToken, inviteToken } = req.params;
      const session = await ParticipantSessionModel.findOne({ sessionToken }).lean();
      if (!session || session.revoked || session.role !== 'owner') {
        res.status(403).json({ error: 'Only the room owner can revoke invites.' });
        return;
      }

      const updated = await ShareInviteModel.findOneAndUpdate(
        { inviteToken, roomId: session.roomId },
        { $set: { revoked: true } },
        { new: true }
      ).lean();

      if (!updated) {
        res.status(404).json({ error: 'Invite link not found.' });
        return;
      }

      hooks.broadcastToAdminWatchers(session.roomId.toString(), {
        type: 'admin:room_updated',
        roomId: session.roomId.toString(),
      });

      res.json({ ok: true, inviteToken: updated.inviteToken, revoked: updated.revoked });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to revoke invite.';
      res.status(500).json({ error: message });
    }
  });

  // Owner revokes a guest's unique personal session link
  app.patch('/api/sessions/:sessionToken/participants/:targetSessionToken/revoke', requireDb, async (req, res) => {
    try {
      const { sessionToken, targetSessionToken } = req.params;
      const ownerSession = await ParticipantSessionModel.findOne({ sessionToken }).lean();
      if (!ownerSession || ownerSession.revoked || ownerSession.role !== 'owner') {
        res.status(403).json({ error: 'Only the room owner can revoke guest access.' });
        return;
      }

      if (targetSessionToken === ownerSession.sessionToken) {
        res.status(400).json({ error: 'You cannot revoke your own owner session.' });
        return;
      }

      const updated = await ParticipantSessionModel.findOneAndUpdate(
        { sessionToken: targetSessionToken, roomId: ownerSession.roomId, role: 'guest' },
        { $set: { revoked: true } },
        { new: true }
      ).lean();

      if (!updated) {
        res.status(404).json({ error: 'Guest session not found.' });
        return;
      }

      hooks.closeSessionSockets(targetSessionToken, 'Access revoked by room owner.');
      hooks.broadcastToRoom(ownerSession.roomId.toString(), {
        type: 'presence:update',
        roomId: ownerSession.roomId.toString(),
        onlineParticipantIds: hooks.getOnlineParticipantIds(ownerSession.roomId.toString()),
        revokedParticipantId: updated._id.toString(),
      });

      res.json({ ok: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to revoke participant.';
      res.status(500).json({ error: message });
    }
  });

  // Public invite metadata (zero chat history or participant leakage before password unlock)
  app.get('/api/invites/:inviteToken', requireDb, async (req, res) => {
    try {
      const { inviteToken } = req.params;
      const invite = await ShareInviteModel.findOne({ inviteToken }).lean();
      if (!invite) {
        res.status(404).json({ error: 'Invite link not found.' });
        return;
      }

      const room = await RoomModel.findById(invite.roomId).lean();
      if (!room) {
        res.status(404).json({ error: 'Associated chat room no longer exists.' });
        return;
      }

      const activeUsersCount = await ParticipantSessionModel.countDocuments({
        roomId: room._id,
        revoked: false,
      });

      res.json({
        inviteToken: invite.inviteToken,
        valid: !invite.revoked,
        revoked: invite.revoked,
        label: invite.label,
        roomTitle: room.title,
        roomCode: room.roomCode,
        ownerUsername: room.ownerUsername,
        createdAt: invite.createdAt,
        activeUsersCount,
        maxUsers: MAX_USERS_PER_ROOM,
        isFull: activeUsersCount >= MAX_USERS_PER_ROOM,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to inspect invite link.';
      res.status(500).json({ error: message });
    }
  });

  // Second user unlocks invite with password -> creates a brand-new unique personal session URL
  app.post('/api/invites/:inviteToken/unlock', requireDb, async (req, res) => {
    try {
      const { inviteToken } = req.params;
      const password = String(req.body?.password || '');
      const rawUsername = String(req.body?.chatUsername || '');
      const rawEmail = String(req.body?.email || '');

      const chatUsername = rawUsername.trim();
      if (chatUsername.length < 2 || chatUsername.length > 60) {
        res.status(400).json({ error: 'Chat username must be between 2 and 60 characters.' });
        return;
      }

      if (!isValidEmail(rawEmail)) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }

      const email = normalizeEmail(rawEmail);

      const invite = await ShareInviteModel.findOne({ inviteToken }).lean();
      if (!invite) {
        res.status(404).json({ error: 'Invite link not found.' });
        return;
      }
      if (invite.revoked) {
        res.status(403).json({ error: 'This invite link has been revoked by the owner.' });
        return;
      }

      if (!verifyPassword(password, invite.passwordHash)) {
        res.status(401).json({ error: 'Incorrect password. Please check with the person who shared this link.' });
        return;
      }

      const room = await RoomModel.findById(invite.roomId).lean();
      if (!room) {
        res.status(404).json({ error: 'Chat room no longer exists.' });
        return;
      }

      const activeRoomUsers = await ParticipantSessionModel.countDocuments({
        roomId: room._id,
        revoked: false,
      });
      if (activeRoomUsers >= MAX_USERS_PER_ROOM) {
        res.status(403).json({
          error: `This room has reached the maximum limit of ${MAX_USERS_PER_ROOM} active users.`,
          code: 'ROOM_FULL',
        });
        return;
      }

      const activeRoomsForEmail = await getDistinctActiveRoomIdsForEmail(email);
      const alreadyInRoom = activeRoomsForEmail.includes(room._id.toString());
      if (!alreadyInRoom && activeRoomsForEmail.length >= MAX_ROOMS_PER_EMAIL) {
        res.status(403).json({
          error: `Limit reached: One email address can join a maximum of ${MAX_ROOMS_PER_EMAIL} active rooms.`,
          code: 'MAX_ROOMS_PER_EMAIL_EXCEEDED',
        });
        return;
      }

      const guestSessionToken = generateToken(20);
      const guestSession = await ParticipantSessionModel.create({
        sessionToken: guestSessionToken,
        roomId: room._id,
        inviteToken: invite.inviteToken,
        role: 'guest',
        email,
        chatUsername,
      });

      await ShareInviteModel.updateOne({ _id: invite._id }, { $inc: { usedCount: 1 } });

      hooks.broadcastToRoom(
        room._id.toString(),
        {
          type: 'participant:joined',
          roomId: room._id.toString(),
          participant: {
            id: guestSession._id.toString(),
            role: guestSession.role,
            chatUsername: guestSession.chatUsername,
            joinedAt: guestSession.joinedAt,
            revoked: false,
            online: false,
          },
        },
        {
          type: 'admin:room_updated',
          roomId: room._id.toString(),
        }
      );

      res.status(201).json({
        sessionToken: guestSession.sessionToken,
        redirectPath: `/s/${guestSession.sessionToken}`,
        roomTitle: room.title,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to unlock chat room.';
      res.status(500).json({ error: message });
    }
  });

  // =========================================================================
  // Stealth Operations / Admin Endpoints (Completely disconnected from Client UI)
  // =========================================================================

  app.get('/api/ops/status', requireDb, async (req, res) => {
    try {
      const envAdmin = getEnvAdminCredentials();
      const accountCount = envAdmin ? 1 : await AdminAccountModel.countDocuments();
      const authHeader = req.headers.authorization || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const activeSession = token ? await verifyAdminBearerToken(token) : null;

      res.json({
        needsSetup: !envAdmin && accountCount === 0,
        authenticated: Boolean(activeSession),
        adminId: activeSession?.adminId ?? null,
      });
    } catch {
      res.status(500).json({ error: 'Unable to check admin status.' });
    }
  });

  app.post('/api/ops/setup', requireDb, async (req, res) => {
    try {
      const envAdmin = getEnvAdminCredentials();
      const existingCount = await AdminAccountModel.countDocuments();
      if (envAdmin || existingCount > 0) {
        res.status(403).json({ error: 'Admin account is already initialized. Please sign in.' });
        return;
      }

      const adminId = String(req.body?.adminId || '').trim().toLowerCase();
      const password = String(req.body?.password || '');

      if (adminId.length < 3 || adminId.length > 64) {
        res.status(400).json({ error: 'Admin ID must be between 3 and 64 characters.' });
        return;
      }
      if (password.length < 6 || password.length > 200) {
        res.status(400).json({ error: 'Password must be between 6 and 200 characters.' });
        return;
      }

      await AdminAccountModel.create({
        adminId,
        passwordHash: hashPassword(password),
      });

      const token = generateToken(24);
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
      await AdminSessionModel.create({ token, adminId, expiresAt });

      res.status(201).json({ adminToken: token, adminId });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to initialize admin account.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/ops/login', requireDb, async (req, res) => {
    try {
      const adminId = String(req.body?.adminId || '').trim().toLowerCase();
      const password = String(req.body?.password || '');

      if (!adminId || !password || adminId.length > 64 || password.length > 200) {
        res.status(400).json({ error: 'Admin ID and password are required.' });
        return;
      }

      const envAdmin = getEnvAdminCredentials();
      let valid = false;

      if (envAdmin) {
        valid =
          timingSafeStringMatch(adminId, envAdmin.adminId) &&
          timingSafeStringMatch(password, envAdmin.password);
      } else {
        const account = await AdminAccountModel.findOne({ adminId }).lean();
        if (account && verifyPassword(password, account.passwordHash)) {
          valid = true;
        }
      }

      if (!valid) {
        res.status(401).json({ error: 'Invalid Admin ID or password.' });
        return;
      }

      const token = generateToken(24);
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
      await AdminSessionModel.create({ token, adminId, expiresAt });

      res.json({ adminToken: token, adminId });
    } catch {
      res.status(500).json({ error: 'Unable to sign in.' });
    }
  });

  app.post('/api/ops/logout', requireDb, async (req, res) => {
    try {
      const authHeader = req.headers.authorization || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (token) {
        await AdminSessionModel.deleteOne({ token });
      }
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Unable to sign out.' });
    }
  });

  app.get('/api/ops/overview', requireAdmin, async (_req, res) => {
    try {
      const [rooms, sessions, invites, msgCountsByRoom, msgCountsByEmail] = await Promise.all([
        RoomModel.find().sort({ lastActivityAt: -1 }).lean(),
        ParticipantSessionModel.find().sort({ joinedAt: -1 }).lean(),
        ShareInviteModel.find().lean(),
        MessageModel.aggregate<{ _id: unknown; count: number }>([
          { $group: { _id: '$roomId', count: { $sum: 1 } } },
        ]),
        MessageModel.aggregate<{ _id: string; count: number }>([
          { $group: { _id: '$senderEmail', count: { $sum: 1 } } },
        ]),
      ]);

      const msgCountRoomMap = new Map(msgCountsByRoom.map((m) => [String(m._id), m.count]));
      const msgCountEmailMap = new Map(msgCountsByEmail.map((m) => [m._id, m.count]));

      const onlineIdsByRoom = new Map<string, Set<string>>();
      for (const r of rooms) {
        const rid = r._id.toString();
        onlineIdsByRoom.set(rid, new Set(hooks.getOnlineParticipantIds(rid)));
      }

      const roomMap = new Map(rooms.map((r) => [r._id.toString(), r]));
      const invitesByRoom = new Map<string, number>();
      for (const inv of invites) {
        const rid = inv.roomId.toString();
        invitesByRoom.set(rid, (invitesByRoom.get(rid) ?? 0) + 1);
      }

      const activeCountByRoom = new Map<string, number>();
      const onlineCountByRoom = new Map<string, number>();
      let totalOnlineUsers = 0;

      for (const s of sessions) {
        const rid = s.roomId.toString();
        if (!s.revoked) {
          activeCountByRoom.set(rid, (activeCountByRoom.get(rid) ?? 0) + 1);
          if (onlineIdsByRoom.get(rid)?.has(s._id.toString())) {
            onlineCountByRoom.set(rid, (onlineCountByRoom.get(rid) ?? 0) + 1);
            totalOnlineUsers += 1;
          }
        }
      }

      const roomSummaries = rooms.map((r) => {
        const rid = r._id.toString();
        return {
          id: rid,
          roomCode: r.roomCode,
          title: r.title,
          ownerEmail: r.ownerEmail,
          ownerUsername: r.ownerUsername,
          activeUsersCount: activeCountByRoom.get(rid) ?? 0,
          onlineUsersCount: onlineCountByRoom.get(rid) ?? 0,
          maxUsers: MAX_USERS_PER_ROOM,
          invitesCount: invitesByRoom.get(rid) ?? 0,
          messageCount: msgCountRoomMap.get(rid) ?? 0,
          createdAt: r.createdAt,
          lastActivityAt: r.lastActivityAt,
        };
      });

      const userMap = new Map<
        string,
        {
          email: string;
          usernames: Set<string>;
          activeRoomIds: Set<string>;
          onlineNow: boolean;
          lastSeenAt: Date;
          sessions: Array<{
            sessionToken: string;
            roomId: string;
            roomTitle: string;
            roomCode: string;
            role: 'owner' | 'guest';
            chatUsername: string;
            online: boolean;
            revoked: boolean;
            joinedAt: Date;
          }>;
        }
      >();

      for (const s of sessions) {
        const rid = s.roomId.toString();
        const room = roomMap.get(rid);
        const isOnline = !s.revoked && Boolean(onlineIdsByRoom.get(rid)?.has(s._id.toString()));

        let entry = userMap.get(s.email);
        if (!entry) {
          entry = {
            email: s.email,
            usernames: new Set<string>(),
            activeRoomIds: new Set<string>(),
            onlineNow: false,
            lastSeenAt: s.lastSeenAt,
            sessions: [],
          };
          userMap.set(s.email, entry);
        }

        entry.usernames.add(s.chatUsername);
        if (!s.revoked) {
          entry.activeRoomIds.add(rid);
        }
        if (isOnline) {
          entry.onlineNow = true;
        }
        if (new Date(s.lastSeenAt).getTime() > new Date(entry.lastSeenAt).getTime()) {
          entry.lastSeenAt = s.lastSeenAt;
        }

        entry.sessions.push({
          sessionToken: s.sessionToken,
          roomId: rid,
          roomTitle: room?.title ?? 'Unknown Room',
          roomCode: room?.roomCode ?? '—',
          role: s.role,
          chatUsername: s.chatUsername,
          online: isOnline,
          revoked: s.revoked,
          joinedAt: s.joinedAt,
        });
      }

      const users = Array.from(userMap.values())
        .map((u) => ({
          email: u.email,
          usernames: Array.from(u.usernames),
          activeRoomsCount: u.activeRoomIds.size,
          maxRoomsPerEmail: MAX_ROOMS_PER_EMAIL,
          onlineNow: u.onlineNow,
          messageCount: msgCountEmailMap.get(u.email) ?? 0,
          lastSeenAt: u.lastSeenAt,
          sessions: u.sessions,
        }))
        .sort((a, b) => new Date(b.lastSeenAt).getTime() - new Date(a.lastSeenAt).getTime());

      const totalMessages = msgCountsByRoom.reduce((sum, item) => sum + item.count, 0);

      res.json({
        metrics: {
          totalRooms: rooms.length,
          totalOnlineUsers,
          totalUniqueUsers: users.length,
          totalMessages,
        },
        rooms: roomSummaries,
        users,
      });
    } catch {
      res.status(500).json({ error: 'Unable to load overview data.' });
    }
  });

  app.get('/api/ops/rooms/:roomId', requireAdmin, async (req, res) => {
    try {
      const { roomId } = req.params;
      if (!mongoose.Types.ObjectId.isValid(roomId)) {
        res.status(404).json({ error: 'Room not found.' });
        return;
      }

      const room = await RoomModel.findById(roomId).lean();
      if (!room) {
        res.status(404).json({ error: 'Room not found.' });
        return;
      }

      const [recentMessagesDesc, totalMessageCount, participants, invites] = await Promise.all([
        MessageModel.find({ roomId: room._id })
          .sort({ createdAt: -1, _id: -1 })
          .limit(MESSAGE_PAGE_SIZE + 1)
          .lean(),
        MessageModel.countDocuments({ roomId: room._id }),
        ParticipantSessionModel.find({ roomId: room._id }).sort({ joinedAt: 1 }).lean(),
        ShareInviteModel.find({ roomId: room._id }).sort({ createdAt: -1 }).lean(),
      ]);

      const hasMoreOlder = recentMessagesDesc.length > MESSAGE_PAGE_SIZE;
      const messages = recentMessagesDesc.slice(0, MESSAGE_PAGE_SIZE).reverse();
      const wsOnlineIds = new Set(hooks.getOnlineParticipantIds(room._id.toString()));

      res.json({
        room: {
          id: room._id.toString(),
          roomCode: room.roomCode,
          title: room.title,
          ownerEmail: room.ownerEmail,
          ownerUsername: room.ownerUsername,
          createdAt: room.createdAt,
          lastActivityAt: room.lastActivityAt,
          maxUsers: MAX_USERS_PER_ROOM,
          totalMessageCount,
        },
        participants: participants.map((p) => ({
          id: p._id.toString(),
          sessionToken: p.sessionToken,
          inviteToken: p.inviteToken,
          role: p.role,
          email: p.email,
          chatUsername: p.chatUsername,
          revoked: p.revoked,
          online: !p.revoked && wsOnlineIds.has(p._id.toString()),
          joinedAt: p.joinedAt,
          lastSeenAt: p.lastSeenAt,
        })),
        invites: invites.map((inv) => ({
          inviteToken: inv.inviteToken,
          label: inv.label,
          password: decryptSecret(inv.passwordEncrypted),
          usedCount: inv.usedCount,
          revoked: inv.revoked,
          createdAt: inv.createdAt,
        })),
        messages: messages.map((m) => ({
          cursorId: m._id.toString(),
          messageId: m.messageId,
          senderUsername: m.senderUsername,
          senderEmail: m.senderEmail,
          senderRole: m.senderRole,
          body: m.body,
          createdAt: m.createdAt,
        })),
        pagination: {
          hasMoreOlder,
          nextCursor: messages.length > 0 ? messages[0]._id.toString() : null,
          pageSize: MESSAGE_PAGE_SIZE,
        },
      });
    } catch {
      res.status(500).json({ error: 'Unable to load room details.' });
    }
  });

  app.get('/api/ops/rooms/:roomId/messages', requireAdmin, async (req, res) => {
    try {
      const { roomId } = req.params;
      if (!mongoose.Types.ObjectId.isValid(roomId)) {
        res.status(404).json({ error: 'Room not found.' });
        return;
      }

      const beforeCursor = String(req.query.before || '').trim();
      const rawLimit = Number(req.query.limit || MESSAGE_PAGE_SIZE);
      const limit = Number.isFinite(rawLimit)
        ? Math.min(Math.max(1, Math.floor(rawLimit)), 50)
        : MESSAGE_PAGE_SIZE;

      if (!beforeCursor || !mongoose.Types.ObjectId.isValid(beforeCursor)) {
        res.json({ messages: [], hasMoreOlder: false, nextCursor: null });
        return;
      }

      const anchor = await MessageModel.findOne({ _id: beforeCursor, roomId }).lean();
      if (!anchor) {
        res.json({ messages: [], hasMoreOlder: false, nextCursor: null });
        return;
      }

      const rowsDesc = await MessageModel.find({
        roomId,
        $or: [
          { createdAt: { $lt: anchor.createdAt } },
          { createdAt: anchor.createdAt, _id: { $lt: anchor._id } },
        ],
      })
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1)
        .lean();

      const hasMoreOlder = rowsDesc.length > limit;
      const page = rowsDesc.slice(0, limit).reverse();

      res.json({
        messages: page.map((m) => ({
          cursorId: m._id.toString(),
          messageId: m.messageId,
          senderUsername: m.senderUsername,
          senderEmail: m.senderEmail,
          senderRole: m.senderRole,
          body: m.body,
          createdAt: m.createdAt,
        })),
        hasMoreOlder,
        nextCursor: page.length > 0 ? page[0]._id.toString() : null,
      });
    } catch {
      res.status(500).json({ error: 'Unable to load older messages.' });
    }
  });

  app.patch('/api/ops/invites/:inviteToken/revoke', requireAdmin, async (req, res) => {
    try {
      const { inviteToken } = req.params;
      const updated = await ShareInviteModel.findOneAndUpdate(
        { inviteToken },
        { $set: { revoked: true } },
        { new: true }
      ).lean();
      if (!updated) {
        res.status(404).json({ error: 'Invite link not found.' });
        return;
      }
      hooks.broadcastToAdminWatchers(updated.roomId.toString(), {
        type: 'admin:room_updated',
        roomId: updated.roomId.toString(),
      });
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Unable to revoke invite.' });
    }
  });

  app.patch('/api/ops/sessions/:sessionToken/revoke', requireAdmin, async (req, res) => {
    try {
      const { sessionToken } = req.params;
      const updated = await ParticipantSessionModel.findOneAndUpdate(
        { sessionToken },
        { $set: { revoked: true } },
        { new: true }
      ).lean();
      if (!updated) {
        res.status(404).json({ error: 'Session not found.' });
        return;
      }

      const rid = updated.roomId.toString();
      hooks.closeSessionSockets(sessionToken, 'Access revoked by administrator.');
      hooks.broadcastToRoom(rid, {
        type: 'presence:update',
        roomId: rid,
        onlineParticipantIds: hooks.getOnlineParticipantIds(rid),
        revokedParticipantId: updated._id.toString(),
      });

      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Unable to revoke session.' });
    }
  });

  return app;
}
