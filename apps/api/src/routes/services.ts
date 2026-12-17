import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  type DockPilotDb,
  deployments,
  departmentMembers,
  domains,
  githubConnections,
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
  corsConfigSchema,
  createServiceSchema,
  generateCorsGuidance,
  isSafeRelativePath,
  resolveServiceDeploymentOrder,
  setServiceDependenciesSchema,
  upsertEnvVarSchema,
  validateGitRepoUrl,
} from '@dockpilot/shared';
import {
  encryptSecret,
  generateRandomHex,
  maskSecret,
} from '@dockpilot/crypto';
import {
  removeTraefikDynamicConfig,
  validateGitBranchName,
  writeTraefikDynamicConfig,
} from '@dockpilot/infra';
import type { AuthGuards } from '../middleware/authz.js';
import type { AppConfig } from '../config.js';
import type { DeploymentRunner, InfraAdapter } from '../services/deployment-runner.js';

export function registerServiceRoutes(
  app: FastifyInstance,
  db: DockPilotDb,
  guards: AuthGuards,
  config: AppConfig,
  runner: DeploymentRunner,
  infra: InfraAdapter,
) {
  async function loadServiceWithAccess(userId: NonNullable<Parameters<AuthGuards['canAccessProject']>[0]>, serviceId: string) {
    const [service] = await db.select().from(projectServices).where(eq(projectServices.id, serviceId)).limit(1);
    if (!service) return { allowed: false as const };
    const access = await guards.canAccessProject(userId, service.projectId);
    if (!access.allowed || !access.project) return { allowed: false as const };
    return { allowed: true as const, service, project: access.project };
  }

  // List all authorized services across visible projects (for /services and /monitoring views)
  app.get(
    '/api/services',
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

      if (visibleProjects.length === 0) return { services: [] };
      const projectIds = visibleProjects.map((p) => p.id);
      const projMap = new Map(visibleProjects.map((p) => [p.id, p]));

      const rows = await db
        .select()
        .from(projectServices)
        .where(inArray(projectServices.projectId, projectIds));
      const allDomains = await db
        .select()
        .from(domains)
        .where(inArray(domains.projectId, projectIds));

      return {
        services: rows.map((s) => ({
          ...s,
          webhookSecretEnc: undefined,
          projectName: projMap.get(s.projectId)?.name ?? 'Unknown',
          projectSlug: projMap.get(s.projectId)?.slug ?? '',
          domains: allDomains.filter(
            (d) => d.serviceId === s.id || (d.serviceId === null && (s.serviceType === 'frontend' || s.serviceType === 'static')),
          ),
        })),
      };
    },
  );

  // List services, dependencies, and suggested CORS origins for a project
  app.get(
    '/api/projects/:id/services',
    { preHandler: [guards.requireAuth, guards.requirePermission('project:read')] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const access = await guards.canAccessProject(req.authUser!, id);
      if (!access.allowed || !access.project) {
        return reply.code(403).send({ error: 'Forbidden or project not found' });
      }

      const services = await db.select().from(projectServices).where(eq(projectServices.projectId, id));
      const deps = await db.select().from(serviceDependencies).where(eq(serviceDependencies.projectId, id));
      const projDomains = await db.select().from(domains).where(eq(domains.projectId, id));

      const suggestedCorsOrigins: string[] = [];
      for (const svc of services) {
        if (svc.serviceType === 'frontend' || svc.serviceType === 'admin' || svc.serviceType === 'static') {
          for (const d of projDomains.filter((dom) => dom.serviceId === svc.id)) {
            suggestedCorsOrigins.push(`${d.sslStatus === 'active' ? 'https' : 'http'}://${d.hostname}`);
          }
        }
      }

      return {
        services: services.map((s) => ({
          ...s,
          webhookSecretEnc: undefined,
          domains: projDomains.filter((d) => d.serviceId === s.id),
          dependsOnServiceIds: deps.filter((d) => d.serviceId === s.id).map((d) => d.dependsOnServiceId),
          corsGuidance: s.corsConfig ? generateCorsGuidance(s.framework, s.corsConfig) : null,
        })),
        dependencies: deps,
        suggestedCorsOrigins: Array.from(new Set(suggestedCorsOrigins)),
      };
    },
  );

  // Add a new deployable service to an existing project
  app.post(
    '/api/projects/:id/services',
    { preHandler: [guards.requireAuth, guards.requirePermission('project:update')] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const access = await guards.canAccessProject(req.authUser!, id);
      if (!access.allowed || !access.project) {
        return reply.code(403).send({ error: 'Forbidden or project not found' });
      }

      const parsed = createServiceSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid service payload', details: parsed.error.flatten() });
      }
      const data = parsed.data;
      const allowLocal = config.nodeEnv === 'test';
      const urlCheck = validateGitRepoUrl(data.repositoryUrl, allowLocal);
      if (!urlCheck.valid) {
        return reply.code(400).send({ error: urlCheck.reason });
      }
      if (!validateGitBranchName(data.branch)) {
        return reply.code(400).send({ error: 'Invalid git branch name' });
      }

      const [existingSlug] = await db
        .select({ id: projectServices.id })
        .from(projectServices)
        .where(and(eq(projectServices.projectId, id), eq(projectServices.slug, data.slug)))
        .limit(1);
      if (existingSlug) {
        return reply.code(409).send({ error: `Service slug '${data.slug}' already exists in this project` });
      }

      const [ghConn] = await db
        .select({ id: githubConnections.id })
        .from(githubConnections)
        .where(eq(githubConnections.userId, req.authUser!.id))
        .limit(1);

      const webhookSecretEnc = data.autoDeployEnabled
        ? encryptSecret(generateRandomHex(32), config.masterKeyHex)
        : null;

      const created = await db.transaction(async (tx) => {
        const [svc] = await tx
          .insert(projectServices)
          .values({
            projectId: id,
            name: data.name,
            slug: data.slug,
            serviceType: data.serviceType,
            repositoryProvider: data.repositoryProvider,
            repositoryUrl: data.repositoryUrl,
            branch: data.branch,
            framework: data.framework,
            rootDirectory: data.rootDirectory,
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

        if (data.domains && data.domains.length > 0) {
          for (let i = 0; i < data.domains.length; i++) {
            await tx.insert(domains).values({
              projectId: id,
              serviceId: svc.id,
              hostname: data.domains[i],
              kind: 'custom',
              isPrimary: i === 0,
              dnsVerified: false,
              sslStatus: 'pending_dns',
              dnsDetail: 'Configure an A or CNAME record pointing to your DockPilot server, then verify DNS.',
            });
          }
        }

        if (data.dependsOnServiceIds && data.dependsOnServiceIds.length > 0) {
          for (const depId of data.dependsOnServiceIds) {
            if (depId !== svc.id) {
              await tx.insert(serviceDependencies).values({
                projectId: id,
                serviceId: svc.id,
                dependsOnServiceId: depId,
              });
            }
          }
        }

        return svc;
      });

      await guards.writeAuditLog({
        companyId: access.project.companyId,
        actorUserId: req.authUser!.id,
        action: 'service.created',
        resourceType: 'project_service',
        resourceId: created.id,
        ipAddress: req.ip,
        metadata: { projectId: id, slug: created.slug, serviceType: created.serviceType },
      });

      return reply.code(201).send({ service: { ...created, webhookSecretEnc: undefined } });
    },
  );

  // Update service settings
  app.patch(
    '/api/services/:serviceId',
    { preHandler: [guards.requireAuth, guards.requirePermission('project:update')] },
    async (req, reply) => {
      const { serviceId } = req.params as { serviceId: string };
      const ctx = await loadServiceWithAccess(req.authUser!, serviceId);
      if (!ctx.allowed) return reply.code(403).send({ error: 'Forbidden or service not found' });

      const schema = z.object({
        name: z.string().trim().min(2).max(80).optional(),
        repositoryUrl: z.string().trim().url().max(500).optional(),
        branch: z.string().trim().min(1).max(120).refine(validateGitBranchName, 'Invalid branch').optional(),
        framework: z.string().trim().min(1).max(60).optional(),
        rootDirectory: z.string().trim().max(200).refine(isSafeRelativePath, 'Invalid directory').optional(),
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

      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid service update', details: parsed.error.flatten() });
      }
      if (parsed.data.repositoryUrl) {
        const urlCheck = validateGitRepoUrl(parsed.data.repositoryUrl, config.nodeEnv === 'test');
        if (!urlCheck.valid) return reply.code(400).send({ error: urlCheck.reason });
      }

      const [updated] = await db
        .update(projectServices)
        .set({ ...parsed.data, updatedAt: new Date() })
        .where(eq(projectServices.id, serviceId))
        .returning();

      return { service: { ...updated, webhookSecretEnc: undefined } };
    },
  );

  // Set explicit service dependencies (checks cycles)
  app.put(
    '/api/services/:serviceId/dependencies',
    { preHandler: [guards.requireAuth, guards.requirePermission('project:update')] },
    async (req, reply) => {
      const { serviceId } = req.params as { serviceId: string };
      const ctx = await loadServiceWithAccess(req.authUser!, serviceId);
      if (!ctx.allowed) return reply.code(403).send({ error: 'Forbidden or service not found' });

      const parsed = setServiceDependenciesSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid dependencies payload', details: parsed.error.flatten() });
      }

      const allServices = await db
        .select()
        .from(projectServices)
        .where(eq(projectServices.projectId, ctx.project.id));
      const projectServiceIds = new Set(allServices.map((s) => s.id));
      for (const depId of parsed.data.dependsOnServiceIds) {
        if (!projectServiceIds.has(depId)) {
          return reply.code(400).send({ error: `Dependency service '${depId}' does not belong to this project` });
        }
      }

      const existingDeps = await db
        .select()
        .from(serviceDependencies)
        .where(eq(serviceDependencies.projectId, ctx.project.id));

      const graphNodes = allServices.map((s) => ({
        id: s.id,
        dependsOnIds:
          s.id === serviceId
            ? parsed.data.dependsOnServiceIds
            : existingDeps.filter((d) => d.serviceId === s.id).map((d) => d.dependsOnServiceId),
      }));

      try {
        resolveServiceDeploymentOrder(graphNodes);
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : 'Invalid dependency graph' });
      }

      await db.transaction(async (tx) => {
        await tx.delete(serviceDependencies).where(eq(serviceDependencies.serviceId, serviceId));
        for (const depId of parsed.data.dependsOnServiceIds) {
          await tx.insert(serviceDependencies).values({
            projectId: ctx.project.id,
            serviceId,
            dependsOnServiceId: depId,
          });
        }
      });

      return { ok: true, serviceId, dependsOnServiceIds: parsed.data.dependsOnServiceIds };
    },
  );

  // Delete a service
  app.delete(
    '/api/services/:serviceId',
    { preHandler: [guards.requireAuth, guards.requirePermission('project:delete')] },
    async (req, reply) => {
      const { serviceId } = req.params as { serviceId: string };
      const ctx = await loadServiceWithAccess(req.authUser!, serviceId);
      if (!ctx.allowed) return reply.code(403).send({ error: 'Forbidden or service not found' });

      if (ctx.service.activeContainerId) {
        await infra.engine.stopAndRemoveContainer(ctx.service.activeContainerId);
      }
      await removeTraefikDynamicConfig(config.traefikDynamicDir, ctx.project.slug, ctx.service.slug);
      if (ctx.service.activeContainerId) {
        if (ctx.project.activeContainerId === ctx.service.activeContainerId) {
          await db.update(projects).set({ activeContainerId: null }).where(eq(projects.id, ctx.project.id));
        }
        if (ctx.project.activeBackendContainerId === ctx.service.activeContainerId) {
          await db.update(projects).set({ activeBackendContainerId: null }).where(eq(projects.id, ctx.project.id));
        }
      }
      await db.delete(projectServices).where(eq(projectServices.id, serviceId));
      return { deleted: true };
    },
  );

  // Independent service deploy
  app.post(
    '/api/services/:serviceId/deploy',
    { preHandler: [guards.requireAuth, guards.requirePermission('project:deploy')] },
    async (req, reply) => {
      const { serviceId } = req.params as { serviceId: string };
      const ctx = await loadServiceWithAccess(req.authUser!, serviceId);
      if (!ctx.allowed) return reply.code(403).send({ error: 'Forbidden or service not found' });

      const body = (req.body as { branch?: string; sync?: boolean }) || {};
      const branch = body.branch || ctx.service.branch;
      if (!validateGitBranchName(branch)) {
        return reply.code(400).send({ error: 'Invalid git branch name' });
      }

      const [deployment] = await db
        .insert(deployments)
        .values({
          projectId: ctx.project.id,
          serviceId: ctx.service.id,
          triggeredByUserId: req.authUser!.id,
          triggerSource: 'manual',
          branch,
          status: 'queued',
          currentStep: `Queued service ${ctx.service.name}`,
        })
        .returning();

      await guards.writeAuditLog({
        companyId: ctx.project.companyId,
        actorUserId: req.authUser!.id,
        action: 'service.deploy_triggered',
        resourceType: 'deployment',
        resourceId: deployment.id,
        ipAddress: req.ip,
        metadata: { projectId: ctx.project.id, serviceId: ctx.service.id, branch },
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

  // Service-level rollback
  app.post(
    '/api/services/:serviceId/rollback',
    { preHandler: [guards.requireAuth, guards.requirePermission('project:rollback')] },
    async (req, reply) => {
      const { serviceId } = req.params as { serviceId: string };
      const ctx = await loadServiceWithAccess(req.authUser!, serviceId);
      if (!ctx.allowed) return reply.code(403).send({ error: 'Forbidden or service not found' });

      const schema = z.object({
        targetDeploymentId: z.string().uuid(),
        sync: z.boolean().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'targetDeploymentId is required' });

      const [target] = await db
        .select()
        .from(deployments)
        .where(and(eq(deployments.id, parsed.data.targetDeploymentId), eq(deployments.serviceId, serviceId)))
        .limit(1);

      if (!target || !target.imageRef || target.status !== 'succeeded') {
        return reply.code(400).send({ error: 'Target deployment is not eligible for service rollback' });
      }

      const [rollbackDep] = await db
        .insert(deployments)
        .values({
          projectId: ctx.project.id,
          serviceId,
          triggeredByUserId: req.authUser!.id,
          triggerSource: 'rollback',
          rollbackFromDeploymentId: target.id,
          commitSha: target.commitSha,
          branch: target.branch,
          imageRef: target.imageRef,
          status: 'queued',
          currentStep: `Queued rollback for ${ctx.service.name}`,
        })
        .returning();

      if (parsed.data.sync) {
        await runner.executeDeployment(rollbackDep.id);
        const [updated] = await db.select().from(deployments).where(eq(deployments.id, rollbackDep.id)).limit(1);
        return { deployment: updated };
      }
      void runner.executeDeployment(rollbackDep.id);
      return reply.code(202).send({ deployment: rollbackDep });
    },
  );

  // Service container lifecycle
  app.post(
    '/api/services/:serviceId/container/:action',
    { preHandler: [guards.requireAuth, guards.requirePermission('project:deploy')] },
    async (req, reply) => {
      const { serviceId, action } = req.params as { serviceId: string; action: string };
      if (!['start', 'stop', 'restart'].includes(action)) {
        return reply.code(400).send({ error: 'Invalid container action' });
      }
      const ctx = await loadServiceWithAccess(req.authUser!, serviceId);
      if (!ctx.allowed) return reply.code(403).send({ error: 'Forbidden or service not found' });
      if (!ctx.service.activeContainerId) return reply.code(400).send({ error: 'Service has no active container' });

      if (action === 'start') {
        await infra.engine.startContainer(ctx.service.activeContainerId);
        await db.update(projectServices).set({ status: 'running' }).where(eq(projectServices.id, serviceId));
      } else if (action === 'stop') {
        await infra.engine.stopContainer(ctx.service.activeContainerId);
        await db.update(projectServices).set({ status: 'stopped' }).where(eq(projectServices.id, serviceId));
        await removeTraefikDynamicConfig(config.traefikDynamicDir, ctx.project.slug, ctx.service.slug);
      } else {
        await infra.engine.restartContainer(ctx.service.activeContainerId);
        await db.update(projectServices).set({ status: 'running' }).where(eq(projectServices.id, serviceId));
      }

      if (action === 'start' || action === 'restart') {
        const info = await infra.engine.inspectContainer(ctx.service.activeContainerId, config.traefikProxyNetwork);
        if (info?.ipAddress) {
          const svcDomains = await db.select().from(domains).where(eq(domains.serviceId, serviceId));
          const fallbackDomains =
            svcDomains.length === 0 &&
            (ctx.service.serviceType === 'frontend' || ctx.service.serviceType === 'static' || ctx.service.serviceType === 'custom')
              ? await db.select().from(domains).where(and(eq(domains.projectId, ctx.project.id), isNull(domains.serviceId)))
              : [];
          const activeDomains = [...svcDomains, ...fallbackDomains];
          if (activeDomains.length > 0) {
            await writeTraefikDynamicConfig({
              dynamicDir: config.traefikDynamicDir,
              slug: ctx.project.slug,
              serviceSlug: ctx.service.slug,
              backendUrl: `http://${info.ipAddress}:${ctx.service.internalPort}`,
              certResolver: config.traefikCertResolver,
              domains: activeDomains.map((d) => ({ hostname: d.hostname, dnsVerified: d.dnsVerified })),
            });
          }
        }
      }

      return { ok: true, action };
    },
  );

  // Service logs & live container metrics
  app.get(
    '/api/services/:serviceId/logs',
    { preHandler: [guards.requireAuth, guards.requirePermission('logs:read')] },
    async (req, reply) => {
      const { serviceId } = req.params as { serviceId: string };
      const ctx = await loadServiceWithAccess(req.authUser!, serviceId);
      if (!ctx.allowed) return reply.code(403).send({ error: 'Forbidden or service not found' });
      if (!ctx.service.activeContainerId) return { logs: '', containerRunning: false };
      try {
        const logs = await infra.engine.getContainerLogs(ctx.service.activeContainerId, 300);
        return { logs, containerRunning: true };
      } catch (err) {
        return { logs: `Unable to fetch logs: ${err instanceof Error ? err.message : 'Docker unreachable'}`, containerRunning: false };
      }
    },
  );

  app.get(
    '/api/services/:serviceId/metrics',
    { preHandler: [guards.requireAuth, guards.requirePermission('project:read')] },
    async (req, reply) => {
      const { serviceId } = req.params as { serviceId: string };
      const ctx = await loadServiceWithAccess(req.authUser!, serviceId);
      if (!ctx.allowed) return reply.code(403).send({ error: 'Forbidden or service not found' });
      if (!ctx.service.activeContainerId) {
        return { containerRunning: false, info: null, stats: null };
      }
      const [info, stats] = await Promise.all([
        infra.engine.inspectContainer(ctx.service.activeContainerId, config.traefikProxyNetwork),
        infra.engine.getContainerStats(ctx.service.activeContainerId),
      ]);
      return {
        containerRunning: info?.status === 'running',
        info,
        stats,
      };
    },
  );

  // Service-scoped environment variable upsert
  app.put(
    '/api/services/:serviceId/env',
    { preHandler: [guards.requireAuth, guards.requirePermission('env:write')] },
    async (req, reply) => {
      const { serviceId } = req.params as { serviceId: string };
      const ctx = await loadServiceWithAccess(req.authUser!, serviceId);
      if (!ctx.allowed) return reply.code(403).send({ error: 'Forbidden or service not found' });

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
            eq(projectEnvVars.serviceId, serviceId),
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
                projectId: ctx.project.id,
                serviceId,
                environment,
                key,
                valueEnc,
                isSecret,
              })
              .returning()
          )[0];

      return {
        envVar: {
          id: saved.id,
          serviceId: saved.serviceId,
          key: saved.key,
          environment: saved.environment,
          isSecret: saved.isSecret,
          valuePreview: isSecret ? maskSecret(value) : value,
        },
      };
    },
  );

  // CORS Configuration Manager
  app.put(
    '/api/services/:serviceId/cors',
    { preHandler: [guards.requireAuth, guards.requirePermission('project:update')] },
    async (req, reply) => {
      const { serviceId } = req.params as { serviceId: string };
      const ctx = await loadServiceWithAccess(req.authUser!, serviceId);
      if (!ctx.allowed) return reply.code(403).send({ error: 'Forbidden or service not found' });

      const parsed = corsConfigSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid CORS configuration', details: parsed.error.flatten() });
      }

      const [updated] = await db
        .update(projectServices)
        .set({ corsConfig: parsed.data, updatedAt: new Date() })
        .where(eq(projectServices.id, serviceId))
        .returning();

      await guards.writeAuditLog({
        companyId: ctx.project.companyId,
        actorUserId: req.authUser!.id,
        action: 'service.cors_updated',
        resourceType: 'project_service',
        resourceId: serviceId,
        ipAddress: req.ip,
        metadata: { enabled: parsed.data.enabled, allowCredentials: parsed.data.allowCredentials },
      });

      return {
        corsConfig: updated.corsConfig,
        guidance: generateCorsGuidance(updated.framework, parsed.data),
      };
    },
  );

  // Live CORS preflight connectivity test against running backend container
  app.post(
    '/api/services/:serviceId/cors/test',
    { preHandler: [guards.requireAuth, guards.requirePermission('project:read')] },
    async (req, reply) => {
      const { serviceId } = req.params as { serviceId: string };
      const ctx = await loadServiceWithAccess(req.authUser!, serviceId);
      if (!ctx.allowed) return reply.code(403).send({ error: 'Forbidden or service not found' });

      const schema = z.object({
        origin: z.string().url(),
        path: z.string().default('/'),
        method: z.string().default('GET'),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'Valid origin URL is required' });

      if (!ctx.service.activeContainerId) {
        return reply.code(400).send({ error: 'Service must be running before testing live CORS headers' });
      }

      const info = await infra.engine.inspectContainer(ctx.service.activeContainerId, config.traefikProxyNetwork);
      if (!info?.ipAddress) {
        return reply.code(400).send({ error: 'Running service IP could not be resolved' });
      }

      const targetPath = parsed.data.path.startsWith('/') ? parsed.data.path : `/${parsed.data.path}`;
      const targetUrl = `http://${info.ipAddress}:${ctx.service.internalPort}${targetPath}`;
      try {
        const res = await fetch(targetUrl, {
          method: 'OPTIONS',
          headers: {
            Origin: parsed.data.origin,
            'Access-Control-Request-Method': parsed.data.method,
          },
          signal: AbortSignal.timeout(5000),
        });
        const allowOrigin = res.headers.get('access-control-allow-origin');
        const allowCredentials = res.headers.get('access-control-allow-credentials');
        const allowMethods = res.headers.get('access-control-allow-methods');
        const ok = allowOrigin === parsed.data.origin || allowOrigin === '*';
        return {
          reachable: true,
          corsAllowed: ok,
          statusCode: res.status,
          allowOrigin,
          allowCredentials,
          allowMethods,
        };
      } catch (err) {
        return reply.code(502).send({
          reachable: false,
          error: err instanceof Error ? err.message : 'CORS preflight request failed',
        });
      }
    },
  );

  // Per-service GitHub webhook toggle
  app.post(
    '/api/services/:serviceId/webhook/toggle',
    { preHandler: [guards.requireAuth, guards.requirePermission('project:update')] },
    async (req, reply) => {
      const { serviceId } = req.params as { serviceId: string };
      const ctx = await loadServiceWithAccess(req.authUser!, serviceId);
      if (!ctx.allowed) return reply.code(403).send({ error: 'Forbidden or service not found' });

      const body = (req.body as { enabled?: boolean }) || {};
      const enabled = Boolean(body.enabled);
      const rawSecret = enabled ? generateRandomHex(32) : null;
      const webhookSecretEnc = rawSecret ? encryptSecret(rawSecret, config.masterKeyHex) : null;

      await db
        .update(projectServices)
        .set({ autoDeployEnabled: enabled, webhookSecretEnc, updatedAt: new Date() })
        .where(eq(projectServices.id, serviceId));

      return {
        autoDeployEnabled: enabled,
        webhookUrl: `${config.apiPublicUrl}/api/webhooks/github/service/${serviceId}`,
        webhookSecret: rawSecret,
      };
    },
  );
}
