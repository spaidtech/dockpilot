import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';

const COMPOSE_FILE = process.env.DOCKPILOT_COMPOSE_FILE || '/opt/dockpilot/docker/docker-compose.yml';
const ENV_FILE = process.env.DOCKPILOT_ENV_FILE || '/etc/dockpilot/.env';

export interface LaunchEnvironment {
  platform: NodeJS.Platform;
  hasDisplay: boolean;
  isSshSession: boolean;
  desktopBinaryPath: string | null;
  webPublicUrl: string;
  serverHost: string;
}

export function detectLaunchEnvironment(env: NodeJS.ProcessEnv = process.env): LaunchEnvironment {
  const platform = os.platform();
  const isSshSession = Boolean(env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY);
  const hasDisplay =
    !isSshSession &&
    (platform === 'win32' ||
      platform === 'darwin' ||
      Boolean(env.DISPLAY || env.WAYLAND_DISPLAY));

  let desktopBinaryPath: string | null = null;
  const candidateBins = ['/usr/local/bin/dockpilot-desktop', '/usr/bin/dockpilot-desktop'];
  for (const bin of candidateBins) {
    if (fs.existsSync(bin)) {
      desktopBinaryPath = bin;
      break;
    }
  }

  let webPublicUrl = env.WEB_PUBLIC_URL || 'http://localhost:3000';
  let serverHost = env.SERVER_PUBLIC_IP || 'your-server-ip';
  if (fs.existsSync(ENV_FILE)) {
    const raw = fs.readFileSync(ENV_FILE, 'utf8');
    const webMatch = /^WEB_PUBLIC_URL=(.+)$/m.exec(raw);
    if (webMatch && webMatch[1].trim()) webPublicUrl = webMatch[1].trim();
    const ipMatch = /^SERVER_PUBLIC_IP=(.+)$/m.exec(raw);
    if (ipMatch && ipMatch[1].trim()) serverHost = ipMatch[1].trim();
  }

  if (serverHost === 'your-server-ip') {
    try {
      const host = new URL(webPublicUrl).hostname;
      if (host && host !== 'localhost' && host !== '127.0.0.1') {
        serverHost = host;
      }
    } catch {
      // ignore
    }
  }

  return {
    platform,
    hasDisplay,
    isSshSession,
    desktopBinaryPath,
    webPublicUrl,
    serverHost,
  };
}

export function formatLaunchInstructions(info: LaunchEnvironment): string {
  return [
    'DockPilot Server is running in headless mode.',
    '',
    `Dashboard URL: ${info.webPublicUrl}`,
    `SSH Tunnel (recommended; control plane binds 127.0.0.1 only):`,
    `  ssh -L 3000:127.0.0.1:3000 -L 4000:127.0.0.1:4000 root@${info.serverHost}`,
    '  Then open http://localhost:3000 in your browser or connect via the DockPilot Desktop Client.',
  ].join('\n');
}

function runCompose(args: string[]) {
  const composeArgs = ['compose'];
  if (fs.existsSync(ENV_FILE)) {
    composeArgs.push('--env-file', ENV_FILE);
  }
  composeArgs.push('-f', COMPOSE_FILE, ...args);
  const res = spawnSync('docker', composeArgs, { stdio: 'inherit' });
  process.exit(res.status ?? 0);
}

export async function main(argv: string[] = process.argv.slice(2)) {
  const command = argv[0] || 'status';

  switch (command) {
    case 'launch': {
      const info = detectLaunchEnvironment();
      if (info.hasDisplay && info.desktopBinaryPath) {
        console.log(`Launching DockPilot Desktop Client (${info.desktopBinaryPath})...`);
        spawnSync(info.desktopBinaryPath, [info.webPublicUrl], { stdio: 'inherit' });
        return;
      }
      console.log(formatLaunchInstructions(info));
      return;
    }

    case 'status': {
      runCompose(['ps']);
      return;
    }

    case 'logs': {
      const service = argv[1];
      const args = ['logs', '-f', '--tail', '100'];
      if (service) args.push(service);
      runCompose(args);
      return;
    }

    case 'restart': {
      runCompose(['restart']);
      return;
    }

    case 'update': {
      const optDir = '/opt/dockpilot';
      if (fs.existsSync(`${optDir}/.git`)) {
        execFileSync('git', ['-C', optDir, 'pull', '--ff-only'], { stdio: 'inherit' });
      }
      runCompose(['up', '-d', '--build']);
      return;
    }

    case 'uninstall': {
      const purgeData = argv.includes('--purge-data');
      const confirmedPurge = argv.includes('--confirm-purge');

      if (purgeData && !confirmedPurge) {
        console.error('Refusing to purge persistent data without --confirm-purge.');
        process.exit(1);
      }

      const downArgs = ['down'];
      if (purgeData && confirmedPurge) {
        downArgs.push('--volumes');
      }

      if (fs.existsSync(COMPOSE_FILE)) {
        const composeArgs = ['compose'];
        if (fs.existsSync(ENV_FILE)) composeArgs.push('--env-file', ENV_FILE);
        composeArgs.push('-f', COMPOSE_FILE, ...downArgs);
        spawnSync('docker', composeArgs, { stdio: 'inherit' });
      }

      if (purgeData && confirmedPurge) {
        console.log('Removing /var/lib/dockpilot and /etc/dockpilot...');
        fs.rmSync('/var/lib/dockpilot', { recursive: true, force: true });
        fs.rmSync('/etc/dockpilot', { recursive: true, force: true });
      } else {
        console.log('DockPilot services stopped. Persistent application data in /var/lib/dockpilot was preserved.');
      }
      return;
    }

    default: {
      console.log('Usage: dockpilot <launch|status|logs|restart|update|uninstall>');
      process.exit(command === '--help' || command === '-h' ? 0 : 1);
    }
  }
}

const isEntrypoint = process.argv[1]?.endsWith('dockpilot.mjs') || process.argv[1]?.endsWith('index.js');
if (isEntrypoint) {
  void main();
}
