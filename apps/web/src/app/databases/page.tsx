'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Database, Eye, KeyRound, Play, Square, RefreshCw, Archive, RotateCcw, Trash2 } from 'lucide-react';
import { DashboardShell } from '@/components/shell';
import { AlertBanner, Button, Card, CardContent, CardHeader, Input, StatusBadge } from '@/components/ui';
import { apiFetch, formatBytes } from '@/lib/api';

interface DbItem {
  id: string;
  projectId: string;
  name: string;
  engine: string;
  version: string;
  databaseName: string;
  username: string;
  hostAlias: string;
  port: number;
  status: string;
  storageBytes: number;
}

interface DbDetail {
  database: DbItem & { maskedConnectionUrl: string };
  backups: Array<{
    id: string;
    status: string;
    sizeBytes: number;
    createdAt: string;
  }>;
}

function DatabasesContent() {
  const [dbs, setDbs] = useState<DbItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<DbDetail | null>(null);
  const [revealedUrl, setRevealedUrl] = useState<string | null>(null);
  const [logs, setLogs] = useState<string>('');
  const [restorePhrase, setRestorePhrase] = useState('');
  const [deletePhrase, setDeletePhrase] = useState('');
  const [deleteVolume, setDeleteVolume] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    const res = await apiFetch<{ databases: DbItem[] }>('/api/databases');
    setDbs(res.databases);
    if (!selectedId && res.databases[0]) {
      setSelectedId(res.databases[0].id);
    }
  }, [selectedId]);

  const loadDetail = useCallback(async (id: string) => {
    const [d, l] = await Promise.all([
      apiFetch<DbDetail>(`/api/databases/${id}`),
      apiFetch<{ logs: string }>(`/api/databases/${id}/logs`).catch(() => ({ logs: '' })),
    ]);
    setDetail(d);
    setLogs(l.logs);
    setRevealedUrl(null);
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  async function runAction(action: 'start' | 'stop' | 'restart') {
    if (!selectedId) return;
    setError(null);
    setMessage(null);
    try {
      await apiFetch(`/api/databases/${selectedId}/action`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      await loadList();
      await loadDetail(selectedId);
      setMessage(`Database ${action} completed.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    }
  }

  async function revealCreds() {
    if (!selectedId) return;
    setError(null);
    try {
      const res = await apiFetch<{ connectionUrl: string }>(`/api/databases/${selectedId}/reveal`, {
        method: 'POST',
        body: '{}',
      });
      setRevealedUrl(res.connectionUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Permission denied');
    }
  }

  async function rotateCreds() {
    if (!selectedId) return;
    setError(null);
    try {
      const res = await apiFetch<{ message: string }>(`/api/databases/${selectedId}/rotate-credentials`, {
        method: 'POST',
        body: '{}',
      });
      setMessage(res.message);
      setRevealedUrl(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rotation failed');
    }
  }

  async function createBackup() {
    if (!selectedId) return;
    setError(null);
    try {
      await apiFetch(`/api/databases/${selectedId}/backups`, { method: 'POST', body: '{}' });
      await loadDetail(selectedId);
      setMessage('Backup created.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backup failed');
    }
  }

  async function restoreBackup(backupId: string) {
    if (!selectedId) return;
    setError(null);
    try {
      await apiFetch(`/api/databases/${selectedId}/restore`, {
        method: 'POST',
        body: JSON.stringify({ backupId, confirmationPhrase: restorePhrase }),
      });
      setRestorePhrase('');
      setMessage('Database restored successfully.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Restore failed');
    }
  }

  async function deleteDb() {
    if (!selectedId) return;
    setError(null);
    try {
      await apiFetch(`/api/databases/${selectedId}`, {
        method: 'DELETE',
        body: JSON.stringify({
          confirmationPhrase: deletePhrase,
          deletePersistentVolume: deleteVolume,
        }),
      });
      setSelectedId(null);
      setDetail(null);
      setDeletePhrase('');
      await loadList();
      setMessage('Database removed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  }

  if (dbs.length === 0) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-xs text-[var(--dp-text-muted)]">
          No managed PostgreSQL databases yet. Enable PostgreSQL when creating a project to provision one automatically.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-1">
        <CardHeader>
          <h2 className="text-[13px] font-semibold text-[var(--dp-text)]">PostgreSQL Instances</h2>
        </CardHeader>
        <div className="divide-y divide-[var(--dp-border-subtle)]">
          {dbs.map((db) => (
            <button
              key={db.id}
              type="button"
              onClick={() => setSelectedId(db.id)}
              className={`flex w-full cursor-pointer items-center justify-between px-4 py-3 text-left text-xs transition-colors ${
                selectedId === db.id ? 'bg-[var(--dp-accent-soft)]' : 'hover:bg-[var(--dp-bg-elevated)]'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <Database className="h-4 w-4 text-[var(--dp-accent)]" />
                <div>
                  <div className="font-semibold text-[var(--dp-text)]">{db.name}</div>
                  <div className="text-[11px] text-[var(--dp-text-muted)]">
                    PostgreSQL {db.version} · {formatBytes(db.storageBytes)}
                  </div>
                </div>
              </div>
              <StatusBadge status={db.status} />
            </button>
          ))}
        </div>
      </Card>

      {detail && (
        <div className="space-y-4 lg:col-span-2">
          {message && <AlertBanner variant="success">{message}</AlertBanner>}
          {error && <AlertBanner variant="error">{error}</AlertBanner>}

          <Card>
            <CardHeader className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[13px] font-semibold text-[var(--dp-text)]">{detail.database.name}</h3>
                <p className="text-[11px] text-[var(--dp-text-muted)]">
                  Internal network only · Host alias <span className="font-mono">{detail.database.hostAlias}</span> · Port {detail.database.port}
                </p>
              </div>
              <div className="flex gap-1.5">
                <Button size="xs" variant="outline" onClick={() => runAction('start')}>
                  <Play className="h-3.5 w-3.5" /> Start
                </Button>
                <Button size="xs" variant="outline" onClick={() => runAction('stop')}>
                  <Square className="h-3.5 w-3.5" /> Stop
                </Button>
                <Button size="xs" variant="outline" onClick={() => runAction('restart')}>
                  <RefreshCw className="h-3.5 w-3.5" /> Restart
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--dp-border)] bg-[var(--dp-bg-elevated)] p-3 font-mono text-[11px]">
                <span className="truncate text-[var(--dp-text)]">
                  {revealedUrl ?? detail.database.maskedConnectionUrl}
                </span>
                <div className="flex gap-1.5">
                  {!revealedUrl && (
                    <Button size="xs" variant="outline" onClick={revealCreds}>
                      <Eye className="h-3.5 w-3.5" /> Reveal
                    </Button>
                  )}
                  <Button size="xs" variant="outline" onClick={rotateCreds}>
                    <KeyRound className="h-3.5 w-3.5" /> Rotate
                  </Button>
                </div>
              </div>
              <pre className="max-h-44 overflow-auto rounded-md border border-[var(--dp-border)] bg-[#080A0D] p-3 font-mono text-[11px] text-[#D8E1EC]">
                {logs || 'No database logs available.'}
              </pre>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <h3 className="text-[13px] font-semibold text-[var(--dp-text)]">Backups &amp; Restore</h3>
              <Button size="xs" onClick={createBackup}>
                <Archive className="h-3.5 w-3.5" /> Create Backup
              </Button>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block text-[var(--dp-text-secondary)]">
                  Confirmation phrase for restore (type{' '}
                  <span className="font-mono font-semibold text-[var(--dp-text)]">
                    RESTORE {detail.database.name}
                  </span>
                  ):
                </label>
                <Input
                  placeholder={`RESTORE ${detail.database.name}`}
                  value={restorePhrase}
                  onChange={(e) => setRestorePhrase(e.target.value)}
                />
              </div>
              {detail.backups.length === 0 ? (
                <p className="text-[var(--dp-text-muted)]">No backups created yet.</p>
              ) : (
                <div className="divide-y divide-[var(--dp-border-subtle)] rounded-md border border-[var(--dp-border)]">
                  {detail.backups.map((b) => (
                    <div key={b.id} className="flex items-center justify-between px-3 py-2">
                      <div className="text-[var(--dp-text-secondary)]">
                        <span className="font-mono text-[var(--dp-text)]">{b.id.slice(0, 8)}</span> ·{' '}
                        {formatBytes(b.sizeBytes)} · {new Date(b.createdAt).toLocaleString()}
                      </div>
                      <div className="flex items-center gap-2">
                        <StatusBadge status={b.status} />
                        {b.status === 'completed' && (
                          <Button size="xs" variant="outline" onClick={() => restoreBackup(b.id)}>
                            <RotateCcw className="h-3 w-3" /> Restore
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <h3 className="text-[13px] font-semibold text-[var(--dp-error)]">Delete Database</h3>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <p className="text-[var(--dp-text-secondary)]">
                Type{' '}
                <span className="font-mono font-semibold text-[var(--dp-text)]">DELETE {detail.database.name}</span> to
                remove this database container. Persistent data volumes are preserved unless explicitly checked.
              </p>
              <Input
                placeholder={`DELETE ${detail.database.name}`}
                value={deletePhrase}
                onChange={(e) => setDeletePhrase(e.target.value)}
              />
              <label className="flex items-center gap-2 text-[var(--dp-text-secondary)]">
                <input
                  type="checkbox"
                  checked={deleteVolume}
                  onChange={(e) => setDeleteVolume(e.target.checked)}
                />
                Permanently delete persistent PostgreSQL data volume
              </label>
              <Button size="sm" variant="danger" onClick={deleteDb}>
                <Trash2 className="h-3.5 w-3.5" /> Delete Database
              </Button>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}

export default function DatabasesPage() {
  return (
    <DashboardShell title="Databases" subtitle="Isolated per-project PostgreSQL instances, backups, and credentials">
      {() => <DatabasesContent />}
    </DashboardShell>
  );
}
