import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  hasPermission,
  type Permission,
  type Role,
  ROLES,
} from '@dockpilot/shared';
import {
  type DockPilotDb,
  auditLogs,
  departmentMembers,
  projectMembers,
  projects,
} from '@dockpilot/db';
import { and, eq } from '@dockpilot/db';
import type { DockPilotAuth } from '../auth.js';
import type { AppConfig } from '../config.js';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  companyId: string | null;
  isActive: boolean;
}

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthUser;
    authSessionId?: string;
  }
}

function toHeaders(req: FastifyRequest): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === 'string') {
      headers.set(key, value);
    } else if (Array.isArray(value)) {
      headers.set(key, value.join(', '));
    }
  }
  return headers;
}

export async function authenticateRequest(
  req: FastifyRequest,
  auth: DockPilotAuth,
): Promise<{ user: AuthUser; sessionId: string } | null> {
  const sessionResult = await auth.api.getSession({
    headers: toHeaders(req),
  });

  if (!sessionResult?.user || !sessionResult.session) {
    return null;
  }

  const rawUser = sessionResult.user as unknown as {
    id: string;
    email: string;
    name: string;
    role?: string;
    companyId?: string | null;
    isActive?: boolean;
  };

  if (rawUser.isActive === false) {
    return null;
  }

  const role: Role = ROLES.includes(rawUser.role as Role) ? (rawUser.role as Role) : 'viewer';
  const authUser: AuthUser = {
    id: rawUser.id,
    email: rawUser.email,
    name: rawUser.name,
    role,
    companyId: rawUser.companyId ?? null,
    isActive: rawUser.isActive ?? true,
  };

  return {
    user: authUser,
    sessionId: sessionResult.session.id,
  };
}

export function createAuthGuards(db: DockPilotDb, auth: DockPilotAuth, config: AppConfig) {
  const requireAuth = async (req: FastifyRequest, reply: FastifyReply) => {
    // CSRF origin verification on browser mutations
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      const origin = req.headers.origin;
      if (origin) {
        const allowed = new Set([
          config.webPublicUrl,
          config.apiPublicUrl,
          'tauri://localhost',
          'http://tauri.localhost',
          'https://tauri.localhost',
        ]);
        const isLoopback = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin);
        if (!allowed.has(origin) && !isLoopback) {
          return reply.code(403).send({ error: 'Cross-origin request blocked by CSRF policy' });
        }
      }
    }

    const result = await authenticateRequest(req, auth);
    if (!result) {
      return reply.code(401).send({ error: 'Authentication required' });
    }
    req.authUser = result.user;
    req.authSessionId = result.sessionId;
  };

  const requirePermission = (permission: Permission) => {
    return async (req: FastifyRequest, reply: FastifyReply) => {
      if (!req.authUser) {
        return reply.code(401).send({ error: 'Authentication required' });
      }
      if (!hasPermission(req.authUser.role, permission)) {
        return reply.code(403).send({ error: `Missing required permission: ${permission}` });
      }
    };
  };

  const canAccessProject = async (user: AuthUser, projectId: string): Promise<{ allowed: boolean; project?: typeof projects.$inferSelect }> => {
    const [project] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
    if (!project) return { allowed: false };
    if (user.companyId && project.companyId !== user.companyId) {
      return { allowed: false };
    }

    if (user.role === 'instance_owner' || user.role === 'company_admin') {
      return { allowed: true, project };
    }

    const [deptMember] = await db
      .select()
      .from(departmentMembers)
      .where(
        and(
          eq(departmentMembers.departmentId, project.departmentId),
          eq(departmentMembers.userId, user.id),
        ),
      )
      .limit(1);

    if (deptMember) {
      return { allowed: true, project };
    }

    const [projMember] = await db
      .select()
      .from(projectMembers)
      .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, user.id)))
      .limit(1);

    return { allowed: Boolean(projMember), project };
  };

  const canAccessDepartment = async (user: AuthUser, departmentId: string): Promise<boolean> => {
    if (user.role === 'instance_owner' || user.role === 'company_admin') {
      return true;
    }
    const [member] = await db
      .select()
      .from(departmentMembers)
      .where(and(eq(departmentMembers.departmentId, departmentId), eq(departmentMembers.userId, user.id)))
      .limit(1);
    return Boolean(member);
  };

  const writeAuditLog = async (opts: {
    companyId?: string | null;
    actorUserId?: string | null;
    action: string;
    resourceType: string;
    resourceId?: string | null;
    ipAddress?: string | null;
    metadata?: Record<string, unknown>;
  }) => {
    await db.insert(auditLogs).values({
      companyId: opts.companyId ?? null,
      actorUserId: opts.actorUserId ?? null,
      action: opts.action,
      resourceType: opts.resourceType,
      resourceId: opts.resourceId ?? null,
      ipAddress: opts.ipAddress ?? null,
      metadata: opts.metadata ?? null,
    });
  };

  return {
    requireAuth,
    requirePermission,
    canAccessProject,
    canAccessDepartment,
    writeAuditLog,
  };
}

export type AuthGuards = ReturnType<typeof createAuthGuards>;
