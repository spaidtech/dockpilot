'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, CheckCircle2, Moon, Server, Sun } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { useTheme } from '@/components/theme-provider';
import { AlertBanner, Button, Card, CardContent, CardHeader, Input } from '@/components/ui';

interface SetupStatus {
  initialized: boolean;
  serverStatus: {
    databaseConnected: boolean;
    dockerReachable: boolean;
  };
}

export default function SetupPage() {
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [defaultDepartmentName, setDefaultDepartmentName] = useState('Engineering');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    apiFetch<SetupStatus>('/api/setup/status')
      .then((res) => {
        if (res.initialized) {
          router.replace('/login');
          return;
        }
        setStatus(res);
      })
      .catch((err) => setError(err.message));
  }, [router]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch('/api/setup/initialize', {
        method: 'POST',
        body: JSON.stringify({
          name,
          email,
          password,
          companyName,
          defaultDepartmentName,
        }),
      });
      router.replace('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Setup failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-[var(--dp-bg)] px-4 py-10">
      <div className="absolute right-4 top-4">
        <Button variant="outline" size="xs" onClick={toggleTheme}>
          {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
        </Button>
      </div>

      <div className="w-full max-w-lg space-y-5">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-md bg-[var(--dp-accent)] text-white">
            <Server className="h-4.5 w-4.5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-[var(--dp-text)]">Initialize DockPilot Instance</h1>
            <p className="text-xs text-[var(--dp-text-secondary)]">
              Create the Instance Owner administrator account and default workspace.
            </p>
          </div>
        </div>

        {status && (
          <Card>
            <CardContent className="flex flex-wrap items-center gap-5 py-3 text-xs">
              <div className="flex items-center gap-1.5 text-[var(--dp-text)]">
                <CheckCircle2 className="h-4 w-4 text-[var(--dp-success)]" />
                PostgreSQL Connected
              </div>
              <div className="flex items-center gap-1.5 text-[var(--dp-text)]">
                {status.serverStatus.dockerReachable ? (
                  <CheckCircle2 className="h-4 w-4 text-[var(--dp-success)]" />
                ) : (
                  <AlertCircle className="h-4 w-4 text-[var(--dp-warning)]" />
                )}
                {status.serverStatus.dockerReachable ? 'Docker Engine Ready' : 'Docker Daemon Unavailable'}
              </div>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--dp-text-secondary)]">
              Owner & Organization
            </h2>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-3.5">
              {error && <AlertBanner variant="error">{error}</AlertBanner>}

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">Full Name</label>
                  <Input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Alex Morgan" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">Work Email</label>
                  <Input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="alex@company.com"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">
                  Password (12+ chars, upper, lower, digit)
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

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">Company Name</label>
                  <Input required value={companyName} onChange={(e) => setCompanyName(e.target.value)} placeholder="Acme Labs" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--dp-text-secondary)]">
                    Initial Department
                  </label>
                  <Input
                    required
                    value={defaultDepartmentName}
                    onChange={(e) => setDefaultDepartmentName(e.target.value)}
                    placeholder="Engineering"
                  />
                </div>
              </div>

              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting ? 'Creating Instance…' : 'Create Instance Owner'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
