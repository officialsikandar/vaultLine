import React from 'react';
import { X, Users, UserX } from 'lucide-react';
import type { ParticipantInfo } from '../types.ts';

interface UsersListModalProps {
  open: boolean;
  onClose: () => void;
  roomTitle: string;
  participants: ParticipantInfo[];
  maxUsers: number;
  isOwner: boolean;
  actionBusy: string | null;
  onRevokeParticipant: (sessionToken: string) => void;
}

export function UsersListModal({
  open,
  onClose,
  roomTitle,
  participants,
  maxUsers,
  isOwner,
  actionBusy,
  onRevokeParticipant,
}: UsersListModalProps) {
  if (!open) return null;

  const activeUsers = participants.filter((p) => !p.revoked);
  const onlineCount = activeUsers.filter((p) => p.online).length;

  const sortedParticipants = [...participants].sort((a, b) => {
    if (a.revoked !== b.revoked) return a.revoked ? 1 : -1;
    if (a.online !== b.online) return a.online ? -1 : 1;
    if (a.role !== b.role) return a.role === 'owner' ? -1 : 1;
    return a.chatUsername.localeCompare(b.chatUsername);
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="users-modal-title"
      onClick={onClose}
    >
      <div
        className="flex max-h-[82vh] w-full max-w-md flex-col rounded-xl border border-slate-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <Users className="h-4 w-4 text-blue-700 shrink-0" />
            <div className="min-w-0">
              <h2 id="users-modal-title" className="truncate text-base font-semibold text-slate-900">
                Room Users
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                {onlineCount} active now · {activeUsers.length} / {maxUsers} joined
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close users list"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="border-b border-slate-100 bg-slate-50/70 px-6 py-2.5 text-xs text-slate-600 truncate">
          {roomTitle}
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-3">
          {sortedParticipants.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500">
              No users in this room yet.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {sortedParticipants.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-3">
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
                      <span className="truncate text-sm font-medium text-slate-900">
                        {p.chatUsername}
                        {p.isSelf ? ' (You)' : ''}
                      </span>
                    </div>
                    <div className="mt-0.5 pl-4 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                      <span>{p.role === 'owner' ? 'Owner' : 'Guest'}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          p.revoked
                            ? 'text-red-600 font-medium'
                            : p.online
                            ? 'text-emerald-700 font-medium'
                            : 'text-slate-500'
                        }
                      >
                        {p.revoked ? 'Revoked' : p.online ? 'Active now' : 'Offline'}
                      </span>
                    </div>
                    {p.email && (
                      <p className="pl-4 truncate text-[11px] text-slate-400 mt-0.5">{p.email}</p>
                    )}
                  </div>

                  {isOwner && p.role === 'guest' && !p.revoked && p.sessionToken && (
                    <button
                      type="button"
                      disabled={actionBusy === p.sessionToken}
                      onClick={() => onRevokeParticipant(p.sessionToken!)}
                      title="Revoke guest access"
                      aria-label={`Revoke access for ${p.chatUsername}`}
                      className="inline-flex min-h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:border-red-200 hover:bg-red-50 hover:text-red-700 transition-colors shrink-0 cursor-pointer"
                    >
                      <UserX className="h-3.5 w-3.5" />
                      <span>Revoke</span>
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
