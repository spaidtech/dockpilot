'use client';

import React, { useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Server } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { Button, Card, CardContent, CardHeader, Input } from '@/components/ui';

export default function AcceptInvitePage() {
  const params = useParams<{ token: string }>();
  const router = useRouter();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleAccept(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch('/api/invitations/accept', {
        method: 'POST',
        body: JSON.stringify({
          token: params.token,
          name,
          password,
        }),
      });
      router.replace('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to accept invitation');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center text-center">
          <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white">
            <Server className="h-5 w-5" />
          </div>
          <h1 className="text-lg font-semibold text-slate-900">Join DockPilot Workspace</h1>
          <p className="text-xs text-slate-500">Complete your account details to accept the invitation.</p>
        </div>

        <Card>
          <CardHeader>
            <h2 className="text-sm font-medium text-slate-900">Set up your account</h2>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleAccept} className="space-y-4">
              {error && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {error}
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Full name</label>
                <Input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Jordan Lee" />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Password (12+ chars, upper, lower, number)
                </label>
                <Input
                  type="password"
                  required
                  minLength={12}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                />
              </div>

              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting ? 'Creating account…' : 'Accept Invitation'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
