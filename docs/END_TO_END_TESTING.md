# DockPilot End-to-End Testing & Acceptance Scenario

This document defines both the **automated test layers** (clearly distinguishing mocked vs. real infrastructure tests) and the **repeatable manual Ubuntu 24.04 + Windows Desktop end-to-end scenario (`A`–`M`)**.

## 1. Automated Verification Commands

### Local / CI (Unit + PGlite API Integration)

```bash
pnpm install
pnpm build
pnpm typecheck
pnpm test
```

What `pnpm test` runs:
- **Unit tests** (`tests/unit/`): framework detection, Dockerfile/nginx spec generation, custom Dockerfile/Compose policy validation, AES-256-GCM crypto & secret redaction, RBAC permissions, dependency topological sorting & cycle detection, Traefik config helpers.
- **PGlite API integration tests** (`tests/integration/auth-rbac.test.ts`, `deployment-pipeline.test.ts`, `projects-services.test.ts`, `migrations.test.ts`, `ssh-desktop.test.ts`): run against real Fastify HTTP + WebSocket routes and in-process PostgreSQL (PGlite), using mocked `InfraAdapter` and mocked GitHub API calls where specified.

### Real Linux + Real Docker Engine Tests (`MOCKED = NONE`)

Run on an Ubuntu 24.04 host with Docker Engine running:

```bash
chmod +x scripts/linux-preflight.sh scripts/linux-test.sh
./scripts/linux-test.sh
```

Or run only the real Docker test suite:

```bash
pnpm test:docker
```

`tests/integration/docker-real.test.ts` exercises **zero mocks** against the live Docker Engine:
1. Builds an isolated Node HTTP backend image (`APP_GREETING` env injection, `/health`, `/api/ping`).
2. Builds a static Nginx frontend image configured with `backendProxy` (`/api/` → `backend:4000`).
3. Creates `dockpilot-test-int-*` (internal bridge) and `dockpilot-test-proxy-*` networks.
4. Starts both containers and verifies frontend-to-backend HTTP proxy connectivity (`/api/ping`).
5. Deploys a intentionally failing image (`exit 1`), removes failed resources, and asserts `v1` frontend stays healthy.
6. Restarts container, inspects real Docker logs and CPU/memory stats (`getContainerStats`), and spins up a rollback container from the `v1` image tag.
7. Provisions PostgreSQL, inserts rows, runs `pg_dump` backup, destroys container while retaining volume, re-provisions on same volume verifying data survival, deletes rows, and restores backup cleanly.

### Rust Desktop SSH Unit Tests

```bash
cd apps/desktop/src-tauri
cargo test
```

---

## 2. Repeatable End-to-End Scenario: `Demo E-commerce` (Ubuntu 24.04 + Windows Desktop)

### Prerequisites
- Clean **Ubuntu 24.04 LTS** VPS (`amd64` or `arm64`, >= 1 GB RAM, >= 10 GB disk) with public IPv4 `<VPS_IP>`
- Windows 10/11 workstation with OpenSSH Client (`ssh`, `ssh-keyscan`, `ssh-keygen`) and keypair at `C:\Users\<you>\.ssh\id_ed25519`
- Two DNS `A` records pointing to `<VPS_IP>`:
  - `shop.example.com` → `<VPS_IP>`
  - `api.example.com` → `<VPS_IP>`
- Two GitHub repositories:
  - Frontend repo: React/Vite SPA calling backend API
  - Backend repo: Node/Express (or Fastify) API with `/health` returning `200 OK`

---

### Step A — Install DockPilot Server on Clean Ubuntu 24.04 VPS

SSH to your VPS and run:

```bash
sudo ufw allow 22/tcp && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw --force enable
git clone <your-dockpilot-repo-url> /tmp/dockpilot-src
cd /tmp/dockpilot-src
./scripts/linux-preflight.sh
sudo bash install/install.sh
dockpilot status
curl -fsS http://127.0.0.1:4000/api/health
```

Verify port exposure (must NOT expose `3000`, `4000`, or `5432` on `0.0.0.0`):

```bash
ss -tlnp | grep -E '80|443|3000|4000|5432'
```

### Step B — Connect DockPilot Desktop from Windows using SSH

1. Launch **DockPilot Desktop** on Windows (`apps/desktop`).
2. Enter:
   - **Server Name**: `Ubuntu Staging VPS`
   - **Server IP or Hostname**: `<VPS_IP>`
   - **SSH Port**: `22`
   - **SSH Username**: `ubuntu` (or `root`)
   - **Local Tunnel Port**: `44000`
   - **Authentication**: `SSH Private Key File` (`C:\Users\<you>\.ssh\id_ed25519`) or `SSH Agent`
3. Click **Connect via SSH Tunnel**.
4. Verify the **Unknown Host Key** prompt matches `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` on the VPS, then click **Trust Host Key & Connect**.
5. Confirm green banner: `Connected via SSH tunnel 127.0.0.1:44000`.

### Step C — Initial Setup & Authenticate

1. Establish the web admin fallback tunnel in PowerShell (for full dashboard workflows if needed):
   ```powershell
   ssh -N -L 3000:127.0.0.1:3000 -L 4000:127.0.0.1:4000 ubuntu@<VPS_IP>
   ```
2. Complete `/setup` (Instance Owner email, password >= 12 chars, company name, default department).
3. Sign in inside **DockPilot Desktop** with the Instance Owner credentials; confirm real CPU/RAM telemetry and project list load over the tunnel.
4. Negative check: edit `~/.dockpilot-desktop/known_hosts` with a tampered key for `<VPS_IP>`, disconnect and reconnect — verify Desktop displays **SECURITY ALERT: Server SSH Host Key Has Changed!** and blocks connection. Restore original key before continuing.

### Step D — Create Project `Demo E-commerce`

Via API (`http://localhost:3000` / Web UI `Projects → New Project`):
1. Connect GitHub OAuth account (Settings / GitHub).
2. Create project **Demo E-commerce** with database option **PostgreSQL**.

### Step E — Add Frontend, Backend & PostgreSQL Database Services

Inside **Demo E-commerce**:
1. Add **Backend Service** (`slug: backend`, `serviceType: backend`):
   - Connect backend GitHub repository (`branch: main`)
   - Internal port: `4000`, Health check path: `/health`
   - Add CORS allowed origin `https://shop.example.com`, credentials `true`
   - Configure runtime env vars (e.g., `VITE_APP_NAME` / backend config; `DATABASE_URL` is auto-injected)
2. Add **Frontend Service** (`slug: frontend`, `serviceType: frontend`):
   - Connect separate frontend GitHub repository (`branch: main`)
   - Configure `VITE_API_URL=https://api.example.com` (or use `/api/` proxy if keeping backend internal-only)
   - Port: `80` (`nginx-static`), Health check path: `/`
3. PostgreSQL service (`dockpilot-pg-demo-e-commerce`) provisions automatically on internal `dockpilot-proj-*` network on first deploy.

### Step F — Configure Service Dependencies

Set `frontend` dependency (`dependsOnServiceIds`) to `[backend.id]` via `PUT /api/services/:frontendId/dependencies`. Verify topological sort queues `backend` before `frontend`.

### Step G — Deploy the Complete Project

Click **Deploy Project** (`POST /api/projects/:id/deploy`):
- Verify `backend` clones, builds image, starts container, and passes `/health` before `frontend` starts.
- Confirm real-time WebSocket build & deploy logs stream without exposing `DATABASE_URL` or secret values.

### Step H — Configure Frontend & Backend Domains

1. Attach `api.example.com` (`serviceId: backend.id`) and verify DNS (`POST /api/domains/:id/verify`).
2. Attach `shop.example.com` (`serviceId: frontend.id`) and verify DNS.
3. Inspect `/var/lib/dockpilot/traefik/dynamic/` on the VPS to verify atomic `.yml` router/service configs exist for both services.

### Step I — Verify Traefik Routing & HTTPS

1. Verify HTTP-to-HTTPS `301`/`308` redirect:
   ```bash
   curl -I http://shop.example.com
   curl -I http://api.example.com/health
   ```
2. Verify valid TLS certificates issued by Let's Encrypt and live responses:
   ```bash
   curl -fsS https://shop.example.com
   curl -fsS https://api.example.com/health
   ```

### Step J — Verify Frontend-to-Backend & Database Connectivity

1. Open `https://shop.example.com` in browser; confirm CORS requests to `https://api.example.com` succeed cleanly without CORS errors (`POST /api/services/:backendId/cors/test` also confirms origin headers).
2. Confirm backend persists records into isolated PostgreSQL (`DATABASE_URL=postgresql://...@database:5432/...`) and port `5432` remains unreachable from the internet.

### Step K — Trigger New Deployment via GitHub Webhook

1. Enable webhook on **Backend Service** (`POST /api/services/:backendId/webhook`) and configure GitHub repo webhook URL + secret (`X-Hub-Signature-256`).
2. Push a benign commit to the backend repo `main` branch.
3. Verify **only** `backend` redeploys (frontend repo is not unnecessarily rebuilt).

### Step L — Controlled Deployment Failure & Zero-Downtime Preservation

1. Push a commit to `frontend` (or `backend`) whose Dockerfile/start command fails (e.g. `exit 1` or broken health route).
2. Trigger deployment (`POST /api/services/:id/deploy`):
   - Deployment status transitions to `failed` with sanitized build/deploy error logs.
   - Verify failed candidate container is cleaned up (`docker ps -a`).
   - Verify existing `https://shop.example.com` / `https://api.example.com` previous healthy version **continues serving `200 OK`**.

### Step M — Systemd Restart & Recovery Verification

On the VPS:

```bash
sudo systemctl restart dockpilot.service
dockpilot status
```

Verify:
1. All control-plane containers (`dockpilot-db`, `dockpilot-traefik`, `dockpilot-api`, `dockpilot-web`) return healthy.
2. Application containers (`frontend`, `backend`, `dockpilot-pg-*`) remain running and persistent PostgreSQL data is intact.
3. Reconnecting DockPilot Desktop resumes monitoring and project inspection cleanly.
