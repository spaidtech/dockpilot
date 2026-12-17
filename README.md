# DockPilot

**Users manage applications. DockPilot manages infrastructure.**

DockPilot is a self-hosted application deployment and infrastructure management platform designed for running applications on your own Linux VPS without manually configuring Docker, reverse proxies, SSL certificates, or database containers.

## Core Capabilities

- **One-Command Linux Setup**: Automated installer (`install/install.sh`) configures Docker, PostgreSQL, Traefik, networking, firewall guidance, and systemd services.
- **Simple Deployment Wizard**: Deploy Static Websites, Frontend + Backend apps (monorepo or split repositories), or validated Custom Applications directly from GitHub.
- **Explicit Framework Detection**: Detects React, Next.js, Vue, Angular, Astro, Svelte, Vite, Node.js, Express, NestJS, Fastify, Python (FastAPI, Django, Flask), and PHP (Laravel) without unsafe silent assumptions.
- **Managed PostgreSQL**: Isolated per-project PostgreSQL containers with encrypted credentials, internal-only networking, `DATABASE_URL` injection, credential rotation, backups, and explicit-confirmation restores.
- **Automated Routing & HTTPS**: Traefik reverse proxy integration with automatic subdomains, custom domain DNS verification, Let's Encrypt ACME certificates, and HTTP-to-HTTPS redirection.
- **Team & Department RBAC**: Instance Owner, Company Admin, Department Manager, Project Manager, and Viewer roles enforced on every backend API, WebSocket stream, and infrastructure action.
- **CLI & Desktop Client**: Headless-safe `dockpilot` CLI (`launch`, `status`, `logs`, `restart`, `update`, `uninstall`) and a native Tauri desktop launcher for connecting securely from your local computer.

## Project Layout

```text
dockpilot/
├── apps/
│   ├── api/            # Backend REST API, Better Auth, WebSockets, Deployment Worker
│   ├── web/            # Next.js App Router Dashboard (React, Tailwind, shadcn-style UI)
│   └── desktop/        # Tauri v2 Desktop Client for remote server connection
├── packages/
│   ├── shared/         # Shared TypeScript types, Zod schemas, RBAC matrix, framework profiles
│   ├── db/             # PostgreSQL Drizzle ORM schema, migrations, and connection client
│   ├── crypto/         # AES-256-GCM secrets encryption, HMAC verification, token utilities
│   ├── analyzer/       # Repository framework, build, port, and database detector
│   ├── infra/          # Dockerode engine, Traefik routing, Postgres manager, metrics
│   └── cli/            # `dockpilot` CLI for Linux server administration
├── agent/
│   └── monitor/        # Lightweight Go system & container monitoring agent
├── docker/             # Production Docker Compose & Traefik configs for DockPilot control plane
└── install/            # One-command Linux installer (`install.sh`)
```

## Quick Start (Development)

See [DEVELOPMENT.md](./DEVELOPMENT.md) for local development, database setup, and test execution.

## Architecture & Security

- [ARCHITECTURE.md](./ARCHITECTURE.md) — System design, database schema, module boundaries, Docker & Traefik architecture.
- [SECURITY.md](./SECURITY.md) — Threat model, container isolation boundaries, secrets encryption, and RBAC rules.
- [.env.example](./.env.example) — Required and optional configuration variables.
