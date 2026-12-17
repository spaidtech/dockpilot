import {
  pgTable,
  text,
  timestamp,
  boolean,
  integer,
  uuid,
  uniqueIndex,
  index,
  jsonb,
} from 'drizzle-orm/pg-core';
import type { CorsConfig } from '@dockpilot/shared';

// ============================================================================
// Organization & Identity
// ============================================================================

export const companies = pgTable('companies', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  baseDomain: text('base_domain').notNull().default('dockpilot.local'),
  initializedAt: timestamp('initialized_at', { withTimezone: true }).defaultNow().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  role: text('role').notNull().default('viewer'),
  companyId: uuid('company_id').references(() => companies.id, { onDelete: 'cascade' }),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    token: text('token').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
  },
  (t) => [index('sessions_user_id_idx').on(t.userId)],
);

export const accounts = pgTable(
  'accounts',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('accounts_user_id_idx').on(t.userId)],
);

export const verifications = pgTable('verifications', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow(),
});

// ============================================================================
// Departments & Invitations
// ============================================================================

export const departments = pgTable(
  'departments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('departments_company_name_uidx').on(t.companyId, t.name)],
);

export const departmentMembers = pgTable(
  'department_members',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    departmentId: uuid('department_id')
      .notNull()
      .references(() => departments.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull().default('project_manager'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('dept_members_uidx').on(t.departmentId, t.userId)],
);

export const invitations = pgTable(
  'invitations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    departmentId: uuid('department_id').references(() => departments.id, { onDelete: 'set null' }),
    email: text('email').notNull(),
    role: text('role').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    invitedByUserId: text('invited_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('invitations_email_idx').on(t.email)],
);

// ============================================================================
// GitHub Integration
// ============================================================================

export const githubConnections = pgTable(
  'github_connections',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    githubUserId: text('github_user_id').notNull(),
    githubLogin: text('github_login').notNull(),
    avatarUrl: text('avatar_url'),
    scope: text('scope').notNull(),
    accessTokenEnc: text('access_token_enc').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('github_conn_user_uidx').on(t.userId)],
);

// ============================================================================
// Projects, Env Vars, Databases, Domains, Deployments
// ============================================================================

export const projects = pgTable(
  'projects',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    departmentId: uuid('department_id')
      .notNull()
      .references(() => departments.id, { onDelete: 'restrict' }),
    createdByUserId: text('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique(),
    hostingType: text('hosting_type').notNull(), // static | fullstack | custom
    repoMode: text('repo_mode').notNull().default('single'), // single | split
    repositoryUrl: text('repository_url').notNull(),
    branch: text('branch').notNull().default('main'),
    backendRepositoryUrl: text('backend_repository_url'),
    backendBranch: text('backend_branch'),
    framework: text('framework').notNull(),
    backendFramework: text('backend_framework'),
    rootDirectory: text('root_directory').notNull().default('.'),
    frontendDirectory: text('frontend_directory'),
    backendDirectory: text('backend_directory'),
    buildCommand: text('build_command'),
    startCommand: text('start_command'),
    outputDirectory: text('output_directory'),
    backendBuildCommand: text('backend_build_command'),
    backendStartCommand: text('backend_start_command'),
    internalPort: integer('internal_port').notNull().default(3000),
    backendPort: integer('backend_port'),
    healthCheckPath: text('health_check_path').notNull().default('/'),
    dockerfilePath: text('dockerfile_path'),
    databaseOption: text('database_option').notNull().default('none'), // none | postgresql
    status: text('status').notNull().default('created'), // created | building | running | degraded | stopped | failed
    activeContainerId: text('active_container_id'),
    activeBackendContainerId: text('active_backend_container_id'),
    activeImageTag: text('active_image_tag'),
    networkName: text('network_name'),
    autoDeployEnabled: boolean('auto_deploy_enabled').notNull().default(false),
    webhookSecretEnc: text('webhook_secret_enc'),
    githubConnectionId: uuid('github_connection_id').references(() => githubConnections.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('projects_dept_idx').on(t.departmentId),
    index('projects_company_idx').on(t.companyId),
  ],
);

export const projectServices = pgTable(
  'project_services',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    serviceType: text('service_type').notNull(), // frontend | backend | admin | static | custom
    repositoryProvider: text('repository_provider').notNull().default('github'),
    repositoryUrl: text('repository_url').notNull(),
    branch: text('branch').notNull().default('main'),
    framework: text('framework').notNull(),
    rootDirectory: text('root_directory').notNull().default('.'),
    buildCommand: text('build_command'),
    startCommand: text('start_command'),
    outputDirectory: text('output_directory'),
    internalPort: integer('internal_port').notNull().default(3000),
    healthCheckPath: text('health_check_path').notNull().default('/'),
    dockerfilePath: text('dockerfile_path'),
    status: text('status').notNull().default('created'), // created | building | running | degraded | stopped | failed
    activeContainerId: text('active_container_id'),
    activeImageTag: text('active_image_tag'),
    autoDeployEnabled: boolean('auto_deploy_enabled').notNull().default(false),
    webhookSecretEnc: text('webhook_secret_enc'),
    githubConnectionId: uuid('github_connection_id').references(() => githubConnections.id, {
      onDelete: 'set null',
    }),
    corsConfig: jsonb('cors_config').$type<CorsConfig | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('project_services_proj_slug_uidx').on(t.projectId, t.slug),
    index('project_services_proj_idx').on(t.projectId),
  ],
);

export const serviceDependencies = pgTable(
  'service_dependencies',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    serviceId: uuid('service_id')
      .notNull()
      .references(() => projectServices.id, { onDelete: 'cascade' }),
    dependsOnServiceId: uuid('depends_on_service_id')
      .notNull()
      .references(() => projectServices.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('service_deps_uidx').on(t.serviceId, t.dependsOnServiceId),
    index('service_deps_proj_idx').on(t.projectId),
  ],
);

export const projectMembers = pgTable(
  'project_members',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull().default('project_manager'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('project_members_uidx').on(t.projectId, t.userId)],
);

export const projectEnvVars = pgTable(
  'project_env_vars',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    serviceId: uuid('service_id').references(() => projectServices.id, { onDelete: 'cascade' }),
    environment: text('environment').notNull().default('production'),
    key: text('key').notNull(),
    valueEnc: text('value_enc').notNull(),
    isSecret: boolean('is_secret').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('project_env_proj_idx').on(t.projectId)],
);

export const projectDatabases = pgTable(
  'project_databases',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    engine: text('engine').notNull().default('postgresql'),
    version: text('version').notNull().default('16-alpine'),
    containerName: text('container_name').notNull().unique(),
    containerId: text('container_id'),
    volumeName: text('volume_name').notNull(),
    networkName: text('network_name').notNull(),
    databaseName: text('database_name').notNull(),
    username: text('username').notNull(),
    passwordEnc: text('password_enc').notNull(),
    hostAlias: text('host_alias').notNull().default('database'),
    port: integer('port').notNull().default(5432),
    status: text('status').notNull().default('provisioning'), // provisioning | running | stopped | error
    storageBytes: integer('storage_bytes').notNull().default(0),
    retentionCount: integer('retention_count').notNull().default(7),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('project_db_proj_uidx').on(t.projectId)],
);

export const databaseBackups = pgTable(
  'database_backups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    databaseId: uuid('database_id')
      .notNull()
      .references(() => projectDatabases.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('pending'), // pending | completed | failed
    filePath: text('file_path').notNull(),
    sizeBytes: integer('size_bytes').notNull().default(0),
    checksumSha256: text('checksum_sha256'),
    errorMessage: text('error_message'),
    createdByUserId: text('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (t) => [index('db_backups_db_idx').on(t.databaseId)],
);

export const domains = pgTable(
  'domains',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    serviceId: uuid('service_id').references(() => projectServices.id, { onDelete: 'cascade' }),
    hostname: text('hostname').notNull().unique(),
    kind: text('kind').notNull().default('custom'), // subdomain | custom
    isPrimary: boolean('is_primary').notNull().default(false),
    dnsVerified: boolean('dns_verified').notNull().default(false),
    dnsCheckedAt: timestamp('dns_checked_at', { withTimezone: true }),
    dnsDetail: text('dns_detail'),
    sslStatus: text('ssl_status').notNull().default('pending_dns'), // pending_dns | provisioning | active | failed
    sslError: text('ssl_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('domains_project_idx').on(t.projectId)],
);

export const deployments = pgTable(
  'deployments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    serviceId: uuid('service_id').references(() => projectServices.id, { onDelete: 'cascade' }),
    triggeredByUserId: text('triggered_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    triggerSource: text('trigger_source').notNull().default('manual'), // manual | webhook | rollback
    rollbackFromDeploymentId: uuid('rollback_from_deployment_id'),
    commitSha: text('commit_sha'),
    branch: text('branch').notNull(),
    status: text('status').notNull().default('queued'), // queued | building | deploying | health_checking | succeeded | failed | rolled_back
    currentStep: text('current_step').notNull().default('Queued'),
    imageRef: text('image_ref'),
    backendImageRef: text('backend_image_ref'),
    containerId: text('container_id'),
    backendContainerId: text('backend_container_id'),
    buildLogs: text('build_logs').notNull().default(''),
    deployLogs: text('deploy_logs').notNull().default(''),
    errorMessage: text('error_message'),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (t) => [
    index('deployments_project_idx').on(t.projectId),
    index('deployments_status_idx').on(t.status),
  ],
);

// ============================================================================
// Audit Logs
// ============================================================================

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id').references(() => companies.id, { onDelete: 'cascade' }),
    actorUserId: text('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    resourceType: text('resource_type').notNull(),
    resourceId: text('resource_id'),
    ipAddress: text('ip_address'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('audit_logs_company_idx').on(t.companyId),
    index('audit_logs_created_idx').on(t.createdAt),
  ],
);
