import { z } from 'zod';
import { ROLES } from './roles.js';

export const SLUG_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;
export const DOMAIN_REGEX = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
export const ENV_KEY_REGEX = /^[A-Z_][A-Z0-9_]{0,127}$/;

export function isSafeRelativePath(input: string): boolean {
  if (!input || input === '.') return true;
  if (input.startsWith('/') || input.startsWith('\\')) return false;
  if (/^[a-zA-Z]:/.test(input)) return false;
  if (input.includes('\0')) return false;
  const parts = input.split(/[\\/]+/);
  return parts.every((part) => part !== '..' && part !== '');
}

export function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4Match) {
    const [, a, b] = ipv4Match.map(Number);
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 0) return true;
  }
  return false;
}

export function validateGitRepoUrl(urlStr: string, allowLocalInTest = false): { valid: boolean; reason?: string } {
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return { valid: false, reason: 'Invalid repository URL' };
  }
  if (parsed.protocol !== 'https:') {
    return { valid: false, reason: 'Only HTTPS repository URLs are allowed' };
  }
  if (!allowLocalInTest && isPrivateOrLoopbackHost(parsed.hostname)) {
    return { valid: false, reason: 'Private or loopback repository hosts are forbidden' };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'Repository URL must not embed credentials' };
  }
  return { valid: true };
}

export interface ValidationResult {
  valid: boolean;
  violations: string[];
}

export function validateCustomDockerfile(content: string): ValidationResult {
  const violations: string[] = [];
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;

    if (/--privileged/i.test(line)) {
      violations.push(`Line ${i + 1}: --privileged flag is forbidden`);
    }
    if (/\/var\/run\/docker\.sock/i.test(line)) {
      violations.push(`Line ${i + 1}: Docker socket reference is forbidden`);
    }
    if (/^USER\s+0\b/i.test(line)) {
      violations.push(`Line ${i + 1}: Explicit UID 0 override is discouraged; use a non-root user when possible`);
    }
    if (/^VOLUME\s+.*\s*\/\s*$/i.test(line)) {
      violations.push(`Line ${i + 1}: Mounting root filesystem is forbidden`);
    }
  }

  return { valid: violations.length === 0, violations };
}

export function validateCustomCompose(content: string): ValidationResult {
  const violations: string[] = [];
  if (/privileged\s*:\s*true/i.test(content)) {
    violations.push('privileged: true is forbidden in custom Compose files');
  }
  if (/network_mode\s*:\s*["']?host["']?/i.test(content)) {
    violations.push('network_mode: host is forbidden');
  }
  if (/pid\s*:\s*["']?host["']?/i.test(content)) {
    violations.push('pid: host is forbidden');
  }
  if (/\/var\/run\/docker\.sock/i.test(content)) {
    violations.push('Mounting /var/run/docker.sock is forbidden');
  }
  if (/cap_add\s*:[\s\S]{0,120}(ALL|SYS_ADMIN|NET_ADMIN|SYS_PTRACE)/i.test(content)) {
    violations.push('Dangerous Linux capabilities (ALL, SYS_ADMIN, NET_ADMIN, SYS_PTRACE) are forbidden');
  }
  if (/volumes\s*:[\s\S]{0,400}\s+-\s*["']?(\/|\/etc|\/root|\/var|\/proc|\/sys)[:\s"']/i.test(content)) {
    violations.push('Sensitive host path bind mounts are forbidden');
  }
  return { valid: violations.length === 0, violations };
}

export const setupInitializeSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(254),
  password: z
    .string()
    .min(12, 'Password must be at least 12 characters')
    .max(128)
    .regex(/[A-Z]/, 'Password must include an uppercase letter')
    .regex(/[a-z]/, 'Password must include a lowercase letter')
    .regex(/[0-9]/, 'Password must include a number'),
  companyName: z.string().trim().min(2).max(100),
  defaultDepartmentName: z.string().trim().min(2).max(80).default('Engineering'),
});

export const createDepartmentSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(300).optional(),
});

export const createInvitationSchema = z.object({
  email: z.string().trim().email().max(254),
  role: z.enum(ROLES).refine((r) => r !== 'instance_owner', {
    message: 'Cannot invite another instance owner',
  }),
  departmentId: z.string().uuid().optional(),
  expiresInHours: z.number().int().min(1).max(168).default(48),
});

export const acceptInvitationSchema = z.object({
  token: z.string().min(24).max(200),
  name: z.string().trim().min(2).max(80),
  password: z
    .string()
    .min(12)
    .max(128)
    .regex(/[A-Z]/)
    .regex(/[a-z]/)
    .regex(/[0-9]/),
});

export const hostingTypeSchema = z.enum(['static', 'fullstack', 'custom']);
export const repoModeSchema = z.enum(['single', 'split']);
export const databaseOptionSchema = z.enum(['none', 'postgresql']);
export const serviceTypeSchema = z.enum(['frontend', 'backend', 'admin', 'static', 'custom']);

export const createServiceSchema = z.object({
  name: z.string().trim().min(2).max(80),
  slug: z.string().trim().toLowerCase().regex(SLUG_REGEX, 'Service slug must be lowercase alphanumeric with hyphens'),
  serviceType: serviceTypeSchema,
  repositoryProvider: z.enum(['github', 'git']).default('github'),
  repositoryUrl: z.string().trim().url().max(500),
  branch: z.string().trim().min(1).max(120).default('main'),
  framework: z.string().trim().min(1).max(60),
  rootDirectory: z.string().trim().max(200).default('.').refine(isSafeRelativePath, 'Invalid root directory'),
  buildCommand: z.string().trim().max(300).optional().nullable(),
  startCommand: z.string().trim().max(300).optional().nullable(),
  outputDirectory: z
    .string()
    .trim()
    .max(200)
    .optional()
    .nullable()
    .refine((v) => !v || isSafeRelativePath(v), 'Invalid output directory'),
  internalPort: z.number().int().min(1).max(65535).default(3000),
  healthCheckPath: z.string().trim().min(1).max(200).default('/'),
  dockerfilePath: z
    .string()
    .trim()
    .max(200)
    .optional()
    .nullable()
    .refine((v) => !v || isSafeRelativePath(v), 'Invalid Dockerfile path'),
  autoDeployEnabled: z.boolean().default(false),
  domains: z
    .array(z.string().trim().toLowerCase().regex(DOMAIN_REGEX, 'Invalid domain name'))
    .max(20)
    .optional(),
  dependsOnServiceIds: z.array(z.string().uuid()).max(20).optional(),
});

export const setServiceDependenciesSchema = z.object({
  dependsOnServiceIds: z.array(z.string().uuid()).max(20),
});

export interface ServiceGraphNode {
  id: string;
  dependsOnIds: string[];
}

export function resolveServiceDeploymentOrder(nodes: ServiceGraphNode[]): string[] {
  const idSet = new Set(nodes.map((n) => n.id));
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const node of nodes) {
    inDegree.set(node.id, 0);
    dependents.set(node.id, []);
  }

  for (const node of nodes) {
    for (const depId of node.dependsOnIds) {
      if (depId === node.id) {
        throw new Error(`Service '${node.id}' cannot depend on itself`);
      }
      if (!idSet.has(depId)) continue;
      inDegree.set(node.id, (inDegree.get(node.id) ?? 0) + 1);
      dependents.get(depId)!.push(node.id);
    }
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }

  const order: string[] = [];
  while (queue.length > 0) {
    const current = queue.shift()!;
    order.push(current);
    for (const next of dependents.get(current) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) queue.push(next);
    }
  }

  if (order.length !== nodes.length) {
    throw new Error('Circular service dependency detected');
  }
  return order;
}

export const createProjectSchema = z.object({
  name: z.string().trim().min(2).max(80),
  slug: z.string().trim().toLowerCase().regex(SLUG_REGEX, 'Slug must be lowercase alphanumeric with hyphens'),
  departmentId: z.string().uuid(),
  hostingType: hostingTypeSchema,
  repoMode: repoModeSchema.default('single'),
  repositoryUrl: z.string().trim().url().max(500),
  branch: z.string().trim().min(1).max(120).default('main'),
  backendRepositoryUrl: z.string().trim().url().max(500).optional().nullable(),
  backendBranch: z.string().trim().min(1).max(120).optional().nullable(),
  framework: z.string().trim().min(1).max(60),
  backendFramework: z.string().trim().max(60).optional().nullable(),
  rootDirectory: z.string().trim().max(200).default('.').refine(isSafeRelativePath, 'Invalid root directory'),
  frontendDirectory: z.string().trim().max(200).optional().nullable().refine((v) => !v || isSafeRelativePath(v), 'Invalid frontend directory'),
  backendDirectory: z.string().trim().max(200).optional().nullable().refine((v) => !v || isSafeRelativePath(v), 'Invalid backend directory'),
  buildCommand: z.string().trim().max(300).optional().nullable(),
  startCommand: z.string().trim().max(300).optional().nullable(),
  outputDirectory: z.string().trim().max(200).optional().nullable().refine((v) => !v || isSafeRelativePath(v), 'Invalid output directory'),
  backendBuildCommand: z.string().trim().max(300).optional().nullable(),
  backendStartCommand: z.string().trim().max(300).optional().nullable(),
  internalPort: z.number().int().min(1).max(65535).default(3000),
  backendPort: z.number().int().min(1).max(65535).optional().nullable(),
  healthCheckPath: z.string().trim().min(1).max(200).default('/'),
  dockerfilePath: z.string().trim().max(200).optional().nullable().refine((v) => !v || isSafeRelativePath(v), 'Invalid Dockerfile path'),
  databaseOption: databaseOptionSchema.default('none'),
  autoDeployEnabled: z.boolean().default(false),
  domains: z
    .array(z.string().trim().toLowerCase().regex(DOMAIN_REGEX, 'Invalid domain name'))
    .max(20)
    .optional(),
  backendDomains: z
    .array(z.string().trim().toLowerCase().regex(DOMAIN_REGEX, 'Invalid backend domain name'))
    .max(20)
    .optional(),
  envVars: z
    .array(
      z.object({
        key: z.string().trim().regex(ENV_KEY_REGEX, 'Invalid env key'),
        value: z.string().max(10000),
        isSecret: z.boolean().default(true),
      }),
    )
    .max(200)
    .optional(),
});

export const upsertEnvVarSchema = z.object({
  key: z.string().trim().regex(ENV_KEY_REGEX, 'Env var name must match [A-Z_][A-Z0-9_]*'),
  value: z.string().max(10000),
  isSecret: z.boolean().default(true),
  environment: z.enum(['production', 'preview']).default('production'),
});

export const createDomainSchema = z.object({
  projectId: z.string().uuid(),
  serviceId: z.string().uuid().optional().nullable(),
  hostname: z
    .string()
    .trim()
    .toLowerCase()
    .regex(DOMAIN_REGEX, 'Must be a valid domain name (e.g. app.example.com)'),
  isPrimary: z.boolean().default(false),
});

export const restoreDatabaseSchema = z.object({
  backupId: z.string().uuid(),
  confirmationPhrase: z.string().trim().min(1),
});

export const deleteDatabaseSchema = z.object({
  confirmationPhrase: z.string().trim().min(1),
  deletePersistentVolume: z.boolean().default(false),
});
