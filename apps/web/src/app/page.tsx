'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Activity, AlertTriangle, ArrowUpRight, Cpu, FolderGit2, HardDrive, MemoryStick, Plus, Rocket } from 'lucide-react';
import { DashboardShell } from '@/components/shell';
import { AlertBanner, Button, Card, CardContent, CardHeader, StatusBadge, Table, Td, Th } from '@/components/ui';
import { apiFetch, formatBytes } from '@/lib/api';

interface OverviewResponse {
  summary: {
    totalProjects: number;
    runningApplications: number;
    failedDeployments: number;
  };
  hostMetrics: {
    hostname: string;
    cpuUsagePercent: number;
    memoryUsedBytes: number;
    memoryTotalBytes: number;
    memoryUsagePercent: number;
    diskUsedBytes: number;
    diskTotalBytes: number;
    diskUsagePercent: number;
    source: string;
  } | null;
  projectsHealth: Array<{
    id: string;
    name: string;
    slug: string;
    status: string;
    hostingType: string;
    framework: string;
    updatedAt?: string;
  }>;
  recentDeployments: Array<{
    id: string;
    projectId: string;
    branch: string;
    commitSha: string | null;
    status: string;
    currentStep: string;
    startedAt: string;
  }>;
}

function ResourceBar({ label, percent, detail, icon: Icon }: { label: string; percent: number; detail: string; icon: React.ComponentType<{ className?: string }> }) {
  const clamped = Math.min(100, Math.max(0, percent));
  const barColor =
    clamped > 85 ? 'bg-[var(--dp-error)]' : clamped > 70 ? 'bg-[var(--dp-warning)]' : 'bg-[var(--dp-accent)]';
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="flex items-center gap-1.5 font-medium text-[var(--dp-text-secondary)]">
          <Icon className="h-3.5 w-3.5" /> {label}
        </span>
        <span className="font-mono text-[var(--dp-text)]">
          {percent}% <span className="text-[11px] text-[var(--dp-text-muted)]">({detail})</span>
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--dp-surface-subtle)]">
        <div className={`h-full rounded-full ${barColor}`} style={{ width: `${clamped}%` }} />
      </div>
    </div>
  );
}

function OverviewContent() {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<OverviewResponse>('/api/overview')
      .then(setData)
      .catch((err) => setError(err.message));
  }, []);

  if (error) return <AlertBanner variant="error">{error}</AlertBanner>;
  if (!data) return <div className="text-xs text-[var(--dp-text-secondary)]">Loading server and project telemetry…</div>;

  const projectNames = new Map(data.projectsHealth.map((p) => [p.id, p.name]));

  return (
    <div className="space-y-5">
      {/* Compact Technical KPIs */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="flex items-center justify-between py-3.5">
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--dp-text-secondary)]">
                Projects
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-[var(--dp-text)]">
                {data.summary.totalProjects}
              </div>
            </div>
            <FolderGit2 className="h-4.5 w-4.5 text-[var(--dp-text-muted)]" />
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center justify-between py-3.5">
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--dp-text-secondary)]">
                Running Applications
              </div>
              <div className="mt-1 font-mono text-xl font-semibold text-[var(--dp-success)]">
                {data.summary.runningApplications}
              </div>
            </div>
            <Activity className="h-4.5 w-4.5 text-[var(--dp-success)]" />
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center justify-between py-3.5">
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--dp-text-secondary)]">
                Failed Deployments
              </div>
              <div
                className={`mt-1 font-mono text-xl font-semibold ${
                  data.summary.failedDeployments > 0 ? 'text-[var(--dp-error)]' : 'text-[var(--dp-text)]'
                }`}
              >
                {data.summary.failedDeployments}
              </div>
            </div>
            <AlertTriangle
              className={`h-4.5 w-4.5 ${
                data.summary.failedDeployments > 0 ? 'text-[var(--dp-error)]' : 'text-[var(--dp-text-muted)]'
              }`}
            />
          </CardContent>
        </Card>
      </div>

      {/* Host Telemetry */}
      {data.hostMetrics && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between py-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--dp-text)]">
              <span>Host Node Telemetry</span>
              <span className="font-mono text-[11px] font-normal text-[var(--dp-text-muted)]">
                {data.hostMetrics.hostname}
              </span>
            </div>
            <Link href="/monitoring" className="flex items-center gap-1 text-[11px] text-[var(--dp-accent)] hover:underline">
              Live metrics <ArrowUpRight className="h-3 w-3" />
            </Link>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-5 py-3.5 md:grid-cols-3">
            <ResourceBar
              label="CPU"
              percent={data.hostMetrics.cpuUsagePercent}
              detail={`source: ${data.hostMetrics.source}`}
              icon={Cpu}
            />
            <ResourceBar
              label="Memory"
              percent={data.hostMetrics.memoryUsagePercent}
              detail={`${formatBytes(data.hostMetrics.memoryUsedBytes)} / ${formatBytes(data.hostMetrics.memoryTotalBytes)}`}
              icon={MemoryStick}
            />
            <ResourceBar
              label="Disk"
              percent={data.hostMetrics.diskUsagePercent}
              detail={`${formatBytes(data.hostMetrics.diskUsedBytes)} / ${formatBytes(data.hostMetrics.diskTotalBytes)}`}
              icon={HardDrive}
            />
          </CardContent>
        </Card>
      )}

      {/* Projects & Recent Deployments Tables */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between py-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--dp-text-secondary)]">
              Projects Health
            </h2>
            <Link href="/projects" className="text-[11px] text-[var(--dp-accent)] hover:underline">
              View all
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            {data.projectsHealth.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 text-center">
                <p className="text-xs text-[var(--dp-text-secondary)]">No projects deployed yet.</p>
                <Link href="/projects/new" className="mt-3">
                  <Button size="sm">
                    <Plus className="h-3.5 w-3.5" /> New Project
                  </Button>
                </Link>
              </div>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Project</Th>
                    <Th>Stack</Th>
                    <Th>Status</Th>
                  </tr>
                </thead>
                <tbody>
                  {data.projectsHealth.slice(0, 8).map((p) => (
                    <tr key={p.id} className="hover:bg-[var(--dp-surface-hover)]">
                      <Td className="font-medium">
                        <Link href={`/projects/${p.id}`} className="text-[var(--dp-text)] hover:text-[var(--dp-accent)]">
                          {p.name}
                        </Link>
                        <div className="font-mono text-[11px] text-[var(--dp-text-muted)]">{p.slug}</div>
                      </Td>
                      <Td>
                        <span className="font-mono text-[11.5px] text-[var(--dp-text-secondary)]">{p.framework}</span>
                        <span className="ml-1.5 text-[11px] text-[var(--dp-text-muted)]">({p.hostingType})</span>
                      </Td>
                      <Td>
                        <StatusBadge status={p.status} />
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between py-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--dp-text-secondary)]">
              Recent Deployments
            </h2>
            <Link href="/deployments" className="text-[11px] text-[var(--dp-accent)] hover:underline">
              History
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            {data.recentDeployments.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 text-center text-xs text-[var(--dp-text-secondary)]">
                <Rocket className="mb-2 h-4 w-4 text-[var(--dp-text-muted)]" />
                No deployments recorded yet.
              </div>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Project / Step</Th>
                    <Th>Branch</Th>
                    <Th>Status</Th>
                  </tr>
                </thead>
                <tbody>
                  {data.recentDeployments.slice(0, 8).map((d) => (
                    <tr key={d.id} className="hover:bg-[var(--dp-surface-hover)]">
                      <Td>
                        <Link
                          href={`/deployments/${d.id}`}
                          className="font-medium text-[var(--dp-text)] hover:text-[var(--dp-accent)]"
                        >
                          {projectNames.get(d.projectId) || 'Project'}
                        </Link>
                        <div className="truncate text-[11px] text-[var(--dp-text-muted)]">{d.currentStep}</div>
                      </Td>
                      <Td className="font-mono text-[11px] text-[var(--dp-text-secondary)]">
                        {d.branch}
                        {d.commitSha ? ` @ ${d.commitSha.slice(0, 7)}` : ''}
                      </Td>
                      <Td>
                        <StatusBadge status={d.status} />
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function OverviewPage() {
  return (
    <DashboardShell title="Overview" subtitle="Infrastructure telemetry and application status">
      {() => <OverviewContent />}
    </DashboardShell>
  );
}
