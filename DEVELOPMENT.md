# DockPilot Development Guide

## Prerequisites

- **Node.js** 22+ (tested on Node 24)
- **pnpm** 10+
- **PostgreSQL** 16+ (or Docker Compose for local control plane)
- **Docker Engine** (required for live container builds, Traefik routing, and managed PostgreSQL provisioning on Linux)
- **Go** 1.22+ (optional, for building `agent/monitor`)
- **Rust / Cargo** 1.80+ (optional, for building `apps/desktop` Tauri client)

## Environment Setup

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Set `DATABASE_URL`, `BETTER_AUTH_SECRET` (32+ random bytes), and `DOCKPILOT_MASTER_KEY` (64 hex chars / 32 bytes).
   You can generate keys with:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

## Workspace Commands

```bash
# Install dependencies
pnpm install

# Build all packages and apps
pnpm build

# Run typechecking across workspace
pnpm typecheck

# Run automated test suites
pnpm test

# Run database migrations
pnpm db:migrate

# Start API and Web in development
pnpm dev
```

## Testing Notes

- Unit, security, RBAC, analyzer, API, and database integration tests run without requiring a live Docker daemon (database tests run against PostgreSQL or in-process PGlite in CI/local environments).
- Docker and Linux runtime acceptance tests (`tests/integration/docker` and `install/install.sh` checks) require a supported Linux host with Docker Engine running.
