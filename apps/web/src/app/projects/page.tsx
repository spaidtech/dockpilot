'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ExternalLink, Plus, GitBranch } from 'lucide-react';
import { DashboardShell } from '@/components/shell';
import { Button, Card, CardContent, StatusBadge } from '@/components/ui';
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
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<{ projects: ProjectItem[] }>('/api/projects')
      .then((res) => setProjects(res.projects))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="text-sm text-slate-500">Loading projects…</div>;

  if (projects.length === 0) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center justify-center py-14 text-center">
          <h2 className="text-base font-semibold text-slate-900">Deploy your first application</h2>
          <p className="mt-1 max-w-md text-sm text-slate-500">
            Select a GitHub repository, let DockPilot detect the framework, and launch with HTTPS and optional PostgreSQL.
          </p>
          <Link href="/projects/new" className="mt-5">
            <Button>
              <Plus className="h-4 w-4" />
              New Project
            </Button>
          </Link>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
      {projects.map((p) => {
        const primaryDomain = p.domains[0];
        return (
          <Link key={p.id} href={`/projects/${p.id}`}>
            <Card className="h-full transition-colors hover:border-slate-300">
              <CardContent className="flex h-full flex-col justify-between space-y-4">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-semibold text-slate-900">{p.name}</h3>
                      <p className="text-xs text-slate-500">{p.framework}</p>
                    </div>
                    <StatusBadge status={p.status} />
                  </div>
                </div>

                <div className="space-y-1.5 border-t border-slate-100 pt-3 text-xs text-slate-500">
                  <div className="flex items-center gap-1.5">
                    <GitBranch className="h-3.5 w-3.5" />
                    <span className="font-mono">{p.branch}</span>
                    <span>·</span>
                    <span className="capitalize">{p.hostingType}</span>
                  </div>
                  {primaryDomain && (
                    <div className="flex items-center gap-1.5 text-slate-700">
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span className="truncate">{primaryDomain.hostname}</span>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </Link>
        );
      })}
    </div>
  );
}

export default function ProjectsPage() {
  return (
    <DashboardShell title="Projects" subtitle="Applications hosted on this DockPilot server">
      {() => <ProjectsList />}
    </DashboardShell>
  );
}
