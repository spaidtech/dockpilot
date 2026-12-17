'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { DashboardShell } from '@/components/shell';
import { Card, CardContent, StatusBadge } from '@/components/ui';
import { apiFetch } from '@/lib/api';

interface OverviewActivity {
  projectsHealth: Array<{ id: string; name: string }>;
  recentDeployments: Array<{
    id: string;
    projectId: string;
    branch: string;
    commitSha: string | null;
    status: string;
    currentStep: string;
    startedAt: string;
    completedAt: string | null;
  }>;
}

function DeploymentsList() {
  const [data, setData] = useState<OverviewActivity | null>(null);

  useEffect(() => {
    apiFetch<OverviewActivity>('/api/overview').then(setData).catch(() => {});
  }, []);

  if (!data) return <div className="text-sm text-slate-500">Loading deployments…</div>;
  const names = new Map(data.projectsHealth.map((p) => [p.id, p.name]));

  return (
    <Card>
      <CardContent className="p-0">
        {data.recentDeployments.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-500">No deployments have been run yet.</div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-100 bg-slate-50 text-slate-500">
              <tr>
                <th className="px-4 py-3 font-medium">Project</th>
                <th className="px-4 py-3 font-medium">Branch / Commit</th>
                <th className="px-4 py-3 font-medium">Step</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Started</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.recentDeployments.map((d) => (
                <tr key={d.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-medium text-slate-900">
                    <Link href={`/projects/${d.projectId}`} className="hover:underline">
                      {names.get(d.projectId) || d.projectId}
                    </Link>
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-600">
                    {d.branch} {d.commitSha ? `(${d.commitSha.slice(0, 7)})` : ''}
                  </td>
                  <td className="px-4 py-3 text-slate-600">{d.currentStep}</td>
                  <td className="px-4 py-3">
                    <StatusBadge status={d.status} />
                  </td>
                  <td className="px-4 py-3 text-slate-500">{new Date(d.startedAt).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}

export default function DeploymentsPage() {
  return (
    <DashboardShell title="Deployments" subtitle="Deployment records across your authorized projects">
      {() => <DeploymentsList />}
    </DashboardShell>
  );
}
