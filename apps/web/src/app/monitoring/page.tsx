'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Activity, RefreshCw, Cpu, MemoryStick, HardDrive } from 'lucide-react';
import { DashboardShell } from '@/components/shell';
import { AlertBanner, Button, Card, CardContent, CardHeader, StatusBadge, Table, Td, Th } from '@/components/ui';
import { apiFetch, formatBytes } from '@/lib/api';

interface OverviewResponse {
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
}

interface ServiceItem {
  id: string;
  projectId: string;
  projectName: string;
  name: string;
  serviceType: string;
  status: string;
  activeContainerId: string | null;
}

interface ServiceMetricEntry {
  containerRunning: boolean;
  stats: {
    cpuPercent: number;
    memoryUsedBytes: number;
    memoryLimitBytes: number;
    memoryPercent: number;
  } | null;
}

function MonitoringContent() {
  const [host, setHost] = useState<OverviewResponse['hostMetrics']>(null);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [metricsByService, setMetricsByService] = useState<Record<string, ServiceMetricEntry>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ov, svcRes] = await Promise.all([
        apiFetch<OverviewResponse>('/api/overview'),
        apiFetch<{ services: ServiceItem[] }>('/api/services'),
      ]);
      setHost(ov.hostMetrics);
      setServices(svcRes.services);

      const entries = await Promise.all(
        svcRes.services.map(async (svc) => {
          try {
            const metric = await apiFetch<ServiceMetricEntry>(`/api/services/${svc.id}/metrics`);
            return [svc.id, metric] as const;
          } catch {
            return [svc.id, { containerRunning: false, stats: null }] as const;
          }
        }),
      );
      setMetricsByService(Object.fromEntries(entries));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load monitoring data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  return (
    <div className="space-y-4">
      {error && <AlertBanner variant="error">{error}</AlertBanner>}

      <div className="flex items-center justify-between">
        <div className="text-xs text-[var(--dp-text-muted)]">
          Source: <span className="font-mono text-[var(--dp-text-secondary)]">{host?.source || 'collector'}</span>
        </div>
        <Button size="xs" variant="outline" disabled={loading} onClick={() => void loadAll()}>
          <RefreshCw className="h-3.5 w-3.5" /> Refresh Telemetry
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="space-y-1.5 py-3.5">
            <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-[var(--dp-text-muted)]">
              <span>Host CPU</span>
              <Cpu className="h-3.5 w-3.5" />
            </div>
            <div className="font-mono text-xl font-semibold text-[var(--dp-text)]">
              {host ? `${host.cpuUsagePercent}%` : '—'}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="space-y-1.5 py-3.5">
            <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-[var(--dp-text-muted)]">
              <span>Host RAM</span>
              <MemoryStick className="h-3.5 w-3.5" />
            </div>
            <div className="font-mono text-xl font-semibold text-[var(--dp-text)]">
              {host ? `${host.memoryUsagePercent}%` : '—'}
            </div>
            {host && (
              <div className="text-[11px] text-[var(--dp-text-muted)]">
                {formatBytes(host.memoryUsedBytes)} / {formatBytes(host.memoryTotalBytes)}
              </div>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="space-y-1.5 py-3.5">
            <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-[var(--dp-text-muted)]">
              <span>Host Disk</span>
              <HardDrive className="h-3.5 w-3.5" />
            </div>
            <div className="font-mono text-xl font-semibold text-[var(--dp-text)]">
              {host ? `${host.diskUsagePercent}%` : '—'}
            </div>
            {host && (
              <div className="text-[11px] text-[var(--dp-text-muted)]">
                {formatBytes(host.diskUsedBytes)} / {formatBytes(host.diskTotalBytes)}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--dp-text)]">
            <Activity className="h-4 w-4 text-[var(--dp-accent)]" /> Container Resource Usage
          </h2>
          <span className="text-[11px] text-[var(--dp-text-muted)]">{services.length} services tracked</span>
        </CardHeader>
        {services.length === 0 ? (
          <CardContent className="py-10 text-center text-xs text-[var(--dp-text-muted)]">
            No deployed services found. Deploy a project to view live container CPU and memory metrics.
          </CardContent>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Service</Th>
                <Th>Project</Th>
                <Th>State</Th>
                <Th>CPU</Th>
                <Th>Memory</Th>
              </tr>
            </thead>
            <tbody>
              {services.map((svc) => {
                const metric = metricsByService[svc.id];
                const stats = metric?.stats;
                return (
                  <tr key={svc.id} className="hover:bg-[var(--dp-bg-elevated)]">
                    <Td>
                      <Link
                        href={`/projects/${svc.projectId}`}
                        className="font-medium text-[var(--dp-text)] hover:text-[var(--dp-accent)]"
                      >
                        {svc.name}
                      </Link>
                      <span className="ml-2 text-[11px] capitalize text-[var(--dp-text-muted)]">{svc.serviceType}</span>
                    </Td>
                    <Td className="text-[var(--dp-text-secondary)]">{svc.projectName}</Td>
                    <Td>
                      <StatusBadge status={svc.status} />
                    </Td>
                    <Td className="font-mono text-[var(--dp-text)]">
                      {stats ? `${stats.cpuPercent.toFixed(1)}%` : '—'}
                    </Td>
                    <Td className="font-mono text-[var(--dp-text)]">
                      {stats
                        ? `${formatBytes(stats.memoryUsedBytes)} / ${formatBytes(stats.memoryLimitBytes)} (${stats.memoryPercent.toFixed(1)}%)`
                        : '—'}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}

export default function MonitoringPage() {
  return (
    <DashboardShell title="Monitoring" subtitle="Real-time host resource metrics and live container telemetry">
      {() => <MonitoringContent />}
    </DashboardShell>
  );
}
