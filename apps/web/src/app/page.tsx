'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Activity, Cpu, HardDrive, MemoryStick, FolderGit2, AlertTriangle, Plus } from 'lucide-react';
import { DashboardShell } from '@/components/shell';
import { Button, Card, CardContent, CardHeader, StatusBadge } from '@/components/ui';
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

function OverviewContent() {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<OverviewResponse>('/api/overview')
      .then(setData)
      .catch((err) => setError(err.message));
  }, []);

  if (error) {
    return (
      <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>
    );
  }
  if (!data) {
    return <div className="text-sm text-slate-500">Loading server and project telemetry…</div>;
  }

  const projectNames = new Map(data.projectsHealth.map((p) => [p.id, p.name]));

  return (
    <div className="space-y-6">
      {/* Top KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card>
          <CardContent className="flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-slate-500">Total Projects</p>
              <p className="mt-1 text-2xl font-semibold text-slate-900">{data.summary.totalProjects}</p>
            </div>
            <FolderGit2 className="h-5 w-5 text-slate-400" />
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-slate-500">Running Applications</p>
              <p className="mt-1 text-2xl font-semibold text-emerald-700">{data.summary.runningApplications}</p>
            </div>
            <Activity className="h-5 w-5 text-emerald-500" />
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-slate-500">Failed Deployments</p>
              <p className="mt-1 text-2xl font-semibold text-slate-900">{data.summary.failedDeployments}</p>
            </div>
            <AlertTriangle className="h-5 w-5 text-amber-500" />
          </CardContent>
        </Card>
      </div>

      {/* Real Server Resource Metrics (when authorized) */}
      {data.hostMetrics && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Card>
            <CardContent className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="flex items-center gap-1.5 font-medium">
                  <Cpu className="h-3.5 w-3.5" /> Server CPU
                </span>
                <span>{data.hostMetrics.hostname}</span>
              </div>
              <div className="text-xl font-semibold text-slate-900">{data.hostMetrics.cpuUsagePercent}%</div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full bg-slate-900"
                  style={{ width: `${Math.min(100, data.hostMetrics.cpuUsagePercent)}%` }}
                />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="flex items-center gap-1.5 font-medium">
                  <MemoryStick className="h-3.5 w-3.5" /> Memory Usage
                </span>
                <span>
                  {formatBytes(data.hostMetrics.memoryUsedBytes)} / {formatBytes(data.hostMetrics.memoryTotalBytes)}
                </span>
              </div>
              <div className="text-xl font-semibold text-slate-900">{data.hostMetrics.memoryUsagePercent}%</div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full bg-slate-900"
                  style={{ width: `${Math.min(100, data.hostMetrics.memoryUsagePercent)}%` }}
                />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span className="flex items-center gap-1.5 font-medium">
                  <HardDrive className="h-3.5 w-3.5" /> Disk Usage
                </span>
                <span>
                  {formatBytes(data.hostMetrics.diskUsedBytes)} / {formatBytes(data.hostMetrics.diskTotalBytes)}
                </span>
              </div>
              <div className="text-xl font-semibold text-slate-900">{data.hostMetrics.diskUsagePercent}%</div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full bg-slate-900"
                  style={{ width: `${Math.min(100, data.hostMetrics.diskUsagePercent)}%` }}
                />
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Application Health & Recent Activity */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Application Health</h2>
            <Link href="/projects" className="text-xs font-medium text-slate-600 hover:text-slate-900">
              View all
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            {data.projectsHealth.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 text-center">
                <p className="text-sm font-medium text-slate-700">No applications deployed yet</p>
                <p className="mt-1 text-xs text-slate-500">Connect GitHub and deploy your first app in under a minute.</p>
                <Link href="/projects/new" className="mt-4">
                  <Button size="sm">
                    <Plus className="h-3.5 w-3.5" />
                    Create Project
                  </Button>
                </Link>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {data.projectsHealth.slice(0, 6).map((p) => (
                  <li key={p.id}>
                    <Link
                      href={`/projects/${p.id}`}
                      className="flex items-center justify-between px-5 py-3 hover:bg-slate-50"
                    >
                      <div>
                        <div className="text-sm font-medium text-slate-900">{p.name}</div>
                        <div className="text-xs text-slate-500">
                          {p.framework} · {p.hostingType}
                        </div>
                      </div>
                      <StatusBadge status={p.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Recent Deployment Activity</h2>
            <Link href="/deployments" className="text-xs font-medium text-slate-600 hover:text-slate-900">
              History
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            {data.recentDeployments.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">No deployments recorded yet.</div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {data.recentDeployments.map((d) => (
                  <li key={d.id}>
                    <Link
                      href={`/projects/${d.projectId}`}
                      className="flex items-center justify-between px-5 py-3 hover:bg-slate-50"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-slate-900">
                          {projectNames.get(d.projectId) || 'Project'} · <span className="font-mono text-xs">{d.branch}</span>
                        </div>
                        <div className="truncate text-xs text-slate-500">{d.currentStep}</div>
                      </div>
                      <StatusBadge status={d.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function OverviewPage() {
  return (
    <DashboardShell title="Overview" subtitle="Live application health, deployments, and server capacity">
      {() => <OverviewContent />}
    </DashboardShell>
  );
}
