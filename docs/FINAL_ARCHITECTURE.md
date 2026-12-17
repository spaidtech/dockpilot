# DockPilot Final Architecture

## 1. Three-Interface System Overview

DockPilot uses a single backend control plane (`apps/api`) shared across three interfaces:

1. **DockPilot Server (Ubuntu 24.04 LTS)**: Runs PostgreSQL control plane (`dockpilot-db`), Traefik reverse proxy (`dockpilot-traefik`), Fastify API (`dockpilot-api` bound to `127.0.0.1:4000`), Next.js web dashboard (`dockpilot-web` bound to `127.0.0.1:3000`), and optional Go monitor agent (`127.0.0.1:9455`).
2. **DockPilot Desktop (Tauri 2 + React + TypeScript + Tailwind + Rust)**: Primary management interface running on the user's workstation. Connects over SSH, verifies the server's SSH host key against `~/.dockpilot/known_hosts`, establishes a local port-forward tunnel (`127.0.0.1:44000 -> 127.0.0.1:4000`), and communicates with the API using standard DockPilot authentication (REST + WebSocket). Closing Desktop never affects running server containers.
3. **DockPilot Web (Next.js App Router)**: Fallback/tunnel-accessible web dashboard communicating with the same `/api/*` and `/ws` endpoints and enforcing identical backend RBAC.

## 2. SSH Connection & Authentication Flow (Desktop)

```text
[Tauri React UI] --(server profile + key path/agent, NO key bytes)--> [Rust SSH Manager]
                                                                            |
   1. ssh-keyscan fetches server host key & SHA-256 fingerprint             |
   2. Compare against ~/.dockpilot/known_hosts                              |
      - Unknown: prompt user explicitly to trust fingerprint                |
      - Changed: BLOCK connection + emit MITM/changed-key warning           |
   3. Spawn SSH tunnel: ssh -N -L 127.0.0.1:44000:127.0.0.1:4000 ...        |
   4. Probe http://127.0.0.1:44000/api/health                               |
                                                                            v
[React UI] --(POST /api/auth/sign-in/email + WS ws://127.0.0.1:44000/ws)--> [DockPilot API]
```

## 3. Project → Services Data Model & Schema Evolution

```text
Company
 └── Department
      └── Project (e.g. "E-commerce", network: dockpilot-proj-<id>)
           ├── Service: frontend (static/react-vite, repo A, domain: shop.example.com)
           ├── Service: backend  (node-express, repo B, domain: api.example.com, CORS config)
           ├── Service: admin    (react-vite, repo C, domain: admin.example.com)
           └── Database Service  (postgres:16-alpine, internal-only, DATABASE_URL injected)
```

### Additive Migration (`0001_project_services.sql`)

Preserves all existing rows while introducing:
- `project_services`: per-service repository, branch, framework, build/start/output settings, port, health check path, runtime container ID/image tag, webhook secret, and `cors_config` JSONB.
- `service_dependencies`: directed acyclic edges (`service_id` depends on `depends_on_service_id`).
- `deployments.service_id`, `domains.service_id`, `project_env_vars.service_id`: nullable FKs enabling per-service history, domains, and environment variables while preserving project-level records.

## 4. Deployment Lifecycle (Single Service & Full Project)

1. **Dependency Resolution**: Topological sort (`Kahn's algorithm`) over `service_dependencies` (with cycle rejection).
2. **Infrastructure Prep**: Ensure isolated `dockpilot-proj-<projectId>` network (`internal: true`) and `dockpilot-proxy` network (`internal: false`); provision PostgreSQL if requested.
3. **Per-Service Pipeline** (in dependency order):
   - Safe `git clone --depth 1` (SSRF + branch flag guards, `core.hooksPath=/dev/null`).
   - Repository analysis (`@dockpilot/analyzer`) & custom Dockerfile security validation.
   - Isolated Docker image build (secrets excluded from build layers; temporary workspaces cleaned in `finally`).
   - Start replacement container with runtime env vars (`DATABASE_URL`, project + service env vars, optional `CORS_*` env vars) and hardened container flags.
   - Active health check via `dockpilot-proxy` IP before activation.
   - Atomic Traefik dynamic file update (`service-<projectSlug>-<serviceSlug>.yml`) for verified domains with HTTP-to-HTTPS redirect and Let's Encrypt ACME.
   - Retire previous healthy container only after new container passes health checks; on failure, remove failed container and preserve the running service.

## 5. Domain, Networking & CORS Architecture

- **Domains**: Users supply custom domains per service/project. DNS resolution (`A`/`AAAA`/`CNAME`) is verified before enabling Let's Encrypt TLS on Traefik.
- **Networking**: Only public HTTP services join `dockpilot-proxy`; internal backend-to-database traffic stays on `dockpilot-proj-<id>`.
- **CORS Manager**: Backend-only assistance storing `allowedOrigins` (suggesting project frontend domains), `allowedMethods`, `allowedHeaders`, `allowCredentials` (rejecting `*` when `allowCredentials: true`), framework snippets, optional env injection, and live `OPTIONS` preflight testing. Customer source code is never rewritten.

## 6. Security Boundaries

- Shared Docker daemon on a single Linux host is **not** a hostile multi-tenant boundary; DockPilot MVP targets trusted teams within one company.
- Private SSH keys remain in OS files / SSH agent and are never passed to React.
- All REST endpoints, WebSocket channels, logs, env reveals, backups, and restores enforce backend RBAC (`instance_owner`, `company_admin`, `department_manager`, `project_manager`, `viewer`) and department/project scoping.
