import type { FastifyInstance } from 'fastify';
import {
  type DockPilotDb,
  domains,
  projects,
  projectServices,
  departmentMembers,
  projectMembers,
  and,
  desc,
  eq,
  inArray,
  isNull,
} from '@dockpilot/db';
import { createDomainSchema } from '@dockpilot/shared';
import { verifyDomainDns, writeTraefikDynamicConfig } from '@dockpilot/infra';
import type { AuthGuards } from '../middleware/authz.js';
import type { AppConfig } from '../config.js';
import type { InfraAdapter } from '../services/deployment-runner.js';

export function registerDomainRoutes(
  app: FastifyInstance,
  db: DockPilotDb,
  guards: AuthGuards,
  config: AppConfig,
  infra: InfraAdapter,
) {
  async function syncTraefikForTarget(project: typeof projects.$inferSelect, serviceId?: string | null) {
    if (serviceId) {
      const [svc] = await db
        .select()
        .from(projectServices)
        .where(eq(projectServices.id, serviceId))
        .limit(1);
      if (!svc?.activeContainerId) return;
      const info = await infra.engine.inspectContainer(svc.activeContainerId, config.traefikProxyNetwork);
      if (!info?.ipAddress) return;
      const svcDomains = await db.select().from(domains).where(eq(domains.serviceId, serviceId));
      await writeTraefikDynamicConfig({
        dynamicDir: config.traefikDynamicDir,
        slug: project.slug,
        serviceSlug: svc.slug,
        backendUrl: `http://${info.ipAddress}:${svc.internalPort}`,
        certResolver: config.traefikCertResolver,
        domains: svcDomains.map((d) => ({ hostname: d.hostname, dnsVerified: d.dnsVerified })),
      });
      return;
    }

    if (!project.activeContainerId) return;
    const info = await infra.engine.inspectContainer(project.activeContainerId, config.traefikProxyNetwork);
    if (!info?.ipAddress) return;
    const projectDomains = await db
      .select()
      .from(domains)
      .where(and(eq(domains.projectId, project.id), isNull(domains.serviceId)));
    await writeTraefikDynamicConfig({
      dynamicDir: config.traefikDynamicDir,
      slug: project.slug,
      backendUrl: `http://${info.ipAddress}:${project.internalPort}`,
      certResolver: config.traefikCertResolver,
      domains: projectDomains.map((d) => ({ hostname: d.hostname, dnsVerified: d.dnsVerified })),
    });
  }

  app.get(
    '/api/domains',
    { preHandler: [guards.requireAuth, guards.requirePermission('project:read')] },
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

      if (projectIds.length === 0) return { domains: [], serverPublicIp: config.serverPublicIp ?? null };

      const rows = await db
        .select()
        .from(domains)
        .where(inArray(domains.projectId, projectIds))
        .orderBy(desc(domains.createdAt));

      return {
        domains: rows,
        serverPublicIp: config.serverPublicIp ?? null,
      };
    },
  );

  app.post(
    '/api/domains',
    { preHandler: [guards.requireAuth, guards.requirePermission('domain:manage')] },
    async (req, reply) => {
      const parsed = createDomainSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid domain configuration', details: parsed.error.flatten() });
      }

      const access = await guards.canAccessProject(req.authUser!, parsed.data.projectId);
      if (!access.allowed || !access.project) {
        return reply.code(403).send({ error: 'Forbidden or project not found' });
      }

      if (parsed.data.serviceId) {
        const [svc] = await db
          .select({ id: projectServices.id })
          .from(projectServices)
          .where(
            and(
              eq(projectServices.id, parsed.data.serviceId),
              eq(projectServices.projectId, parsed.data.projectId),
            ),
          )
          .limit(1);
        if (!svc) {
          return reply.code(400).send({ error: 'Target service does not belong to this project' });
        }
      }

      const [existing] = await db
        .select({ id: domains.id })
        .from(domains)
        .where(eq(domains.hostname, parsed.data.hostname))
        .limit(1);
      if (existing) {
        return reply.code(409).send({ error: `Domain ${parsed.data.hostname} is already configured` });
      }

      const [created] = await db
        .insert(domains)
        .values({
          projectId: parsed.data.projectId,
          serviceId: parsed.data.serviceId ?? null,
          hostname: parsed.data.hostname,
          kind: 'custom',
          isPrimary: parsed.data.isPrimary,
          dnsVerified: false,
          sslStatus: 'pending_dns',
          dnsDetail: 'Configure an A record pointing to your DockPilot server IP (or CNAME), then click Verify DNS.',
        })
        .returning();

      await syncTraefikForTarget(access.project, created.serviceId);

      await guards.writeAuditLog({
        companyId: access.project.companyId,
        actorUserId: req.authUser!.id,
        action: 'domain.added',
        resourceType: 'domain',
        resourceId: created.id,
        ipAddress: req.ip,
        metadata: { hostname: created.hostname, projectId: created.projectId, serviceId: created.serviceId },
      });

      return reply.code(201).send({ domain: created });
    },
  );

  app.post(
    '/api/domains/:id/verify-dns',
    { preHandler: [guards.requireAuth, guards.requirePermission('domain:manage')] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const [domain] = await db.select().from(domains).where(eq(domains.id, id)).limit(1);
      if (!domain) return reply.code(404).send({ error: 'Domain not found' });

      const access = await guards.canAccessProject(req.authUser!, domain.projectId);
      if (!access.allowed || !access.project) return reply.code(403).send({ error: 'Forbidden' });

      const result = await verifyDomainDns(domain.hostname, config.serverPublicIp);
      const sslStatus = result.verified ? 'active' : 'pending_dns';

      const [updated] = await db
        .update(domains)
        .set({
          dnsVerified: result.verified,
          dnsCheckedAt: new Date(),
          dnsDetail: result.detail,
          sslStatus,
          sslError: result.verified ? null : result.detail,
          updatedAt: new Date(),
        })
        .where(eq(domains.id, id))
        .returning();

      await syncTraefikForTarget(access.project, updated.serviceId);

      return { domain: updated, verification: result };
    },
  );

  app.delete(
    '/api/domains/:id',
    { preHandler: [guards.requireAuth, guards.requirePermission('domain:manage')] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const [domain] = await db.select().from(domains).where(eq(domains.id, id)).limit(1);
      if (!domain) return reply.code(404).send({ error: 'Domain not found' });

      const access = await guards.canAccessProject(req.authUser!, domain.projectId);
      if (!access.allowed || !access.project) return reply.code(403).send({ error: 'Forbidden' });

      await db.delete(domains).where(eq(domains.id, id));
      await syncTraefikForTarget(access.project, domain.serviceId);

      await guards.writeAuditLog({
        companyId: access.project.companyId,
        actorUserId: req.authUser!.id,
        action: 'domain.deleted',
        resourceType: 'domain',
        resourceId: id,
        ipAddress: req.ip,
        metadata: { hostname: domain.hostname },
      });

      return { deleted: true };
    },
  );
}
