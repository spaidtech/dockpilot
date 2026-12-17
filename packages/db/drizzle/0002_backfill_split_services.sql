-- Backfill backend services, service dependencies, and null service_id links for pre-existing fullstack projects

INSERT INTO "project_services" (
  "project_id", "name", "slug", "service_type", "repository_url", "branch",
  "framework", "root_directory", "build_command", "start_command",
  "internal_port", "health_check_path", "status", "active_container_id",
  "auto_deploy_enabled", "webhook_secret_enc", "github_connection_id"
)
SELECT
  p."id",
  p."name" || ' Backend',
  'backend',
  'backend',
  COALESCE(p."backend_repository_url", p."repository_url"),
  COALESCE(p."backend_branch", p."branch"),
  COALESCE(p."backend_framework", 'express'),
  COALESCE(p."backend_directory", '.'),
  p."backend_build_command",
  p."backend_start_command",
  COALESCE(p."backend_port", 4000),
  '/health',
  CASE
    WHEN p."active_backend_container_id" IS NOT NULL THEN 'running'
    ELSE p."status"
  END,
  p."active_backend_container_id",
  p."auto_deploy_enabled",
  p."webhook_secret_enc",
  p."github_connection_id"
FROM "projects" p
WHERE p."hosting_type" = 'fullstack'
  AND (
    p."repo_mode" = 'split'
    OR p."backend_repository_url" IS NOT NULL
    OR p."backend_directory" IS NOT NULL
    OR p."backend_framework" IS NOT NULL
  )
  AND NOT EXISTS (
    SELECT 1 FROM "project_services" ps
    WHERE ps."project_id" = p."id" AND ps."slug" = 'backend'
  );

-- Link frontend service to depend on backend service for fullstack projects
INSERT INTO "service_dependencies" ("project_id", "service_id", "depends_on_service_id")
SELECT
  fe."project_id",
  fe."id",
  be."id"
FROM "project_services" fe
JOIN "project_services" be
  ON be."project_id" = fe."project_id" AND be."slug" = 'backend'
WHERE fe."slug" = 'frontend'
  AND NOT EXISTS (
    SELECT 1 FROM "service_dependencies" sd
    WHERE sd."service_id" = fe."id" AND sd."depends_on_service_id" = be."id"
  );

-- Backfill legacy domain rows with NULL service_id to the project's primary web/frontend/app service
UPDATE "domains" d
SET "service_id" = ps."id"
FROM "project_services" ps
WHERE d."service_id" IS NULL
  AND ps."project_id" = d."project_id"
  AND ps."slug" IN ('frontend', 'web', 'app')
  AND ps."id" = (
    SELECT s2."id" FROM "project_services" s2
    WHERE s2."project_id" = d."project_id"
    ORDER BY
      CASE s2."slug" WHEN 'frontend' THEN 1 WHEN 'web' THEN 2 WHEN 'app' THEN 3 ELSE 4 END,
      s2."created_at" ASC
    LIMIT 1
  );

-- Backfill legacy deployment rows with NULL service_id when project has only one service
UPDATE "deployments" dep
SET "service_id" = ps."id"
FROM "project_services" ps
WHERE dep."service_id" IS NULL
  AND ps."project_id" = dep."project_id"
  AND (SELECT COUNT(*) FROM "project_services" s2 WHERE s2."project_id" = dep."project_id") = 1;
