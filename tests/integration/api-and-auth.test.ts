import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHmac } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import WebSocket from 'ws';
import { runSqlMigrations } from '@dockpilot/db';
import * as schema from '@dockpilot/db';
import { createApp } from '@dockpilot/api/app';
import { loadConfig } from '@dockpilot/api/config';
import type { InfraAdapter } from '@dockpilot/api/services/deployment-runner';

function extractSessionCookie(setCookieHeader: string | string[] | undefined): string {
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [setCookieHeader] : [];
  return list.map((c) => c.split(';')[0]).join('; ');
}

function expectForbiddenOr403(statusCode: number) {
  assert.equal(statusCode, 403);
}

describe('DockPilot API, Auth, RBAC, Deployment Pipeline, Webhooks, and WebSockets', () => {
  let pglite: PGlite;
  let tmpDir: string;
  let appBundle: Awaited<ReturnType<typeof createApp>>;
  let baseUrl: string;

  const containers = new Map<string, { name: string; env: Record<string, string>; removed: boolean }>();
  let healthShouldPass = true;
  let containerSeq = 0;

  let ownerCookie = '';
  let hrCookie = '';
  let viewerCookie = '';
  let engDeptId = '';
  let hrDeptId = '';
  let projectId = '';
  let firstDeploymentId = '';
  let secretEnvId = '';
  let databaseId = '';
  let webhookSecret = '';

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dockpilot-int-'));
    pglite = new PGlite();
    await runSqlMigrations({
      query: async (sqlText, params) => {
        if (params && params.length > 0) {
          const res = await pglite.query(sqlText, params);
          return { rows: res.rows as Array<Record<string, unknown>> };
        }
        await pglite.exec(sqlText);
        return { rows: [] };
      },
    });

    const db = drizzle(pglite, { schema }) as unknown as Parameters<typeof createApp>[0]['db'];
    const config = loadConfig({
      NODE_ENV: 'test',
      API_PORT: '0',
      API_PUBLIC_URL: 'http://127.0.0.1:4099',
      WEB_PUBLIC_URL: 'http://127.0.0.1:3099',
      BETTER_AUTH_SECRET: 'integration-test-secret-minimum-32-chars-long',
      DOCKPILOT_MASTER_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      DOCKPILOT_DATA_DIR: tmpDir,
      DOCKPILOT_BASE_DOMAIN: 'dockpilot.local',
    });

    const fakeEngine = {
        ping: async () => true,
        ensureNetwork: async () => {},
        ensureVolume: async () => {},
        pullImageIfMissing: async () => {},
        buildImageFromContext: async (opts: { tag: string; onLog?: (c: string) => void }) => {
          opts.onLog?.(`Building ${opts.tag} with API_TOKEN=super_secret_token_xyz\n`);
        },
        createAndStartContainer: async (opts: { name: string; env: Record<string, string> }) => {
          const id = `ctr_${++containerSeq}_${opts.name}`;
          containers.set(id, { name: opts.name, env: opts.env, removed: false });
          return id;
        },
        inspectContainer: async (id: string) => {
          const c = containers.get(id);
          if (!c || c.removed) return null;
          return {
            id,
            name: c.name,
            state: 'running',
            status: 'running',
            restartCount: 0,
            ipAddress: '172.20.0.10',
          };
        },
        startContainer: async () => {},
        stopContainer: async () => {},
        restartContainer: async () => {},
        stopAndRemoveContainer: async (id: string) => {
          const c = containers.get(id);
          if (c) c.removed = true;
        },
        getContainerLogs: async (id: string) => `Logs for ${id}: server ready\n`,
        execCommand: async () => ({ exitCode: 0, output: 'ok' }),
    };

    const fakePostgres = {
        provision: async (opts: { containerName: string }) => {
          const id = `pg_${++containerSeq}_${opts.containerName}`;
          containers.set(id, { name: opts.containerName, env: {}, removed: false });
          return { containerId: id };
        },
        rotatePassword: async () => {},
        createBackup: async (opts: { backupsBaseDir: string; databaseId: string; backupId: string }) => {
          const targetDir = path.join(opts.backupsBaseDir, opts.databaseId);
          await fs.mkdir(targetDir, { recursive: true });
          const filePath = path.join(targetDir, `${opts.backupId}.sql`);
          await fs.writeFile(filePath, '-- backup sql', 'utf8');
          return { filePath, sizeBytes: 13, checksumSha256: 'abc123' };
        },
        restoreBackup: async () => {},
    };

    const fakeInfra: InfraAdapter = {
      engine: fakeEngine as unknown as InfraAdapter['engine'],
      postgres: fakePostgres as unknown as InfraAdapter['postgres'],
      cloneRepo: async (opts) => {
        await fs.mkdir(opts.targetDir, { recursive: true });
        await fs.writeFile(
          path.join(opts.targetDir, 'package.json'),
          JSON.stringify({
            scripts: { build: 'vite build' },
            dependencies: { react: '^19.0.0' },
            devDependencies: { vite: '^6.0.0' },
          }),
          'utf8',
        );
        return { workspaceDir: opts.targetDir, commitSha: 'abcdef1234567890' };
      },
      checkHealth: async () =>
        healthShouldPass
          ? { healthy: true, statusCode: 200, detail: 'HTTP 200' }
          : { healthy: false, detail: 'Connection refused on port 80' },
    };

    appBundle = await createApp({ db, config, infra: fakeInfra });
    const address = await appBundle.app.listen({ host: '127.0.0.1', port: 0 });
    baseUrl = address;
  });

  after(async () => {
    await appBundle?.app.close();
    await pglite?.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('rejects unauthenticated access and initializes Instance Owner once', async () => {
    const unauth = await appBundle.app.inject({ method: 'GET', url: '/api/projects' });
    assert.equal(unauth.statusCode, 401);

    const statusBefore = await appBundle.app.inject({ method: 'GET', url: '/api/setup/status' });
    assert.equal(statusBefore.json().initialized, false);

    const initRes = await appBundle.app.inject({
      method: 'POST',
      url: '/api/setup/initialize',
      payload: {
        name: 'Alice Owner',
        email: 'owner@acme.test',
        password: 'StrongPassword123',
        companyName: 'Acme Corp',
        defaultDepartmentName: 'Engineering',
      },
    });
    assert.equal(initRes.statusCode, 201);
    ownerCookie = extractSessionCookie(initRes.headers['set-cookie']);
    assert.ok(ownerCookie.includes('better-auth.session_token'));
    engDeptId = initRes.json().department.id;

    // Second setup attempt must fail with 409 Conflict
    const secondInit = await appBundle.app.inject({
      method: 'POST',
      url: '/api/setup/initialize',
      payload: {
        name: 'Mallory',
        email: 'mallory@acme.test',
        password: 'StrongPassword123',
        companyName: 'Evil Corp',
      },
    });
    assert.equal(secondInit.statusCode, 409);

    // Public signup must be disabled
    const publicSignup = await appBundle.app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      payload: {
        name: 'Outsider',
        email: 'outsider@acme.test',
        password: 'StrongPassword123',
      },
    });
    assert.ok(publicSignup.statusCode >= 400);
  });

  it('creates departments, invites HR & Viewer users, and enforces cross-department isolation & CSRF', async () => {
    const hrDeptRes = await appBundle.app.inject({
      method: 'POST',
      url: '/api/team/departments',
      headers: { cookie: ownerCookie },
      payload: { name: 'HR' },
    });
    assert.equal(hrDeptRes.statusCode, 201);
    hrDeptId = hrDeptRes.json().department.id;

    const hrInvite = await appBundle.app.inject({
      method: 'POST',
      url: '/api/team/invitations',
      headers: { cookie: ownerCookie },
      payload: { email: 'hr@acme.test', role: 'project_manager', departmentId: hrDeptId },
    });
    assert.equal(hrInvite.statusCode, 201);
    const hrToken = hrInvite.json().inviteToken;

    const hrAccept = await appBundle.app.inject({
      method: 'POST',
      url: '/api/invitations/accept',
      payload: { token: hrToken, name: 'Hannah HR', password: 'HrPassword123' },
    });
    assert.equal(hrAccept.statusCode, 201);
    hrCookie = extractSessionCookie(hrAccept.headers['set-cookie']);

    // Reusing the same invite token must fail
    const reuseAccept = await appBundle.app.inject({
      method: 'POST',
      url: '/api/invitations/accept',
      payload: { token: hrToken, name: 'Replay', password: 'HrPassword123' },
    });
    assert.equal(reuseAccept.statusCode, 400);

    // Invite Engineering viewer
    const viewerInvite = await appBundle.app.inject({
      method: 'POST',
      url: '/api/team/invitations',
      headers: { cookie: ownerCookie },
      payload: { email: 'viewer@acme.test', role: 'viewer', departmentId: engDeptId },
    });
    assert.equal(viewerInvite.statusCode, 201);
    const viewerAccept = await appBundle.app.inject({
      method: 'POST',
      url: '/api/invitations/accept',
      payload: { token: viewerInvite.json().inviteToken, name: 'Vic Viewer', password: 'ViewerPassword123' },
    });
    assert.equal(viewerAccept.statusCode, 201);
    viewerCookie = extractSessionCookie(viewerAccept.headers['set-cookie']);

    // Owner creates an Engineering project with PostgreSQL & a secret env var
    const createProj = await appBundle.app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: { cookie: ownerCookie },
      payload: {
        name: 'Eng Portal',
        slug: 'eng-portal',
        departmentId: engDeptId,
        hostingType: 'static',
        repositoryUrl: 'https://github.com/acme/eng-portal.git',
        branch: 'main',
        framework: 'react-vite',
        internalPort: 80,
        databaseOption: 'postgresql',
        domains: ['eng-portal.example.com'],
        envVars: [{ key: 'API_TOKEN', value: 'super_secret_token_xyz', isSecret: true }],
      },
    });
    assert.equal(createProj.statusCode, 201);
    projectId = createProj.json().project.id;

    // Cross-department isolation: HR user CANNOT read Engineering project
    const hrRead = await appBundle.app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}`,
      headers: { cookie: hrCookie },
    });
    assert.equal(hrRead.statusCode, 403);

    // Viewer CAN read project & masked env keys, CANNOT deploy or reveal secrets
    const viewerRead = await appBundle.app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}`,
      headers: { cookie: viewerCookie },
    });
    assert.equal(viewerRead.statusCode, 200);

    const viewerEnv = await appBundle.app.inject({
      method: 'GET',
      url: `/api/projects/${projectId}/env`,
      headers: { cookie: viewerCookie },
    });
    assert.equal(viewerEnv.statusCode, 200);
    secretEnvId = viewerEnv.json().envVars[0].id;
    assert.ok(!viewerEnv.json().envVars[0].valuePreview.includes('super_secret_token_xyz'));

    const viewerReveal = await appBundle.app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/env/${secretEnvId}/reveal`,
      headers: { cookie: viewerCookie },
      payload: {},
    });
    assert.equal(viewerReveal.statusCode, 403);

    const viewerDeploy = await appBundle.app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/deploy`,
      headers: { cookie: viewerCookie },
      payload: {},
    });
    assert.equal(viewerDeploy.statusCode, 403);

    // CSRF cross-origin block on cookie-authenticated mutation
    const csrfBlocked = await appBundle.app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/deploy`,
      headers: { cookie: ownerCookie, origin: 'https://evil.example' },
      payload: {},
    });
    assert.equal(csrfBlocked.statusCode, 403);
  });

  it('deploys safely, redacts secrets, preserves healthy container on failed redeploy, and rolls back', async () => {
    healthShouldPass = true;
    const dep1 = await appBundle.app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/deploy`,
      headers: { cookie: ownerCookie },
      payload: { sync: true },
    });
    assert.equal(dep1.statusCode, 200);
    const deployment1 = dep1.json().deployment;
    assert.equal(deployment1.status, 'succeeded');
    firstDeploymentId = deployment1.id;

    // Secret must be redacted from logs
    assert.ok(!deployment1.buildLogs.includes('super_secret_token_xyz'));
    assert.ok(deployment1.buildLogs.includes('[REDACTED]'));

    // Runtime container received DATABASE_URL and API_TOKEN
    const ctr1 = containers.get(deployment1.containerId)!;
    assert.equal(ctr1.env.API_TOKEN, 'super_secret_token_xyz');
    assert.match(ctr1.env.DATABASE_URL, /^postgresql:\/\/dp_eng_portal:/);
    assert.equal(ctr1.removed, false);

    // Trigger second deployment that fails health checks
    healthShouldPass = false;
    const dep2 = await appBundle.app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/deploy`,
      headers: { cookie: ownerCookie },
      payload: { sync: true },
    });
    assert.equal(dep2.statusCode, 200);
    const deployment2 = dep2.json().deployment;
    assert.equal(deployment2.status, 'failed');
    assert.ok(deployment2.errorMessage.includes('Health check failed'));

    // Old healthy container MUST still be running (not removed)!
    assert.equal(ctr1.removed, false);

    // Traefik dynamic config must have been written for the user-provided domain on the service
    const traefikCfg = await fs.readFile(path.join(tmpDir, 'traefik', 'dynamic', 'service-eng-portal-web.yml'), 'utf8');
    assert.ok(traefikCfg.includes('eng-portal.example.com'));
    assert.ok(traefikCfg.includes('http://172.20.0.10:80'));

    // Temporary workspace must have been cleaned up after build
    const wsEntries = await fs.readdir(path.join(tmpDir, 'workspaces', projectId)).catch(() => []);
    assert.equal(wsEntries.length, 0);

    // PATCH /api/projects/:id updates buildCommand and enforces RBAC
    const patchViewer = await appBundle.app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectId}`,
      headers: { cookie: viewerCookie },
      payload: { buildCommand: 'npm run build' },
    });
    expectForbiddenOr403(patchViewer.statusCode);

    const patchOwner = await appBundle.app.inject({
      method: 'PATCH',
      url: `/api/projects/${projectId}`,
      headers: { cookie: ownerCookie },
      payload: { buildCommand: 'pnpm build' },
    });
    assert.equal(patchOwner.statusCode, 200);
    assert.equal(patchOwner.json().project.buildCommand, 'pnpm build');

    // Rollback to first deployment succeeds when healthy
    healthShouldPass = true;
    const rb = await appBundle.app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/rollback`,
      headers: { cookie: ownerCookie },
      payload: { targetDeploymentId: firstDeploymentId, sync: true },
    });
    assert.equal(rb.statusCode, 200);
    assert.equal(rb.json().deployment.status, 'succeeded');
    assert.equal(rb.json().deployment.triggerSource, 'rollback');
  });

  it('validates GitHub webhook signatures and enforces database backup/restore/delete safeguards', async () => {
    const toggleRes = await appBundle.app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/webhook/toggle`,
      headers: { cookie: ownerCookie },
      payload: { enabled: true },
    });
    assert.equal(toggleRes.statusCode, 200);
    webhookSecret = toggleRes.json().webhookSecret;
    assert.ok(webhookSecret);

    // Invalid signature rejected
    const badSig = await appBundle.app.inject({
      method: 'POST',
      url: `/api/webhooks/github/${projectId}`,
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'push',
        'x-hub-signature-256': 'sha256=' + 'a'.repeat(64),
      },
      payload: { ref: 'refs/heads/main', after: '1111111' },
    });
    assert.equal(badSig.statusCode, 401);

    // Valid signature accepted
    const body = JSON.stringify({ ref: 'refs/heads/main', after: '2222222' });
    const sig = `sha256=${createHmac('sha256', webhookSecret).update(body).digest('hex')}`;
    const goodSig = await appBundle.app.inject({
      method: 'POST',
      url: `/api/webhooks/github/${projectId}`,
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'push',
        'x-hub-signature-256': sig,
      },
      payload: body,
    });
    assert.equal(goodSig.statusCode, 202);
    assert.equal(goodSig.json().accepted, true);

    // Database safeguards
    const dbList = await appBundle.app.inject({
      method: 'GET',
      url: '/api/databases',
      headers: { cookie: ownerCookie },
    });
    assert.equal(dbList.statusCode, 200);
    databaseId = dbList.json().databases[0].id;
    const dbName = dbList.json().databases[0].name;

    const backupRes = await appBundle.app.inject({
      method: 'POST',
      url: `/api/databases/${databaseId}/backups`,
      headers: { cookie: ownerCookie },
      payload: {},
    });
    assert.equal(backupRes.statusCode, 201);
    const backupId = backupRes.json().backup.id;

    // Wrong confirmation phrase blocked
    const badRestore = await appBundle.app.inject({
      method: 'POST',
      url: `/api/databases/${databaseId}/restore`,
      headers: { cookie: ownerCookie },
      payload: { backupId, confirmationPhrase: 'yes' },
    });
    assert.equal(badRestore.statusCode, 400);

    const goodRestore = await appBundle.app.inject({
      method: 'POST',
      url: `/api/databases/${databaseId}/restore`,
      headers: { cookie: ownerCookie },
      payload: { backupId, confirmationPhrase: `RESTORE ${dbName}` },
    });
    assert.equal(goodRestore.statusCode, 200);

    // Delete database preserves volume unless explicitly requested
    const delDb = await appBundle.app.inject({
      method: 'DELETE',
      url: `/api/databases/${databaseId}`,
      headers: { cookie: ownerCookie },
      payload: { confirmationPhrase: `DELETE ${dbName}`, deletePersistentVolume: false },
    });
    assert.equal(delDb.statusCode, 200);
    assert.equal(delDb.json().persistentVolumePreserved, true);
  });

  it('enforces WebSocket authentication and project channel authorization', async () => {
    const wsUrl = baseUrl.replace(/^http/, 'ws') + '/ws';

    // 1. Unauthenticated WS connection is closed with 4401
    const unauthCloseCode = await new Promise<number>((resolve) => {
      const ws = new WebSocket(wsUrl);
      ws.on('close', (code) => resolve(code));
    });
    assert.equal(unauthCloseCode, 4401);

    // 2. HR user cannot subscribe to Engineering project channel
    const hrSubscribeResult = await new Promise<{ type: string; error?: string }>((resolve, reject) => {
      const ws = new WebSocket(wsUrl, { headers: { cookie: hrCookie } });
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'connected') {
          ws.send(JSON.stringify({ type: 'subscribe', channel: `project:${projectId}` }));
        } else {
          ws.close();
          resolve(msg);
        }
      });
      ws.on('error', reject);
    });
    assert.equal(hrSubscribeResult.type, 'error');

    // 3. Owner can subscribe to Engineering project channel
    const ownerSubscribeResult = await new Promise<{ type: string; channel?: string }>((resolve, reject) => {
      const ws = new WebSocket(wsUrl, { headers: { cookie: ownerCookie } });
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'connected') {
          ws.send(JSON.stringify({ type: 'subscribe', channel: `project:${projectId}` }));
        } else {
          ws.close();
          resolve(msg);
        }
      });
      ws.on('error', reject);
    });
    assert.equal(ownerSubscribeResult.type, 'subscribed');
  });

  it('Scenario 2: deploys multi-service split-repo project in dependency order with CORS assistance and desktop tunnel origin', async () => {
    // Verify desktop SSH tunnel origin (127.0.0.1:44000) is permitted by CSRF policy
    const createFullstack = await appBundle.app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: { cookie: ownerCookie, origin: 'http://127.0.0.1:44000' },
      payload: {
        name: 'Shop Platform',
        slug: 'shop-platform',
        departmentId: engDeptId,
        hostingType: 'fullstack',
        repoMode: 'split',
        repositoryUrl: 'https://github.com/acme/shop-frontend.git',
        branch: 'main',
        backendRepositoryUrl: 'https://github.com/acme/shop-backend.git',
        backendBranch: 'main',
        framework: 'react-vite',
        backendFramework: 'node-express',
        internalPort: 80,
        backendPort: 4000,
        databaseOption: 'postgresql',
        domains: ['shop.example.com'],
        backendDomains: ['api.example.com'],
      },
    });
    assert.equal(createFullstack.statusCode, 201);
    const fsProjectId = createFullstack.json().project.id;

    const svcListRes = await appBundle.app.inject({
      method: 'GET',
      url: `/api/projects/${fsProjectId}/services`,
      headers: { cookie: ownerCookie },
    });
    assert.equal(svcListRes.statusCode, 200);
    const { services, suggestedCorsOrigins } = svcListRes.json();
    assert.equal(services.length, 2);
    assert.ok(suggestedCorsOrigins.includes('http://shop.example.com'));

    const frontendSvc = services.find((s: { slug: string }) => s.slug === 'frontend');
    const backendSvc = services.find((s: { slug: string }) => s.slug === 'backend');
    assert.ok(frontendSvc && backendSvc);
    assert.deepEqual(frontendSvc.dependsOnServiceIds, [backendSvc.id]);

    // Reject wildcard + credentials in CORS config
    const badCors = await appBundle.app.inject({
      method: 'PUT',
      url: `/api/services/${backendSvc.id}/cors`,
      headers: { cookie: ownerCookie },
      payload: { enabled: true, allowedOrigins: ['*'], allowCredentials: true },
    });
    assert.equal(badCors.statusCode, 400);

    const goodCors = await appBundle.app.inject({
      method: 'PUT',
      url: `/api/services/${backendSvc.id}/cors`,
      headers: { cookie: ownerCookie },
      payload: { enabled: true, allowedOrigins: ['https://shop.example.com'], allowCredentials: true, injectEnvVars: true },
    });
    assert.equal(goodCors.statusCode, 200);
    assert.equal(goodCors.json().guidance.envVars.CORS_ORIGIN, 'https://shop.example.com');

    // Deploy entire project -> backend deploys BEFORE frontend due to dependency graph
    healthShouldPass = true;
    const deployAll = await appBundle.app.inject({
      method: 'POST',
      url: `/api/projects/${fsProjectId}/deploy`,
      headers: { cookie: ownerCookie },
      payload: { sync: true },
    });
    assert.equal(deployAll.statusCode, 200);
    assert.deepEqual(deployAll.json().order, [backendSvc.id, frontendSvc.id]);
    assert.equal(deployAll.json().deployments.length, 2);
    assert.equal(deployAll.json().deployments[0].status, 'succeeded');
    assert.equal(deployAll.json().deployments[1].status, 'succeeded');

    // Backend container received CORS_ORIGIN, DATABASE_URL, and service discovery URLs
    const beCtr = containers.get(deployAll.json().deployments[0].containerId)!;
    assert.equal(beCtr.env.CORS_ORIGIN, 'https://shop.example.com');
    assert.match(beCtr.env.DATABASE_URL, /^postgresql:\/\//);

    // Frontend container automatically received backend public URL (never localhost)
    const feCtr = containers.get(deployAll.json().deployments[1].containerId)!;
    assert.equal(feCtr.env.VITE_API_URL, 'http://api.example.com');
    assert.equal(feCtr.env.DOCKPILOT_PUBLIC_API_URL, 'http://api.example.com');
    assert.equal(feCtr.env.DOCKPILOT_INTERNAL_BACKEND_URL, 'http://backend:4000');

    // Connectivity summary + cross-project /api/services and /api/deployments endpoints
    const connRes = await appBundle.app.inject({
      method: 'GET',
      url: `/api/projects/${fsProjectId}/connectivity`,
      headers: { cookie: ownerCookie },
    });
    assert.equal(connRes.statusCode, 200);
    assert.equal(connRes.json().frontends[0].targetPublicApiUrl, 'http://api.example.com');

    const allSvcRes = await appBundle.app.inject({
      method: 'GET',
      url: '/api/services',
      headers: { cookie: ownerCookie },
    });
    assert.equal(allSvcRes.statusCode, 200);
    assert.ok(allSvcRes.json().services.length >= 2);

    const depListRes = await appBundle.app.inject({
      method: 'GET',
      url: '/api/deployments',
      headers: { cookie: ownerCookie },
    });
    assert.equal(depListRes.statusCode, 200);
    assert.ok(depListRes.json().deployments.length >= 2);

    // Per-service Traefik dynamic files written for both shop.example.com and api.example.com
    const feTraefik = await fs.readFile(
      path.join(tmpDir, 'traefik', 'dynamic', 'service-shop-platform-frontend.yml'),
      'utf8',
    );
    const beTraefik = await fs.readFile(
      path.join(tmpDir, 'traefik', 'dynamic', 'service-shop-platform-backend.yml'),
      'utf8',
    );
    assert.ok(feTraefik.includes('shop.example.com'));
    assert.ok(beTraefik.includes('api.example.com'));

    // Per-service webhook only triggers that specific service
    const svcWebhookToggle = await appBundle.app.inject({
      method: 'POST',
      url: `/api/services/${backendSvc.id}/webhook/toggle`,
      headers: { cookie: ownerCookie },
      payload: { enabled: true },
    });
    const svcSecret = svcWebhookToggle.json().webhookSecret;
    const svcPushBody = JSON.stringify({ ref: 'refs/heads/main', after: '3333333' });
    const svcSig = `sha256=${createHmac('sha256', svcSecret).update(svcPushBody).digest('hex')}`;
    const svcWebhookRes = await appBundle.app.inject({
      method: 'POST',
      url: `/api/webhooks/github/service/${backendSvc.id}`,
      headers: { 'content-type': 'application/json', 'x-github-event': 'push', 'x-hub-signature-256': svcSig },
      payload: svcPushBody,
    });
    assert.equal(svcWebhookRes.statusCode, 202);
    assert.equal(svcWebhookRes.json().serviceId, backendSvc.id);

    // Wait for background webhook deployment to finish before closing PGlite in after()
    const webhookDepId = svcWebhookRes.json().deploymentId;
    for (let i = 0; i < 30; i++) {
      const checkDep = await appBundle.app.inject({
        method: 'GET',
        url: `/api/deployments/${webhookDepId}`,
        headers: { cookie: ownerCookie },
      });
      const st = checkDep.json().deployment?.status;
      if (st === 'succeeded' || st === 'failed') break;
      await new Promise((r) => setTimeout(r, 25));
    }
  });
});
