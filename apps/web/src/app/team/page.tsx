'use client';

import React, { useEffect, useState } from 'react';
import { UserPlus, Building2, Shield } from 'lucide-react';
import { ROLES } from '@dockpilot/shared';
import { DashboardShell, type SessionUser } from '@/components/shell';
import { AlertBanner, Button, Card, CardContent, CardHeader, Input, Select, Table, Td, Th } from '@/components/ui';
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
    <div className="space-y-4">
      {error && <AlertBanner variant="error">{error}</AlertBanner>}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--dp-text)]">
              <Building2 className="h-4 w-4 text-[var(--dp-text-muted)]" /> Departments
            </h2>
          </CardHeader>
          <CardContent className="space-y-4">
            {isAdmin && (
              <form onSubmit={createDepartment} className="flex gap-2">
                <Input
                  placeholder="New department (e.g. Platform, Product)"
                  required
                  value={deptName}
                  onChange={(e) => setDeptName(e.target.value)}
                />
                <Button type="submit" size="sm">
                  Create
                </Button>
              </form>
            )}
            <div className="divide-y divide-[var(--dp-border-subtle)] rounded-md border border-[var(--dp-border)]">
              {departments.map((d) => (
                <div key={d.id} className="px-3 py-2 text-xs">
                  <div className="font-semibold text-[var(--dp-text)]">{d.name}</div>
                  {d.description && <div className="text-[var(--dp-text-muted)]">{d.description}</div>}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--dp-text)]">
              <UserPlus className="h-4 w-4 text-[var(--dp-text-muted)]" /> Invite Team Member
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
              <div className="rounded-md border border-[rgba(50,182,122,0.3)] bg-[var(--dp-success-soft)] p-3 text-xs text-[var(--dp-success)]">
                <div className="font-semibold">Single-use invitation link generated:</div>
                <div className="mt-1 break-all font-mono">{latestInviteUrl}</div>
              </div>
            )}

            {invitations.length > 0 && (
              <div className="divide-y divide-[var(--dp-border-subtle)] rounded-md border border-[var(--dp-border)] text-xs">
                {invitations.slice(0, 5).map((inv) => (
                  <div key={inv.id} className="flex items-center justify-between px-3 py-2">
                    <span className="text-[var(--dp-text)]">{inv.email}</span>
                    <span className="text-[var(--dp-text-muted)]">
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
          <h2 className="text-[13px] font-semibold text-[var(--dp-text)]">Members</h2>
        </CardHeader>
        <Table>
          <thead>
            <tr>
              <Th>Name</Th>
              <Th>Email</Th>
              <Th className="text-right">Role</Th>
            </tr>
          </thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.id} className="hover:bg-[var(--dp-bg-elevated)]">
                <Td className="font-medium text-[var(--dp-text)]">{m.name}</Td>
                <Td className="text-[var(--dp-text-muted)]">{m.email}</Td>
                <Td className="text-right">
                  {isAdmin && m.role !== 'instance_owner' && m.id !== currentUser.id ? (
                    <Select
                      className="ml-auto w-44"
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
                    <span className="inline-block rounded border border-[var(--dp-border)] bg-[var(--dp-bg-elevated)] px-2 py-0.5 text-[11px] capitalize text-[var(--dp-text-secondary)]">
                      {m.role.replace(/_/g, ' ')}
                    </span>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>

      {auditLogs.length > 0 && (
        <Card>
          <CardHeader>
            <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--dp-text)]">
              <Shield className="h-4 w-4 text-[var(--dp-text-muted)]" /> Security Audit Log
            </h2>
          </CardHeader>
          <Table>
            <thead>
              <tr>
                <Th>Action</Th>
                <Th>Resource</Th>
                <Th className="text-right">Timestamp</Th>
              </tr>
            </thead>
            <tbody>
              {auditLogs.slice(0, 15).map((log) => (
                <tr key={log.id} className="hover:bg-[var(--dp-bg-elevated)]">
                  <Td className="font-mono text-[var(--dp-text)]">{log.action}</Td>
                  <Td className="text-[var(--dp-text-secondary)]">{log.resourceType}</Td>
                  <Td className="text-right text-[var(--dp-text-muted)]">
                    {new Date(log.createdAt).toLocaleString()}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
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
