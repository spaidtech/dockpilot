'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Github, CheckCircle2, Search, ExternalLink, RefreshCw } from 'lucide-react';
import { DashboardShell } from '@/components/shell';
import { AlertBanner, Button, Card, CardContent, CardHeader, Input, Table, Td, Th } from '@/components/ui';
import { apiFetch } from '@/lib/api';

interface GitHubStatus {
  oauthConfigured: boolean;
  connected: boolean;
  connection: {
    githubLogin: string;
    scope: string;
    updatedAt: string;
  } | null;
}

interface RepoRow {
  id: number;
  name: string;
  fullName: string;
  private: boolean;
  cloneUrl: string;
  defaultBranch: string;
  description: string | null;
  updatedAt: string;
}

function GitProvidersContent() {
  const [status, setStatus] = useState<GitHubStatus | null>(null);
  const [repos, setRepos] = useState<RepoRow[]>([]);
  const [query, setQuery] = useState('');
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadStatus() {
    setError(null);
    try {
      const st = await apiFetch<GitHubStatus>('/api/github/status');
      setStatus(st);
      if (st.connected) {
        await loadRepos('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load GitHub status');
    }
  }

  async function loadRepos(q: string) {
    setLoadingRepos(true);
    try {
      const res = await apiFetch<{ repositories: RepoRow[] }>(
        `/api/github/repos${q ? `?q=${encodeURIComponent(q)}` : ''}`,
      );
      setRepos(res.repositories);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load repositories');
    } finally {
      setLoadingRepos(false);
    }
  }

  async function connectGitHub() {
    try {
      const res = await apiFetch<{ authorizeUrl: string }>('/api/github/connect');
      window.location.href = res.authorizeUrl;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'GitHub OAuth unavailable');
    }
  }

  useEffect(() => {
    void loadStatus();
  }, []);

  return (
    <div className="space-y-4">
      {error && <AlertBanner variant="error">{error}</AlertBanner>}

      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Github className="h-4 w-4 text-[var(--dp-text)]" />
            <div>
              <h2 className="text-[13px] font-semibold text-[var(--dp-text)]">GitHub OAuth Provider</h2>
              <p className="text-[11px] text-[var(--dp-text-muted)]">
                Least-privilege `read:user repo` repository synchronization and webhooks
              </p>
            </div>
          </div>
          {status?.connected ? (
            <span className="inline-flex items-center gap-1.5 rounded border border-[rgba(50,182,122,0.3)] bg-[var(--dp-success-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--dp-success)]">
              <CheckCircle2 className="h-3.5 w-3.5" /> @{status.connection?.githubLogin}
            </span>
          ) : status?.oauthConfigured ? (
            <Button size="sm" onClick={connectGitHub}>
              <Github className="h-3.5 w-3.5" /> Connect GitHub
            </Button>
          ) : (
            <span className="text-[11px] text-[var(--dp-warning)]">OAuth credentials not set</span>
          )}
        </CardHeader>
        <CardContent className="text-xs text-[var(--dp-text-secondary)]">
          {status?.connected ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                Scopes: <span className="font-mono text-[var(--dp-text)]">{status.connection?.scope}</span> · Token encrypted at rest.
              </span>
              <Button size="xs" variant="outline" onClick={() => void loadRepos(query)}>
                <RefreshCw className="h-3 w-3" /> Sync Repositories
              </Button>
            </div>
          ) : status?.oauthConfigured ? (
            <span>Authorize DockPilot with GitHub to browse private and public repositories during project setup.</span>
          ) : (
            <span>
              Set <span className="font-mono text-[var(--dp-text)]">GITHUB_CLIENT_ID</span> and{' '}
              <span className="font-mono text-[var(--dp-text)]">GITHUB_CLIENT_SECRET</span> in `/etc/dockpilot/.env` to enable GitHub OAuth. Public HTTPS repositories can still be deployed directly via URL.
            </span>
          )}
        </CardContent>
      </Card>

      {status?.connected && (
        <Card>
          <CardHeader className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-[13px] font-semibold text-[var(--dp-text)]">
              Accessible Repositories ({repos.length})
            </h3>
            <div className="relative w-full sm:w-72">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-[var(--dp-text-muted)]" />
              <Input
                className="pl-8"
                placeholder="Filter repositories…"
                value={query}
                onChange={(e) => {
                  const val = e.target.value;
                  setQuery(val);
                  void loadRepos(val);
                }}
              />
            </div>
          </CardHeader>
          {loadingRepos && repos.length === 0 ? (
            <CardContent className="py-10 text-center text-xs text-[var(--dp-text-muted)]">
              Loading repositories…
            </CardContent>
          ) : repos.length === 0 ? (
            <CardContent className="py-10 text-center text-xs text-[var(--dp-text-muted)]">
              No matching repositories found.
            </CardContent>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Repository</Th>
                  <Th>Visibility</Th>
                  <Th>Default Branch</Th>
                  <Th className="text-right">Action</Th>
                </tr>
              </thead>
              <tbody>
                {repos.slice(0, 50).map((repo) => (
                  <tr key={repo.id} className="hover:bg-[var(--dp-bg-elevated)]">
                    <Td>
                      <div className="font-medium text-[var(--dp-text)]">{repo.fullName}</div>
                      {repo.description && (
                        <div className="max-w-md truncate text-[11px] text-[var(--dp-text-muted)]">{repo.description}</div>
                      )}
                    </Td>
                    <Td>
                      <span className="rounded border border-[var(--dp-border)] bg-[var(--dp-bg-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--dp-text-secondary)]">
                        {repo.private ? 'Private' : 'Public'}
                      </span>
                    </Td>
                    <Td className="font-mono text-[var(--dp-text-secondary)]">{repo.defaultBranch}</Td>
                    <Td className="text-right">
                      <Link
                        href="/projects/new"
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--dp-accent)] hover:underline"
                      >
                        Deploy <ExternalLink className="h-3 w-3" />
                      </Link>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      )}
    </div>
  );
}

export default function GitProvidersPage() {
  return (
    <DashboardShell title="Git Providers" subtitle="OAuth repository connections and accessible source repositories">
      {() => <GitProvidersContent />}
    </DashboardShell>
  );
}
