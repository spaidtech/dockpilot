'use client';

import React, { useEffect, useState } from 'react';
import { Globe, Plus, CheckCircle2, Trash2 } from 'lucide-react';
import { DashboardShell } from '@/components/shell';
import { Button, Card, CardContent, CardHeader, Input, Select, StatusBadge } from '@/components/ui';
import { apiFetch } from '@/lib/api';

interface DomainRow {
  id: string;
  projectId: string;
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

function DomainsContent() {
  const [domains, setDomains] = useState<DomainRow[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [serverIp, setServerIp] = useState<string | null>(null);
  const [projectId, setProjectId] = useState('');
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

  async function addDomain(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/domains', {
        method: 'POST',
        body: JSON.stringify({ projectId, hostname }),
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
    <div className="space-y-6">
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">{error}</div>
      )}

      <Card>
        <CardHeader>
          <h2 className="text-sm font-semibold text-slate-900">Attach Custom Domain</h2>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-slate-500">
            Point an <span className="font-mono font-semibold">A</span> record to{' '}
            <span className="font-mono font-semibold">{serverIp || 'your server public IP'}</span> before verifying DNS for automatic Let’s Encrypt HTTPS certificates.
          </p>
          <form onSubmit={addDomain} className="grid grid-cols-1 gap-3 sm:grid-cols-12">
            <Select className="sm:col-span-4" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
            <Input
              className="sm:col-span-6"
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
          <h2 className="text-sm font-semibold text-slate-900">Configured Domains & TLS</h2>
        </CardHeader>
        <CardContent className="p-0">
          {domains.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">No domains configured yet.</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {domains.map((d) => (
                <div key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 font-semibold text-slate-900">
                      <Globe className="h-3.5 w-3.5 text-slate-400" />
                      {d.hostname}
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-normal text-slate-600">
                        {projMap.get(d.projectId) || 'Project'}
                      </span>
                    </div>
                    {d.dnsDetail && <div className="text-slate-500">{d.dnsDetail}</div>}
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge status={d.sslStatus} />
                    <Button size="sm" variant="outline" onClick={() => verifyDns(d.id)}>
                      <CheckCircle2 className="h-3.5 w-3.5" /> Verify DNS
                    </Button>
                    {d.kind === 'custom' && (
                      <Button size="sm" variant="ghost" onClick={() => removeDomain(d.id)}>
                        <Trash2 className="h-3.5 w-3.5 text-red-600" />
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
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
