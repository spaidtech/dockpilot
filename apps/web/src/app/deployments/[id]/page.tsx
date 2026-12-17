'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, GitCommitHorizontal, RotateCcw } from 'lucide-react';
import { DashboardShell } from '@/components/shell';
import { AlertBanner, Button, Card, CardContent, CardHeader, StatusBadge } from '@/components/ui';
import { apiFetch, getWebSocketUrl } from '@/lib/api';

interface DeploymentDetail {
  id: string;
  projectId: string;
  serviceId: string | null;
  triggerSource: string;
  branch: string;
  commitSha: string | null;
  status: string;
  currentStep: string;
  buildLogs: string;
  deployLogs: string;
  imageRef: string | null;
  containerId: string | null;
  errorMessage: string | null;
  startedAt: string;
  completedAt: string | null;
}

function DeploymentDetailContent({ deploymentId }: { deploymentId: string }) {
  const [dep, setDep] = useState<DeploymentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<{ deployment: DeploymentDetail }>(`/api/deployments/${deploymentId}`);
      setDep(res.deployment);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load deployment');
    }
  }, [deploymentId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const wsUrl = getWebSocketUrl();
    if (!wsUrl) return;
    const ws = new WebSocket(wsUrl);
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'subscribe', channel: `deployment:${deploymentId}` }));
    };
    ws.onmessage = () => {
      void load();
    };
    return () => ws.close();
  }, [deploymentId, load]);

  async function triggerRollback() {
    if (!dep) return;
    setError(null);
    try {
      const url = dep.serviceId
        ? `/api/services/${dep.serviceId}/rollback`
        : `/api/projects/${dep.projectId}/rollback`;
      await apiFetch(url, {
        method: 'POST',
        body: JSON.stringify({ targetDeploymentId: dep.id }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rollback failed');
    }
  }

  if (error) return <AlertBanner variant="error">{error}</AlertBanner>;
  if (!dep) return <div className="text-xs text-[var(--dp-text-secondary)]">Loading deployment record…</div>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href={`/projects/${dep.projectId}`}
          className="inline-flex items-center gap-1.5 text-xs text-[var(--dp-text-secondary)] hover:text-[var(--dp-text)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Project
        </Link>
        {dep.status === 'succeeded' && dep.imageRef && (
          <Button size="sm" variant="outline" onClick={triggerRollback}>
            <RotateCcw className="h-3.5 w-3.5" /> Rollback to this build
          </Button>
        )}
      </div>

      {dep.errorMessage && <AlertBanner variant="error">{dep.errorMessage}</AlertBanner>}

      <Card>
        <CardContent className="grid grid-cols-2 gap-4 py-3.5 text-xs md:grid-cols-5">
          <div>
            <div className="text-[var(--dp-text-muted)]">Status</div>
            <div className="mt-1">
              <StatusBadge status={dep.status} />
            </div>
          </div>
          <div>
            <div className="text-[var(--dp-text-muted)]">Current Step</div>
            <div className="mt-1 font-medium text-[var(--dp-text)]">{dep.currentStep}</div>
          </div>
          <div>
            <div className="text-[var(--dp-text-muted)]">Branch / Commit</div>
            <div className="mt-1 flex items-center gap-1 font-mono text-[var(--dp-text)]">
              <GitCommitHorizontal className="h-3.5 w-3.5 text-[var(--dp-text-muted)]" />
              {dep.branch} {dep.commitSha ? `@ ${dep.commitSha.slice(0, 7)}` : ''}
            </div>
          </div>
          <div>
            <div className="text-[var(--dp-text-muted)]">Image Reference</div>
            <div className="mt-1 truncate font-mono text-[11px] text-[var(--dp-text-secondary)]">
              {dep.imageRef || '—'}
            </div>
          </div>
          <div>
            <div className="text-[var(--dp-text-muted)]">Started</div>
            <div className="mt-1 text-[var(--dp-text)]">{new Date(dep.startedAt).toLocaleString()}</div>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="py-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--dp-text-secondary)]">Build Logs</h2>
          </CardHeader>
          <CardContent className="p-0">
            <pre className="max-h-[420px] overflow-auto bg-[var(--dp-code-bg)] p-4 font-mono text-[11.5px] leading-relaxed text-[var(--dp-text)]">
              {dep.buildLogs || 'No build output captured.'}
            </pre>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="py-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--dp-text-secondary)]">Deploy & Health Logs</h2>
          </CardHeader>
          <CardContent className="p-0">
            <pre className="max-h-[420px] overflow-auto bg-[var(--dp-code-bg)] p-4 font-mono text-[11.5px] leading-relaxed text-[var(--dp-text)]">
              {dep.deployLogs || 'No deploy logs captured.'}
            </pre>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function DeploymentDetailPage() {
  const params = useParams<{ id: string }>();
  return (
    <DashboardShell title="Deployment Details" subtitle={`Deployment ID: ${params.id}`}>
      {() => <DeploymentDetailContent deploymentId={params.id} />}
    </DashboardShell>
  );
}
