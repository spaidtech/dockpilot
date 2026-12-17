'use client';

import React, { useEffect, useState } from 'react';
import { Globe, Plus, CheckCircle2, Trash2 } from 'lucide-react';
import { DashboardShell } from '@/components/shell';
import { AlertBanner, Button, Card, CardContent, CardHeader, Input, Select, StatusBadge, Table, Td, Th } from '@/components/ui';
import { apiFetch } from '@/lib/api';

interface DomainRow {
  id: string;
  projectId: string;
  serviceId: string | null;
  hostname: string;
  kind: string;
  dnsVerified: boolean;
  dnsDetail: string | null;
  sslStatus: string;
}

interface ProjectOption {
  id: string;
  name: string;
}

interface ServiceOption {
  id: string;
  name: string;
  serviceType: string;
}

function DomainsContent() {
  const [domains, setDomains] = useState<DomainRow[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [services, setServices] = useState<ServiceOption[]>([]);
  const [serverIp, setServerIp] = useState<string | null>(null);
  const [projectId, setProjectId] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [hostname, setHostname] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function loadAll() {
    const [domRes, projRes] = await Promise.all([
      apiFetch<{ domains: DomainRow[]; serverPublicIp: string | null }>('/api/domains'),
      apiFetch<{ projects: ProjectOption[] }>('/api/projects'),
    ]);
    setDomains(domRes.domains);
    setServerIp(domRes.serverPublicIp);
    setProjects(projRes.projects);
    if (!projectId && projRes.projects[0]) setProjectId(projRes.projects[0].id);
  }

  useEffect(() => {
    void loadAll();
  }, []);

  useEffect(() => {
    if (!projectId) {
      setServices([]);
      setServiceId('');
      return;
    }
    apiFetch<{ services: ServiceOption[] }>(`/api/projects/${projectId}/services`)
      .then((res) => {
        setServices(res.services);
        setServiceId(res.services[0]?.id ?? '');
      })
      .catch(() => {
        setServices([]);
        setServiceId('');
      });
  }, [projectId]);

  async function addDomain(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/domains', {
        method: 'POST',
        body: JSON.stringify({
          projectId,
          serviceId: serviceId || undefined,
          hostname,
        }),
      });
      setHostname('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add domain');
    }
  }

  async function verifyDns(id: string) {
    setError(null);
    try {
      await apiFetch(`/api/domains/${id}/verify-dns`, { method: 'POST', body: '{}' });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'DNS verification failed');
    }
  }

  async function removeDomain(id: string) {
    await apiFetch(`/api/domains/${id}`, { method: 'DELETE' });
    await loadAll();
  }

  const projMap = new Map(projects.map((p) => [p.id, p.name]));

  return (
    <div className="space-y-4">
      {error && <AlertBanner variant="error">{error}</AlertBanner>}

      <Card>
        <CardHeader>
          <h2 className="text-[13px] font-semibold text-[var(--dp-text)]">Attach Custom Domain</h2>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-[var(--dp-text-secondary)]">
            Point an <span className="font-mono font-semibold text-[var(--dp-text)]">A</span> record to{' '}
            <span className="font-mono font-semibold text-[var(--dp-text)]">{serverIp || 'your server public IP'}</span>{' '}
            before verifying DNS for automatic Let’s Encrypt HTTPS certificates.
          </p>
          <form onSubmit={addDomain} className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
            <Select className="sm:col-span-3" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
            <Select className="sm:col-span-3" value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
              <option value="">Default frontend / project root</option>
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.serviceType})
                </option>
              ))}
            </Select>
            <Input
              className="sm:col-span-4"
              placeholder="app.yourdomain.com"
              required
              value={hostname}
              onChange={(e) => setHostname(e.target.value)}
            />
            <Button type="submit" className="sm:col-span-2" disabled={!projectId}>
              <Plus className="h-3.5 w-3.5" /> Add
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <h2 className="text-[13px] font-semibold text-[var(--dp-text)]">Configured Domains &amp; TLS</h2>
        </CardHeader>
        {domains.length === 0 ? (
          <CardContent className="py-10 text-center text-xs text-[var(--dp-text-muted)]">
            No domains configured yet.
          </CardContent>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Hostname</Th>
                <Th>Project</Th>
                <Th>DNS Detail</Th>
                <Th>TLS Status</Th>
                <Th className="text-right">Actions</Th>
              </tr>
            </thead>
            <tbody>
              {domains.map((d) => (
                <tr key={d.id} className="hover:bg-[var(--dp-bg-elevated)]">
                  <Td className="font-mono font-medium text-[var(--dp-text)]">
                    <span className="inline-flex items-center gap-1.5">
                      <Globe className="h-3.5 w-3.5 text-[var(--dp-text-muted)]" />
                      {d.hostname}
                    </span>
                  </Td>
                  <Td>{projMap.get(d.projectId) || 'Project'}</Td>
                  <Td className="text-[var(--dp-text-muted)]">{d.dnsDetail || '—'}</Td>
                  <Td>
                    <StatusBadge status={d.sslStatus} />
                  </Td>
                  <Td className="text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <Button size="xs" variant="outline" onClick={() => verifyDns(d.id)}>
                        <CheckCircle2 className="h-3.5 w-3.5" /> Verify DNS
                      </Button>
                      {d.kind === 'custom' && (
                        <Button size="xs" variant="ghost" onClick={() => removeDomain(d.id)}>
                          <Trash2 className="h-3.5 w-3.5 text-[var(--dp-error)]" />
                        </Button>
                      )}
                    </div>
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

export default function DomainsPage() {
  return (
    <DashboardShell title="Domains & HTTPS" subtitle="Traefik routing, DNS verification, and Let's Encrypt certificates">
      {() => <DomainsContent />}
    </DashboardShell>
  );
}
