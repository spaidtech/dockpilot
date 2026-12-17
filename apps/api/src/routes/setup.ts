import type { FastifyInstance } from 'fastify';
import { hashPassword } from 'better-auth/crypto';
import { randomUUID } from 'node:crypto';
import {
  type DockPilotDb,
  companies,
  departments,
  departmentMembers,
  users,
  accounts,
  auditLogs,
  count,
} from '@dockpilot/db';
import { setupInitializeSchema } from '@dockpilot/shared';
import type { InfraAdapter } from '../services/deployment-runner.js';
import type { DockPilotAuth } from '../auth.js';

import type { AppConfig } from '../config.js';

export function registerSetupRoutes(
  app: FastifyInstance,
  db: DockPilotDb,
  auth: DockPilotAuth,
  infra: InfraAdapter,
  config: AppConfig,
) {
  app.get('/api/setup/status', async () => {
    const [{ value: userCount }] = await db.select({ value: count() }).from(users);
    const [company] = await db.select().from(companies).limit(1);
    const dockerReachable = await infra.engine.ping();

    return {
      initialized: Number(userCount) > 0,
      companyName: company?.name ?? null,
      baseDomain: company?.baseDomain ?? null,
      serverStatus: {
        databaseConnected: true,
        dockerReachable,
      },
    };
  });

  app.post(
    '/api/setup/initialize',
    {
      config: {
        rateLimit: { max: 10, timeWindow: '1 minute' },
      },
    },
    async (req, reply) => {
      const parsed = setupInitializeSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid setup payload', details: parsed.error.flatten() });
      }

      const { name, email, password, companyName, defaultDepartmentName } = parsed.data;
      const normalizedEmail = email.toLowerCase();
      const passwordHash = await hashPassword(password);

      try {
        const result = await db.transaction(async (tx) => {
          const [{ value: existingUsers }] = await tx.select({ value: count() }).from(users);
          if (Number(existingUsers) > 0) {
            return { conflict: true as const };
          }

          const [company] = await tx
            .insert(companies)
            .values({
              name: companyName,
              baseDomain: config.baseDomain,
            })
            .returning();

          const [department] = await tx
            .insert(departments)
            .values({
              companyId: company.id,
              name: defaultDepartmentName,
              description: 'Default department created during instance initialization',
            })
            .returning();

          const userId = randomUUID();
          const [owner] = await tx
            .insert(users)
            .values({
              id: userId,
              name,
              email: normalizedEmail,
              emailVerified: true,
              role: 'instance_owner',
              companyId: company.id,
              isActive: true,
            })
            .returning();

          await tx.insert(accounts).values({
            id: randomUUID(),
            accountId: userId,
            providerId: 'credential',
            userId,
            password: passwordHash,
          });

          await tx.insert(departmentMembers).values({
            departmentId: department.id,
            userId,
            role: 'department_manager',
          });

          await tx.insert(auditLogs).values({
            companyId: company.id,
            actorUserId: userId,
            action: 'instance.initialized',
            resourceType: 'company',
            resourceId: company.id,
            ipAddress: req.ip,
            metadata: { companyName, departmentName: defaultDepartmentName },
          });

          return { conflict: false as const, company, department, owner };
        });

        if (result.conflict) {
          return reply.code(409).send({ error: 'DockPilot instance is already initialized' });
        }

        // Issue a Better Auth session cookie automatically so the owner lands signed in
        const signInRes = await auth.api.signInEmail({
          body: { email: normalizedEmail, password },
          asResponse: true,
        });
        const setCookie = signInRes.headers.get('set-cookie');
        if (setCookie) {
          reply.header('set-cookie', setCookie);
        }

        return reply.code(201).send({
          initialized: true,
          company: { id: result.company.id, name: result.company.name, baseDomain: result.company.baseDomain },
          department: { id: result.department.id, name: result.department.name },
          user: {
            id: result.owner.id,
            name: result.owner.name,
            email: result.owner.email,
            role: result.owner.role,
          },
        });
      } catch (err) {
        req.log.error(err, 'Instance initialization failed');
        return reply.code(500).send({ error: 'Failed to initialize instance' });
      }
    },
  );
}
