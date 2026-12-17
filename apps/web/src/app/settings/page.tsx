'use client';

import React, { useEffect, useState } from 'react';
import { Github, CheckCircle2, AlertCircle } from 'lucide-react';
import { DashboardShell, type SessionUser } from '@/components/shell';
import { Button, Card, CardContent, CardHeader } from '@/components/ui';
import { apiFetch } from '@/lib/api';

function SettingsContent({ user }: { user: SessionUser }) {
  const [setupInfo, setSetupInfo] = useState<{
    companyName: string | null;
    baseDomain: string | null;
    serverStatus: { databaseConnected: boolean; dockerReachable: boolean };
  } | null>(null);
  const [gh, setGh] = useState<{
    oauthConfigured: boolean;
    connected: boolean;
    connection: { githubLogin: string } | null;
  } | null>(null);

  useEffect(() => {
    apiFetch<typeof setupInfo>('/api/setup/status').then(setSetupInfo).catch(() => {});
    apiFetch<typeof gh>('/api/github/status').then(setGh).catch(() => {});
  }, []);

  async function connectGitHub() {
    const res = await apiFetch<{ authorizeUrl: string }>('/api/github/connect');
    window.location.href = res.authorizeUrl;
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <h2 className="text-sm font-semibold text-slate-900">Instance & Server Status</h2>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <div className="text-slate-500">Company</div>
              <div className="font-semibold text-slate-900">{setupInfo?.companyName || '—'}</div>
            </div>
            <div>
              <div className="text-slate-500">Base Subdomain</div>
              <div className="font-mono text-slate-900">{setupInfo?.baseDomain || 'dockpilot.local'}</div>
            </div>
            <div>
              <div className="text-slate-500">Signed in as</div>
              <div className="font-semibold text-slate-900">{user.email}</div>
            </div>
          </div>

          {setupInfo && (
            <div className="flex gap-6 border-t border-slate-100 pt-3">
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" /> PostgreSQL Control Plane Connected
              </div>
              <div className="flex items-center gap-1.5">
                {setupInfo.serverStatus.dockerReachable ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                ) : (
                  <AlertCircle className="h-4 w-4 text-amber-500" />
                )}
                {setupInfo.serverStatus.dockerReachable ? 'Docker Engine Connected' : 'Docker Daemon Unavailable'}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Github className="h-4 w-4" /> GitHub Integration
          </h2>
          {!gh?.connected && gh?.oauthConfigured && (
            <Button size="sm" variant="outline" onClick={connectGitHub}>
              Connect GitHub
            </Button>
          )}
        </CardHeader>
        <CardContent className="text-xs text-slate-600">
          {gh?.connected ? (
            <span>Connected as @{gh.connection?.githubLogin}. OAuth token is encrypted at rest.</span>
          ) : gh?.oauthConfigured ? (
            <span>Not connected yet. Click Connect GitHub to authorize repository access.</span>
          ) : (
            <span>Configure GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET on the server to enable OAuth.</span>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <DashboardShell title="Settings" subtitle="Instance configuration and integrations">
      {(user) => <SettingsContent user={user} />}
    </DashboardShell>
  );
}
