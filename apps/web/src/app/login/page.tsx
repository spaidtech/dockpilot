'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Moon, Server, Sun } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useTheme } from '@/components/theme-provider';
import { AlertBanner, Button, Card, CardContent, CardHeader, Input } from '@/components/ui';

export default function LoginPage() {
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    apiFetch<{ initialized: boolean }>('/api/setup/status')
      .then((res) => {
        if (!res.initialized) router.replace('/setup');
      })
      .catch(() => {});
  }, [router]);

  async function handleSignIn(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await apiFetch('/api/auth/sign-in/email', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      router.replace('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid email or password');
    } finally {
      setLoading(false);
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
          <h1 className="text-base font-semibold text-[var(--dp-text)]">Sign in to DockPilot</h1>
          <p className="mt-0.5 text-xs text-[var(--dp-text-secondary)]">Control plane authentication</p>
        </div>

        <Card>
          <CardHeader>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--dp-text-secondary)]">
              Account Credentials
            </h2>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSignIn} className="space-y-3.5">
              {error && <AlertBanner variant="error">{error}</AlertBanner>}

              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">Email</label>
                <Input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.com"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">Password</label>
                <Input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                />
              </div>

              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? 'Signing in…' : 'Sign in'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
