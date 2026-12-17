-- DockPilot initial PostgreSQL schema (Postgres 14+ built-in gen_random_uuid)

CREATE TABLE IF NOT EXISTS "companies" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "base_domain" text DEFAULT 'dockpilot.local' NOT NULL,
  "initialized_at" timestamptz DEFAULT now() NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "users" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "email" text NOT NULL UNIQUE,
  "email_verified" boolean DEFAULT false NOT NULL,
  "image" text,
  "role" text DEFAULT 'viewer' NOT NULL,
  "company_id" uuid REFERENCES "companies"("id") ON DELETE CASCADE,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "sessions" (
  "id" text PRIMARY KEY NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "token" text NOT NULL UNIQUE,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  "ip_address" text,
  "user_agent" text,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "sessions_user_id_idx" ON "sessions" ("user_id");

CREATE TABLE IF NOT EXISTS "accounts" (
  "id" text PRIMARY KEY NOT NULL,
  "account_id" text NOT NULL,
  "provider_id" text NOT NULL,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "access_token" text,
  "refresh_token" text,
  "id_token" text,
  "access_token_expires_at" timestamptz,
  "refresh_token_expires_at" timestamptz,
  "scope" text,
  "password" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "accounts_user_id_idx" ON "accounts" ("user_id");

CREATE TABLE IF NOT EXISTS "verifications" (
  "id" text PRIMARY KEY NOT NULL,
  "identifier" text NOT NULL,
  "value" text NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "created_at" timestamptz DEFAULT now(),
  "updated_at" timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "departments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "description" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "departments_company_name_uidx" ON "departments" ("company_id", "name");

CREATE TABLE IF NOT EXISTS "department_members" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "department_id" uuid NOT NULL REFERENCES "departments"("id") ON DELETE CASCADE,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "role" text DEFAULT 'project_manager' NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "dept_members_uidx" ON "department_members" ("department_id", "user_id");

CREATE TABLE IF NOT EXISTS "invitations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE CASCADE,
  "department_id" uuid REFERENCES "departments"("id") ON DELETE SET NULL,
  "email" text NOT NULL,
  "role" text NOT NULL,
  "token_hash" text NOT NULL UNIQUE,
  "invited_by_user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "expires_at" timestamptz NOT NULL,
  "accepted_at" timestamptz,
  "revoked_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "invitations_email_idx" ON "invitations" ("email");

CREATE TABLE IF NOT EXISTS "github_connections" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "github_user_id" text NOT NULL,
  "github_login" text NOT NULL,
  "avatar_url" text,
  "scope" text NOT NULL,
  "access_token_enc" text NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "github_conn_user_uidx" ON "github_connections" ("user_id");

CREATE TABLE IF NOT EXISTS "projects" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid NOT NULL REFERENCES "companies"("id") ON DELETE CASCADE,
  "department_id" uuid NOT NULL REFERENCES "departments"("id") ON DELETE RESTRICT,
  "created_by_user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
  "name" text NOT NULL,
  "slug" text NOT NULL UNIQUE,
  "hosting_type" text NOT NULL,
  "repo_mode" text DEFAULT 'single' NOT NULL,
  "repository_url" text NOT NULL,
  "branch" text DEFAULT 'main' NOT NULL,
  "backend_repository_url" text,
  "backend_branch" text,
  "framework" text NOT NULL,
  "backend_framework" text,
  "root_directory" text DEFAULT '.' NOT NULL,
  "frontend_directory" text,
  "backend_directory" text,
  "build_command" text,
  "start_command" text,
  "output_directory" text,
  "backend_build_command" text,
  "backend_start_command" text,
  "internal_port" integer DEFAULT 3000 NOT NULL,
  "backend_port" integer,
  "health_check_path" text DEFAULT '/' NOT NULL,
  "dockerfile_path" text,
  "database_option" text DEFAULT 'none' NOT NULL,
  "status" text DEFAULT 'created' NOT NULL,
  "active_container_id" text,
  "active_backend_container_id" text,
  "active_image_tag" text,
  "network_name" text,
  "auto_deploy_enabled" boolean DEFAULT false NOT NULL,
  "webhook_secret_enc" text,
  "github_connection_id" uuid REFERENCES "github_connections"("id") ON DELETE SET NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "projects_dept_idx" ON "projects" ("department_id");
CREATE INDEX IF NOT EXISTS "projects_company_idx" ON "projects" ("company_id");

CREATE TABLE IF NOT EXISTS "project_members" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "role" text DEFAULT 'project_manager' NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "project_members_uidx" ON "project_members" ("project_id", "user_id");

CREATE TABLE IF NOT EXISTS "project_env_vars" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "environment" text DEFAULT 'production' NOT NULL,
  "key" text NOT NULL,
  "value_enc" text NOT NULL,
  "is_secret" boolean DEFAULT true NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "project_env_uidx" ON "project_env_vars" ("project_id", "environment", "key");

CREATE TABLE IF NOT EXISTS "project_databases" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "engine" text DEFAULT 'postgresql' NOT NULL,
  "version" text DEFAULT '16-alpine' NOT NULL,
  "container_name" text NOT NULL UNIQUE,
  "container_id" text,
  "volume_name" text NOT NULL,
  "network_name" text NOT NULL,
  "database_name" text NOT NULL,
  "username" text NOT NULL,
  "password_enc" text NOT NULL,
  "host_alias" text DEFAULT 'database' NOT NULL,
  "port" integer DEFAULT 5432 NOT NULL,
  "status" text DEFAULT 'provisioning' NOT NULL,
  "storage_bytes" integer DEFAULT 0 NOT NULL,
  "retention_count" integer DEFAULT 7 NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "project_db_proj_uidx" ON "project_databases" ("project_id");

CREATE TABLE IF NOT EXISTS "database_backups" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "database_id" uuid NOT NULL REFERENCES "project_databases"("id") ON DELETE CASCADE,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "status" text DEFAULT 'pending' NOT NULL,
  "file_path" text NOT NULL,
  "size_bytes" integer DEFAULT 0 NOT NULL,
  "checksum_sha256" text,
  "error_message" text,
  "created_by_user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "completed_at" timestamptz
);
CREATE INDEX IF NOT EXISTS "db_backups_db_idx" ON "database_backups" ("database_id");

CREATE TABLE IF NOT EXISTS "domains" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "hostname" text NOT NULL UNIQUE,
  "kind" text DEFAULT 'custom' NOT NULL,
  "is_primary" boolean DEFAULT false NOT NULL,
  "dns_verified" boolean DEFAULT false NOT NULL,
  "dns_checked_at" timestamptz,
  "dns_detail" text,
  "ssl_status" text DEFAULT 'pending_dns' NOT NULL,
  "ssl_error" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "domains_project_idx" ON "domains" ("project_id");

CREATE TABLE IF NOT EXISTS "deployments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "triggered_by_user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
  "trigger_source" text DEFAULT 'manual' NOT NULL,
  "rollback_from_deployment_id" uuid,
  "commit_sha" text,
  "branch" text NOT NULL,
  "status" text DEFAULT 'queued' NOT NULL,
  "current_step" text DEFAULT 'Queued' NOT NULL,
  "image_ref" text,
  "backend_image_ref" text,
  "container_id" text,
  "backend_container_id" text,
  "build_logs" text DEFAULT '' NOT NULL,
  "deploy_logs" text DEFAULT '' NOT NULL,
  "error_message" text,
  "started_at" timestamptz DEFAULT now() NOT NULL,
  "completed_at" timestamptz
);
CREATE INDEX IF NOT EXISTS "deployments_project_idx" ON "deployments" ("project_id");
CREATE INDEX IF NOT EXISTS "deployments_status_idx" ON "deployments" ("status");

CREATE TABLE IF NOT EXISTS "audit_logs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "company_id" uuid REFERENCES "companies"("id") ON DELETE CASCADE,
  "actor_user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
  "action" text NOT NULL,
  "resource_type" text NOT NULL,
  "resource_id" text,
  "ip_address" text,
  "metadata" jsonb,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "audit_logs_company_idx" ON "audit_logs" ("company_id");
CREATE INDEX IF NOT EXISTS "audit_logs_created_idx" ON "audit_logs" ("created_at");
