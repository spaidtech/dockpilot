'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Database, Eye, KeyRound, Play, Square, RefreshCw, Archive, RotateCcw, Trash2 } from 'lucide-react';
import { DashboardShell } from '@/components/shell';
import { Button, Card, CardContent, CardHeader, Input, StatusBadge } from '@/components/ui';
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
        <CardContent className="py-12 text-center text-sm text-slate-500">
          No managed PostgreSQL databases yet. Enable PostgreSQL when creating a project to provision one automatically.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      <Card className="lg:col-span-1">
        <CardHeader>
          <h2 className="text-sm font-semibold text-slate-900">PostgreSQL Instances</h2>
        </CardHeader>
        <CardContent className="p-0">
          <div className="divide-y divide-slate-100">
            {dbs.map((db) => (
              <button
                key={db.id}
                type="button"
                onClick={() => setSelectedId(db.id)}
                className={`flex w-full items-center justify-between px-4 py-3 text-left text-xs cursor-pointer ${
                  selectedId === db.id ? 'bg-slate-100' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-2">
                  <Database className="h-4 w-4 text-slate-500" />
                  <div>
                    <div className="font-semibold text-slate-900">{db.name}</div>
                    <div className="text-slate-500">PostgreSQL {db.version}</div>
                  </div>
                </div>
                <StatusBadge status={db.status} />
              </button>
            ))}
          </div>
        </CardContent>
      </Card>

      {detail && (
        <div className="space-y-6 lg:col-span-2">
          {message && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs text-emerald-800">
              {message}
            </div>
          )}
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">{error}</div>
          )}

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">{detail.database.name}</h3>
                <p className="text-xs text-slate-500">Internal network only · Port {detail.database.port}</p>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => runAction('start')}>
                  <Play className="h-3.5 w-3.5" /> Start
                </Button>
                <Button size="sm" variant="outline" onClick={() => runAction('stop')}>
                  <Square className="h-3.5 w-3.5" /> Stop
                </Button>
                <Button size="sm" variant="outline" onClick={() => runAction('restart')}>
                  <RefreshCw className="h-3.5 w-3.5" /> Restart
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="flex items-center justify-between rounded-lg bg-slate-100 p-3 font-mono">
                <span className="truncate">{revealedUrl ?? detail.database.maskedConnectionUrl}</span>
                <div className="flex gap-2">
                  {!revealedUrl && (
                    <Button size="sm" variant="outline" onClick={revealCreds}>
                      <Eye className="h-3.5 w-3.5" /> Reveal
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={rotateCreds}>
                    <KeyRound className="h-3.5 w-3.5" /> Rotate
                  </Button>
                </div>
              </div>
              <pre className="max-h-40 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] text-slate-200">
                {logs || 'No database logs available.'}
              </pre>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Backups & Restore</h3>
              <Button size="sm" onClick={createBackup}>
                <Archive className="h-3.5 w-3.5" /> Create Backup
              </Button>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block text-slate-600">
                  Confirmation phrase for restore (type <span className="font-mono font-semibold">RESTORE {detail.database.name}</span>):
                </label>
                <Input
                  placeholder={`RESTORE ${detail.database.name}`}
                  value={restorePhrase}
                  onChange={(e) => setRestorePhrase(e.target.value)}
                />
              </div>
              {detail.backups.length === 0 ? (
                <p className="text-slate-500">No backups created yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                  {detail.backups.map((b) => (
                    <div key={b.id} className="flex items-center justify-between px-3 py-2">
                      <div>
                        <span className="font-mono">{b.id.slice(0, 8)}</span> · {formatBytes(b.sizeBytes)} ·{' '}
                        {new Date(b.createdAt).toLocaleString()}
                      </div>
                      <div className="flex items-center gap-2">
                        <StatusBadge status={b.status} />
                        {b.status === 'completed' && (
                          <Button size="sm" variant="outline" onClick={() => restoreBackup(b.id)}>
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
              <h3 className="text-sm font-semibold text-red-700">Delete Database</h3>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <p className="text-slate-600">
                Type <span className="font-mono font-semibold">DELETE {detail.database.name}</span> to remove this database container. Persistent data volumes are preserved unless explicitly checked.
              </p>
              <Input
                placeholder={`DELETE ${detail.database.name}`}
                value={deletePhrase}
                onChange={(e) => setDeletePhrase(e.target.value)}
              />
              <label className="flex items-center gap-2 text-slate-700">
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
