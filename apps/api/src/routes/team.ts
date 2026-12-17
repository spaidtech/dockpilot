import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { hashPassword } from 'better-auth/crypto';
import { z } from 'zod';
import {
  type DockPilotDb,
  accounts,
  auditLogs,
  departmentMembers,
  departments,
  invitations,
  sessions,
  users,
  and,
  desc,
  eq,
} from '@dockpilot/db';
import {
  ROLES,
  acceptInvitationSchema,
  canAssignRole,
  createDepartmentSchema,
  createInvitationSchema,
  type Role,
} from '@dockpilot/shared';
import { generateRandomHex, hashToken } from '@dockpilot/crypto';
import type { AuthGuards } from '../middleware/authz.js';
import type { AppConfig } from '../config.js';
import type { DockPilotAuth } from '../auth.js';

export function registerTeamRoutes(
  app: FastifyInstance,
  db: DockPilotDb,
  auth: DockPilotAuth,
  guards: AuthGuards,
  config: AppConfig,
) {
  // List departments
  app.get(
    '/api/team/departments',
    { preHandler: [guards.requireAuth, guards.requirePermission('department:read')] },
    async (req) => {
      const user = req.authUser!;
      if (!user.companyId) return { departments: [] };

      const allDepts = await db
        .select()
        .from(departments)
        .where(eq(departments.companyId, user.companyId));

      if (user.role === 'instance_owner' || user.role === 'company_admin') {
        return { departments: allDepts };
      }

      const myMemberships = await db
        .select({ departmentId: departmentMembers.departmentId })
        .from(departmentMembers)
        .where(eq(departmentMembers.userId, user.id));
      const allowedSet = new Set(myMemberships.map((m) => m.departmentId));
      return { departments: allDepts.filter((d) => allowedSet.has(d.id)) };
    },
  );

  // Create department
  app.post(
    '/api/team/departments',
    { preHandler: [guards.requireAuth, guards.requirePermission('company:manage')] },
    async (req, reply) => {
      const parsed = createDepartmentSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid department payload', details: parsed.error.flatten() });
      }
      const user = req.authUser!;
      if (!user.companyId) return reply.code(400).send({ error: 'Company context missing' });

      const [existing] = await db
        .select()
        .from(departments)
        .where(and(eq(departments.companyId, user.companyId), eq(departments.name, parsed.data.name)))
        .limit(1);

      if (existing) {
        return reply.code(409).send({ error: `Department '${parsed.data.name}' already exists` });
      }

      const [dept] = await db
        .insert(departments)
        .values({
          companyId: user.companyId,
          name: parsed.data.name,
          description: parsed.data.description ?? null,
        })
        .returning();

      await guards.writeAuditLog({
        companyId: user.companyId,
        actorUserId: user.id,
        action: 'department.created',
        resourceType: 'department',
        resourceId: dept.id,
        ipAddress: req.ip,
        metadata: { name: dept.name },
      });

      return reply.code(201).send({ department: dept });
    },
  );

  // Assign user to department
  app.post(
    '/api/team/departments/:id/members',
    { preHandler: [guards.requireAuth, guards.requirePermission('department:manage')] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const schema = z.object({
        userId: z.string().min(1),
        role: z.enum(['department_manager', 'project_manager', 'viewer']).default('project_manager'),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'Invalid member assignment' });

      const allowed = await guards.canAccessDepartment(req.authUser!, id);
      if (!allowed) return reply.code(403).send({ error: 'Forbidden' });

      const [dept] = await db.select().from(departments).where(eq(departments.id, id)).limit(1);
      if (!dept || (req.authUser!.companyId && dept.companyId !== req.authUser!.companyId)) {
        return reply.code(404).send({ error: 'Department not found in company' });
      }
      const [targetUser] = await db.select().from(users).where(eq(users.id, parsed.data.userId)).limit(1);
      if (!targetUser || (req.authUser!.companyId && targetUser.companyId !== req.authUser!.companyId)) {
        return reply.code(404).send({ error: 'User not found in company' });
      }

      const [member] = await db
        .insert(departmentMembers)
        .values({
          departmentId: id,
          userId: parsed.data.userId,
          role: parsed.data.role,
        })
        .onConflictDoUpdate({
          target: [departmentMembers.departmentId, departmentMembers.userId],
          set: { role: parsed.data.role },
        })
        .returning();

      return { member };
    },
  );

  // List company members
  app.get(
    '/api/team/members',
    { preHandler: [guards.requireAuth, guards.requirePermission('department:read')] },
    async (req) => {
      const user = req.authUser!;
      if (!user.companyId) return { members: [] };
      const members = await db
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          role: users.role,
          isActive: users.isActive,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(eq(users.companyId, user.companyId));
      return { members };
    },
  );

  // Update member role
  app.patch(
    '/api/team/members/:userId/role',
    { preHandler: [guards.requireAuth, guards.requirePermission('team:manage_roles')] },
    async (req, reply) => {
      const { userId } = req.params as { userId: string };
      const schema = z.object({ role: z.enum(ROLES) });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'Invalid role' });

      if (!canAssignRole(req.authUser!.role, parsed.data.role as Role)) {
        return reply.code(403).send({ error: 'You cannot assign this role' });
      }
      if (userId === req.authUser!.id) {
        return reply.code(400).send({ error: 'Cannot change your own role' });
      }

      const [target] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
      if (!target || target.companyId !== req.authUser!.companyId) {
        return reply.code(404).send({ error: 'User not found in company' });
      }
      if (target.role === 'instance_owner') {
        return reply.code(403).send({ error: 'Cannot modify the Instance Owner role' });
      }

      const [updated] = await db
        .update(users)
        .set({ role: parsed.data.role, updatedAt: new Date() })
        .where(eq(users.id, userId))
        .returning({
          id: users.id,
          name: users.name,
          email: users.email,
          role: users.role,
        });

      await guards.writeAuditLog({
        companyId: req.authUser!.companyId,
        actorUserId: req.authUser!.id,
        action: 'team.role_updated',
        resourceType: 'user',
        resourceId: userId,
        ipAddress: req.ip,
        metadata: { newRole: parsed.data.role },
      });

      return { member: updated };
    },
  );

  // Revoke all sessions for a member
  app.post(
    '/api/team/members/:userId/revoke-sessions',
    { preHandler: [guards.requireAuth, guards.requirePermission('team:manage_roles')] },
    async (req, reply) => {
      const { userId } = req.params as { userId: string };
      const [target] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
      if (!target || target.companyId !== req.authUser!.companyId) {
        return reply.code(404).send({ error: 'User not found' });
      }

      await db.delete(sessions).where(eq(sessions.userId, userId));
      await guards.writeAuditLog({
        companyId: req.authUser!.companyId,
        actorUserId: req.authUser!.id,
        action: 'team.sessions_revoked',
        resourceType: 'user',
        resourceId: userId,
        ipAddress: req.ip,
      });

      return { revoked: true };
    },
  );

  // List invitations
  app.get(
    '/api/team/invitations',
    { preHandler: [guards.requireAuth, guards.requirePermission('team:invite')] },
    async (req) => {
      if (!req.authUser!.companyId) return { invitations: [] };
      const rows = await db
        .select({
          id: invitations.id,
          email: invitations.email,
          role: invitations.role,
          departmentId: invitations.departmentId,
          expiresAt: invitations.expiresAt,
          acceptedAt: invitations.acceptedAt,
          revokedAt: invitations.revokedAt,
          createdAt: invitations.createdAt,
        })
        .from(invitations)
        .where(eq(invitations.companyId, req.authUser!.companyId))
        .orderBy(desc(invitations.createdAt));

      return { invitations: rows };
    },
  );

  // Create invitation
  app.post(
    '/api/team/invitations',
    { preHandler: [guards.requireAuth, guards.requirePermission('team:invite')] },
    async (req, reply) => {
      const parsed = createInvitationSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid invitation payload', details: parsed.error.flatten() });
      }

      const actor = req.authUser!;
      if (!actor.companyId) return reply.code(400).send({ error: 'Company context missing' });
      if (!canAssignRole(actor.role, parsed.data.role as Role)) {
        return reply.code(403).send({ error: 'You cannot invite a user with this role' });
      }

      if (parsed.data.departmentId) {
        const deptAllowed = await guards.canAccessDepartment(actor, parsed.data.departmentId);
        if (!deptAllowed) {
          return reply.code(403).send({ error: 'Cannot invite user to an unauthorized department' });
        }
      }

      const rawToken = generateRandomHex(32);
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(Date.now() + parsed.data.expiresInHours * 3600 * 1000);

      const [inv] = await db
        .insert(invitations)
        .values({
          companyId: actor.companyId,
          departmentId: parsed.data.departmentId ?? null,
          email: parsed.data.email.toLowerCase(),
          role: parsed.data.role,
          tokenHash,
          invitedByUserId: actor.id,
          expiresAt,
        })
        .returning();

      await guards.writeAuditLog({
        companyId: actor.companyId,
        actorUserId: actor.id,
        action: 'team.invitation_created',
        resourceType: 'invitation',
        resourceId: inv.id,
        ipAddress: req.ip,
        metadata: { email: inv.email, role: inv.role },
      });

      return reply.code(201).send({
        invitation: {
          id: inv.id,
          email: inv.email,
          role: inv.role,
          expiresAt: inv.expiresAt,
        },
        inviteToken: rawToken,
        inviteUrl: `${config.webPublicUrl}/invite/${rawToken}`,
      });
    },
  );

  // Revoke invitation
  app.delete(
    '/api/team/invitations/:id',
    { preHandler: [guards.requireAuth, guards.requirePermission('team:invite')] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const [inv] = await db.select().from(invitations).where(eq(invitations.id, id)).limit(1);
      if (!inv || inv.companyId !== req.authUser!.companyId) {
        return reply.code(404).send({ error: 'Invitation not found' });
      }
      await db.update(invitations).set({ revokedAt: new Date() }).where(eq(invitations.id, id));
      return { revoked: true };
    },
  );

  // Accept invitation (public endpoint gated by cryptographically random token)
  app.post(
    '/api/invitations/accept',
    {
      config: {
        rateLimit: { max: 10, timeWindow: '1 minute' },
      },
    },
    async (req, reply) => {
      const parsed = acceptInvitationSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'Invalid invitation acceptance payload', details: parsed.error.flatten() });
      }

      const tokenHash = hashToken(parsed.data.token);
      const [inv] = await db.select().from(invitations).where(eq(invitations.tokenHash, tokenHash)).limit(1);

      if (!inv || inv.revokedAt || inv.acceptedAt || inv.expiresAt.getTime() < Date.now()) {
        return reply.code(400).send({ error: 'Invitation token is invalid or expired' });
      }

      const [existingUser] = await db.select({ id: users.id }).from(users).where(eq(users.email, inv.email)).limit(1);
      if (existingUser) {
        return reply.code(409).send({ error: 'An account with this email already exists' });
      }

      const passwordHash = await hashPassword(parsed.data.password);
      const userId = randomUUID();

      await db.transaction(async (tx) => {
        await tx.insert(users).values({
          id: userId,
          name: parsed.data.name,
          email: inv.email,
          emailVerified: true,
          role: inv.role,
          companyId: inv.companyId,
          isActive: true,
        });

        await tx.insert(accounts).values({
          id: randomUUID(),
          accountId: userId,
          providerId: 'credential',
          userId,
          password: passwordHash,
        });

        if (inv.departmentId) {
          await tx.insert(departmentMembers).values({
            departmentId: inv.departmentId,
            userId,
            role: inv.role === 'department_manager' ? 'department_manager' : 'project_manager',
          });
        }

        await tx
          .update(invitations)
          .set({ acceptedAt: new Date() })
          .where(eq(invitations.id, inv.id));

        await tx.insert(auditLogs).values({
          companyId: inv.companyId,
          actorUserId: userId,
          action: 'team.invitation_accepted',
          resourceType: 'invitation',
          resourceId: inv.id,
          ipAddress: req.ip,
          metadata: { email: inv.email, role: inv.role },
        });
      });

      const signInRes = await auth.api.signInEmail({
        body: { email: inv.email, password: parsed.data.password },
        asResponse: true,
      });
      const setCookie = signInRes.headers.get('set-cookie');
      if (setCookie) {
        reply.header('set-cookie', setCookie);
      }

      return reply.code(201).send({
        user: {
          id: userId,
          email: inv.email,
          name: parsed.data.name,
          role: inv.role,
        },
      });
    },
  );

  // Audit logs
  app.get(
    '/api/team/audit-logs',
    { preHandler: [guards.requireAuth, guards.requirePermission('audit:read')] },
    async (req) => {
      if (!req.authUser!.companyId) return { logs: [] };
      const logs = await db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.companyId, req.authUser!.companyId))
        .orderBy(desc(auditLogs.createdAt))
        .limit(100);
      return { logs };
    },
  );
}
