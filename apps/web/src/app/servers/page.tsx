'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Server, Cpu, MemoryStick, HardDrive, CheckCircle2, AlertCircle, RefreshCw, Terminal } from 'lucide-react';
import { DashboardShell } from '@/components/shell';
import { AlertBanner, Button, Card, CardContent, CardHeader, StatusBadge } from '@/components/ui';
import { apiFetch, formatBytes } from '@/lib/api';

interface OverviewHostResponse {
  summary: {
    totalProjects: number;
    runningApplications: number;
    failedDeployments: number;
  };
  hostMetrics: {
    hostname: string;
    platform: string;
    arch: string;
    uptimeSeconds: number;
    cpuCount: number;
    cpuUsagePercent: number;
    loadAvg1m: number;
    memoryTotalBytes: number;
    memoryUsedBytes: number;
    memoryUsagePercent: number;
    diskTotalBytes: number;
    diskUsedBytes: number;
    diskUsagePercent: number;
    source: string;
  } | null;
}

interface SetupStatusResponse {
  companyName: string | null;
  baseDomain: string | null;
  serverStatus: {
    databaseConnected: boolean;
    dockerReachable: boolean;
  };
}

function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function ServersContent() {
  const [overview, setOverview] = useState<OverviewHostResponse | null>(null);
  const [setup, setSetup] = useState<SetupStatusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [ov, st] = await Promise.all([
        apiFetch<OverviewHostResponse>('/api/overview'),
        apiFetch<SetupStatusResponse>('/api/setup/status'),
      ]);
      setOverview(ov);
      setSetup(st);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load server telemetry');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const metrics = overview?.hostMetrics;

  return (
    <div className="space-y-4">
      {error && <AlertBanner variant="error">{error}</AlertBanner>}

      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Server className="h-4 w-4 text-[var(--dp-accent)]" />
            <div>
              <h2 className="text-[13px] font-semibold text-[var(--dp-text)]">
                {metrics?.hostname || 'Primary DockPilot Host'}
              </h2>
              <p className="text-[11px] text-[var(--dp-text-muted)]">
                {metrics ? `${metrics.platform} · ${metrics.arch} · ${metrics.cpuCount} vCPU` : 'Connected control-plane host'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <StatusBadge status={setup?.serverStatus.dockerReachable ? 'running' : 'degraded'} />
            <Button size="xs" variant="outline" onClick={() => void load()}>
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-md border border-[var(--dp-border)] bg-[var(--dp-bg-elevated)] p-3">
              <div className="flex items-center justify-between text-[var(--dp-text-muted)]">
                <span>CPU Utilization</span>
                <Cpu className="h-3.5 w-3.5" />
              </div>
              <div className="mt-1.5 font-mono text-lg font-semibold text-[var(--dp-text)]">
                {metrics ? `${metrics.cpuUsagePercent}%` : '—'}
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--dp-text-muted)]">
                {metrics ? `1m load average ${metrics.loadAvg1m.toFixed(2)}` : 'Telemetry unavailable'}
              </div>
            </div>

            <div className="rounded-md border border-[var(--dp-border)] bg-[var(--dp-bg-elevated)] p-3">
              <div className="flex items-center justify-between text-[var(--dp-text-muted)]">
                <span>Memory</span>
                <MemoryStick className="h-3.5 w-3.5" />
              </div>
              <div className="mt-1.5 font-mono text-lg font-semibold text-[var(--dp-text)]">
                {metrics ? `${metrics.memoryUsagePercent}%` : '—'}
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--dp-text-muted)]">
                {metrics
                  ? `${formatBytes(metrics.memoryUsedBytes)} / ${formatBytes(metrics.memoryTotalBytes)}`
                  : 'Telemetry unavailable'}
              </div>
            </div>

            <div className="rounded-md border border-[var(--dp-border)] bg-[var(--dp-bg-elevated)] p-3">
              <div className="flex items-center justify-between text-[var(--dp-text-muted)]">
                <span>Root / Data Disk</span>
                <HardDrive className="h-3.5 w-3.5" />
              </div>
              <div className="mt-1.5 font-mono text-lg font-semibold text-[var(--dp-text)]">
                {metrics ? `${metrics.diskUsagePercent}%` : '—'}
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--dp-text-muted)]">
                {metrics
                  ? `${formatBytes(metrics.diskUsedBytes)} / ${formatBytes(metrics.diskTotalBytes)}`
                  : 'Telemetry unavailable'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 border-t border-[var(--dp-border-subtle)] pt-3 sm:grid-cols-4">
            <div>
              <div className="text-[11px] text-[var(--dp-text-muted)]">Docker Engine</div>
              <div className="mt-1 flex items-center gap-1.5 font-medium text-[var(--dp-text)]">
                {setup?.serverStatus.dockerReachable ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5 text-[var(--dp-success)]" /> Connected
                  </>
                ) : (
                  <>
                    <AlertCircle className="h-3.5 w-3.5 text-[var(--dp-warning)]" /> Unavailable
                  </>
                )}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[var(--dp-text-muted)]">Control Plane DB</div>
              <div className="mt-1 flex items-center gap-1.5 font-medium text-[var(--dp-text)]">
                {setup?.serverStatus.databaseConnected ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5 text-[var(--dp-success)]" /> PostgreSQL OK
                  </>
                ) : (
                  <>
                    <AlertCircle className="h-3.5 w-3.5 text-[var(--dp-error)]" /> Disconnected
                  </>
                )}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[var(--dp-text-muted)]">Host Uptime</div>
              <div className="mt-1 font-mono text-[var(--dp-text)]">
                {metrics ? formatUptime(metrics.uptimeSeconds) : '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[var(--dp-text-muted)]">Telemetry Source</div>
              <div className="mt-1 font-mono text-[var(--dp-text)]">{metrics?.source || '—'}</div>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <h3 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--dp-text)]">
            <Terminal className="h-4 w-4 text-[var(--dp-text-muted)]" /> Secure SSH Access Mode
          </h3>
        </CardHeader>
        <CardContent className="space-y-2 text-xs text-[var(--dp-text-secondary)]">
          <p>
            DockPilot binds its management API and PostgreSQL control plane to localhost on your Linux server. Remote desktop and browser access are tunneled over SSH (`127.0.0.1:44000 → 127.0.0.1:4000`).
          </p>
          <pre className="overflow-auto rounded-md border border-[var(--dp-border)] bg-[#080A0D] p-3 font-mono text-[11px] text-[#D8E1EC]">
            ssh -N -L 44000:127.0.0.1:4000 ubuntu@&lt;your-vps-ip&gt;
          </pre>
        </CardContent>
      </Card>
    </div>
  );
}

export default function ServersPage() {
  return (
    <DashboardShell title="Servers" subtitle="Host runtime telemetry, Docker daemon connectivity, and SSH tunnel status">
      {() => <ServersContent />}
    </DashboardShell>
  );
}
