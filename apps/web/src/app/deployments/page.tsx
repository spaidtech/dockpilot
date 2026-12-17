'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { DashboardShell } from '@/components/shell';
import { AlertBanner, Button, Card, CardContent, Input, Select, StatusBadge, Table, Td, Th } from '@/components/ui';
import { apiFetch } from '@/lib/api';

interface DeploymentRow {
  id: string;
  projectId: string;
  projectName: string;
  serviceId: string | null;
  serviceName: string | null;
  triggerSource: string;
  branch: string;
  commitSha: string | null;
  status: string;
  currentStep: string;
  startedAt: string;
  completedAt: string | null;
}

function DeploymentsList() {
  const [rows, setRows] = useState<DeploymentRow[]>([]);
  const [statusFilter, setStatusFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<{ deployments: DeploymentRow[] }>('/api/deployments')
      .then((res) => setRows(res.deployments))
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load deployments'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="text-xs text-[var(--dp-text-secondary)]">Loading deployment history…</div>;
  if (error) return <AlertBanner variant="error">{error}</AlertBanner>;

  const filtered = rows.filter((d) => {
    if (statusFilter !== 'all' && d.status !== statusFilter) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      d.projectName.toLowerCase().includes(q) ||
      (d.serviceName || '').toLowerCase().includes(q) ||
      d.branch.toLowerCase().includes(q) ||
      (d.commitSha || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search project, service, branch, commit…"
          className="max-w-xs"
        />
        <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="w-40">
          <option value="all">All statuses</option>
          <option value="succeeded">Succeeded</option>
          <option value="failed">Failed</option>
          <option value="building">Building</option>
          <option value="deploying">Deploying</option>
          <option value="queued">Queued</option>
        </Select>
      </div>

      <Card>
        <CardContent className="overflow-x-auto p-0">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--dp-text-secondary)]">No matching deployments.</div>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Project / Service</Th>
                  <Th>Source / Commit</Th>
                  <Th>Current Step</Th>
                  <Th>Status</Th>
                  <Th>Started</Th>
                  <Th className="text-right">Details</Th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((d) => (
                  <tr key={d.id} className="hover:bg-[var(--dp-surface-hover)]">
                    <Td>
                      <Link
                        href={`/deployments/${d.id}`}
                        className="font-semibold text-[var(--dp-text)] hover:text-[var(--dp-accent)]"
                      >
                        {d.projectName}
                      </Link>
                      {d.serviceName && (
                        <div className="text-[11px] text-[var(--dp-text-secondary)]">{d.serviceName}</div>
                      )}
                    </Td>
                    <Td className="font-mono text-[11px] text-[var(--dp-text-secondary)]">
                      {d.branch}
                      {d.commitSha ? ` (${d.commitSha.slice(0, 7)})` : ''}
                      <span className="ml-1.5 text-[var(--dp-text-muted)]">· {d.triggerSource}</span>
                    </Td>
                    <Td className="text-[var(--dp-text-secondary)]">{d.currentStep}</Td>
                    <Td>
                      <StatusBadge status={d.status} />
                    </Td>
                    <Td className="text-[11.5px] text-[var(--dp-text-secondary)]">
                      {new Date(d.startedAt).toLocaleString()}
                    </Td>
                    <Td className="text-right">
                      <Link href={`/deployments/${d.id}`}>
                        <Button size="xs" variant="outline">
                          Inspect
                        </Button>
                      </Link>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function DeploymentsPage() {
  return (
    <DashboardShell title="Deployments" subtitle="Build logs, rollout states, and rollback history">
      {() => <DeploymentsList />}
    </DashboardShell>
  );
}
