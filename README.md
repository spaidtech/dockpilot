# DockPilot

> **Project Status: Experimental / Early Development.** DockPilot is under active pre-release stabilization. Do not deploy critical production workloads without independent review and verification on your target Ubuntu 24.04 server.

**Users manage applications. DockPilot manages infrastructure.**

DockPilot is a self-hosted application deployment and infrastructure management platform for running web applications, APIs, and PostgreSQL databases on your own Ubuntu 24.04 Linux VPS without manually configuring Dockerfiles, reverse proxies, or TLS certificates.

---

## Architecture Overview

DockPilot separates the **Control Plane** (running continuously on your Linux VPS) from the **Desktop Client** (running on your local computer over SSH):

1. **DockPilot Server (`dockpilot-api` + `dockpilot-db` + `traefik`)**
   - Manages GitHub integrations, repository framework analysis, Docker image builds, container lifecycles, isolated per-project PostgreSQL databases, Traefik dynamic routing, Let's Encrypt HTTPS, backups, and team RBAC.
   - API (`127.0.0.1:4000`) and Web (`127.0.0.1:3000`) bind to loopback by default; PostgreSQL runs on an internal-only Docker network (`dockpilot-control`).
2. **DockPilot Web Dashboard (`dockpilot-web`)**
   - Next.js 15 App Router UI communicating with `dockpilot-api` internally via `/api/[...path]` and `/ws`.
   - Accessible remotely through an SSH tunnel (`ssh -L 3000:127.0.0.1:3000 -L 4000:127.0.0.1:4000 user@vps-ip`) or optionally behind Traefik HTTPS.
3. **DockPilot Desktop Client (`apps/desktop`)**
   - Tauri 2 + Rust native workstation client that verifies SSH server host keys (`known_hosts` TOFU + changed-key blocking), establishes a local SSH port-forwarding tunnel (`127.0.0.1:44000 -> 127.0.0.1:4000`), and authenticates via Better Auth over the encrypted tunnel.

---

## Key Features

- **Project -> Services Model**: Deploy static websites, monorepo or split-repo frontend + backend + admin services with explicit dependency ordering and per-service webhooks/rollbacks.
- **Explicit Framework Profiles**: Supports React/Vite, Next.js, Vue, Angular, Astro, Svelte, Node.js/Express/NestJS/Fastify, Python (FastAPI/Django/Flask), and PHP (Laravel), plus security-checked Custom Dockerfiles.
- **Managed PostgreSQL**: Isolated per-project containers, encrypted credentials, internal-only networking, `DATABASE_URL` injection, manual backups, and explicit-confirmation restores.
- **User-Provided Custom Domains & HTTPS**: Dynamic Traefik YAML routing, DNS verification, Let's Encrypt ACME HTTP-01 certificates, and HTTP-to-HTTPS redirection.
- **CORS Assistance**: Suggested allowed origins, credential safety checks (blocks `*` with credentials), framework guidance, and live preflight checks without rewriting customer source code.
- **Team & Department RBAC**: Instance Owner, Company Admin, Department Manager, Project Manager, and Viewer roles enforced across REST APIs and WebSocket channels.
- **CLI & Installer**: Headless-aware `dockpilot` CLI (`launch`, `status`, `logs`, `restart`, `update`, `uninstall`) and automated Ubuntu installer (`install/install.sh`).

---

## Technology Stack

- **Frontend / Desktop**: Next.js 15, React 19, TypeScript, Tailwind CSS, Lucide Icons, Tauri 2 (Rust)
- **Backend / Auth**: Node.js 22, TypeScript, Fastify 5, Better Auth (cookies + bearer), WebSockets
- **Database**: PostgreSQL 16, Drizzle ORM (SQL migrations)
- **Infrastructure**: Docker Engine, Dockerode, Traefik v3.3, Let's Encrypt, Linux systemd, optional Go 1.22 host monitor

---

## Installation Status & Commands

Prebuilt container images (`ghcr.io/spaidtech/dockpilot-api` and `ghcr.io/spaidtech/dockpilot-web`) must first be published via `.github/workflows/publish-images.yml` with **Public** GHCR visibility before unauthenticated `curl | sudo bash` installs can pull them.

Once published for `main` (or a release tag such as `v0.1.0`):

```bash
curl -fsSL https://raw.githubusercontent.com/spaidtech/dockpilot/main/install/install.sh | sudo bash
```

Pinning a specific release tag:

```bash
curl -fsSL https://raw.githubusercontent.com/spaidtech/dockpilot/v0.1.0/install/install.sh | sudo bash -s -- --version v0.1.0
```

See [docs/LINUX_DEPLOYMENT_GUIDE.md](./docs/LINUX_DEPLOYMENT_GUIDE.md) for installation, firewall setup, upgrades (`dockpilot update`), and post-install checks, and [docs/RELEASE.md](./docs/RELEASE.md) for publishing GHCR images.

---

## Development Setup

```bash
cp .env.example .env
pnpm install
pnpm build
pnpm typecheck
pnpm test
```

See [DEVELOPMENT.md](./DEVELOPMENT.md) and [docs/DOCKER_ARCHITECTURE.md](./docs/DOCKER_ARCHITECTURE.md) for local development and source-build Compose (`docker/docker-compose.dev.yml`).

---

## Security & Current Limitations

- **Shared Docker Daemon Boundary**: Customer builds and containers run on a shared host Docker daemon; DockPilot is designed for trusted teams rather than hostile multi-tenant workloads.
- **Container Socket Privileges**: `dockpilot-api` runs as `root` inside its container for `/var/run/docker.sock` and `/var/lib/dockpilot` compatibility; customer containers never mount `/var/run/docker.sock`.
- **VPS Resource Sizing**: On compact VPS tiers (~3.8 GiB RAM), heavy image builds (`DEFAULT_BUILD_MEMORY_MB=2048`) alongside PostgreSQL and running apps benefit from a 2 GiB swap file.
- **Desktop Scope & Verification Status**: Full CRUD wizards currently live in DockPilot Web (`127.0.0.1:3000`); live Ubuntu 24.04 VPS acceptance and live `linux/arm64` full-stack container integration remain pending real hardware/VPS verification.

See [SECURITY.md](./SECURITY.md) and [docs/KNOWN_LIMITATIONS.md](./docs/KNOWN_LIMITATIONS.md) for full details.

---

## Project Layout

```text
dockpilot/
├── apps/
│   ├── api/            # Backend REST API, Better Auth, WebSockets, Deployment Worker
│   ├── web/            # Next.js App Router Dashboard
│   └── desktop/        # Tauri v2 SSH Tunnel Desktop Client
├── packages/
│   ├── shared/         # Types, Zod schemas, RBAC matrix, framework profiles
│   ├── db/             # PostgreSQL Drizzle schema & SQL migrations
│   ├── crypto/         # AES-256-GCM encryption & webhook HMAC verification
│   ├── analyzer/       # Repository framework & build detector
│   ├── infra/          # Dockerode, Traefik, Postgres manager, metrics
│   └── cli/            # `dockpilot` server CLI
├── agent/monitor/      # Optional Go host monitoring agent
├── docker/             # Production/dev Docker Compose, Dockerfiles, Traefik config
├── docs/               # Architecture, deployment, CI, release, and testing guides
└── install/            # Standalone Ubuntu installer (install.sh)
```
