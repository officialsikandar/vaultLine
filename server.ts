import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  ensureDbConnected,
  RoomModel,
  ParticipantSessionModel,
  MessageModel,
} from './server/db.ts';
import { createApiApp, verifyAdminBearerToken } from './server/app.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;

interface ConnectedClient {
  ws: WebSocket;
  participantId: string;
  sessionToken: string;
  roomId: string;
  chatUsername: string;
  role: 'owner' | 'guest';
}

const roomClients = new Map<string, Set<ConnectedClient>>();
const adminRoomWatchers = new Map<string, Set<WebSocket>>();

function getOnlineParticipantIds(roomId: string): string[] {
  const clients = roomClients.get(roomId);
  if (!clients) return [];
  const ids = new Set<string>();
  for (const client of clients) {
    if (client.ws.readyState === WebSocket.OPEN) {
      ids.add(client.participantId);
    }
  }
  return Array.from(ids);
}

function broadcastToAdminWatchers(roomId: string, event: unknown) {
  const watchers = adminRoomWatchers.get(roomId);
  if (!watchers) return;
  const payload = JSON.stringify(event);
  for (const ws of watchers) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(payload);
    }
  }
}

function broadcastToRoom(roomId: string, event: unknown, adminEvent?: unknown) {
  const clients = roomClients.get(roomId);
  if (clients) {
    const payload = JSON.stringify(event);
    for (const client of clients) {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(payload);
      }
    }
  }
  broadcastToAdminWatchers(roomId, adminEvent ?? event);
}

function closeSessionSockets(sessionToken: string, reason: string) {
  for (const [roomId, clients] of roomClients.entries()) {
    for (const client of Array.from(clients)) {
      if (client.sessionToken === sessionToken) {
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.send(JSON.stringify({ type: 'session:revoked', reason }));
          client.ws.close(4003, reason);
        }
        clients.delete(client);
      }
    }
    if (clients.size === 0) {
      roomClients.delete(roomId);
    }
  }
}

async function startServer() {
  await ensureDbConnected().catch(() => undefined);

  const app = createApiApp({
    getOnlineParticipantIds,
    broadcastToRoom,
    broadcastToAdminWatchers,
    closeSessionSockets,
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  const adminWss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const reqUrl = new URL(request.url || '/', `http://localhost:${PORT}`);
    if (reqUrl.pathname === '/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else if (reqUrl.pathname === '/ws-admin') {
      adminWss.handleUpgrade(request, socket, head, (ws) => {
        adminWss.emit('connection', ws, request);
      });
    }
  });

  adminWss.on('connection', (ws, request) => {
    let watchedRoomId: string | null = null;
    let closedEarly = false;

    ws.on('close', () => {
      closedEarly = true;
      if (watchedRoomId) {
        const watchers = adminRoomWatchers.get(watchedRoomId);
        if (watchers) {
          watchers.delete(ws);
          if (watchers.size === 0) {
            adminRoomWatchers.delete(watchedRoomId);
          }
        }
      }
    });

    void (async () => {
      try {
        const reqUrl = new URL(request.url || '/', `http://localhost:${PORT}`);
        const adminToken = reqUrl.searchParams.get('adminToken')?.trim() || '';
        const roomId = reqUrl.searchParams.get('roomId')?.trim() || '';

        if (!adminToken || !roomId) {
          ws.close(4001, 'Missing credentials or roomId');
          return;
        }

        const dbStatus = await ensureDbConnected();
        if (!dbStatus.connected) {
          ws.close(4503, 'Service unavailable');
          return;
        }

        const adminSession = await verifyAdminBearerToken(adminToken);
        if (!adminSession) {
          ws.close(4003, 'Unauthorized');
          return;
        }

        if (closedEarly || ws.readyState !== WebSocket.OPEN) {
          return;
        }

        watchedRoomId = roomId;
        if (!adminRoomWatchers.has(roomId)) {
          adminRoomWatchers.set(roomId, new Set());
        }
        adminRoomWatchers.get(roomId)!.add(ws);

        ws.send(
          JSON.stringify({
            type: 'presence:update',
            roomId,
            onlineParticipantIds: getOnlineParticipantIds(roomId),
          })
        );
      } catch {
        ws.close(1011, 'Unexpected server error');
      }
    })();
  });

  wss.on('connection', (ws, request) => {
    const queuedMessages: string[] = [];
    let isReady = false;
    let isClosed = false;
    let registeredClient: ConnectedClient | null = null;

    const handleSocketMessage = async (rawStr: string) => {
      if (!registeredClient) return;
      try {
        const parsed = JSON.parse(rawStr) as {
          type?: string;
          body?: string;
          messageId?: string;
          isTyping?: boolean;
        };

        if (parsed.type === 'message:send') {
          const bodyText = String(parsed.body || '').trim();
          if (!bodyText || bodyText.length > 4000) return;

          const latestSession = await ParticipantSessionModel.findOne({
            sessionToken: registeredClient.sessionToken,
          }).lean();
          if (!latestSession || latestSession.revoked) {
            ws.send(JSON.stringify({ type: 'session:revoked', reason: 'Access revoked.' }));
            ws.close(4003, 'Access revoked');
            return;
          }

          const messageId =
            typeof parsed.messageId === 'string' && parsed.messageId.trim()
              ? parsed.messageId.trim().slice(0, 128)
              : crypto.randomUUID();

          const existing = await MessageModel.findOne({
            messageId,
            roomId: latestSession.roomId,
          }).lean();
          if (existing) {
            return;
          }

          const created = await MessageModel.create({
            messageId,
            roomId: latestSession.roomId,
            senderSessionToken: latestSession.sessionToken,
            senderUsername: latestSession.chatUsername,
            senderEmail: latestSession.email,
            senderRole: latestSession.role,
            body: bodyText,
          });

          await RoomModel.updateOne(
            { _id: latestSession.roomId },
            { $set: { lastActivityAt: created.createdAt } }
          );

          const adminPayload = {
            cursorId: created._id.toString(),
            messageId: created.messageId,
            senderUsername: created.senderUsername,
            senderEmail: created.senderEmail,
            senderRole: created.senderRole,
            body: created.body,
            createdAt: created.createdAt,
            senderSessionToken: created.senderSessionToken,
          };

          broadcastToRoom(
            registeredClient.roomId,
            {
              type: 'message:new',
              roomId: registeredClient.roomId,
              message: {
                cursorId: created._id.toString(),
                messageId: created.messageId,
                senderUsername: created.senderUsername,
                senderRole: created.senderRole,
                body: created.body,
                createdAt: created.createdAt,
                senderSessionToken: created.senderSessionToken,
              },
            },
            {
              type: 'message:new',
              roomId: registeredClient.roomId,
              message: adminPayload,
            }
          );
        } else if (parsed.type === 'typing:state') {
          const isTyping = Boolean(parsed.isTyping);
          const clients = roomClients.get(registeredClient.roomId);
          if (!clients) return;
          const payload = JSON.stringify({
            type: 'typing:update',
            roomId: registeredClient.roomId,
            participantId: registeredClient.participantId,
            chatUsername: registeredClient.chatUsername,
            isTyping,
          });
          for (const target of clients) {
            if (target !== registeredClient && target.ws.readyState === WebSocket.OPEN) {
              target.ws.send(payload);
            }
          }
        }
      } catch {
        // Ignore malformed client payloads
      }
    };

    ws.on('message', (rawData) => {
      const str = rawData.toString();
      if (!isReady) {
        queuedMessages.push(str);
      } else {
        void handleSocketMessage(str);
      }
    });

    ws.on('close', () => {
      isClosed = true;
      if (!registeredClient) return;
      const clients = roomClients.get(registeredClient.roomId);
      if (clients) {
        clients.delete(registeredClient);
        if (clients.size === 0) {
          roomClients.delete(registeredClient.roomId);
        } else {
          broadcastToRoom(registeredClient.roomId, {
            type: 'presence:update',
            roomId: registeredClient.roomId,
            onlineParticipantIds: getOnlineParticipantIds(registeredClient.roomId),
          });
        }
      }
    });

    void (async () => {
      try {
        const reqUrl = new URL(request.url || '/', `http://localhost:${PORT}`);
        const sessionToken = reqUrl.searchParams.get('sessionToken')?.trim() || '';

        if (!sessionToken) {
          ws.close(4001, 'Missing sessionToken');
          return;
        }

        const dbStatus = await ensureDbConnected();
        if (!dbStatus.connected) {
          ws.close(4503, 'Service unavailable');
          return;
        }

        const session = await ParticipantSessionModel.findOne({ sessionToken }).lean();
        if (!session || session.revoked) {
          ws.close(4003, 'Session invalid or revoked');
          return;
        }

        if (isClosed || ws.readyState !== WebSocket.OPEN) {
          return;
        }

        const roomId = session.roomId.toString();
        const client: ConnectedClient = {
          ws,
          participantId: session._id.toString(),
          sessionToken: session.sessionToken,
          roomId,
          chatUsername: session.chatUsername,
          role: session.role,
        };
        registeredClient = client;

        if (!roomClients.has(roomId)) {
          roomClients.set(roomId, new Set());
        }
        roomClients.get(roomId)!.add(client);

        await ParticipantSessionModel.updateOne(
          { _id: session._id },
          { $set: { lastSeenAt: new Date() } }
        );

        broadcastToRoom(roomId, {
          type: 'presence:update',
          roomId,
          onlineParticipantIds: getOnlineParticipantIds(roomId),
        });

        isReady = true;
        while (queuedMessages.length > 0) {
          const nextMsg = queuedMessages.shift()!;
          await handleSocketMessage(nextMsg);
        }
      } catch {
        ws.close(1011, 'Unexpected server error');
      }
    })();
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`VaultLine server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
