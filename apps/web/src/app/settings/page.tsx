'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Github, CheckCircle2, AlertCircle, Users, Server } from 'lucide-react';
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
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <h2 className="text-[13px] font-semibold text-[var(--dp-text)]">Instance &amp; Server Status</h2>
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <div className="text-[var(--dp-text-muted)]">Company</div>
              <div className="mt-0.5 font-semibold text-[var(--dp-text)]">{setupInfo?.companyName || '—'}</div>
            </div>
            <div>
              <div className="text-[var(--dp-text-muted)]">Base Subdomain</div>
              <div className="mt-0.5 font-mono text-[var(--dp-text)]">{setupInfo?.baseDomain || 'dockpilot.local'}</div>
            </div>
            <div>
              <div className="text-[var(--dp-text-muted)]">Signed in as</div>
              <div className="mt-0.5 font-semibold text-[var(--dp-text)]">
                {user.email} <span className="ml-1 font-normal capitalize text-[var(--dp-text-muted)]">({user.role.replace(/_/g, ' ')})</span>
              </div>
            </div>
          </div>

          {setupInfo && (
            <div className="flex flex-wrap gap-6 border-t border-[var(--dp-border-subtle)] pt-3 text-[var(--dp-text-secondary)]">
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-[var(--dp-success)]" /> PostgreSQL Control Plane Connected
              </div>
              <div className="flex items-center gap-1.5">
                {setupInfo.serverStatus.dockerReachable ? (
                  <CheckCircle2 className="h-4 w-4 text-[var(--dp-success)]" />
                ) : (
                  <AlertCircle className="h-4 w-4 text-[var(--dp-warning)]" />
                )}
                {setupInfo.serverStatus.dockerReachable ? 'Docker Engine Connected' : 'Docker Daemon Unavailable'}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--dp-text)]">
            <Github className="h-4 w-4 text-[var(--dp-text-muted)]" /> GitHub Integration
          </h2>
          {!gh?.connected && gh?.oauthConfigured && (
            <Button size="xs" variant="outline" onClick={connectGitHub}>
              Connect GitHub
            </Button>
          )}
        </CardHeader>
        <CardContent className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--dp-text-secondary)]">
          <div>
            {gh?.connected ? (
              <span>
                Connected as <span className="font-mono font-semibold text-[var(--dp-text)]">@{gh.connection?.githubLogin}</span>. OAuth token is encrypted at rest.
              </span>
            ) : gh?.oauthConfigured ? (
              <span>Not connected yet. Click Connect GitHub to authorize repository access.</span>
            ) : (
              <span>Configure GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET on the server to enable OAuth.</span>
            )}
          </div>
          <Link href="/git-providers" className="text-[11px] font-medium text-[var(--dp-accent)] hover:underline">
            Open Git Providers →
          </Link>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--dp-text)]">
              <Users className="h-4 w-4 text-[var(--dp-text-muted)]" /> Team &amp; Access Control
            </h2>
          </CardHeader>
          <CardContent className="flex items-center justify-between gap-3 text-xs text-[var(--dp-text-secondary)]">
            <span>Manage departments, member invitations, and RBAC roles.</span>
            <Link href="/team">
              <Button size="xs" variant="outline">Manage Team</Button>
            </Link>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--dp-text)]">
              <Server className="h-4 w-4 text-[var(--dp-text-muted)]" /> Server &amp; Daemon Details
            </h2>
          </CardHeader>
          <CardContent className="flex items-center justify-between gap-3 text-xs text-[var(--dp-text-secondary)]">
            <span>Inspect host CPU, RAM, disk, and Docker Engine telemetry.</span>
            <Link href="/servers">
              <Button size="xs" variant="outline">View Servers</Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <DashboardShell title="Settings" subtitle="Instance configuration, GitHub OAuth, and organization access">
      {(user) => <SettingsContent user={user} />}
    </DashboardShell>
  );
}
