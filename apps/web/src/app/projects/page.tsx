'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ExternalLink, GitBranch, Plus, Search } from 'lucide-react';
import { DashboardShell } from '@/components/shell';
import { Button, Card, CardContent, Input, StatusBadge, Table, Td, Th } from '@/components/ui';
import { apiFetch } from '@/lib/api';

interface ProjectItem {
  id: string;
  name: string;
  slug: string;
  hostingType: string;
  framework: string;
  branch: string;
  status: string;
  domains: Array<{ id: string; hostname: string; dnsVerified: boolean }>;
}

function ProjectsList() {
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<{ projects: ProjectItem[] }>('/api/projects')
      .then((res) => setProjects(res.projects))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="text-xs text-[var(--dp-text-secondary)]">Loading projects…</div>;

  const filtered = projects.filter(
    (p) =>
      p.name.toLowerCase().includes(query.trim().toLowerCase()) ||
      p.slug.toLowerCase().includes(query.trim().toLowerCase()) ||
      p.framework.toLowerCase().includes(query.trim().toLowerCase()),
  );

  if (projects.length === 0) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center justify-center py-14 text-center">
          <h2 className="text-sm font-semibold text-[var(--dp-text)]">Deploy your first application</h2>
          <p className="mt-1 max-w-md text-xs text-[var(--dp-text-secondary)]">
            Connect a GitHub repository, configure services and domains, and deploy with Traefik routing and optional PostgreSQL.
          </p>
          <Link href="/projects/new" className="mt-4">
            <Button size="sm">
              <Plus className="h-3.5 w-3.5" />
              New Project
            </Button>
          </Link>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--dp-text-muted)]" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by name, slug, or framework…"
            className="pl-8"
          />
        </div>
        <span className="font-mono text-xs text-[var(--dp-text-secondary)]">
          {filtered.length} / {projects.length} projects
        </span>
      </div>

      <Card>
        <CardContent className="overflow-x-auto p-0">
          <Table>
            <thead>
              <tr>
                <Th>Project</Th>
                <Th>Type</Th>
                <Th>Framework</Th>
                <Th>Branch</Th>
                <Th>Primary Domain</Th>
                <Th>Status</Th>
                <Th className="text-right">Action</Th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => {
                const dom = p.domains[0];
                return (
                  <tr key={p.id} className="hover:bg-[var(--dp-surface-hover)]">
                    <Td>
                      <Link href={`/projects/${p.id}`} className="font-semibold text-[var(--dp-text)] hover:text-[var(--dp-accent)]">
                        {p.name}
                      </Link>
                      <div className="font-mono text-[11px] text-[var(--dp-text-muted)]">{p.slug}</div>
                    </Td>
                    <Td className="capitalize text-[var(--dp-text-secondary)]">{p.hostingType}</Td>
                    <Td className="font-mono text-[11.5px] text-[var(--dp-text-secondary)]">{p.framework}</Td>
                    <Td>
                      <span className="inline-flex items-center gap-1 font-mono text-[11.5px] text-[var(--dp-text-secondary)]">
                        <GitBranch className="h-3 w-3" /> {p.branch}
                      </span>
                    </Td>
                    <Td>
                      {dom ? (
                        <span className="inline-flex items-center gap-1 font-mono text-[11.5px] text-[var(--dp-text)]">
                          <ExternalLink className="h-3 w-3 text-[var(--dp-text-muted)]" />
                          {dom.hostname}
                        </span>
                      ) : (
                        <span className="text-[11px] text-[var(--dp-text-muted)]">—</span>
                      )}
                    </Td>
                    <Td>
                      <StatusBadge status={p.status} />
                    </Td>
                    <Td className="text-right">
                      <Link href={`/projects/${p.id}`}>
                        <Button variant="outline" size="xs">
                          Open
                        </Button>
                      </Link>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

export default function ProjectsPage() {
  return (
    <DashboardShell title="Projects" subtitle="Applications hosted on your DockPilot server">
      {() => <ProjectsList />}
    </DashboardShell>
  );
}
