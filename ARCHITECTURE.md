# DockPilot Architecture

## 1. High-Level Separation

DockPilot separates the **Server Control Plane** (installed on a headless Linux VPS) from **Clients** (Web Dashboard and optional Tauri Desktop Launcher):

```text
+-------------------------------------------------------------------+
| User Workstation                                                  |
|  - Web Browser / Tauri Desktop Client (apps/desktop)              |
+---------------------------------+---------------------------------+
                                  | HTTPS / WSS
                                  v
+-------------------------------------------------------------------+
| Linux VPS (DockPilot Server)                                      |
|                                                                   |
|  [ Traefik Reverse Proxy :80 / :443 ]                             |
|     ├── dashboard.domain  ──> apps/web (Next.js :3000)            |
|     ├── api.domain        ──> apps/api (Node/Fastify :4000)       |
|     └── app1.domain       ──> Customer App Container (isolated)   |
|                                                                   |
|  [ DockPilot Control Plane Network: dockpilot-control ]           |
|     ├── dockpilot-api     (REST + Better Auth + WS + Worker)      |
|     ├── dockpilot-web     (Next.js SSR Dashboard)                 |
|     └── dockpilot-db      (Internal PostgreSQL 16)                |
|                                                                   |
|  [ Per-Project Isolated Networks: dockpilot-proj-<id> ]           |
|     ├── frontend / app container                                  |
|     ├── backend container                                         |
|     └── project postgres container (internal only, no host port)  |
+-------------------------------------------------------------------+
```

## 2. Application Modules

| Package / App | Responsibility |
| --- | --- |
| `@dockpilot/shared` | Shared Zod schemas, TypeScript domain types, RBAC permission matrix, supported framework profiles. |
| `@dockpilot/crypto` | AES-256-GCM secret encryption/decryption, key derivation validation, timing-safe HMAC webhook verification, secure random tokens. |
| `@dockpilot/db` | Drizzle ORM PostgreSQL schema (`users`, `sessions`, `companies`, `departments`, `department_members`, `projects`, `project_members`, `env_vars`, `deployments`, `databases`, `backups`, `domains`, `github_connections`, `invitations`, `audit_logs`), migrations, and query helpers. |
| `@dockpilot/analyzer` | Deterministic repository inspection against explicit framework profiles (static, Node, Python, PHP). Flags low-confidence detections for user confirmation. |
| `@dockpilot/infra` | Infrastructure abstraction over Dockerode, Traefik label generation, isolated project networks, PostgreSQL lifecycle, `pg_dump`/restore, health checks, and host/container metrics. |
| `@dockpilot/api` | Fastify REST API, Better Auth integration, RBAC middleware, WebSocket server (`/ws`) for live logs/deployment progress, GitHub OAuth & webhooks, and asynchronous deployment pipeline worker. |
| `@dockpilot/web` | Next.js App Router dashboard with clean setup wizard, project creation flow, deployment logs, database management, domain DNS verification, team/department RBAC, and server telemetry. |
| `@dockpilot/cli` | `dockpilot` CLI (`launch`, `status`, `logs`, `restart`, `update`, `uninstall`) safe for headless Linux terminals. |
| `agent/monitor` | Optional Go binary reading `/proc` and Docker Engine stats to expose authenticated local metrics. |
| `apps/desktop` | Tauri v2 client connecting securely over HTTPS to one or more user-configured DockPilot servers. |

## 3. Database Schema Overview

- **Identity & Auth**: `users`, `sessions`, `accounts`, `verifications`, `invitations`
- **Organization**: `companies`, `departments`, `department_members`
- **Projects & Access**: `projects`, `project_members`, `github_connections`, `project_env_vars`
- **Deployments**: `deployments` (tracks commit SHA, branch, image tag, status, build logs, deploy logs, health status, timestamps, rollback target)
- **Databases & Backups**: `project_databases`, `database_backups`
- **Routing**: `domains` (subdomain/custom domain, DNS verification state, TLS certificate state)
- **Governance**: `audit_logs`

All customer secrets (`github_connections.access_token_enc`, `project_env_vars.value_enc`, `project_databases.password_enc`, `projects.webhook_secret_enc`) are encrypted at rest with AES-256-GCM before storage.

## 4. API Boundaries

- `/api/health` — Public liveness check (no secrets or host internals).
- `/api/setup/*` — Initial instance setup (hard-disabled once the Instance Owner exists).
- `/api/auth/*` — Better Auth routes (sign-in, sign-out, session, password reset, invite acceptance).
- `/api/overview` — Real-time overview counts, health, and authorized host metrics.
- `/api/github/*` — OAuth connect/callback, repo/branch listing, repository analysis.
- `/api/projects/*` — CRUD, environment variables (masked by default; explicit audited reveal), deployments, rollback, logs.
- `/api/databases/*` — Provision, start/stop/restart, masked credentials + audited reveal, credential rotation, backup, restore, delete.
- `/api/domains/*` — Add subdomain/custom domain, verify DNS records, trigger Traefik/ACME eligibility.
- `/api/team/*` — Departments, invitations, member role assignments, audit log viewer.
- `/api/webhooks/github/:projectId` — Signature-verified auto-redeploy endpoint.
- `/ws` — Authenticated WebSocket stream enforcing project/department authorization on channel subscriptions.

## 5. Deployment Pipeline Lifecycle

1. Validate project & user authorization.
2. Fetch source code safely (HTTPS git clone with validated repo URL, `--depth 1`, symlink/path-traversal checks, no git hooks).
3. Analyze/validate framework profile & build settings (never trusting Dockerfile/Compose blindly).
4. Generate hardened Dockerfile internally (unless validated Custom mode) without embedding runtime env secrets in image layers.
5. Build image via Dockerode with memory/CPU caps and build log streaming.
6. Provision PostgreSQL service + private network + persistent volume if configured.
7. Start replacement container(s) on isolated `dockpilot-proj-<id>` network (+ `dockpilot-proxy` for public web container only).
8. Execute active health checks (container status + HTTP/TCP probe).
9. Only after passing health checks: activate Traefik routing and gracefully retire the previous container (preserving zero-downtime replacement and instant rollback capability).

## 6. Risks & Limitations

- **Shared Docker Daemon Boundary**: Running customer workloads on a single Linux host's Docker daemon is **not** a hostile multi-tenant security boundary. See [SECURITY.md](./SECURITY.md).
- **Windows Development vs Linux Production**: Docker Engine, Traefik ACME, systemd, and `/proc` metrics execute on Linux in production. Infrastructure adapters isolate OS-specific calls cleanly so core logic can be tested cross-platform while full container/systemd acceptance requires a Linux host.
