import React, { useState } from 'react';
import { X, Lock, Copy, Check, Eye, EyeOff, Link2 } from 'lucide-react';
import { createInvite } from '../lib/api.ts';
import type { InviteInfo } from '../types.ts';

interface ShareModalProps {
  open: boolean;
  onClose: () => void;
  sessionToken: string;
  roomTitle: string;
  onInviteCreated: (invite: InviteInfo) => void;
}

export function ShareModal({
  open,
  onClose,
  sessionToken,
  roomTitle,
  onInviteCreated,
}: ShareModalProps) {
  const [password, setPassword] = useState('');
  const [label, setLabel] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [generatedUrl, setGeneratedUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.trim().length < 4) {
      setError('Password must be at least 4 characters long.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await createInvite(sessionToken, {
        password: password.trim(),
        label: label.trim() || undefined,
      });
      const fullUrl = `${window.location.origin}${result.invitePath}`;
      setGeneratedUrl(fullUrl);
      onInviteCreated(result.invite);
      setPassword('');
      setLabel('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to create protected invite link.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopy = async () => {
    if (!generatedUrl) return;
    await navigator.clipboard.writeText(generatedUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleReset = () => {
    setGeneratedUrl(null);
    setError(null);
    setCopied(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-modal-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <Lock className="h-4 w-4 text-blue-700 shrink-0" />
            <h2 id="share-modal-title" className="text-base font-semibold text-slate-900">
              Share Private Link
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-6">
          <p className="text-sm text-slate-600 mb-5">
            Set a password for <span className="font-medium text-slate-900">{roomTitle}</span>. When a
            second person opens this invite and enters the password, they receive their own unique
            personal link synced in real time.
          </p>

          {generatedUrl ? (
            <div className="space-y-4">
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-4">
                <p className="text-xs font-medium text-emerald-800 mb-2">
                  Password-Protected Invite Created
                </p>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={generatedUrl}
                    aria-label="Generated invite link"
                    className="w-full rounded-md border border-emerald-200 bg-white px-3 py-2 font-mono text-xs text-slate-800 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-blue-700 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 pt-1">
                <button
                  type="button"
                  onClick={handleReset}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  Create Another Link
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-10 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="share-password" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Access Password
                </label>
                <div className="relative">
                  <input
                    id="share-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter at least 4 characters"
                    required
                    autoFocus
                    className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 pr-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/15"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="share-label" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Recipient Label (Optional)
                </label>
                <input
                  id="share-label"
                  type="text"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="e.g. Client review, Legal contact"
                  maxLength={80}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-700/15"
                />
              </div>

              {error && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                  {error}
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-10 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-10 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {submitting ? 'Encrypting Link...' : 'Create Protected Link'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
