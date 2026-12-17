-- DockPilot Project -> Services additive migration (preserves all existing data)

CREATE TABLE IF NOT EXISTS "project_services" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "slug" text NOT NULL,
  "service_type" text NOT NULL,
  "repository_provider" text DEFAULT 'github' NOT NULL,
  "repository_url" text NOT NULL,
  "branch" text DEFAULT 'main' NOT NULL,
  "framework" text NOT NULL,
  "root_directory" text DEFAULT '.' NOT NULL,
  "build_command" text,
  "start_command" text,
  "output_directory" text,
  "internal_port" integer DEFAULT 3000 NOT NULL,
  "health_check_path" text DEFAULT '/' NOT NULL,
  "dockerfile_path" text,
  "status" text DEFAULT 'created' NOT NULL,
  "active_container_id" text,
  "active_image_tag" text,
  "auto_deploy_enabled" boolean DEFAULT false NOT NULL,
  "webhook_secret_enc" text,
  "github_connection_id" uuid REFERENCES "github_connections"("id") ON DELETE SET NULL,
  "cors_config" jsonb,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "project_services_proj_slug_uidx" ON "project_services" ("project_id", "slug");
CREATE INDEX IF NOT EXISTS "project_services_proj_idx" ON "project_services" ("project_id");

CREATE TABLE IF NOT EXISTS "service_dependencies" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "service_id" uuid NOT NULL REFERENCES "project_services"("id") ON DELETE CASCADE,
  "depends_on_service_id" uuid NOT NULL REFERENCES "project_services"("id") ON DELETE CASCADE,
  "created_at" timestamptz DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "service_deps_uidx" ON "service_dependencies" ("service_id", "depends_on_service_id");
CREATE INDEX IF NOT EXISTS "service_deps_proj_idx" ON "service_dependencies" ("project_id");

ALTER TABLE "project_env_vars" ADD COLUMN IF NOT EXISTS "service_id" uuid REFERENCES "project_services"("id") ON DELETE CASCADE;
ALTER TABLE "domains" ADD COLUMN IF NOT EXISTS "service_id" uuid REFERENCES "project_services"("id") ON DELETE CASCADE;
ALTER TABLE "deployments" ADD COLUMN IF NOT EXISTS "service_id" uuid REFERENCES "project_services"("id") ON DELETE CASCADE;

DROP INDEX IF EXISTS "project_env_uidx";
CREATE INDEX IF NOT EXISTS "project_env_proj_idx" ON "project_env_vars" ("project_id");
CREATE UNIQUE INDEX IF NOT EXISTS "project_env_proj_uidx" ON "project_env_vars" ("project_id", "environment", "key") WHERE "service_id" IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "project_env_svc_uidx" ON "project_env_vars" ("service_id", "environment", "key") WHERE "service_id" IS NOT NULL;

-- Backfill existing single/primary projects into project_services if none exist yet
INSERT INTO "project_services" (
  "project_id", "name", "slug", "service_type", "repository_url", "branch",
  "framework", "root_directory", "build_command", "start_command", "output_directory",
  "internal_port", "health_check_path", "dockerfile_path", "status",
  "active_container_id", "active_image_tag", "auto_deploy_enabled", "webhook_secret_enc",
  "github_connection_id"
)
SELECT
  p."id",
  p."name",
  CASE WHEN p."hosting_type" = 'static' THEN 'web' WHEN p."hosting_type" = 'fullstack' THEN 'frontend' ELSE 'app' END,
  CASE WHEN p."hosting_type" = 'static' THEN 'static' WHEN p."hosting_type" = 'fullstack' THEN 'frontend' ELSE 'custom' END,
  p."repository_url",
  p."branch",
  p."framework",
  COALESCE(p."frontend_directory", p."root_directory"),
  p."build_command",
  p."start_command",
  p."output_directory",
  p."internal_port",
  p."health_check_path",
  p."dockerfile_path",
  p."status",
  p."active_container_id",
  p."active_image_tag",
  p."auto_deploy_enabled",
  p."webhook_secret_enc",
  p."github_connection_id"
FROM "projects" p
WHERE NOT EXISTS (
  SELECT 1 FROM "project_services" ps WHERE ps."project_id" = p."id"
);
