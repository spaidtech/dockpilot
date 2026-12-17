'use client';

import React, { useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Moon, Server, Sun } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useTheme } from '@/components/theme-provider';
import { AlertBanner, Button, Card, CardContent, CardHeader, Input } from '@/components/ui';

export default function AcceptInvitePage() {
  const params = useParams<{ token: string }>();
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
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
    <div className="relative flex min-h-screen items-center justify-center bg-[var(--dp-bg)] px-4">
      <div className="absolute right-4 top-4">
        <Button variant="outline" size="xs" onClick={toggleTheme}>
          {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
        </Button>
      </div>

      <div className="w-full max-w-sm space-y-5">
        <div className="flex flex-col items-center text-center">
          <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-md bg-[var(--dp-accent)] text-white">
            <Server className="h-4.5 w-4.5" />
          </div>
          <h1 className="text-base font-semibold text-[var(--dp-text)]">Join DockPilot Workspace</h1>
          <p className="mt-0.5 text-xs text-[var(--dp-text-secondary)]">Accept your team invitation</p>
        </div>

        <Card>
          <CardHeader>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--dp-text-secondary)]">
              Account Setup
            </h2>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleAccept} className="space-y-3.5">
              {error && <AlertBanner variant="error">{error}</AlertBanner>}

              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">Full Name</label>
                <Input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Jordan Lee" />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">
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
