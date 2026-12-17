export interface ServerProfile {
  id: string;
  name: string;
  host: string;
  sshPort: number;
  username: string;
  authMode: 'key_file' | 'agent';
  privateKeyPath?: string | null;
  localPort: number;
}

export interface HostKeyCheckResult {
  status: 'trusted' | 'unknown' | 'changed';
  hostEntry: string;
  keyType: string;
  fingerprint: string;
  storedFingerprint?: string | null;
  publicKeyLine: string;
}

export interface TunnelStatus {
  connected: boolean;
  profileId?: string | null;
  localPort?: number | null;
  apiBaseUrl?: string | null;
  healthy: boolean;
}

interface TauriWindow extends Window {
  __TAURI__?: {
    core?: {
      invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
    };
  };
}

export function isTauriRuntime(): boolean {
  return Boolean((window as TauriWindow).__TAURI__?.core?.invoke);
}

export async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const invoke = (window as TauriWindow).__TAURI__?.core?.invoke;
  if (!invoke) {
    throw new Error('DockPilot Desktop native SSH bridge requires running inside the Tauri desktop app.');
  }
  return invoke<T>(cmd, args);
}

export function buildTunnelApiUrl(localPort: number, apiPath: string): string {
  return `http://127.0.0.1:${localPort}${apiPath.startsWith('/') ? apiPath : `/${apiPath}`}`;
}

export function buildTunnelWsUrl(localPort: number): string {
  return `ws://127.0.0.1:${localPort}/ws`;
}
