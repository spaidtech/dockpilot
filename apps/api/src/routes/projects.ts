import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  type DockPilotDb,
  departments,
  departmentMembers,
  deployments,
  domains,
  githubConnections,
  projectDatabases,
  projectEnvVars,
  projectMembers,
  projectServices,
  projects,
  serviceDependencies,
  and,
  desc,
  eq,
  inArray,
  isNull,
} from '@dockpilot/db';
import {
  createProjectSchema,
  isSafeRelativePath,
  upsertEnvVarSchema,
  validateGitRepoUrl,
} from '@dockpilot/shared';
import {
  removeTraefikDynamicConfig,
  validateGitBranchName,
  writeTraefikDynamicConfig,
} from '@dockpilot/infra';
import {
  decryptSecret,
  encryptSecret,
  generateRandomHex,
  maskSecret,
} from '@dockpilot/crypto';
import type { AuthGuards } from '../middleware/authz.js';
import type { AppConfig } from '../config.js';
import type { DeploymentRunner, InfraAdapter } from '../services/deployment-runner.js';
import { resolveServiceConnectivity, summarizeProjectConnectivity } from '../services/connectivity.js';

export function registerProjectRoutes(
  app: FastifyInstance,
  db: DockPilotDb,
  guards: AuthGuards,
  config: AppConfig,
  runner: DeploymentRunner,
  infra: InfraAdapter,
) {
  // List accessible projects
  app.get(
    '/api/projects',
    { preHandler: [guards.requireAuth, guards.requirePermission('project:read')] },
    async (req) => {
      const user = req.authUser!;
      let rows: Array<typeof projects.$inferSelect> = [];

      if (user.role === 'instance_owner' || user.role === 'company_admin') {
        rows = user.companyId
          ? await db.select().from(projects).where(eq(projects.companyId, user.companyId)).orderBy(desc(projects.createdAt))
          : await db.select().from(projects).orderBy(desc(projects.createdAt));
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
        const projIds = projRows.map((p) => p.projectId);

        const byDept = deptIds.length
          ? await db.select().from(projects).where(inArray(projects.departmentId, deptIds))
          : [];
        const byProj = projIds.length
          ? await db.select().from(projects).where(inArray(projects.id, projIds))
          : [];

        const map = new Map<string, typeof projects.$inferSelect>();
        for (const p of [...byDept, ...byProj]) map.set(p.id, p);
        rows = Array.from(map.values()).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      }

      const projectIds = rows.map((r) => r.id);
      const domainRows = projectIds.length
        ? await db.select().from(domains).where(inArray(domains.projectId, projectIds))
        : [];
      const domainsByProject = new Map<string, Array<typeof domains.$inferSelect>>();
      for (const d of domainRows) {
        const arr = domainsByProject.get(d.projectId) ?? [];
        arr.push(d);
        domainsByProject.set(d.projectId, arr);
      }

      return {
        projects: rows.map((p) => ({
          ...p,
          webhookSecretEnc: undefined,
          domains: domainsByProject.get(p.id) ?? [],
        })),
      };
    },
  );

  // Create project
  app.post(
    '/api/projects',
    { preHandler: [guards.requireAuth, guards.requirePermission('project:create')] },
    async (req, reply) => {
      const parsed = createProjectSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid project payload', details: parsed.error.flatten() });
      }

      const data = parsed.data;
      const user = req.authUser!;

      const allowLocal = config.nodeEnv === 'test';
      const primaryUrlCheck = validateGitRepoUrl(data.repositoryUrl, allowLocal);
      if (!primaryUrlCheck.valid) {
        return reply.code(400).send({ error: primaryUrlCheck.reason });
      }
      if (data.backendRepositoryUrl) {
        const backendUrlCheck = validateGitRepoUrl(data.backendRepositoryUrl, allowLocal);
        if (!backendUrlCheck.valid) {
          return reply.code(400).send({ error: backendUrlCheck.reason });
        }
      }

      const [dept] = await db.select().from(departments).where(eq(departments.id, data.departmentId)).limit(1);
      if (!dept) {
        return reply.code(404).send({ error: 'Department not found' });
      }
      if (user.companyId && dept.companyId !== user.companyId) {
        return reply.code(403).send({ error: 'Department does not belong to your company' });
      }

      const deptAllowed = await guards.canAccessDepartment(user, dept.id);
      if (!deptAllowed) {
        return reply.code(403).send({ error: 'You do not have access to create projects in this department' });
      }

      const [existingSlug] = await db.select({ id: projects.id }).from(projects).where(eq(projects.slug, data.slug)).limit(1);
      if (existingSlug) {
        return reply.code(409).send({ error: `Project slug '${data.slug}' is already in use` });
      }

      const [ghConn] = await db
        .select({ id: githubConnections.id })
        .from(githubConnections)
        .where(eq(githubConnections.userId, user.id))
        .limit(1);

      const webhookSecretEnc = data.autoDeployEnabled
        ? encryptSecret(generateRandomHex(32), config.masterKeyHex)
        : null;

      const created = await db.transaction(async (tx) => {
        const [project] = await tx
          .insert(projects)
          .values({
            companyId: dept.companyId,
            departmentId: dept.id,
            createdByUserId: user.id,
            name: data.name,
            slug: data.slug,
            hostingType: data.hostingType,
            repoMode: data.repoMode,
            repositoryUrl: data.repositoryUrl,
            branch: data.branch,
            backendRepositoryUrl: data.backendRepositoryUrl ?? null,
            backendBranch: data.backendBranch ?? null,
            framework: data.framework,
            backendFramework: data.backendFramework ?? null,
            rootDirectory: data.rootDirectory,
            frontendDirectory: data.frontendDirectory ?? null,
            backendDirectory: data.backendDirectory ?? null,
            buildCommand: data.buildCommand ?? null,
            startCommand: data.startCommand ?? null,
            outputDirectory: data.outputDirectory ?? null,
            backendBuildCommand: data.backendBuildCommand ?? null,
            backendStartCommand: data.backendStartCommand ?? null,
            internalPort: data.internalPort,
            backendPort: data.backendPort ?? null,
            healthCheckPath: data.healthCheckPath,
            dockerfilePath: data.dockerfilePath ?? null,
            databaseOption: data.databaseOption,
            autoDeployEnabled: data.autoDeployEnabled,
            webhookSecretEnc,
            githubConnectionId: ghConn?.id ?? null,
          })
          .returning();

        await tx.insert(projectMembers).values({
          projectId: project.id,
          userId: user.id,
          role: 'project_manager',
        });

        const isSplitOrMonorepoBackend =
          data.hostingType === 'fullstack' && (data.repoMode === 'split' || Boolean(data.backendDirectory));

        const primaryServiceType =
          data.hostingType === 'static' ? 'static' : data.hostingType === 'fullstack' ? 'frontend' : 'custom';
        const primaryServiceSlug =
          data.hostingType === 'static' ? 'web' : data.hostingType === 'fullstack' ? 'frontend' : 'app';

        const [primarySvc] = await tx
          .insert(projectServices)
          .values({
            projectId: project.id,
            name: isSplitOrMonorepoBackend ? `${data.name} Frontend` : data.name,
            slug: primaryServiceSlug,
            serviceType: primaryServiceType,
            repositoryProvider: 'github',
            repositoryUrl: data.repositoryUrl,
            branch: data.branch,
            framework: data.framework,
            rootDirectory:
              data.hostingType === 'fullstack' && data.frontendDirectory
                ? data.frontendDirectory
                : data.rootDirectory,
            buildCommand: data.buildCommand ?? null,
            startCommand: data.startCommand ?? null,
            outputDirectory: data.outputDirectory ?? null,
            internalPort: data.internalPort,
            healthCheckPath: data.healthCheckPath,
            dockerfilePath: data.dockerfilePath ?? null,
            autoDeployEnabled: data.autoDeployEnabled,
            webhookSecretEnc,
            githubConnectionId: ghConn?.id ?? null,
          })
          .returning();

        // User-provided domains ONLY (never silently assign DockPilot-owned domains)
        if (data.domains && data.domains.length > 0) {
          for (let i = 0; i < data.domains.length; i++) {
            await tx.insert(domains).values({
              projectId: project.id,
              serviceId: primarySvc.id,
              hostname: data.domains[i],
              kind: 'custom',
              isPrimary: i === 0,
              dnsVerified: false,
              sslStatus: 'pending_dns',
              dnsDetail: 'Configure an A or CNAME record pointing to your DockPilot server, then verify DNS.',
            });
          }
        }

        if (isSplitOrMonorepoBackend) {
          const suggestedOrigins = Array.from(
            new Set((data.domains ?? []).flatMap((h) => [`https://${h}`, `http://${h}`])),
          );
          const [backendSvc] = await tx
            .insert(projectServices)
            .values({
              projectId: project.id,
              name: `${data.name} Backend`,
              slug: 'backend',
              serviceType: 'backend',
              repositoryProvider: 'github',
              repositoryUrl:
                data.repoMode === 'split' && data.backendRepositoryUrl
                  ? data.backendRepositoryUrl
                  : data.repositoryUrl,
              branch:
                data.repoMode === 'split' && data.backendBranch ? data.backendBranch : data.branch,
              framework: data.backendFramework || 'node-express',
              rootDirectory:
                data.repoMode === 'split' ? '.' : data.backendDirectory || 'backend',
              buildCommand: data.backendBuildCommand ?? null,
              startCommand: data.backendStartCommand ?? null,
              internalPort: data.backendPort ?? 4000,
              healthCheckPath: '/health',
              autoDeployEnabled: data.autoDeployEnabled,
              webhookSecretEnc,
              githubConnectionId: ghConn?.id ?? null,
              corsConfig:
                suggestedOrigins.length > 0
                  ? {
                      enabled: true,
                      allowedOrigins: suggestedOrigins,
                      allowedMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
                      allowedHeaders: ['Content-Type', 'Authorization'],
                      allowCredentials: true,
                      injectEnvVars: true,
                    }
                  : null,
            })
            .returning();

          if (data.backendDomains && data.backendDomains.length > 0) {
            for (let i = 0; i < data.backendDomains.length; i++) {
              await tx.insert(domains).values({
                projectId: project.id,
                serviceId: backendSvc.id,
                hostname: data.backendDomains[i],
                kind: 'custom',
                isPrimary: i === 0,
                dnsVerified: false,
                sslStatus: 'pending_dns',
                dnsDetail: 'Configure an A or CNAME record pointing to your DockPilot server, then verify DNS.',
              });
            }
          }

          await tx.insert(serviceDependencies).values({
            projectId: project.id,
            serviceId: primarySvc.id,
            dependsOnServiceId: backendSvc.id,
          });
        }

        if (data.envVars && data.envVars.length > 0) {
          for (const ev of data.envVars) {
            await tx.insert(projectEnvVars).values({
              projectId: project.id,
              serviceId: null,
              environment: 'production',
              key: ev.key,
              valueEnc: encryptSecret(ev.value, config.masterKeyHex),
              isSecret: ev.isSecret,
            });
          }
        }

        return project;
      });

      await guards.writeAuditLog({
        companyId: dept.companyId,
        actorUserId: user.id,
        action: 'project.created',
        resourceType: 'project',
        resourceId: created.id,
        ipAddress: req.ip,
        metadata: { slug: created.slug, hostingType: created.hostingType },
      });

      return reply.code(201).send({
        project: {
          ...created,
          webhookSecretEnc: undefined,
        },
      });
    },
  );

  // Get single project details
  app.get(
    '/api/projects/:id',
    { preHandler: [guards.requireAuth, guards.requirePermission('project:read')] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const access = await guards.canAccessProject(req.authUser!, id);
      if (!access.allowed || !access.project) {
        return reply.code(403).send({ error: 'Forbidden or project not found' });
      }

      const projectDomains = await db.select().from(domains).where(eq(domains.projectId, id));
      const projectServicesList = await db
        .select()
        .from(projectServices)
        .where(eq(projectServices.projectId, id));
      const depsList = await db
        .select()
        .from(serviceDependencies)
        .where(eq(serviceDependencies.projectId, id));
      const projectDeployments = await db
        .select()
        .from(deployments)
        .where(eq(deployments.projectId, id))
        .orderBy(desc(deployments.startedAt))
        .limit(20);
      const [projDb] = await db
        .select({
          id: projectDatabases.id,
          name: projectDatabases.name,
          status: projectDatabases.status,
          engine: projectDatabases.engine,
          version: projectDatabases.version,
          databaseName: projectDatabases.databaseName,
          hostAlias: projectDatabases.hostAlias,
          port: projectDatabases.port,
        })
        .from(projectDatabases)
        .where(eq(projectDatabases.projectId, id))
        .limit(1);

      return {
        project: {
          ...access.project,
          webhookSecretEnc: undefined,
        },
        services: projectServicesList.map((s) => ({ ...s, webhookSecretEnc: undefined })),
        dependencies: depsList,
        domains: projectDomains,
        deployments: projectDeployments,
        database: projDb ?? null,
      };
    },
  );

  // Update project configuration
  app.patch(
    '/api/projects/:id',
    { preHandler: [guards.requireAuth, guards.requirePermission('project:update')] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const access = await guards.canAccessProject(req.authUser!, id);
      if (!access.allowed || !access.project) {
        return reply.code(403).send({ error: 'Forbidden or project not found' });
      }

      const updateSchema = z.object({
        name: z.string().trim().min(2).max(80).optional(),
        branch: z.string().trim().min(1).max(120).refine(validateGitBranchName, 'Invalid branch name').optional(),
        rootDirectory: z.string().trim().max(200).refine(isSafeRelativePath, 'Invalid root directory').optional(),
        buildCommand: z.string().trim().max(300).nullable().optional(),
        startCommand: z.string().trim().max(300).nullable().optional(),
        outputDirectory: z
          .string()
          .trim()
          .max(200)
          .nullable()
          .refine((v) => !v || isSafeRelativePath(v), 'Invalid output directory')
          .optional(),
        internalPort: z.number().int().min(1).max(65535).optional(),
        healthCheckPath: z.string().trim().min(1).max(200).optional(),
      });

      const parsed = updateSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid project update payload', details: parsed.error.flatten() });
      }

      const [updated] = await db
        .update(projects)
        .set({ ...parsed.data, updatedAt: new Date() })
        .where(eq(projects.id, id))
        .returning();

      await guards.writeAuditLog({
        companyId: access.project.companyId,
        actorUserId: req.authUser!.id,
        action: 'project.updated',
        resourceType: 'project',
        resourceId: id,
        ipAddress: req.ip,
        metadata: { fields: Object.keys(parsed.data) },
      });

      return { project: { ...updated, webhookSecretEnc: undefined } };
    },
  );

  // Delete project
  app.delete(
    '/api/projects/:id',
    { preHandler: [guards.requireAuth, guards.requirePermission('project:delete')] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const access = await guards.canAccessProject(req.authUser!, id);
      if (!access.allowed || !access.project) {
        return reply.code(403).send({ error: 'Forbidden or project not found' });
      }

      const svcs = await db.select().from(projectServices).where(eq(projectServices.projectId, id));
      for (const svc of svcs) {
        if (svc.activeContainerId) {
          await infra.engine.stopAndRemoveContainer(svc.activeContainerId);
        }
        await removeTraefikDynamicConfig(config.traefikDynamicDir, access.project.slug, svc.slug);
      }

      if (access.project.activeContainerId) {
        await infra.engine.stopAndRemoveContainer(access.project.activeContainerId);
      }
      if (access.project.activeBackendContainerId) {
        await infra.engine.stopAndRemoveContainer(access.project.activeBackendContainerId);
      }

      const [attachedDb] = await db
        .select()
        .from(projectDatabases)
        .where(eq(projectDatabases.projectId, id))
        .limit(1);
      if (attachedDb?.containerId) {
        // Stop and remove DB container while preserving its persistent volume
        await infra.engine.stopAndRemoveContainer(attachedDb.containerId);
      }

      await removeTraefikDynamicConfig(config.traefikDynamicDir, access.project.slug);
      await db.delete(projects).where(eq(projects.id, id));
      await guards.writeAuditLog({
        companyId: access.project.companyId,
        actorUserId: req.authUser!.id,
        action: 'project.deleted',
        resourceType: 'project',
        resourceId: id,
        ipAddress: req.ip,
        metadata: { slug: access.project.slug },
      });

      return { deleted: true };
    },
  );

  // Trigger deployment
  app.post(
    '/api/projects/:id/deploy',
    { preHandler: [guards.requireAuth, guards.requirePermission('project:deploy')] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const access = await guards.canAccessProject(req.authUser!, id);
      if (!access.allowed || !access.project) {
        return reply.code(403).send({ error: 'Forbidden or project not found' });
      }

      const body = (req.body as { branch?: string; sync?: boolean }) || {};
      const existingServices = await db
        .select()
        .from(projectServices)
        .where(eq(projectServices.projectId, id));

      if (existingServices.length > 0 && !body.branch) {
        const result = await runner.deployProjectServices({
          projectId: id,
          triggeredByUserId: req.authUser!.id,
          triggerSource: 'manual',
          sync: body.sync,
        });

        await guards.writeAuditLog({
          companyId: access.project.companyId,
          actorUserId: req.authUser!.id,
          action: 'project.deploy_triggered',
          resourceType: 'project',
          resourceId: id,
          ipAddress: req.ip,
          metadata: { serviceCount: result.deployments.length, order: result.order },
        });

        return reply.code(body.sync ? 200 : 202).send({
          deployment: result.deployments[0],
          deployments: result.deployments,
          order: result.order,
        });
      }

      const branch = body.branch || access.project.branch;

      const [deployment] = await db
        .insert(deployments)
        .values({
          projectId: access.project.id,
          triggeredByUserId: req.authUser!.id,
          triggerSource: 'manual',
          branch,
          status: 'queued',
          currentStep: 'Queued for deployment',
        })
        .returning();

      await guards.writeAuditLog({
        companyId: access.project.companyId,
        actorUserId: req.authUser!.id,
        action: 'project.deploy_triggered',
        resourceType: 'deployment',
        resourceId: deployment.id,
        ipAddress: req.ip,
        metadata: { projectId: access.project.id, branch },
      });

      if (body.sync) {
        await runner.executeDeployment(deployment.id);
        const [updated] = await db.select().from(deployments).where(eq(deployments.id, deployment.id)).limit(1);
        return reply.code(200).send({ deployment: updated });
      }

      void runner.executeDeployment(deployment.id);
      return reply.code(202).send({ deployment });
    },
  );

  // Get single deployment details
  app.get(
    '/api/deployments/:deploymentId',
    { preHandler: [guards.requireAuth, guards.requirePermission('logs:read')] },
    async (req, reply) => {
      const { deploymentId } = req.params as { deploymentId: string };
      const [dep] = await db.select().from(deployments).where(eq(deployments.id, deploymentId)).limit(1);
      if (!dep) {
        return reply.code(404).send({ error: 'Deployment not found' });
      }
      const access = await guards.canAccessProject(req.authUser!, dep.projectId);
      if (!access.allowed) {
        return reply.code(403).send({ error: 'Forbidden' });
      }
      return { deployment: dep };
    },
  );

  // Rollback to a previous successful deployment
  app.post(
    '/api/projects/:id/rollback',
    { preHandler: [guards.requireAuth, guards.requirePermission('project:rollback')] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const access = await guards.canAccessProject(req.authUser!, id);
      if (!access.allowed || !access.project) {
        return reply.code(403).send({ error: 'Forbidden or project not found' });
      }

      const schema = z.object({
        targetDeploymentId: z.string().uuid(),
        sync: z.boolean().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'targetDeploymentId is required' });
      }

      const [target] = await db
        .select()
        .from(deployments)
        .where(
          and(
            eq(deployments.id, parsed.data.targetDeploymentId),
            eq(deployments.projectId, id),
          ),
        )
        .limit(1);

      if (!target || !target.imageRef || target.status !== 'succeeded') {
        return reply.code(400).send({ error: 'Target deployment is not eligible for rollback' });
      }

      const [rollbackDep] = await db
        .insert(deployments)
        .values({
          projectId: id,
          triggeredByUserId: req.authUser!.id,
          triggerSource: 'rollback',
          rollbackFromDeploymentId: target.id,
          commitSha: target.commitSha,
          branch: target.branch,
          imageRef: target.imageRef,
          backendImageRef: target.backendImageRef,
          status: 'queued',
          currentStep: 'Queued for rollback',
        })
        .returning();

      await guards.writeAuditLog({
        companyId: access.project.companyId,
        actorUserId: req.authUser!.id,
        action: 'project.rollback_triggered',
        resourceType: 'deployment',
        resourceId: rollbackDep.id,
        ipAddress: req.ip,
        metadata: { targetDeploymentId: target.id },
      });

      if (parsed.data.sync) {
        await runner.executeDeployment(rollbackDep.id);
        const [updated] = await db.select().from(deployments).where(eq(deployments.id, rollbackDep.id)).limit(1);
        return { deployment: updated };
      }

      void runner.executeDeployment(rollbackDep.id);
      return reply.code(202).send({ deployment: rollbackDep });
    },
  );

  // Container runtime logs
  app.get(
    '/api/projects/:id/logs',
    { preHandler: [guards.requireAuth, guards.requirePermission('logs:read')] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const access = await guards.canAccessProject(req.authUser!, id);
      if (!access.allowed || !access.project) {
        return reply.code(403).send({ error: 'Forbidden or project not found' });
      }
      if (!access.project.activeContainerId) {
        return { logs: '', containerRunning: false };
      }
      try {
        const logs = await infra.engine.getContainerLogs(access.project.activeContainerId, 300);
        return { logs, containerRunning: true };
      } catch (err) {
        return {
          logs: `Unable to fetch container logs: ${err instanceof Error ? err.message : 'Docker unreachable'}`,
          containerRunning: false,
        };
      }
    },
  );

  // Container start / stop / restart
  app.post(
    '/api/projects/:id/container/:action',
    { preHandler: [guards.requireAuth, guards.requirePermission('project:deploy')] },
    async (req, reply) => {
      const { id, action } = req.params as { id: string; action: string };
      if (!['start', 'stop', 'restart'].includes(action)) {
        return reply.code(400).send({ error: 'Invalid container action' });
      }
      const access = await guards.canAccessProject(req.authUser!, id);
      if (!access.allowed || !access.project) {
        return reply.code(403).send({ error: 'Forbidden or project not found' });
      }
      if (!access.project.activeContainerId) {
        return reply.code(400).send({ error: 'Project has no active container' });
      }

      if (action === 'start') {
        if (access.project.activeBackendContainerId) {
          await infra.engine.startContainer(access.project.activeBackendContainerId);
        }
        await infra.engine.startContainer(access.project.activeContainerId);
        await db.update(projects).set({ status: 'running' }).where(eq(projects.id, id));
      } else if (action === 'stop') {
        await infra.engine.stopContainer(access.project.activeContainerId);
        if (access.project.activeBackendContainerId) {
          await infra.engine.stopContainer(access.project.activeBackendContainerId);
        }
        await db.update(projects).set({ status: 'stopped' }).where(eq(projects.id, id));
      } else {
        if (access.project.activeBackendContainerId) {
          await infra.engine.restartContainer(access.project.activeBackendContainerId);
        }
        await infra.engine.restartContainer(access.project.activeContainerId);
        await db.update(projects).set({ status: 'running' }).where(eq(projects.id, id));
      }

      if (action === 'start' || action === 'restart') {
        const info = await infra.engine.inspectContainer(access.project.activeContainerId, config.traefikProxyNetwork);
        if (info?.ipAddress) {
          const projectDomains = await db.select().from(domains).where(eq(domains.projectId, id));
          await writeTraefikDynamicConfig({
            dynamicDir: config.traefikDynamicDir,
            slug: access.project.slug,
            backendUrl: `http://${info.ipAddress}:${access.project.internalPort}`,
            certResolver: config.traefikCertResolver,
            domains: projectDomains.map((d) => ({ hostname: d.hostname, dnsVerified: d.dnsVerified })),
          });
        }
      }

      return { ok: true, action };
    },
  );

  // Env vars (masked by default)
  app.get(
    '/api/projects/:id/env',
    { preHandler: [guards.requireAuth, guards.requirePermission('env:read_keys')] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const access = await guards.canAccessProject(req.authUser!, id);
      if (!access.allowed) {
        return reply.code(403).send({ error: 'Forbidden or project not found' });
      }
      const rows = await db.select().from(projectEnvVars).where(eq(projectEnvVars.projectId, id));
      return {
        envVars: rows.map((r) => {
          const decrypted = decryptSecret(r.valueEnc, config.masterKeyHex);
          return {
            id: r.id,
            environment: r.environment,
            key: r.key,
            isSecret: r.isSecret,
            valuePreview: r.isSecret ? maskSecret(decrypted) : decrypted,
            updatedAt: r.updatedAt,
          };
        }),
      };
    },
  );

  app.put(
    '/api/projects/:id/env',
    { preHandler: [guards.requireAuth, guards.requirePermission('env:write')] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const access = await guards.canAccessProject(req.authUser!, id);
      if (!access.allowed || !access.project) {
        return reply.code(403).send({ error: 'Forbidden or project not found' });
      }

      const parsed = upsertEnvVarSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid env variable payload', details: parsed.error.flatten() });
      }

      const { key, value, isSecret, environment } = parsed.data;
      const valueEnc = encryptSecret(value, config.masterKeyHex);

      const [existing] = await db
        .select()
        .from(projectEnvVars)
        .where(
          and(
            eq(projectEnvVars.projectId, id),
            isNull(projectEnvVars.serviceId),
            eq(projectEnvVars.environment, environment),
            eq(projectEnvVars.key, key),
          ),
        )
        .limit(1);

      const saved = existing
        ? (
            await db
              .update(projectEnvVars)
              .set({ valueEnc, isSecret, updatedAt: new Date() })
              .where(eq(projectEnvVars.id, existing.id))
              .returning()
          )[0]
        : (
            await db
              .insert(projectEnvVars)
              .values({
                projectId: id,
                serviceId: null,
                environment,
                key,
                valueEnc,
                isSecret,
              })
              .returning()
          )[0];

      await guards.writeAuditLog({
        companyId: access.project.companyId,
        actorUserId: req.authUser!.id,
        action: 'env.upserted',
        resourceType: 'project_env_var',
        resourceId: saved.id,
        ipAddress: req.ip,
        metadata: { projectId: id, key, isSecret },
      });

      return {
        envVar: {
          id: saved.id,
          key: saved.key,
          environment: saved.environment,
          isSecret: saved.isSecret,
          valuePreview: isSecret ? maskSecret(value) : value,
        },
      };
    },
  );

  app.post(
    '/api/projects/:id/env/:envId/reveal',
    { preHandler: [guards.requireAuth, guards.requirePermission('env:reveal_secrets')] },
    async (req, reply) => {
      const { id, envId } = req.params as { id: string; envId: string };
      const access = await guards.canAccessProject(req.authUser!, id);
      if (!access.allowed || !access.project) {
        return reply.code(403).send({ error: 'Forbidden or project not found' });
      }

      const [row] = await db
        .select()
        .from(projectEnvVars)
        .where(and(eq(projectEnvVars.id, envId), eq(projectEnvVars.projectId, id)))
        .limit(1);

      if (!row) {
        return reply.code(404).send({ error: 'Environment variable not found' });
      }

      await guards.writeAuditLog({
        companyId: access.project.companyId,
        actorUserId: req.authUser!.id,
        action: 'env.secret_revealed',
        resourceType: 'project_env_var',
        resourceId: row.id,
        ipAddress: req.ip,
        metadata: { projectId: id, key: row.key },
      });

      return {
        id: row.id,
        key: row.key,
        value: decryptSecret(row.valueEnc, config.masterKeyHex),
      };
    },
  );

  app.delete(
    '/api/projects/:id/env/:envId',
    { preHandler: [guards.requireAuth, guards.requirePermission('env:write')] },
    async (req, reply) => {
      const { id, envId } = req.params as { id: string; envId: string };
      const access = await guards.canAccessProject(req.authUser!, id);
      if (!access.allowed || !access.project) {
        return reply.code(403).send({ error: 'Forbidden' });
      }
      await db
        .delete(projectEnvVars)
        .where(and(eq(projectEnvVars.id, envId), eq(projectEnvVars.projectId, id)));
      return { deleted: true };
    },
  );

  // Toggle webhook auto-deploy
  app.post(
    '/api/projects/:id/webhook/toggle',
    { preHandler: [guards.requireAuth, guards.requirePermission('project:update')] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const access = await guards.canAccessProject(req.authUser!, id);
      if (!access.allowed || !access.project) {
        return reply.code(403).send({ error: 'Forbidden' });
      }

      const body = (req.body as { enabled?: boolean }) || {};
      const enabled = Boolean(body.enabled);
      const rawSecret = enabled ? generateRandomHex(32) : null;
      const webhookSecretEnc = rawSecret ? encryptSecret(rawSecret, config.masterKeyHex) : null;

      await db
        .update(projects)
        .set({
          autoDeployEnabled: enabled,
          webhookSecretEnc,
          updatedAt: new Date(),
        })
        .where(eq(projects.id, id));

      return {
        autoDeployEnabled: enabled,
        webhookUrl: `${config.apiPublicUrl}/api/webhooks/github/${id}`,
        webhookSecret: rawSecret,
      };
    },
  );

  // List recent deployments across all authorized projects
  app.get(
    '/api/deployments',
    { preHandler: [guards.requireAuth, guards.requirePermission('project:read')] },
    async (req) => {
      const user = req.authUser!;
      let visibleProjects: Array<typeof projects.$inferSelect> = [];

      if (user.role === 'instance_owner' || user.role === 'company_admin') {
        visibleProjects = user.companyId
          ? await db.select().from(projects).where(eq(projects.companyId, user.companyId))
          : await db.select().from(projects);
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
          ? await db.select().from(projects).where(inArray(projects.departmentId, deptIds))
          : [];
        const byProj = projRows.length
          ? await db.select().from(projects).where(inArray(projects.id, projRows.map((p) => p.projectId)))
          : [];
        const map = new Map<string, typeof projects.$inferSelect>();
        for (const p of [...byDept, ...byProj]) map.set(p.id, p);
        visibleProjects = Array.from(map.values());
      }

      if (visibleProjects.length === 0) return { deployments: [] };
      const projectIds = visibleProjects.map((p) => p.id);
      const projMap = new Map(visibleProjects.map((p) => [p.id, p]));

      const allServices = await db
        .select()
        .from(projectServices)
        .where(inArray(projectServices.projectId, projectIds));
      const svcMap = new Map(allServices.map((s) => [s.id, s]));

      const rows = await db
        .select()
        .from(deployments)
        .where(inArray(deployments.projectId, projectIds))
        .orderBy(desc(deployments.startedAt))
        .limit(100);

      return {
        deployments: rows.map((d) => ({
          id: d.id,
          projectId: d.projectId,
          projectName: projMap.get(d.projectId)?.name ?? 'Unknown',
          serviceId: d.serviceId,
          serviceName: d.serviceId ? svcMap.get(d.serviceId)?.name ?? null : null,
          serviceType: d.serviceId ? svcMap.get(d.serviceId)?.serviceType ?? null : null,
          triggerSource: d.triggerSource,
          branch: d.branch,
          commitSha: d.commitSha,
          status: d.status,
          currentStep: d.currentStep,
          imageRef: d.imageRef,
          errorMessage: d.errorMessage,
          startedAt: d.startedAt,
          completedAt: d.completedAt,
        })),
      };
    },
  );

  // Full-stack project connectivity topology (Frontend <-> Backend <-> Database + CORS)
  app.get(
    '/api/projects/:id/connectivity',
    { preHandler: [guards.requireAuth, guards.requirePermission('project:read')] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const access = await guards.canAccessProject(req.authUser!, id);
      if (!access.allowed || !access.project) {
        return reply.code(403).send({ error: 'Forbidden or project not found' });
      }
      return summarizeProjectConnectivity(db, access.project);
    },
  );

  // Sync frontend -> backend dependencies, backend CORS origins, and optionally redeploy project
  app.post(
    '/api/projects/:id/connectivity/sync',
    { preHandler: [guards.requireAuth, guards.requirePermission('project:update')] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const access = await guards.canAccessProject(req.authUser!, id);
      if (!access.allowed || !access.project) {
        return reply.code(403).send({ error: 'Forbidden or project not found' });
      }

      const body = (req.body as { redeploy?: boolean }) || {};
      const svcs = await db.select().from(projectServices).where(eq(projectServices.projectId, id));

      for (const svc of svcs) {
        const resolved = await resolveServiceConnectivity(db, id, svc);
        if (svc.serviceType === 'backend' && resolved.effectiveCorsConfig) {
          await db
            .update(projectServices)
            .set({ corsConfig: resolved.effectiveCorsConfig, updatedAt: new Date() })
            .where(eq(projectServices.id, svc.id));
        } else if (
          (svc.serviceType === 'frontend' || svc.serviceType === 'static' || svc.serviceType === 'admin') &&
          resolved.linkedBackend
        ) {
          const existingDeps = await db
            .select()
            .from(serviceDependencies)
            .where(
              and(
                eq(serviceDependencies.serviceId, svc.id),
                eq(serviceDependencies.dependsOnServiceId, resolved.linkedBackend.id),
              ),
            );
          if (existingDeps.length === 0) {
            await db.insert(serviceDependencies).values({
              projectId: id,
              serviceId: svc.id,
              dependsOnServiceId: resolved.linkedBackend.id,
            });
          }
        }
      }

      let triggeredDeployments: Array<{ id: string }> = [];
      if (body.redeploy) {
        const res = await runner.deployProjectServices({
          projectId: id,
          triggeredByUserId: req.authUser!.id,
          triggerSource: 'manual',
        });
        triggeredDeployments = res.deployments.map((d) => ({ id: d.id }));
      }

      const summary = await summarizeProjectConnectivity(db, access.project);
      return { synced: true, triggeredDeployments, connectivity: summary };
    },
  );
}
