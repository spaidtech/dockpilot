# DockPilot Implementation Roadmap

## Execution Order by Dependency

1. **Shared Contracts (`packages/shared`) [P0/P1]**
   - Reuse existing `ROLES`, `SUPPORTED_FRAMEWORKS`, and security validators.
   - Add service schemas (`createServiceSchema`, `updateServiceSchema`, `serviceDependenciesSchema`), explicit user domains on `createProjectSchema`, and `corsConfigSchema` + framework CORS guidance helper (`generateCorsGuidance`).
2. **Database Schema & Safe Migration (`packages/db`) [P0]**
   - Reuse existing tables (`companies`, `departments`, `projects`, `project_databases`, `domains`, `deployments`, `project_env_vars`, `audit_logs`).
   - Add `project_services` and `service_dependencies` plus nullable `service_id` columns via additive SQL migration `0001_project_services.sql` (including safe backfill for existing `projects` rows).
3. **Infrastructure & Traefik (`packages/infra`) [P0/P1]**
   - Reuse `DockerEngine`, `PostgresProvisioner`, `cloneRepositorySafely`, `generateDockerfile`, and `writeTraefikDynamicConfig`.
   - Extend `traefik.ts` for per-service dynamic config filenames (`service-<projectSlug>-<serviceSlug>.yml`) and add `getContainerStats` to `DockerEngine`.
4. **Backend API & Orchestration (`apps/api`) [P0/P1]**
   - Add `services.ts` routes + `ServiceDeploymentRunner` (independent service deploy/rollback/logs/metrics + topological full-project deploy + CORS config & live `OPTIONS` preflight test).
   - Update `projects.ts` (auto-create initial services for `static`/`fullstack`/`custom`, accept explicit user domains instead of forcing `.dockpilot.local`), `domains.ts` (optional `serviceId`), `webhooks.ts` (service-targeted webhook matching), and `auth.ts`/`authz.ts`/`app.ts` (allow `127.0.0.1:44000` SSH tunnel origin).
5. **Tauri 2 Desktop Client (`apps/desktop`) [P0]**
   - Implement Rust `ssh_manager.rs` (OpenSSH `ssh-keyscan` host-key verification + `~/.dockpilot/known_hosts` TOFU & changed-key blocking + `ssh -N -L` local tunnel manager + profile persistence without storing private keys).
   - Build React + TypeScript + Tailwind Desktop UI connecting over the tunnel (`127.0.0.1:44000`) and loading the authenticated DockPilot session/dashboard.
6. **Next.js Web Dashboard (`apps/web`) [P0/P1]**
   - Reuse existing dashboard layout and components.
   - Update `/projects/new` (user-provided domains + split-repo/service configuration) and `/projects/[id]` (multi-service management, service dependencies, independent deploy/rollback/logs, and CORS Configuration Manager panel).
7. **Verification & Scenario Tests (`tests/`) [P0/P1]**
   - Add automated tests covering all 5 required scenarios (Static website, Full-stack separate repos + dependencies + CORS, Deployment failure preservation, Desktop SSH host-key verification & changed-key detection, and RBAC/Security isolation).
