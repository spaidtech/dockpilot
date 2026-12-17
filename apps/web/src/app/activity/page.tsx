'use client';

import React, { useEffect, useState } from 'react';
import { History, Shield, RefreshCw } from 'lucide-react';
import { DashboardShell, type SessionUser } from '@/components/shell';
import { AlertBanner, Button, Card, CardContent, CardHeader, Table, Td, Th } from '@/components/ui';
import { apiFetch } from '@/lib/api';

interface AuditLogRow {
  id: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  actorUserId: string | null;
  ipAddress: string | null;
  createdAt: string;
}

function ActivityContent({ user }: { user: SessionUser }) {
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ logs: AuditLogRow[] }>('/api/team/audit-logs');
      setLogs(res.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load activity logs');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="space-y-4">
      {error && (
        <AlertBanner variant="warning">
          {error} (Role: <span className="font-mono">{user.role}</span> — audit log inspection requires{' '}
          <span className="font-mono">audit:read</span> permission.)
        </AlertBanner>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--dp-text)]">
            <Shield className="h-4 w-4 text-[var(--dp-accent)]" /> Organization Activity &amp; Audit Trail
          </h2>
          <Button size="xs" variant="outline" disabled={loading} onClick={() => void load()}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
        </CardHeader>
        {loading ? (
          <CardContent className="py-10 text-center text-xs text-[var(--dp-text-muted)]">
            Loading audit events…
          </CardContent>
        ) : logs.length === 0 ? (
          <CardContent className="py-12 text-center text-xs text-[var(--dp-text-muted)]">
            <History className="mx-auto mb-2 h-5 w-5 opacity-50" />
            No activity log entries recorded yet.
          </CardContent>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Event Action</Th>
                <Th>Resource</Th>
                <Th>Actor ID</Th>
                <Th>Source IP</Th>
                <Th className="text-right">Timestamp</Th>
              </tr>
            </thead>
            <tbody>
              {logs.map((row) => (
                <tr key={row.id} className="hover:bg-[var(--dp-bg-elevated)]">
                  <Td className="font-mono font-medium text-[var(--dp-text)]">{row.action}</Td>
                  <Td className="text-[var(--dp-text-secondary)]">
                    {row.resourceType}
                    {row.resourceId ? ` (${row.resourceId.slice(0, 8)})` : ''}
                  </Td>
                  <Td className="font-mono text-[var(--dp-text-muted)]">
                    {row.actorUserId ? row.actorUserId.slice(0, 8) : 'system'}
                  </Td>
                  <Td className="font-mono text-[var(--dp-text-muted)]">{row.ipAddress || '—'}</Td>
                  <Td className="text-right text-[var(--dp-text-muted)]">
                    {new Date(row.createdAt).toLocaleString()}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}

export default function ActivityPage() {
  return (
    <DashboardShell title="Activity Logs" subtitle="Security, authentication, deployment, and infrastructure audit trail">
      {(user) => <ActivityContent user={user} />}
    </DashboardShell>
  );
}
