import path from 'node:path';

export interface AppConfig {
  nodeEnv: 'development' | 'production' | 'test';
  apiHost: string;
  apiPort: number;
  apiPublicUrl: string;
  webPublicUrl: string;
  databaseUrl: string;
  betterAuthSecret: string;
  masterKeyHex: string;
  baseDomain: string;
  acmeEmail: string;
  githubClientId: string;
  githubClientSecret: string;
  githubRedirectUri: string;
  dockerSocketPath: string;
  dataDir: string;
  workspacesDir: string;
  backupsDir: string;
  traefikDynamicDir: string;
  traefikProxyNetwork: string;
  traefikCertResolver: string;
  defaultBuildMemoryMb: number;
  defaultAppMemoryMb: number;
  defaultAppCpuCores: number;
  defaultDbMemoryMb: number;
  serverPublicIp?: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = (env.NODE_ENV as AppConfig['nodeEnv']) || 'development';
  const dataDir = env.DOCKPILOT_DATA_DIR || path.resolve(process.cwd(), '.dockpilot-data');

  const masterKeyHex =
    env.DOCKPILOT_MASTER_KEY ||
    (nodeEnv === 'production'
      ? ''
      : '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');

  if (!/^[0-9a-fA-F]{64}$/.test(masterKeyHex)) {
    throw new Error('DOCKPILOT_MASTER_KEY must be set to a 64-character hex string');
  }

  const betterAuthSecret =
    env.BETTER_AUTH_SECRET ||
    (nodeEnv === 'production' ? '' : 'dockpilot-dev-auth-secret-replace-in-production-32chars');
  if (betterAuthSecret.length < 32) {
    throw new Error('BETTER_AUTH_SECRET must be at least 32 characters');
  }

  const apiPort = Number(env.API_PORT || 4000);
  const apiPublicUrl = env.API_PUBLIC_URL || `http://localhost:${apiPort}`;

  return {
    nodeEnv,
    apiHost: env.API_HOST || '0.0.0.0',
    apiPort,
    apiPublicUrl,
    webPublicUrl: env.WEB_PUBLIC_URL || 'http://localhost:3000',
    databaseUrl: env.DATABASE_URL || 'postgresql://dockpilot:dockpilot_dev_password@localhost:5432/dockpilot',
    betterAuthSecret,
    masterKeyHex,
    baseDomain: env.DOCKPILOT_BASE_DOMAIN || 'dockpilot.local',
    acmeEmail: env.ACME_EMAIL || 'admin@example.com',
    githubClientId: env.GITHUB_CLIENT_ID || '',
    githubClientSecret: env.GITHUB_CLIENT_SECRET || '',
    githubRedirectUri: env.GITHUB_OAUTH_REDIRECT_URI || `${apiPublicUrl}/api/github/callback`,
    dockerSocketPath: env.DOCKER_SOCKET_PATH || '/var/run/docker.sock',
    dataDir,
    workspacesDir: env.DOCKPILOT_WORKSPACES_DIR || path.join(dataDir, 'workspaces'),
    backupsDir: env.DOCKPILOT_BACKUPS_DIR || path.join(dataDir, 'backups'),
    traefikDynamicDir: env.DOCKPILOT_TRAEFIK_DYNAMIC_DIR || path.join(dataDir, 'traefik', 'dynamic'),
    traefikProxyNetwork: env.TRAEFIK_PROXY_NETWORK || 'dockpilot-proxy',
    traefikCertResolver: env.TRAEFIK_CERT_RESOLVER || 'letsencrypt',
    defaultBuildMemoryMb: Number(env.DEFAULT_BUILD_MEMORY_MB || 2048),
    defaultAppMemoryMb: Number(env.DEFAULT_APP_MEMORY_MB || 512),
    defaultAppCpuCores: Number(env.DEFAULT_APP_CPU_CORES || 1),
    defaultDbMemoryMb: Number(env.DEFAULT_DB_MEMORY_MB || 512),
    serverPublicIp: env.SERVER_PUBLIC_IP || undefined,
  };
}
