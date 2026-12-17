# DockPilot Known Limitations (MVP)

This document records the intentional boundaries and current technical limitations of DockPilot MVP. Do not treat out-of-scope features as implemented.

## 1. Security & Container Isolation Boundaries

- **Shared Docker Daemon**: Customer application containers and the build engine run on a single host Docker daemon (`/var/run/docker.sock` mounted into `dockpilot-api`). A shared Docker daemon is **not a hostile multi-tenant security boundary**. DockPilot targets trusted company teams on their own VPS; RBAC and department isolation prevent unauthorized API/UI/database access within DockPilot, **not** kernel/runtime escapes from malicious arbitrary Dockerfiles.
- **No VM / Firecracker Build Workers Yet**: Builds use Docker containers with memory limits (`defaultBuildMemoryMb`) and static policy checks (`validateCustomDockerfile`, `validateCustomCompose`), rather than separate ephemeral VMs.
- **Application Containers Without Public Socket Mount**: Customer containers do NOT receive `/var/run/docker.sock`, run with `Privileged: false`, `CapDrop: ['ALL']` (only bounded runtime capabilities when needed for port `<1024`/nginx), and `no-new-privileges:true`.

## 2. Desktop & Control Plane Split

- **Desktop Scope (`apps/desktop`)**: DockPilot Desktop currently focuses on **SSH Host Key Verification**, **SSH Tunnel Lifecycle**, **Tunneled Authentication (Bearer token + cookies)**, and **Server Overview / Project Health Monitoring**. Full project creation wizards, log streaming UI, and domain/database editors live in **DockPilot Web (`127.0.0.1:3000`)**, accessible locally over `ssh -L 3000:127.0.0.1:3000`.
- **Passphrase-Protected SSH Keys**: `spawn_ssh_tunnel` uses `BatchMode=yes` and cannot prompt for key passphrases interactively; load passphrase keys into your OS `ssh-agent` and use `authMode: "agent"`.
- **Windows / Desktop Build Environment Notes**: Requires host `ssh`, `ssh-keyscan`, and `ssh-keygen` on `PATH` (included in Windows 10/11 OpenSSH Client). Compiling unsigned `.exe` binaries on managed Windows hosts with Windows Application Control / WDAC policies enabled may block running `target/debug/*.exe` locally even after `cargo test --no-run` succeeds.

## 3. Infrastructure & Application Scope

- **Docker Compose Multi-Service Execution**: Custom repositories containing `docker-compose.yml` are security-scanned by `validateCustomCompose`, but DockPilot does **not** run full multi-container `docker compose up` orchestration for user repos (use DockPilot's native `Project -> Services` + `service_dependencies` model instead).
- **Managed Databases**: PostgreSQL (`postgres:16-alpine`) is the only auto-provisioned managed database engine. DockPilot never replaces pre-existing SQLite/MongoDB/external databases automatically.
- **Scheduled Backup Retention**: Manual backup creation and explicit-confirmation restore are implemented (`pg_dump` / `psql`). Automated cron retention pruning and off-site S3 sync are Post-MVP.
- **DNS Management**: Users configure DNS `A` records manually at their registrar; automated DNS provider API integrations (Cloudflare/Route53) are Post-MVP.
- **CORS Assistance**: DockPilot injects normalized `CORS_*` environment variables and guides framework setup (`generateCorsGuidance`), plus live origin header testing; it does **not** rewrite application source files in repositories.
- **Optional Go Monitoring Agent (`agent/monitor`)**: Compiled Go agent integration is optional; when unavailable in `dockpilot-api` container, Node host metrics (`os.loadavg`, `/proc/meminfo`, `df`) + Dockerode container stats provide monitoring telemetry.

## 4. Docker Packaging & Runtime Constraints

- **`dockpilot-api` Container Privileges**: Runs as `root` inside its container to ensure access to host `/var/run/docker.sock` and `chmod 700` `/var/lib/dockpilot` directories without host-specific GID remapping.
- **`NEXT_PUBLIC_API_URL` Build-Time Inlining**: Next.js compiles `NEXT_PUBLIC_*` client variables at image build time; prebuilt GHCR `dockpilot-web` images leave `NEXT_PUBLIC_API_URL` unset so runtime API traffic proxies via `INTERNAL_API_URL` (`/api/[...path]`) and WebSocket URLs resolve dynamically from `window.location`.
- **Windows Host Standalone Builds**: Next.js `output: 'standalone'` in a pnpm monorepo hits Windows symlink `EPERM` without Developer Mode/admin elevation, so [apps/web/next.config.ts](../apps/web/next.config.ts) activates `output: 'standalone'` only when `NEXT_OUTPUT_STANDALONE=1` (enabled inside `docker/Dockerfile.web`).
- **Prebuilt GHCR Image Publication**: `install/install.sh` and `dockpilot update` require `ghcr.io/spaidtech/dockpilot-api` and `ghcr.io/spaidtech/dockpilot-web` to be published and set to **Public** visibility via `.github/workflows/publish-images.yml` (see [docs/RELEASE.md](./RELEASE.md)), unless using [docker/docker-compose.dev.yml](../docker/docker-compose.dev.yml) for local source builds.
- **ARM64 Verification Scope**: `linux/arm64` Docker images are validated via QEMU builds plus Node/module smoke tests; full end-to-end live container runtime and VPS execution have not yet been verified on native ARM64 hardware.
- **Compact ~3.8 GiB RAM VPS Budget**: With `DEFAULT_BUILD_MEMORY_MB=2048`, concurrent runtime services (control plane + PostgreSQL + deployed apps) can experience memory pressure during image builds without swap space configured.
