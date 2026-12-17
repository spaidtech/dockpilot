import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DockerEngine } from './docker-engine.js';

export function buildDatabaseUrl(opts: {
  username: string;
  password: string;
  hostAlias: string;
  port: number;
  databaseName: string;
}): string {
  const user = encodeURIComponent(opts.username);
  const pass = encodeURIComponent(opts.password);
  return `postgresql://${user}:${pass}@${opts.hostAlias}:${opts.port}/${opts.databaseName}`;
}

export class PostgresProvisioner {
  constructor(private readonly engine: DockerEngine) {}

  async provision(opts: {
    projectId: string;
    containerName: string;
    volumeName: string;
    networkName: string;
    databaseName: string;
    username: string;
    password: string;
    memoryMb?: number;
  }): Promise<{ containerId: string }> {
    await this.engine.ensureNetwork(opts.networkName, true);
    await this.engine.ensureVolume(opts.volumeName);
    await this.engine.pullImageIfMissing('postgres:16-alpine');

    const containerId = await this.engine.createAndStartContainer({
      name: opts.containerName,
      image: 'postgres:16-alpine',
      networkName: opts.networkName,
      exposeToProxy: false,
      networkAliases: ['database'],
      memoryMb: opts.memoryMb ?? 512,
      cpuCores: 1,
      // postgres:16-alpine entrypoint needs minimal fs/uid capabilities to initialize volume data and drop to postgres user
      capAdd: ['CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'SETUID', 'SETGID'],
      volumes: [{ volumeName: opts.volumeName, containerPath: '/var/lib/postgresql/data' }],
      env: {
        POSTGRES_DB: opts.databaseName,
        POSTGRES_USER: opts.username,
        POSTGRES_PASSWORD: opts.password,
      },
      labels: {
        'dockpilot.project_id': opts.projectId,
        'dockpilot.service': 'postgres',
      },
    });

    await this.waitUntilReady(containerId, opts.username, opts.databaseName);
    return { containerId };
  }

  async waitUntilReady(containerId: string, username: string, databaseName: string, timeoutMs = 45000): Promise<void> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const res = await this.engine.execCommand(containerId, [
        'pg_isready',
        '-U',
        username,
        '-d',
        databaseName,
      ]);
      if (res.exitCode === 0) return;
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error('Provisioned PostgreSQL container did not become ready within timeout');
  }

  async rotatePassword(containerId: string, username: string, newPassword: string): Promise<void> {
    const safeUser = username.replace(/[^a-zA-Z0-9_]/g, '');
    const escapedPass = newPassword.replace(/'/g, "''");
    const res = await this.engine.execCommand(containerId, [
      'psql',
      '-U',
      safeUser,
      '-d',
      'postgres',
      '-c',
      `ALTER USER "${safeUser}" WITH PASSWORD '${escapedPass}';`,
    ]);
    if (res.exitCode !== 0) {
      throw new Error(`Failed to rotate PostgreSQL password: ${res.stderr || res.output}`);
    }
  }

  async createBackup(opts: {
    containerId: string;
    username: string;
    databaseName: string;
    password: string;
    backupsBaseDir: string;
    databaseId: string;
    backupId: string;
  }): Promise<{ filePath: string; sizeBytes: number; checksumSha256: string }> {
    const targetDir = path.resolve(opts.backupsBaseDir, opts.databaseId);
    await fs.mkdir(targetDir, { recursive: true });
    const filePath = path.resolve(targetDir, `${opts.backupId}.sql`);
    if (!filePath.startsWith(targetDir + path.sep)) {
      throw new Error('Invalid backup path');
    }

    const res = await this.engine.execCommand(
      opts.containerId,
      ['pg_dump', '-U', opts.username, '-d', opts.databaseName, '--clean', '--if-exists'],
      [`PGPASSWORD=${opts.password}`],
    );
    if (res.exitCode !== 0) {
      throw new Error(`pg_dump failed: ${res.stderr || res.output}`);
    }

    await fs.writeFile(filePath, res.stdout, 'utf8');
    const buf = Buffer.from(res.stdout, 'utf8');
    const checksumSha256 = createHash('sha256').update(buf).digest('hex');
    return {
      filePath,
      sizeBytes: buf.byteLength,
      checksumSha256,
    };
  }

  async restoreBackup(opts: {
    containerId: string;
    username: string;
    databaseName: string;
    password: string;
    backupFilePath: string;
    backupsBaseDir: string;
  }): Promise<void> {
    const resolvedBase = path.resolve(opts.backupsBaseDir);
    const resolvedFile = path.resolve(opts.backupFilePath);
    if (!resolvedFile.startsWith(resolvedBase + path.sep)) {
      throw new Error('Backup file path escapes backups directory');
    }

    const sqlContent = await fs.readFile(resolvedFile, 'utf8');
    const res = await this.engine.execCommand(
      opts.containerId,
      ['psql', '-v', 'ON_ERROR_STOP=1', '-U', opts.username, '-d', opts.databaseName],
      [`PGPASSWORD=${opts.password}`],
      sqlContent,
    );
    if (res.exitCode !== 0) {
      throw new Error(`Restore failed: ${res.stderr || res.output}`);
    }
  }
}
