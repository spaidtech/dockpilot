'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Rocket } from 'lucide-react';
import { DashboardShell } from '@/components/shell';
import { AlertBanner, Button, Card, CardContent, Input, StatusBadge, Table, Td, Th } from '@/components/ui';
import { apiFetch } from '@/lib/api';

interface ServiceRow {
  id: string;
  projectId: string;
  projectName: string;
  name: string;
  slug: string;
  serviceType: string;
  framework: string;
  branch: string;
  internalPort: number;
  status: string;
  domains: Array<{ id: string; hostname: string; dnsVerified: boolean }>;
}

function ServicesList() {
  const [services, setServices] = useState<ServiceRow[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<{ services: ServiceRow[] }>('/api/services');
      setServices(res.services);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load services');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function deployService(serviceId: string) {
    setError(null);
    try {
      await apiFetch(`/api/services/${serviceId}/deploy`, { method: 'POST', body: '{}' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to queue service deploy');
    }
  }

  if (loading) return <div className="text-xs text-[var(--dp-text-secondary)]">Loading services…</div>;

  const filtered = services.filter(
    (s) =>
      s.name.toLowerCase().includes(query.trim().toLowerCase()) ||
      s.projectName.toLowerCase().includes(query.trim().toLowerCase()) ||
      s.serviceType.toLowerCase().includes(query.trim().toLowerCase()),
  );

  return (
    <div className="space-y-4">
      {error && <AlertBanner variant="error">{error}</AlertBanner>}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter services by name, project, or type…"
          className="max-w-xs"
        />
        <span className="font-mono text-xs text-[var(--dp-text-secondary)]">{filtered.length} services</span>
      </div>

      <Card>
        <CardContent className="overflow-x-auto p-0">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--dp-text-secondary)]">No services configured.</div>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Service</Th>
                  <Th>Project</Th>
                  <Th>Role</Th>
                  <Th>Framework / Port</Th>
                  <Th>Domains</Th>
                  <Th>Status</Th>
                  <Th className="text-right">Actions</Th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((s) => (
                  <tr key={s.id} className="hover:bg-[var(--dp-surface-hover)]">
                    <Td>
                      <Link
                        href={`/projects/${s.projectId}`}
                        className="font-semibold text-[var(--dp-text)] hover:text-[var(--dp-accent)]"
                      >
                        {s.name}
                      </Link>
                      <div className="font-mono text-[11px] text-[var(--dp-text-muted)]">alias: {s.slug}</div>
                    </Td>
                    <Td>
                      <Link href={`/projects/${s.projectId}`} className="text-[var(--dp-text-secondary)] hover:underline">
                        {s.projectName}
                      </Link>
                    </Td>
                    <Td className="capitalize text-[var(--dp-text-secondary)]">{s.serviceType}</Td>
                    <Td className="font-mono text-[11.5px] text-[var(--dp-text-secondary)]">
                      {s.framework} :{s.internalPort}
                    </Td>
                    <Td className="font-mono text-[11.5px]">
                      {s.domains.length > 0 ? s.domains.map((d) => d.hostname).join(', ') : 'internal only'}
                    </Td>
                    <Td>
                      <StatusBadge status={s.status} />
                    </Td>
                    <Td className="text-right">
                      <Button size="xs" variant="outline" onClick={() => deployService(s.id)}>
                        <Rocket className="h-3 w-3" /> Deploy
                      </Button>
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

export default function ServicesPage() {
  return (
    <DashboardShell title="Services" subtitle="Independently deployable frontend, backend, and worker components">
      {() => <ServicesList />}
    </DashboardShell>
  );
}
