import type { FastifyInstance } from 'fastify';
import {
  type DockPilotDb,
  deployments,
  departmentMembers,
  projectMembers,
  projects,
  desc,
  eq,
  inArray,
} from '@dockpilot/db';
import { hasPermission } from '@dockpilot/shared';
import { collectHostMetrics } from '@dockpilot/infra';
import type { AuthGuards } from '../middleware/authz.js';
import type { AppConfig } from '../config.js';

export function registerOverviewRoutes(
  app: FastifyInstance,
  db: DockPilotDb,
  guards: AuthGuards,
  config: AppConfig,
) {
  app.get(
    '/api/overview',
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
        const projIds = projRows.map((p) => p.projectId);

        const byDept = deptIds.length
          ? await db.select().from(projects).where(inArray(projects.departmentId, deptIds))
          : [];
        const byProj = projIds.length
          ? await db.select().from(projects).where(inArray(projects.id, projIds))
          : [];

        const map = new Map<string, typeof projects.$inferSelect>();
        for (const p of [...byDept, ...byProj]) map.set(p.id, p);
        visibleProjects = Array.from(map.values());
      }

      const projectIds = visibleProjects.map((p) => p.id);
      const recentDeployments = projectIds.length
        ? await db
            .select()
            .from(deployments)
            .where(inArray(deployments.projectId, projectIds))
            .orderBy(desc(deployments.startedAt))
            .limit(10)
        : [];

      const failedDeployments = projectIds.length
        ? (
            await db
              .select({ id: deployments.id, status: deployments.status })
              .from(deployments)
              .where(inArray(deployments.projectId, projectIds))
          ).filter((d) => d.status === 'failed').length
        : 0;

      const runningApps = visibleProjects.filter((p) => p.status === 'running').length;

      const canReadHostMetrics = hasPermission(user.role, 'monitoring:read_host');
      const hostMetrics = canReadHostMetrics ? await collectHostMetrics(config.dataDir) : null;

      return {
        summary: {
          totalProjects: visibleProjects.length,
          runningApplications: runningApps,
          failedDeployments,
        },
        hostMetrics,
        projectsHealth: visibleProjects.map((p) => ({
          id: p.id,
          name: p.name,
          slug: p.slug,
          status: p.status,
          hostingType: p.hostingType,
          framework: p.framework,
          updatedAt: p.updatedAt,
        })),
        recentDeployments: recentDeployments.map((d) => ({
          id: d.id,
          projectId: d.projectId,
          branch: d.branch,
          commitSha: d.commitSha,
          status: d.status,
          currentStep: d.currentStep,
          startedAt: d.startedAt,
          completedAt: d.completedAt,
        })),
      };
    },
  );
}
