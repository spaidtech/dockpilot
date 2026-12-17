# DockPilot Production Docker Architecture

## 1. Control-Plane Image Inventory

DockPilot separates its control plane into two dedicated application images alongside upstream infrastructure containers:

| Service | Image | Purpose |
| :--- | :--- | :--- |
| `dockpilot-api` | `ghcr.io/spaidtech/dockpilot-api:${DOCKPILOT_VERSION:-main}` | Fastify REST API, Better Auth, WebSockets (`/ws`), Drizzle PostgreSQL migrations, deployment orchestrator, Dockerode container lifecycle, Traefik config writer. |
| `dockpilot-web` | `ghcr.io/spaidtech/dockpilot-web:${DOCKPILOT_VERSION:-main}` | Next.js 15 App Router dashboard (`standalone` output), `/api/[...path]` proxy to `INTERNAL_API_URL`. |
| `dockpilot-db` | `postgres:16-alpine` | Isolated internal control-plane PostgreSQL 16 instance (`dockpilot-control` network only). |
| `traefik` | `traefik:v3.3` | Reverse proxy on `:80`/`:443` with Docker & dynamic file providers and Let's Encrypt ACME HTTP-01. |

---

## 2. Multi-Stage Dockerfile Design

### API Image (`docker/Dockerfile.server`)
1. **`builder`**: Installs locked workspace dependencies (`pnpm install --filter @dockpilot/api... --frozen-lockfile`, `pnpm@10.34.9` via Corepack) and builds `@dockpilot/shared`, `@dockpilot/crypto`, `@dockpilot/db`, `@dockpilot/analyzer`, `@dockpilot/infra`, and `@dockpilot/api`.
2. **`prod-deps`**: Installs `--prod --frozen-lockfile` only (no `typescript`, `tsx`, `drizzle-kit`, or `@types/*`), copying only compiled `dist/` folders and `packages/db/drizzle/*.sql` migrations.
3. **`runner`**: `node:22-alpine` with `git`, `openssh-client`, and `tini` (`/sbin/tini` PID 1 forwards `SIGTERM` cleanly to `apps/api/dist/index.js` and reaps child git/ssh processes).

**Security note on container UID (`dockpilot-api`)**: `dockpilot-api` runs as `root` inside its container because `/var/run/docker.sock` (typically `root:docker`) and `/var/lib/dockpilot` (`chmod 700 root:root`) have host-dependent UID/GID ownership. Because `dockpilot-api` holds `/var/run/docker.sock`, treat administrative API/host access accordingly; **customer containers never mount `/var/run/docker.sock`** and run unprivileged with `CapDrop: ['ALL']` and `no-new-privileges:true`.

### Web Image (`docker/Dockerfile.web`)
1. **`builder`**: Enables `NEXT_OUTPUT_STANDALONE=1` + `outputFileTracingRoot` (monorepo root in [apps/web/next.config.ts](../apps/web/next.config.ts)), runs `pnpm install --filter @dockpilot/web... --frozen-lockfile`, and builds `@dockpilot/shared` + `@dockpilot/web`.
2. **`runner`**: Runs Next.js standalone `node apps/web/server.js` as non-root `nextjs` (`UID 1001`) with `tini` and a built-in HTTP healthcheck on `http://127.0.0.1:3000/`. No Docker socket, host storage mount, or TypeScript devDependencies are present.

---

## 3. Runtime Configuration & Connectivity

- **API Requests (`/api/*`)**: Client components call relative `/api/...` routes handled server-side by [apps/web/src/app/api/[...path]/route.ts](../apps/web/src/app/api/%5B...path%5D/route.ts), which forwards traffic internally to `INTERNAL_API_URL` (`http://dockpilot-api:4000` over `dockpilot-control`).
- **WebSockets (`/ws`)**: `NEXT_PUBLIC_API_URL` is intentionally **unset** when building the prebuilt `dockpilot-web` GHCR image. At runtime in the browser, `getWebSocketUrl()` ([apps/web/src/lib/api.ts](../apps/web/src/lib/api.ts)) selects `wss://<host>/ws` when behind Traefik (ports 80/443) or `ws://<hostname>:4000/ws` when tunneled via SSH (`localhost:3000` + `localhost:4000`).
- **Database Migrations**: On startup, `dockpilot-api` automatically executes `runSqlMigrations` against `DATABASE_URL` before binding HTTP `:4000`.
- **Development Source Builds**: Use [docker/docker-compose.dev.yml](../docker/docker-compose.dev.yml):
  ```bash
  docker compose -f docker/docker-compose.yml -f docker/docker-compose.dev.yml up -d --build
  ```
