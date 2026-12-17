'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Server, CheckCircle2, AlertCircle } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { Button, Card, CardContent, CardHeader, Input } from '@/components/ui';

interface SetupStatus {
  initialized: boolean;
  serverStatus: {
    databaseConnected: boolean;
    dockerReachable: boolean;
  };
}

export default function SetupPage() {
  const router = useRouter();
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
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12">
      <div className="w-full max-w-lg space-y-6">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white">
            <Server className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-slate-900">Set up DockPilot</h1>
            <p className="text-sm text-slate-500">Create the Instance Owner account and initialize your server.</p>
          </div>
        </div>

        {status && (
          <Card>
            <CardContent className="flex flex-wrap items-center gap-4 py-3 text-xs">
              <div className="flex items-center gap-1.5 text-slate-700">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                Database connected
              </div>
              <div className="flex items-center gap-1.5 text-slate-700">
                {status.serverStatus.dockerReachable ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                ) : (
                  <AlertCircle className="h-4 w-4 text-amber-500" />
                )}
                {status.serverStatus.dockerReachable ? 'Docker Engine ready' : 'Docker Engine unavailable (check daemon)'}
              </div>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <h2 className="text-sm font-semibold text-slate-900">Instance Owner & Company</h2>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              {error && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {error}
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Your full name</label>
                <Input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Alex Rivera" />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Administrator email</label>
                <Input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@company.com"
                />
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

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Company name</label>
                  <Input
                    required
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    placeholder="Acme Corp"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Initial department</label>
                  <Input
                    required
                    value={defaultDepartmentName}
                    onChange={(e) => setDefaultDepartmentName(e.target.value)}
                    placeholder="Engineering"
                  />
                </div>
              </div>

              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting ? 'Initializing server…' : 'Create Instance Owner & Continue'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
