'use client';

import React, { useEffect, useState } from 'react';
import { UserPlus, Building2, Shield } from 'lucide-react';
import { ROLES } from '@dockpilot/shared';
import { DashboardShell, type SessionUser } from '@/components/shell';
import { Button, Card, CardContent, CardHeader, Input, Select } from '@/components/ui';
import { apiFetch } from '@/lib/api';

interface Department {
  id: string;
  name: string;
  description: string | null;
}

interface Member {
  id: string;
  name: string;
  email: string;
  role: string;
  isActive: boolean;
}

interface Invitation {
  id: string;
  email: string;
  role: string;
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
}

interface AuditLogItem {
  id: string;
  action: string;
  resourceType: string;
  actorUserId: string | null;
  createdAt: string;
}

function TeamContent({ currentUser }: { currentUser: SessionUser }) {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);

  const [deptName, setDeptName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('project_manager');
  const [inviteDept, setInviteDept] = useState('');
  const [latestInviteUrl, setLatestInviteUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function loadAll() {
    const [dRes, mRes] = await Promise.all([
      apiFetch<{ departments: Department[] }>('/api/team/departments'),
      apiFetch<{ members: Member[] }>('/api/team/members'),
    ]);
    setDepartments(dRes.departments);
    setMembers(mRes.members);
    if (!inviteDept && dRes.departments[0]) setInviteDept(dRes.departments[0].id);

    apiFetch<{ invitations: Invitation[] }>('/api/team/invitations')
      .then((r) => setInvitations(r.invitations))
      .catch(() => {});

    apiFetch<{ logs: AuditLogItem[] }>('/api/team/audit-logs')
      .then((r) => setAuditLogs(r.logs))
      .catch(() => {});
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function createDepartment(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/team/departments', {
        method: 'POST',
        body: JSON.stringify({ name: deptName }),
      });
      setDeptName('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create department');
    }
  }

  async function sendInvite(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLatestInviteUrl(null);
    try {
      const res = await apiFetch<{ inviteUrl: string }>('/api/team/invitations', {
        method: 'POST',
        body: JSON.stringify({
          email: inviteEmail,
          role: inviteRole,
          departmentId: inviteDept || undefined,
        }),
      });
      setLatestInviteUrl(res.inviteUrl);
      setInviteEmail('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create invitation');
    }
  }

  async function updateRole(userId: string, role: string) {
    setError(null);
    try {
      await apiFetch(`/api/team/members/${userId}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update role');
    }
  }

  const isAdmin = currentUser.role === 'instance_owner' || currentUser.role === 'company_admin';

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">{error}</div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Building2 className="h-4 w-4" /> Departments
            </h2>
          </CardHeader>
          <CardContent className="space-y-4">
            {isAdmin && (
              <form onSubmit={createDepartment} className="flex gap-2">
                <Input
                  placeholder="New department (e.g. HR, Marketing)"
                  required
                  value={deptName}
                  onChange={(e) => setDeptName(e.target.value)}
                />
                <Button type="submit" size="sm">
                  Create
                </Button>
              </form>
            )}
            <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {departments.map((d) => (
                <div key={d.id} className="px-3 py-2 text-xs">
                  <div className="font-semibold text-slate-900">{d.name}</div>
                  {d.description && <div className="text-slate-500">{d.description}</div>}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <UserPlus className="h-4 w-4" /> Invite Team Member
            </h2>
          </CardHeader>
          <CardContent className="space-y-4">
            <form onSubmit={sendInvite} className="space-y-3">
              <Input
                type="email"
                placeholder="colleague@company.com"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
              />
              <div className="grid grid-cols-2 gap-2">
                <Select value={inviteRole} onChange={(e) => setInviteRole(e.target.value)}>
                  {ROLES.filter((r) => r !== 'instance_owner').map((r) => (
                    <option key={r} value={r}>
                      {r.replace(/_/g, ' ')}
                    </option>
                  ))}
                </Select>
                <Select value={inviteDept} onChange={(e) => setInviteDept(e.target.value)}>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </Select>
              </div>
              <Button type="submit" size="sm">
                Generate Invitation Link
              </Button>
            </form>

            {latestInviteUrl && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                <div className="font-semibold">Single-use invitation link generated:</div>
                <div className="mt-1 break-all font-mono">{latestInviteUrl}</div>
              </div>
            )}

            {invitations.length > 0 && (
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-xs">
                {invitations.slice(0, 5).map((inv) => (
                  <div key={inv.id} className="flex items-center justify-between px-3 py-2">
                    <span>{inv.email}</span>
                    <span className="text-slate-500">
                      {inv.acceptedAt ? 'Accepted' : inv.revokedAt ? 'Revoked' : 'Pending'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <h2 className="text-sm font-semibold text-slate-900">Members</h2>
        </CardHeader>
        <CardContent className="p-0">
          <div className="divide-y divide-slate-100">
            {members.map((m) => (
              <div key={m.id} className="flex items-center justify-between px-5 py-3 text-xs">
                <div>
                  <div className="font-semibold text-slate-900">{m.name}</div>
                  <div className="text-slate-500">{m.email}</div>
                </div>
                {isAdmin && m.role !== 'instance_owner' && m.id !== currentUser.id ? (
                  <Select
                    className="w-44"
                    value={m.role}
                    onChange={(e) => updateRole(m.id, e.target.value)}
                  >
                    {ROLES.filter((r) => r !== 'instance_owner').map((r) => (
                      <option key={r} value={r}>
                        {r.replace(/_/g, ' ')}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <span className="rounded bg-slate-100 px-2 py-1 capitalize text-slate-700">
                    {m.role.replace(/_/g, ' ')}
                  </span>
                )}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {auditLogs.length > 0 && (
        <Card>
          <CardHeader>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Shield className="h-4 w-4" /> Security Audit Log
            </h2>
          </CardHeader>
          <CardContent className="p-0">
            <div className="divide-y divide-slate-100 text-xs">
              {auditLogs.slice(0, 15).map((log) => (
                <div key={log.id} className="flex items-center justify-between px-5 py-2.5">
                  <span className="font-mono text-slate-800">{log.action}</span>
                  <span className="text-slate-500">{new Date(log.createdAt).toLocaleString()}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export default function TeamPage() {
  return (
    <DashboardShell title="Team & Departments" subtitle="Role-based access control, invitations, and audit history">
      {(user) => <TeamContent currentUser={user} />}
    </DashboardShell>
  );
}
