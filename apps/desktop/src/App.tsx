import React, { useEffect, useState } from 'react';
import {
  Server,
  ShieldAlert,
  ShieldCheck,
  KeyRound,
  Plug,
  Unplug,
  RefreshCw,
  Trash2,
  Activity,
  FolderGit2,
} from 'lucide-react';
import {
  buildTunnelApiUrl,
  isTauriRuntime,
  tauriInvoke,
  type HostKeyCheckResult,
  type ServerProfile,
  type TunnelStatus,
} from './ssh-client';

interface OverviewData {
  summary: { totalProjects: number; runningApplications: number; failedDeployments: number };
  hostMetrics: {
    hostname: string;
    cpuUsagePercent: number;
    memoryUsagePercent: number;
    diskUsagePercent: number;
  } | null;
  projectsHealth: Array<{ id: string; name: string; status: string; framework: string }>;
}

const DEFAULT_PROFILE: ServerProfile = {
  id: 'default-vps',
  name: 'Production Ubuntu VPS',
  host: '',
  sshPort: 22,
  username: 'ubuntu',
  authMode: 'key_file',
  privateKeyPath: '',
  localPort: 44000,
};

export function App() {
  const [profiles, setProfiles] = useState<ServerProfile[]>([]);
  const [form, setForm] = useState<ServerProfile>(DEFAULT_PROFILE);
  const [tunnel, setTunnel] = useState<TunnelStatus>({ connected: false, healthy: false });
  const [hostKeyPrompt, setHostKeyPrompt] = useState<HostKeyCheckResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Tunneled API Auth & Overview state (token held strictly in memory, never written to disk)
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [authedUser, setAuthedUser] = useState<{ name: string; email: string; role: string } | null>(null);
  const [overview, setOverview] = useState<OverviewData | null>(null);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    tauriInvoke<ServerProfile[]>('list_server_profiles').then(setProfiles).catch(() => {});
    tauriInvoke<TunnelStatus>('get_tunnel_status').then(setTunnel).catch(() => {});
  }, []);

  useEffect(() => {
    if (!tunnel.connected || !tunnel.localPort) {
      setAuthedUser(null);
      setOverview(null);
      return;
    }
    const timer = setInterval(() => {
      if (!isTauriRuntime()) return;
      tauriInvoke<TunnelStatus>('get_tunnel_status')
        .then((status) => {
          setTunnel(status);
          if (!status.connected) {
            setError('SSH tunnel disconnected. Click Reconnect to re-establish.');
          }
        })
        .catch(() => {});
    }, 5000);
    return () => clearInterval(timer);
  }, [tunnel.connected, tunnel.localPort]);

  async function refreshTunneledSession(localPort: number, explicitToken?: string | null) {
    const token = explicitToken === undefined ? sessionToken : explicitToken;
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;

    const meRes = await fetch(buildTunnelApiUrl(localPort, '/api/me'), {
      headers,
      credentials: 'include',
    });
    if (meRes.ok) {
      const me = (await meRes.json()) as { user: { name: string; email: string; role: string } };
      setAuthedUser(me.user);
      const ovRes = await fetch(buildTunnelApiUrl(localPort, '/api/overview'), {
        headers,
        credentials: 'include',
      });
      if (ovRes.ok) {
        setOverview((await ovRes.json()) as OverviewData);
      }
    } else {
      setAuthedUser(null);
      setOverview(null);
    }
  }

  async function handleInspectAndConnect(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setHostKeyPrompt(null);
    setBusy(true);
    try {
      const saved = await tauriInvoke<ServerProfile[]>('save_server_profile', {
        profile: {
          ...form,
          id: form.id || crypto.randomUUID(),
          privateKeyPath: form.authMode === 'key_file' ? form.privateKeyPath || null : null,
        },
      });
      setProfiles(saved);

      const keyCheck = await tauriInvoke<HostKeyCheckResult>('inspect_ssh_host_key', {
        host: form.host,
        sshPort: Number(form.sshPort),
      });

      if (keyCheck.status === 'changed') {
        setHostKeyPrompt(keyCheck);
        setBusy(false);
        return;
      }

      if (keyCheck.status === 'unknown') {
        setHostKeyPrompt(keyCheck);
        setBusy(false);
        return;
      }

      const status = await tauriInvoke<TunnelStatus>('connect_ssh_tunnel', { profile: form });
      setTunnel(status);
      if (status.localPort) await refreshTunneledSession(status.localPort);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleTrustAndConnect() {
    if (!hostKeyPrompt) return;
    setError(null);
    setBusy(true);
    try {
      await tauriInvoke('trust_ssh_host_key', { publicKeyLine: hostKeyPrompt.publicKeyLine });
      setHostKeyPrompt(null);
      const status = await tauriInvoke<TunnelStatus>('connect_ssh_tunnel', { profile: form });
      setTunnel(status);
      if (status.localPort) await refreshTunneledSession(status.localPort);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDisconnect() {
    setBusy(true);
    try {
      const status = await tauriInvoke<TunnelStatus>('disconnect_ssh_tunnel');
      setTunnel(status);
      setSessionToken(null);
      setAuthedUser(null);
      setOverview(null);
    } finally {
      setBusy(false);
    }
  }

  async function handleReconnect() {
    setError(null);
    setBusy(true);
    try {
      const status = await tauriInvoke<TunnelStatus>('connect_ssh_tunnel', { profile: form });
      setTunnel(status);
      if (status.localPort) await refreshTunneledSession(status.localPort);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSignIn(e: React.FormEvent) {
    e.preventDefault();
    if (!tunnel.localPort) return;
    setError(null);
    try {
      const res = await fetch(buildTunnelApiUrl(tunnel.localPort, '/api/auth/sign-in/email'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email, password }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.message || body.error || 'Sign-in failed');
      }
      const bearerToken = res.headers.get('set-auth-token');
      setSessionToken(bearerToken);
      setPassword('');
      await refreshTunneledSession(tunnel.localPort, bearerToken);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    }
  }

  async function handleSignOut() {
    if (tunnel.localPort) {
      const headers: Record<string, string> = {};
      if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
      await fetch(buildTunnelApiUrl(tunnel.localPort, '/api/auth/sign-out'), {
        method: 'POST',
        headers,
        credentials: 'include',
      }).catch(() => {});
    }
    setSessionToken(null);
    setAuthedUser(null);
    setOverview(null);
  }

  async function handleDeleteProfile(id: string) {
    const updated = await tauriInvoke<ServerProfile[]>('delete_server_profile', { profileId: id });
    setProfiles(updated);
  }

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Saved Servers Sidebar */}
      <aside className="w-64 border-r border-slate-200 bg-white p-4">
        <div className="mb-6 flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-white">
            <Server className="h-4 w-4" />
          </div>
          <div>
            <div className="text-sm font-semibold">DockPilot Desktop</div>
            <div className="text-[11px] text-slate-500">SSH Tunnel Client</div>
          </div>
        </div>

        <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
          Saved Servers
        </div>
        <div className="space-y-1.5">
          {profiles.length === 0 && (
            <p className="text-xs text-slate-500">No saved servers yet.</p>
          )}
          {profiles.map((p) => (
            <div
              key={p.id}
              className="flex items-center justify-between rounded-lg border border-slate-200 px-2.5 py-2 text-xs hover:bg-slate-50"
            >
              <button
                type="button"
                className="min-w-0 flex-1 text-left cursor-pointer"
                onClick={() => setForm(p)}
              >
                <div className="truncate font-semibold text-slate-900">{p.name}</div>
                <div className="truncate font-mono text-[11px] text-slate-500">
                  {p.username}@{p.host}:{p.sshPort}
                </div>
              </button>
              <button
                type="button"
                className="ml-2 text-slate-400 hover:text-red-600 cursor-pointer"
                onClick={() => handleDeleteProfile(p.id)}
                aria-label="Delete server profile"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      </aside>

      {/* Main Workspace */}
      <main className="flex-1 p-8">
        <div className="mx-auto max-w-3xl space-y-6">
          {!isTauriRuntime() && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
              Preview mode: native SSH tunnel commands require launching inside the Tauri 2 Desktop window.
            </div>
          )}

          {error && (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
              <span>{error}</span>
              {!tunnel.connected && form.host && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleReconnect}
                  className="shrink-0 rounded-md border border-red-300 bg-white px-2.5 py-1 font-medium text-red-800 hover:bg-red-100 cursor-pointer"
                >
                  Reconnect
                </button>
              )}
            </div>
          )}

          {/* Host Key Verification / Changed Key Alert */}
          {hostKeyPrompt && (
            <div
              className={`rounded-xl border p-5 ${
                hostKeyPrompt.status === 'changed'
                  ? 'border-red-300 bg-red-50 text-red-900'
                  : 'border-amber-300 bg-amber-50 text-amber-900'
              }`}
            >
              <div className="flex items-start gap-3">
                <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
                <div className="space-y-2 text-xs">
                  <div className="text-sm font-semibold">
                    {hostKeyPrompt.status === 'changed'
                      ? 'SECURITY ALERT: Server SSH Host Key Has Changed!'
                      : 'Verify Unknown Server SSH Host Key'}
                  </div>
                  <p>
                    Host: <span className="font-mono font-semibold">{hostKeyPrompt.hostEntry}</span> (
                    {hostKeyPrompt.keyType})
                  </p>
                  <p className="font-mono">Fingerprint: {hostKeyPrompt.fingerprint}</p>
                  {hostKeyPrompt.status === 'changed' ? (
                    <p className="font-medium">
                      Stored fingerprint ({hostKeyPrompt.storedFingerprint}) does not match. Connection is blocked to
                      protect against man-in-the-middle attacks.
                    </p>
                  ) : (
                    <div className="flex gap-2 pt-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleTrustAndConnect}
                        className="rounded-lg bg-slate-900 px-4 py-2 font-medium text-white hover:bg-slate-800 cursor-pointer"
                      >
                        Trust Host Key & Connect
                      </button>
                      <button
                        type="button"
                        onClick={() => setHostKeyPrompt(null)}
                        className="rounded-lg border border-slate-300 bg-white px-4 py-2 font-medium text-slate-700 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Tunnel Status Banner or SSH Connection Form */}
          {!tunnel.connected ? (
            <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
              <h1 className="text-base font-semibold">Connect to DockPilot Server via SSH</h1>
              <p className="mt-1 text-xs text-slate-500">
                Establishes a verified local tunnel (127.0.0.1:{form.localPort} → 127.0.0.1:4000). Private SSH keys
                stay on disk or in your SSH agent and are never passed to React.
              </p>

              <form onSubmit={handleInspectAndConnect} className="mt-5 space-y-4 text-xs">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block font-medium text-slate-700">Server Name</label>
                    <input
                      required
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      className="h-9 w-full rounded-lg border border-slate-200 px-3"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-slate-700">Server IP or Hostname</label>
                    <input
                      required
                      placeholder="203.0.113.10"
                      value={form.host}
                      onChange={(e) => setForm({ ...form, host: e.target.value })}
                      className="h-9 w-full rounded-lg border border-slate-200 px-3"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block font-medium text-slate-700">SSH Port</label>
                    <input
                      type="number"
                      required
                      value={form.sshPort}
                      onChange={(e) => setForm({ ...form, sshPort: Number(e.target.value) })}
                      className="h-9 w-full rounded-lg border border-slate-200 px-3"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-slate-700">SSH Username</label>
                    <input
                      required
                      value={form.username}
                      onChange={(e) => setForm({ ...form, username: e.target.value })}
                      className="h-9 w-full rounded-lg border border-slate-200 px-3"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-slate-700">Local Tunnel Port</label>
                    <input
                      type="number"
                      required
                      value={form.localPort}
                      onChange={(e) => setForm({ ...form, localPort: Number(e.target.value) })}
                      className="h-9 w-full rounded-lg border border-slate-200 px-3"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block font-medium text-slate-700">Authentication</label>
                    <select
                      value={form.authMode}
                      onChange={(e) => setForm({ ...form, authMode: e.target.value as 'key_file' | 'agent' })}
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3"
                    >
                      <option value="key_file">SSH Private Key File</option>
                      <option value="agent">SSH Agent</option>
                    </select>
                  </div>
                  {form.authMode === 'key_file' && (
                    <div className="sm:col-span-2">
                      <label className="mb-1 flex items-center gap-1 font-medium text-slate-700">
                        <KeyRound className="h-3.5 w-3.5" /> Private Key File Path
                      </label>
                      <input
                        required
                        placeholder="C:\Users\you\.ssh\id_ed25519"
                        value={form.privateKeyPath || ''}
                        onChange={(e) => setForm({ ...form, privateKeyPath: e.target.value })}
                        className="h-9 w-full rounded-lg border border-slate-200 px-3 font-mono"
                      />
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex h-9 items-center gap-2 rounded-lg bg-slate-900 px-4 font-medium text-white hover:bg-slate-800 cursor-pointer disabled:bg-slate-400"
                >
                  <Plug className="h-4 w-4" />
                  {busy ? 'Verifying & Connecting…' : 'Connect via SSH Tunnel'}
                </button>
              </form>
            </div>
          ) : (
            <div className="space-y-6">
              <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-5 py-3 text-xs text-emerald-900">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-emerald-700" />
                  <span>
                    Connected to <strong>{form.name}</strong> via SSH tunnel{' '}
                    <span className="font-mono">127.0.0.1:{tunnel.localPort}</span>
                  </span>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => tunnel.localPort && refreshTunneledSession(tunnel.localPort)}
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 font-medium cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" /> Refresh
                  </button>
                  {authedUser && (
                    <button
                      type="button"
                      onClick={handleSignOut}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 cursor-pointer"
                    >
                      Sign out
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleDisconnect}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 font-medium text-white cursor-pointer"
                  >
                    <Unplug className="h-3.5 w-3.5" /> Disconnect
                  </button>
                </div>
              </div>

              {!authedUser ? (
                <div className="rounded-xl border border-slate-200 bg-white p-6">
                  <h2 className="text-sm font-semibold">Sign in to DockPilot Server</h2>
                  <p className="mt-1 text-xs text-slate-500">
                    Authenticate your DockPilot user session over the encrypted SSH tunnel.
                  </p>
                  <form onSubmit={handleSignIn} className="mt-4 max-w-sm space-y-3 text-xs">
                    <input
                      type="email"
                      required
                      placeholder="admin@company.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="h-9 w-full rounded-lg border border-slate-200 px-3"
                    />
                    <input
                      type="password"
                      required
                      placeholder="Password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="h-9 w-full rounded-lg border border-slate-200 px-3"
                    />
                    <button
                      type="submit"
                      className="h-9 rounded-lg bg-slate-900 px-4 font-medium text-white cursor-pointer"
                    >
                      Sign in
                    </button>
                  </form>
                </div>
              ) : (
                overview && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-3 gap-4">
                      <div className="rounded-xl border border-slate-200 bg-white p-4">
                        <div className="text-xs text-slate-500">Total Projects</div>
                        <div className="mt-1 text-xl font-semibold">{overview.summary.totalProjects}</div>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-white p-4">
                        <div className="text-xs text-slate-500">Running Apps</div>
                        <div className="mt-1 text-xl font-semibold text-emerald-700">
                          {overview.summary.runningApplications}
                        </div>
                      </div>
                      <div className="rounded-xl border border-slate-200 bg-white p-4">
                        <div className="text-xs text-slate-500">Server CPU / RAM</div>
                        <div className="mt-1 flex items-center gap-1.5 text-base font-semibold">
                          <Activity className="h-4 w-4 text-slate-400" />
                          {overview.hostMetrics
                            ? `${overview.hostMetrics.cpuUsagePercent}% / ${overview.hostMetrics.memoryUsagePercent}%`
                            : 'N/A'}
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white">
                      <div className="border-b border-slate-100 px-4 py-3 text-xs font-semibold">
                        Projects on {overview.hostMetrics?.hostname || form.host}
                      </div>
                      <div className="divide-y divide-slate-100 text-xs">
                        {overview.projectsHealth.map((p) => (
                          <div key={p.id} className="flex items-center justify-between px-4 py-2.5">
                            <span className="flex items-center gap-2 font-medium">
                              <FolderGit2 className="h-3.5 w-3.5 text-slate-400" />
                              {p.name}
                            </span>
                            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 capitalize">{p.status}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
