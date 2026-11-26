import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const roomSchema = new Schema(
  {
    roomCode: { type: String, required: true, unique: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    ownerEmail: { type: String, required: true, lowercase: true, trim: true, index: true },
    ownerUsername: { type: String, required: true, trim: true, maxlength: 60 },
    createdAt: { type: Date, default: () => new Date() },
    lastActivityAt: { type: Date, default: () => new Date(), index: true },
  },
  { collection: 'rooms', versionKey: false }
);

const shareInviteSchema = new Schema(
  {
    inviteToken: { type: String, required: true, unique: true, index: true },
    roomId: { type: Schema.Types.ObjectId, ref: 'Room', required: true, index: true },
    label: { type: String, default: '', trim: true, maxlength: 80 },
    passwordHash: { type: String, required: true },
    passwordEncrypted: { type: String, default: null },
    createdBySessionToken: { type: String, required: true },
    usedCount: { type: Number, default: 0 },
    revoked: { type: Boolean, default: false },
    createdAt: { type: Date, default: () => new Date() },
  },
  { collection: 'share_invites', versionKey: false }
);

const participantSessionSchema = new Schema(
  {
    sessionToken: { type: String, required: true, unique: true, index: true },
    roomId: { type: Schema.Types.ObjectId, ref: 'Room', required: true, index: true },
    inviteToken: { type: String, default: null },
    role: { type: String, enum: ['owner', 'guest'], required: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    chatUsername: { type: String, required: true, trim: true, maxlength: 60 },
    revoked: { type: Boolean, default: false },
    joinedAt: { type: Date, default: () => new Date() },
    lastSeenAt: { type: Date, default: () => new Date() },
  },
  { collection: 'participant_sessions', versionKey: false }
);

const messageSchema = new Schema(
  {
    messageId: { type: String, required: true, unique: true, index: true },
    roomId: { type: Schema.Types.ObjectId, ref: 'Room', required: true },
    senderSessionToken: { type: String, required: true },
    senderUsername: { type: String, required: true, trim: true },
    senderEmail: { type: String, required: true, lowercase: true, trim: true },
    senderRole: { type: String, enum: ['owner', 'guest'], required: true },
    body: { type: String, required: true, trim: true, maxlength: 4000 },
    createdAt: { type: Date, default: () => new Date() },
  },
  { collection: 'messages', versionKey: false }
);

const adminAccountSchema = new Schema(
  {
    adminId: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    passwordHash: { type: String, required: true },
    createdAt: { type: Date, default: () => new Date() },
  },
  { collection: 'admin_accounts', versionKey: false }
);

const adminSessionSchema = new Schema(
  {
    token: { type: String, required: true, unique: true, index: true },
    adminId: { type: String, required: true, lowercase: true, trim: true },
    createdAt: { type: Date, default: () => new Date() },
    expiresAt: { type: Date, required: true, index: true },
  },
  { collection: 'admin_sessions', versionKey: false }
);

messageSchema.index({ roomId: 1, createdAt: 1 });
participantSessionSchema.index({ email: 1, revoked: 1 });
participantSessionSchema.index({ roomId: 1, revoked: 1 });
adminSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type RoomDoc = InferSchemaType<typeof roomSchema> & { _id: mongoose.Types.ObjectId };
export type ShareInviteDoc = InferSchemaType<typeof shareInviteSchema> & { _id: mongoose.Types.ObjectId };
export type ParticipantSessionDoc = InferSchemaType<typeof participantSessionSchema> & { _id: mongoose.Types.ObjectId };
export type MessageDoc = InferSchemaType<typeof messageSchema> & { _id: mongoose.Types.ObjectId };
export type AdminAccountDoc = InferSchemaType<typeof adminAccountSchema> & { _id: mongoose.Types.ObjectId };
export type AdminSessionDoc = InferSchemaType<typeof adminSessionSchema> & { _id: mongoose.Types.ObjectId };

export const RoomModel: Model<RoomDoc> =
  (mongoose.models.Room as Model<RoomDoc>) || mongoose.model<RoomDoc>('Room', roomSchema);

export const ShareInviteModel: Model<ShareInviteDoc> =
  (mongoose.models.ShareInvite as Model<ShareInviteDoc>) ||
  mongoose.model<ShareInviteDoc>('ShareInvite', shareInviteSchema);

export const ParticipantSessionModel: Model<ParticipantSessionDoc> =
  (mongoose.models.ParticipantSession as Model<ParticipantSessionDoc>) ||
  mongoose.model<ParticipantSessionDoc>('ParticipantSession', participantSessionSchema);

export const MessageModel: Model<MessageDoc> =
  (mongoose.models.Message as Model<MessageDoc>) || mongoose.model<MessageDoc>('Message', messageSchema);

export const AdminAccountModel: Model<AdminAccountDoc> =
  (mongoose.models.AdminAccount as Model<AdminAccountDoc>) ||
  mongoose.model<AdminAccountDoc>('AdminAccount', adminAccountSchema);

export const AdminSessionModel: Model<AdminSessionDoc> =
  (mongoose.models.AdminSession as Model<AdminSessionDoc>) ||
  mongoose.model<AdminSessionDoc>('AdminSession', adminSessionSchema);

let lastConnectionError: string | null = null;
let connectingPromise: Promise<boolean> | null = null;

export async function ensureDbConnected(): Promise<{ connected: boolean; error: string | null }> {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    lastConnectionError = 'Data storage configuration is missing.';
    return { connected: false, error: lastConnectionError };
  }

  if (mongoose.connection.readyState === 1) {
    lastConnectionError = null;
    return { connected: true, error: null };
  }

  if (!connectingPromise) {
    connectingPromise = mongoose
      .connect(uri, {
        serverSelectionTimeoutMS: 6000,
        maxPoolSize: 10,
      })
      .then(() => {
        lastConnectionError = null;
        return true;
      })
      .catch(() => {
        lastConnectionError = 'Unable to reach storage service.';
        return false;
      })
      .finally(() => {
        connectingPromise = null;
      });
  }

  const ok = await connectingPromise;
  return { connected: ok, error: ok ? null : lastConnectionError };
}

export function getDbStatus() {
  const readyState = mongoose.connection.readyState;
  return {
    connected: readyState === 1,
    readyState,
  };
}
