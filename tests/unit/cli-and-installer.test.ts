import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectLaunchEnvironment, formatLaunchInstructions } from '@dockpilot/cli';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = process.cwd();

describe('CLI headless detection & Linux installer checks', () => {
  it('prints connection & SSH tunnel instructions on headless SSH session', () => {
    const envInfo = detectLaunchEnvironment({
      SSH_CONNECTION: '10.0.0.1 5555 10.0.0.2 22',
      WEB_PUBLIC_URL: 'http://localhost:3000',
      SERVER_PUBLIC_IP: '203.0.113.10',
    });
    assert.equal(envInfo.hasDisplay, false);
    assert.equal(envInfo.isSshSession, true);
    assert.equal(envInfo.serverHost, '203.0.113.10');

    const text = formatLaunchInstructions(envInfo);
    assert.ok(text.includes('headless mode'));
    assert.ok(text.includes('http://localhost:3000'));
    assert.ok(text.includes('ssh -L 3000:127.0.0.1:3000 -L 4000:127.0.0.1:4000 root@203.0.113.10'));
  });

  it('contains OS, resource, non-overwrite, systemd, and firewall checks in install.sh', () => {
    const script = fs.readFileSync(path.join(REPO_ROOT, 'install/install.sh'), 'utf8');
    assert.ok(!script.includes('\r'), 'install.sh must use LF line endings');
    assert.ok(script.includes('/etc/os-release'));
    assert.ok(script.includes('MemTotal'));
    assert.ok(script.includes('FORCE_RECONFIG'));
    assert.ok(script.includes('preserving secrets and settings'));
    assert.ok(script.includes('/etc/systemd/system/dockpilot.service'));
    assert.ok(script.includes('ufw allow 443/tcp'));
  });

  it('includes POSIX dockpilot.sh CLI and Linux preflight/test scripts with LF line endings', () => {
    const files = [
      'packages/cli/bin/dockpilot.sh',
      'scripts/linux-preflight.sh',
      'scripts/linux-test.sh',
    ];
    for (const rel of files) {
      const content = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      assert.ok(!content.includes('\r'), `${rel} must use LF line endings`);
    }
    const cliSh = fs.readFileSync(path.join(REPO_ROOT, 'packages/cli/bin/dockpilot.sh'), 'utf8');
    assert.ok(cliSh.includes('--confirm-purge'));
    const preflight = fs.readFileSync(path.join(REPO_ROOT, 'scripts/linux-preflight.sh'), 'utf8');
    assert.ok(preflight.includes('2375|2376'));
    assert.ok(preflight.includes('3000|4000|5432'));
  });
});
