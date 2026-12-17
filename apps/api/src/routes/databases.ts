import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import {
  type DockPilotDb,
  databaseBackups,
  projectDatabases,
  projects,
  departmentMembers,
  projectMembers,
  desc,
  eq,
  inArray,
} from '@dockpilot/db';
import { deleteDatabaseSchema, restoreDatabaseSchema } from '@dockpilot/shared';
import { decryptSecret, encryptSecret, generateSecurePassword } from '@dockpilot/crypto';
import { buildDatabaseUrl } from '@dockpilot/infra';
import type { AuthGuards } from '../middleware/authz.js';
import type { AppConfig } from '../config.js';
import type { InfraAdapter } from '../services/deployment-runner.js';

export function registerDatabaseRoutes(
  app: FastifyInstance,
  db: DockPilotDb,
  guards: AuthGuards,
  config: AppConfig,
  infra: InfraAdapter,
) {
  // List accessible project databases
  app.get(
    '/api/databases',
    { preHandler: [guards.requireAuth, guards.requirePermission('database:manage')] },
    async (req) => {
      const user = req.authUser!;
      let projectIds: string[] = [];

      if (user.role === 'instance_owner' || user.role === 'company_admin') {
        const rows = user.companyId
          ? await db.select({ id: projects.id }).from(projects).where(eq(projects.companyId, user.companyId))
          : await db.select({ id: projects.id }).from(projects);
        projectIds = rows.map((r) => r.id);
      } else {
        const deptRows = await db
          .select({ departmentId: departmentMembers.departmentId })
          .from(departmentMembers)
          .where(eq(departmentMembers.userId, user.id));
        const projRows = await db
          .select({ projectId: projectMembers.projectId })
          .from(projectMembers)
          .where(eq(projectMembers.userId, user.id));
        const deptIds = deptRows.map((d) => d.departmentId);
        const byDept = deptIds.length
          ? await db.select({ id: projects.id }).from(projects).where(inArray(projects.departmentId, deptIds))
          : [];
        projectIds = Array.from(new Set([...byDept.map((p) => p.id), ...projRows.map((p) => p.projectId)]));
      }

      if (projectIds.length === 0) return { databases: [] };

      const dbs = await db
        .select()
        .from(projectDatabases)
        .where(inArray(projectDatabases.projectId, projectIds))
        .orderBy(desc(projectDatabases.createdAt));

      return {
        databases: dbs.map((d) => ({
          id: d.id,
          projectId: d.projectId,
          name: d.name,
          engine: d.engine,
          version: d.version,
          containerName: d.containerName,
          databaseName: d.databaseName,
          username: d.username,
          hostAlias: d.hostAlias,
          port: d.port,
          status: d.status,
          storageBytes: d.storageBytes,
          retentionCount: d.retentionCount,
          createdAt: d.createdAt,
        })),
      };
    },
  );

  // Database detail + backups
  app.get(
    '/api/databases/:id',
    { preHandler: [guards.requireAuth, guards.requirePermission('database:manage')] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const [projDb] = await db.select().from(projectDatabases).where(eq(projectDatabases.id, id)).limit(1);
      if (!projDb) return reply.code(404).send({ error: 'Database not found' });

      const access = await guards.canAccessProject(req.authUser!, projDb.projectId);
      if (!access.allowed) return reply.code(403).send({ error: 'Forbidden' });

      const backups = await db
        .select()
        .from(databaseBackups)
        .where(eq(databaseBackups.databaseId, id))
        .orderBy(desc(databaseBackups.createdAt));

      return {
        database: {
          ...projDb,
          passwordEnc: undefined,
          maskedConnectionUrl: `postgresql://${projDb.username}:••••••••@${projDb.hostAlias}:${projDb.port}/${projDb.databaseName}`,
        },
        backups,
      };
    },
  );

  // Start / stop / restart database container
  app.post(
    '/api/databases/:id/action',
    { preHandler: [guards.requireAuth, guards.requirePermission('database:manage')] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const action = (req.body as { action?: string })?.action;
      if (!action || !['start', 'stop', 'restart'].includes(action)) {
        return reply.code(400).send({ error: 'Action must be start, stop, or restart' });
      }

      const [projDb] = await db.select().from(projectDatabases).where(eq(projectDatabases.id, id)).limit(1);
      if (!projDb) return reply.code(404).send({ error: 'Database not found' });

      const access = await guards.canAccessProject(req.authUser!, projDb.projectId);
      if (!access.allowed || !access.project) return reply.code(403).send({ error: 'Forbidden' });
      if (!projDb.containerId) return reply.code(400).send({ error: 'Database has no provisioned container' });

      if (action === 'start') {
        await infra.engine.startContainer(projDb.containerId);
        await db.update(projectDatabases).set({ status: 'running' }).where(eq(projectDatabases.id, id));
      } else if (action === 'stop') {
        await infra.engine.stopContainer(projDb.containerId);
        await db.update(projectDatabases).set({ status: 'stopped' }).where(eq(projectDatabases.id, id));
      } else {
        await infra.engine.restartContainer(projDb.containerId);
        await db.update(projectDatabases).set({ status: 'running' }).where(eq(projectDatabases.id, id));
      }

      await guards.writeAuditLog({
        companyId: access.project.companyId,
        actorUserId: req.authUser!.id,
        action: `database.${action}`,
        resourceType: 'project_database',
        resourceId: id,
        ipAddress: req.ip,
      });

      return { ok: true, action };
    },
  );

  // Reveal database credentials (audited)
  app.post(
    '/api/databases/:id/reveal',
    { preHandler: [guards.requireAuth, guards.requirePermission('database:reveal_credentials')] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const [projDb] = await db.select().from(projectDatabases).where(eq(projectDatabases.id, id)).limit(1);
      if (!projDb) return reply.code(404).send({ error: 'Database not found' });

      const access = await guards.canAccessProject(req.authUser!, projDb.projectId);
      if (!access.allowed || !access.project) return reply.code(403).send({ error: 'Forbidden' });

      const password = decryptSecret(projDb.passwordEnc, config.masterKeyHex);
      await guards.writeAuditLog({
        companyId: access.project.companyId,
        actorUserId: req.authUser!.id,
        action: 'database.credentials_revealed',
        resourceType: 'project_database',
        resourceId: id,
        ipAddress: req.ip,
      });

      return {
        username: projDb.username,
        password,
        databaseName: projDb.databaseName,
        hostAlias: projDb.hostAlias,
        port: projDb.port,
        connectionUrl: buildDatabaseUrl({
          username: projDb.username,
          password,
          hostAlias: projDb.hostAlias,
          port: projDb.port,
          databaseName: projDb.databaseName,
        }),
      };
    },
  );

  // Rotate database credentials
  app.post(
    '/api/databases/:id/rotate-credentials',
    { preHandler: [guards.requireAuth, guards.requirePermission('database:reveal_credentials')] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const [projDb] = await db.select().from(projectDatabases).where(eq(projectDatabases.id, id)).limit(1);
      if (!projDb) return reply.code(404).send({ error: 'Database not found' });

      const access = await guards.canAccessProject(req.authUser!, projDb.projectId);
      if (!access.allowed || !access.project) return reply.code(403).send({ error: 'Forbidden' });
      if (!projDb.containerId) return reply.code(400).send({ error: 'Database container is not provisioned' });

      const newPassword = generateSecurePassword(24);
      await infra.postgres.rotatePassword(projDb.containerId, projDb.username, newPassword);

      await db
        .update(projectDatabases)
        .set({
          passwordEnc: encryptSecret(newPassword, config.masterKeyHex),
          updatedAt: new Date(),
        })
        .where(eq(projectDatabases.id, id));

      await guards.writeAuditLog({
        companyId: access.project.companyId,
        actorUserId: req.authUser!.id,
        action: 'database.credentials_rotated',
        resourceType: 'project_database',
        resourceId: id,
        ipAddress: req.ip,
      });

      return { rotated: true, message: 'Credentials rotated. Redeploy the application to inject the updated DATABASE_URL.' };
    },
  );

  // Database logs
  app.get(
    '/api/databases/:id/logs',
    { preHandler: [guards.requireAuth, guards.requirePermission('database:manage')] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const [projDb] = await db.select().from(projectDatabases).where(eq(projectDatabases.id, id)).limit(1);
      if (!projDb) return reply.code(404).send({ error: 'Database not found' });

      const access = await guards.canAccessProject(req.authUser!, projDb.projectId);
      if (!access.allowed) return reply.code(403).send({ error: 'Forbidden' });
      if (!projDb.containerId) return { logs: '' };

      const logs = await infra.engine.getContainerLogs(projDb.containerId, 200);
      return { logs };
    },
  );

  // Create PostgreSQL backup
  app.post(
    '/api/databases/:id/backups',
    { preHandler: [guards.requireAuth, guards.requirePermission('database:backup')] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const [projDb] = await db.select().from(projectDatabases).where(eq(projectDatabases.id, id)).limit(1);
      if (!projDb) return reply.code(404).send({ error: 'Database not found' });

      const access = await guards.canAccessProject(req.authUser!, projDb.projectId);
      if (!access.allowed || !access.project) return reply.code(403).send({ error: 'Forbidden' });
      if (!projDb.containerId) return reply.code(400).send({ error: 'Database container is not running' });

      const backupId = randomUUID();
      const password = decryptSecret(projDb.passwordEnc, config.masterKeyHex);

      try {
        const result = await infra.postgres.createBackup({
          containerId: projDb.containerId,
          username: projDb.username,
          databaseName: projDb.databaseName,
          password,
          backupsBaseDir: config.backupsDir,
          databaseId: projDb.id,
          backupId,
        });

        const [backup] = await db
          .insert(databaseBackups)
          .values({
            id: backupId,
            databaseId: projDb.id,
            projectId: projDb.projectId,
            status: 'completed',
            filePath: result.filePath,
            sizeBytes: result.sizeBytes,
            checksumSha256: result.checksumSha256,
            createdByUserId: req.authUser!.id,
            completedAt: new Date(),
          })
          .returning();

        await guards.writeAuditLog({
          companyId: access.project.companyId,
          actorUserId: req.authUser!.id,
          action: 'database.backup_created',
          resourceType: 'database_backup',
          resourceId: backup.id,
          ipAddress: req.ip,
        });

        return reply.code(201).send({ backup });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Backup failed';
        const [failed] = await db
          .insert(databaseBackups)
          .values({
            id: backupId,
            databaseId: projDb.id,
            projectId: projDb.projectId,
            status: 'failed',
            filePath: '',
            errorMessage: message,
            createdByUserId: req.authUser!.id,
          })
          .returning();
        return reply.code(500).send({ error: message, backup: failed });
      }
    },
  );

  // Restore database from backup (requires explicit confirmation phrase)
  app.post(
    '/api/databases/:id/restore',
    { preHandler: [guards.requireAuth, guards.requirePermission('database:restore')] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const parsed = restoreDatabaseSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid restore request' });
      }

      const [projDb] = await db.select().from(projectDatabases).where(eq(projectDatabases.id, id)).limit(1);
      if (!projDb) return reply.code(404).send({ error: 'Database not found' });

      const access = await guards.canAccessProject(req.authUser!, projDb.projectId);
      if (!access.allowed || !access.project) return reply.code(403).send({ error: 'Forbidden' });

      const expectedPhrase = `RESTORE ${projDb.name}`;
      if (parsed.data.confirmationPhrase !== expectedPhrase) {
        return reply.code(400).send({
          error: `Confirmation phrase mismatch. Type exactly "${expectedPhrase}" to confirm overwriting existing database state.`,
        });
      }

      const [backup] = await db
        .select()
        .from(databaseBackups)
        .where(eq(databaseBackups.id, parsed.data.backupId))
        .limit(1);

      if (!backup || backup.databaseId !== projDb.id || backup.status !== 'completed') {
        return reply.code(404).send({ error: 'Valid completed backup not found for this database' });
      }
      if (!projDb.containerId) {
        return reply.code(400).send({ error: 'Database container is not provisioned' });
      }

      const password = decryptSecret(projDb.passwordEnc, config.masterKeyHex);
      await infra.postgres.restoreBackup({
        containerId: projDb.containerId,
        username: projDb.username,
        databaseName: projDb.databaseName,
        password,
        backupFilePath: backup.filePath,
        backupsBaseDir: config.backupsDir,
      });

      await guards.writeAuditLog({
        companyId: access.project.companyId,
        actorUserId: req.authUser!.id,
        action: 'database.restored',
        resourceType: 'project_database',
        resourceId: projDb.id,
        ipAddress: req.ip,
        metadata: { backupId: backup.id },
      });

      return { restored: true, backupId: backup.id };
    },
  );

  // Delete database container (requires confirmation; preserves volume unless explicitly requested)
  app.delete(
    '/api/databases/:id',
    { preHandler: [guards.requireAuth, guards.requirePermission('database:delete')] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const parsed = deleteDatabaseSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Explicit confirmation phrase is required to delete a database' });
      }

      const [projDb] = await db.select().from(projectDatabases).where(eq(projectDatabases.id, id)).limit(1);
      if (!projDb) return reply.code(404).send({ error: 'Database not found' });

      const access = await guards.canAccessProject(req.authUser!, projDb.projectId);
      if (!access.allowed || !access.project) return reply.code(403).send({ error: 'Forbidden' });

      const expectedPhrase = `DELETE ${projDb.name}`;
      if (parsed.data.confirmationPhrase !== expectedPhrase) {
        return reply.code(400).send({
          error: `Confirmation phrase mismatch. Type exactly "${expectedPhrase}".`,
        });
      }

      if (projDb.containerId) {
        await infra.engine.stopAndRemoveContainer(projDb.containerId);
      }

      if (parsed.data.deletePersistentVolume) {
        try {
          await infra.engine.docker.getVolume(projDb.volumeName).remove();
        } catch {
          // Ignore if already absent
        }
      }

      await db.delete(projectDatabases).where(eq(projectDatabases.id, id));
      await guards.writeAuditLog({
        companyId: access.project.companyId,
        actorUserId: req.authUser!.id,
        action: 'database.deleted',
        resourceType: 'project_database',
        resourceId: id,
        ipAddress: req.ip,
        metadata: { volumeDeleted: parsed.data.deletePersistentVolume },
      });

      return {
        deleted: true,
        persistentVolumePreserved: !parsed.data.deletePersistentVolume,
      };
    },
  );
}
