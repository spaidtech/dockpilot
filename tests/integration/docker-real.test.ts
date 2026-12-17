import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DockerEngine, PostgresProvisioner, checkHttpHealth, generateDockerfile } from '@dockpilot/infra';

const RUN_DOCKER_ENV = process.env.DOCKPILOT_RUN_DOCKER_TESTS === '1';

describe('Real Docker Engine Integration Tests (requires Linux/Docker daemon)', async () => {
  const engine = new DockerEngine();
  let dockerReady = false;

  before(async () => {
    if (!RUN_DOCKER_ENV) return;
    dockerReady = await engine.ping();
  });

  it('builds static frontend + Node backend, injects env, verifies service-to-service communication, failure preservation, rollback, restart, logs/stats, and Postgres persistence', async (t) => {
    if (!RUN_DOCKER_ENV) {
      t.skip('Skipped unless DOCKPILOT_RUN_DOCKER_TESTS=1 (run via pnpm test:docker)');
      return;
    }
    if (!dockerReady) {
      t.skip('Docker daemon is unavailable on this host');
      return;
    }

    const ts = Date.now();
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dockpilot-real-docker-'));
    const feV1Dir = path.join(tmpDir, 'fe-v1');
    const feBrokenDir = path.join(tmpDir, 'fe-broken');
    const beDir = path.join(tmpDir, 'backend');
    const backupsDir = path.join(tmpDir, 'backups');

    const internalNet = `dockpilot-test-int-${ts}`;
    const proxyNet = `dockpilot-test-proxy-${ts}`;
    const feV1Tag = `dockpilot/test-fe:${ts}-v1`;
    const feBrokenTag = `dockpilot/test-fe:${ts}-broken`;
    const beTag = `dockpilot/test-be:${ts}-v1`;

    const feV1Ctr = `dockpilot-test-fe1-${ts}`;
    const feBrokenCtr = `dockpilot-test-fe-bad-${ts}`;
    const feRollbackCtr = `dockpilot-test-fe-rb-${ts}`;
    const beCtr = `dockpilot-test-be-${ts}`;
    const pgCtr1 = `dockpilot-test-pg1-${ts}`;
    const pgCtr2 = `dockpilot-test-pg2-${ts}`;
    const pgVolName = `dockpilot-test-vol-${ts}`;

    const cleanupContainers: string[] = [];

    try {
      await fs.mkdir(feV1Dir, { recursive: true });
      await fs.mkdir(feBrokenDir, { recursive: true });
      await fs.mkdir(beDir, { recursive: true });

      // 1. Build backend Node HTTP service image (standalone repo context)
      await fs.writeFile(
        path.join(beDir, 'server.mjs'),
        [
          "import http from 'node:http';",
          'const port = Number(process.env.PORT || 4000);',
          'const server = http.createServer((req, res) => {',
          "  if (req.url === '/health' || req.url === '/api/ping') {",
          "    res.writeHead(200, { 'Content-Type': 'application/json' });",
          "    res.end(JSON.stringify({ ok: true, greeting: process.env.APP_GREETING || 'missing' }));",
          '    return;',
          '  }',
          '  res.writeHead(404);',
          '  res.end();',
          '});',
          "server.listen(port, '0.0.0.0');",
          '',
        ].join('\n'),
        'utf8',
      );
      await fs.writeFile(
        path.join(beDir, 'Dockerfile'),
        [
          'FROM node:22-alpine',
          'WORKDIR /app',
          'COPY server.mjs ./',
          'USER node',
          'EXPOSE 4000',
          'CMD ["node", "server.mjs"]',
          '',
        ].join('\n'),
        'utf8',
      );

      let beLogs = '';
      await engine.buildImageFromContext({
        contextDir: beDir,
        dockerfileRelativePath: 'Dockerfile',
        tag: beTag,
        onLog: (chunk) => {
          beLogs += chunk;
        },
      });
      assert.ok(beLogs.length > 0, 'Expected real backend Docker build log output');

      // 2. Build static frontend image with /api/ proxy targeting internal "backend" alias
      await fs.writeFile(path.join(feV1Dir, 'index.html'), '<h1>DockPilot FE v1</h1>', 'utf8');
      const feSpec = generateDockerfile({
        frameworkId: 'static-html',
        outputDirectory: '.',
        port: 80,
        backendProxy: { host: 'backend', port: 4000 },
      });
      let feLogs = '';
      await engine.buildImageFromContext({
        contextDir: feV1Dir,
        dockerfileContent: feSpec.dockerfile,
        nginxConfContent: feSpec.nginxConf,
        tag: feV1Tag,
        onLog: (chunk) => {
          feLogs += chunk;
        },
      });
      assert.ok(feLogs.length > 0, 'Expected real frontend Docker build log output');

      // 3. Create isolated project network + proxy network
      await engine.ensureNetwork(internalNet, true);
      await engine.ensureNetwork(proxyNet, false);

      // 4. Start backend container with injected runtime env
      const beId = await engine.createAndStartContainer({
        name: beCtr,
        image: beTag,
        env: { PORT: '4000', APP_GREETING: 'hello-from-env' },
        networkName: internalNet,
        proxyNetworkName: proxyNet,
        exposeToProxy: true,
        networkAliases: ['backend'],
      });
      cleanupContainers.push(beId);

      const beInfo = await engine.inspectContainer(beId, proxyNet);
      assert.equal(beInfo?.status, 'running');
      assert.ok(beInfo?.ipAddress, 'Backend should receive an IP on proxy network');
      const beHealth = await checkHttpHealth(`http://${beInfo.ipAddress}:4000/health`, 20000);
      assert.equal(beHealth.healthy, true, `Backend health check failed: ${beHealth.detail}`);

      // 5. Start static frontend v1 container and verify service-to-service communication
      const feId = await engine.createAndStartContainer({
        name: feV1Ctr,
        image: feV1Tag,
        env: {},
        networkName: internalNet,
        proxyNetworkName: proxyNet,
        exposeToProxy: true,
        networkAliases: ['frontend'],
        capAdd: ['NET_BIND_SERVICE', 'CHOWN', 'SETUID', 'SETGID', 'DAC_OVERRIDE'],
      });
      cleanupContainers.push(feId);

      const feInfo = await engine.inspectContainer(feId, proxyNet);
      assert.equal(feInfo?.status, 'running');
      assert.ok(feInfo?.ipAddress, 'Frontend should receive an IP on proxy network');

      const feHealth = await checkHttpHealth(`http://${feInfo.ipAddress}:80/`, 20000);
      assert.equal(feHealth.healthy, true, `Frontend health check failed: ${feHealth.detail}`);

      const s2sRes = await fetch(`http://${feInfo.ipAddress}:80/api/ping`);
      assert.equal(s2sRes.status, 200);
      const s2sBody = (await s2sRes.json()) as { ok: boolean; greeting: string };
      assert.equal(s2sBody.ok, true);
      assert.equal(s2sBody.greeting, 'hello-from-env');

      // 6. Controlled deployment failure: deploy crashing container and verify feV1 remains running + healthy
      await fs.writeFile(
        path.join(feBrokenDir, 'Dockerfile'),
        ['FROM node:22-alpine', 'CMD ["sh", "-c", "echo simulated crash >&2; exit 1"]', ''].join('\n'),
        'utf8',
      );
      await engine.buildImageFromContext({
        contextDir: feBrokenDir,
        dockerfileRelativePath: 'Dockerfile',
        tag: feBrokenTag,
      });

      const brokenId = await engine.createAndStartContainer({
        name: feBrokenCtr,
        image: feBrokenTag,
        env: {},
        networkName: internalNet,
        proxyNetworkName: proxyNet,
        exposeToProxy: true,
      });
      cleanupContainers.push(brokenId);

      await new Promise((r) => setTimeout(r, 1500));
      const brokenInfo = await engine.inspectContainer(brokenId, proxyNet);
      assert.notEqual(brokenInfo?.status, 'running');
      await engine.stopAndRemoveContainer(brokenId);

      const stillAliveHealth = await checkHttpHealth(`http://${feInfo.ipAddress}:80/`, 5000);
      assert.equal(stillAliveHealth.healthy, true, 'Existing v1 container must remain healthy after failed v2 deploy');

      // 7. Container stop/start/restart + logs + resource stats + rollback from saved image tag
      await engine.restartContainer(feId);
      const restartedInfo = await engine.inspectContainer(feId, proxyNet);
      assert.equal(restartedInfo?.status, 'running');

      const logs = await engine.getContainerLogs(beId, 50);
      assert.equal(typeof logs, 'string');
      const stats = await engine.getContainerStats(beId);
      assert.ok(stats && stats.memoryLimitBytes > 0, 'Expected real container memory stats');

      const rbId = await engine.createAndStartContainer({
        name: feRollbackCtr,
        image: feV1Tag,
        env: {},
        networkName: internalNet,
        proxyNetworkName: proxyNet,
        exposeToProxy: true,
        capAdd: ['NET_BIND_SERVICE', 'CHOWN', 'SETUID', 'SETGID', 'DAC_OVERRIDE'],
      });
      cleanupContainers.push(rbId);
      const rbInfo = await engine.inspectContainer(rbId, proxyNet);
      assert.equal(rbInfo?.status, 'running');
      const rbHealth = await checkHttpHealth(`http://${rbInfo!.ipAddress}:80/`, 20000);
      assert.equal(rbHealth.healthy, true, 'Rollback container from v1 image should pass health check');
      await engine.stopAndRemoveContainer(feId);

      // 8. PostgreSQL provisioning + persistent volume + backup & restore
      const postgres = new PostgresProvisioner(engine);
      const dbPass = 'TestPassword123456';
      const pg1 = await postgres.provision({
        projectId: `real-${ts}`,
        containerName: pgCtr1,
        volumeName: pgVolName,
        networkName: internalNet,
        databaseName: 'appdb',
        username: 'appuser',
        password: dbPass,
      });
      cleanupContainers.push(pg1.containerId);

      const insertRes = await engine.execCommand(
        pg1.containerId,
        [
          'psql',
          '-U',
          'appuser',
          '-d',
          'appdb',
          '-c',
          "CREATE TABLE dp_persist(id int primary key, note text); INSERT INTO dp_persist VALUES (1, 'survived');",
        ],
        [`PGPASSWORD=${dbPass}`],
      );
      assert.equal(insertRes.exitCode, 0, insertRes.stderr);

      const backup = await postgres.createBackup({
        containerId: pg1.containerId,
        username: 'appuser',
        databaseName: 'appdb',
        password: dbPass,
        backupsBaseDir: backupsDir,
        databaseId: 'test-db',
        backupId: `bkp-${ts}`,
      });
      assert.ok(backup.sizeBytes > 0);

      await engine.stopAndRemoveContainer(pg1.containerId);

      const pg2 = await postgres.provision({
        projectId: `real-${ts}`,
        containerName: pgCtr2,
        volumeName: pgVolName,
        networkName: internalNet,
        databaseName: 'appdb',
        username: 'appuser',
        password: dbPass,
      });
      cleanupContainers.push(pg2.containerId);

      const selectRes = await engine.execCommand(
        pg2.containerId,
        ['psql', '-tAc', 'SELECT note FROM dp_persist WHERE id=1;', '-U', 'appuser', '-d', 'appdb'],
        [`PGPASSWORD=${dbPass}`],
      );
      assert.equal(selectRes.exitCode, 0);
      assert.equal(selectRes.stdout.trim(), 'survived');

      await engine.execCommand(
        pg2.containerId,
        ['psql', '-U', 'appuser', '-d', 'appdb', '-c', 'DELETE FROM dp_persist;'],
        [`PGPASSWORD=${dbPass}`],
      );
      await postgres.restoreBackup({
        containerId: pg2.containerId,
        username: 'appuser',
        databaseName: 'appdb',
        password: dbPass,
        backupFilePath: backup.filePath,
        backupsBaseDir: backupsDir,
      });
      const restoredRes = await engine.execCommand(
        pg2.containerId,
        ['psql', '-tAc', 'SELECT note FROM dp_persist WHERE id=1;', '-U', 'appuser', '-d', 'appdb'],
        [`PGPASSWORD=${dbPass}`],
      );
      assert.equal(restoredRes.stdout.trim(), 'survived');
    } finally {
      for (const id of cleanupContainers) {
        await engine.stopAndRemoveContainer(id).catch(() => {});
      }
      await engine.docker.getVolume(pgVolName).remove().catch(() => {});
      await engine.docker.getNetwork(internalNet).remove().catch(() => {});
      await engine.docker.getNetwork(proxyNet).remove().catch(() => {});
      await engine.docker.getImage(feV1Tag).remove({ force: true }).catch(() => {});
      await engine.docker.getImage(feBrokenTag).remove({ force: true }).catch(() => {});
      await engine.docker.getImage(beTag).remove({ force: true }).catch(() => {});
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
