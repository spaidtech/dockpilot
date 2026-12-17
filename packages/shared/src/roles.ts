export const ROLES = [
  'instance_owner',
  'company_admin',
  'department_manager',
  'project_manager',
  'viewer',
] as const;

export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'instance:manage',
  'company:manage',
  'department:manage',
  'department:read',
  'project:create',
  'project:read',
  'project:update',
  'project:delete',
  'project:deploy',
  'project:rollback',
  'env:read_keys',
  'env:reveal_secrets',
  'env:write',
  'database:manage',
  'database:reveal_credentials',
  'database:backup',
  'database:restore',
  'database:delete',
  'domain:manage',
  'team:invite',
  'team:manage_roles',
  'audit:read',
  'monitoring:read_host',
  'logs:read',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  instance_owner: new Set<Permission>(PERMISSIONS),
  company_admin: new Set<Permission>([
    'company:manage',
    'department:manage',
    'department:read',
    'project:create',
    'project:read',
    'project:update',
    'project:delete',
    'project:deploy',
    'project:rollback',
    'env:read_keys',
    'env:reveal_secrets',
    'env:write',
    'database:manage',
    'database:reveal_credentials',
    'database:backup',
    'database:restore',
    'database:delete',
    'domain:manage',
    'team:invite',
    'team:manage_roles',
    'audit:read',
    'monitoring:read_host',
    'logs:read',
  ]),
  department_manager: new Set<Permission>([
    'department:manage',
    'department:read',
    'project:create',
    'project:read',
    'project:update',
    'project:delete',
    'project:deploy',
    'project:rollback',
    'env:read_keys',
    'env:reveal_secrets',
    'env:write',
    'database:manage',
    'database:reveal_credentials',
    'database:backup',
    'database:restore',
    'domain:manage',
    'team:invite',
    'logs:read',
  ]),
  project_manager: new Set<Permission>([
    'department:read',
    'project:read',
    'project:update',
    'project:deploy',
    'project:rollback',
    'env:read_keys',
    'env:reveal_secrets',
    'env:write',
    'database:manage',
    'database:backup',
    'domain:manage',
    'logs:read',
  ]),
  viewer: new Set<Permission>([
    'department:read',
    'project:read',
    'env:read_keys',
    'logs:read',
  ]),
};

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

export const ROLE_RANK: Record<Role, number> = {
  instance_owner: 5,
  company_admin: 4,
  department_manager: 3,
  project_manager: 2,
  viewer: 1,
};

export function canAssignRole(actorRole: Role, targetRole: Role): boolean {
  if (actorRole === 'instance_owner') {
    return targetRole !== 'instance_owner';
  }
  if (actorRole === 'company_admin') {
    return ROLE_RANK[targetRole] < ROLE_RANK.company_admin;
  }
  if (actorRole === 'department_manager') {
    return targetRole === 'project_manager' || targetRole === 'viewer';
  }
  return false;
}
