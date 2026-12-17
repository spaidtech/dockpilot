# DockPilot Linux Server Deployment Guide (Ubuntu 24.04 LTS)

This guide covers installing, operating, upgrading, and safely uninstalling **DockPilot Server** on **Ubuntu 24.04 LTS** (`x86_64` or `aarch64`).

## 1. Prerequisites

- Fresh Ubuntu 24.04 LTS server (minimum **950 MB RAM**, **8 GB** free disk in `/var`)
- **Compact ~3.8 GiB RAM VPS recommendation**: Add a 2 GiB swap file (`sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile`) if building Node/Next.js user apps alongside PostgreSQL and running containers (`DEFAULT_BUILD_MEMORY_MB` defaults to `2048`).
- Root or `sudo` shell access
- Required inbound firewall ports:
  - `22/tcp` (SSH & DockPilot Desktop SSH tunnel)
  - `80/tcp` (HTTP redirect & Let's Encrypt ACME HTTP-01 challenge)
  - `443/tcp` (HTTPS traffic routed by Traefik)
- **Do NOT open** `5432/tcp` (PostgreSQL), `4000/tcp` (DockPilot API), or `3000/tcp` (DockPilot Web) publicly on the firewall. Both API (`127.0.0.1:4000`) and Web (`127.0.0.1:3000`) bind exclusively to loopback by default, and `dockpilot-db` is attached only to the internal `dockpilot-control` Docker network.

## 2. Firewall Configuration (UFW)

```bash
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
sudo ufw status
```

## 3. Preflight Check (Recommended)

After cloning or uploading the repository to `/opt/dockpilot` (or another directory on the VPS):

```bash
chmod +x scripts/linux-preflight.sh scripts/linux-test.sh
./scripts/linux-preflight.sh
```

## 4. Installation

### Option A: One-command installer (prebuilt GHCR images, no source clone required)

Once `ghcr.io/spaidtech/dockpilot-api` and `ghcr.io/spaidtech/dockpilot-web` are published for your target tag:

```bash
curl -fsSL https://raw.githubusercontent.com/spaidtech/dockpilot/main/install/install.sh | sudo bash
```

To pin a specific release tag:

```bash
curl -fsSL https://raw.githubusercontent.com/spaidtech/dockpilot/v0.1.0/install/install.sh | sudo bash -s -- --version v0.1.0
```

### Option B: Install from source repository (pull prebuilt images or build locally with override)

```bash
sudo bash install/install.sh
```

To build images locally from source instead of pulling from GHCR (development / custom builds):

```bash
docker compose -f docker/docker-compose.yml -f docker/docker-compose.dev.yml up -d --build
```

What `install/install.sh` performs:
1. Verifies root privileges, Linux OS, CPU architecture (`amd64`/`arm64`), RAM (>= 950 MB), and disk (>= 8 GB free in `/var`).
2. Installs prerequisite packages (`curl`, `git`, `ca-certificates`, `gnupg`, `openssl`, `jq`).
3. Installs Docker Engine + Docker Compose v2 plugin if missing (`https://get.docker.com`), and enables `docker.service`.
4. Creates persistent host directories in `/var/lib/dockpilot/{workspaces,backups,traefik/dynamic,traefik/acme,postgres}` and config directory `/etc/dockpilot` (`chmod 700`).
5. Creates external Docker bridge network `dockpilot-proxy`.
6. Generates random `BETTER_AUTH_SECRET`, `DOCKPILOT_MASTER_KEY`, and `POSTGRES_PASSWORD` in `/etc/dockpilot/.env` (`chmod 600`) **only if missing** (preserved on re-runs unless `--force` is passed), including `DOCKPILOT_VERSION`.
7. Writes `/etc/dockpilot/traefik.yml` and `/var/lib/dockpilot/traefik/acme/acme.json` (`chmod 600`) if absent.
8. Copies runtime files from local checkout (when run from a repo) or downloads `docker/docker-compose.yml` and `packages/cli/bin/dockpilot.sh` from `https://raw.githubusercontent.com/spaidtech/dockpilot/<DOCKPILOT_VERSION>/...` into `/opt/dockpilot`, and creates `/usr/local/bin/dockpilot`.
9. Registers and enables `/etc/systemd/system/dockpilot.service`, pulls prebuilt GHCR images via `docker compose pull`, starts the stack, and polls `http://127.0.0.1:4000/api/health` and `http://127.0.0.1:3000/`.
10. On `dockpilot-api` startup (`apps/api/src/index.ts`), `runSqlMigrations` automatically applies pending Drizzle SQL migrations (`0000`..`0002`) transactionally.

## 5. Server Management Commands

```bash
dockpilot status          # Show Compose service statuses
dockpilot logs            # Tail logs from dockpilot-db, traefik, dockpilot-api, dockpilot-web
dockpilot restart         # Restart control-plane containers
dockpilot launch          # Print SSH tunnel instructions for headless servers
dockpilot update [tag]    # Pull prebuilt GHCR images for current or target tag, recreate containers, and verify health
```

`dockpilot update` never builds TypeScript/Next.js images on the VPS, preserves `/var/lib/dockpilot` volumes, and only persists a new `DOCKPILOT_VERSION` to `/etc/dockpilot/.env` after `pull` and `up -d` succeed.

### Systemd service operations

```bash
sudo systemctl status dockpilot.service
sudo systemctl restart dockpilot.service
```

Stopping or restarting `dockpilot.service` recreates/restarts the control plane while preserving deployed customer containers and PostgreSQL volumes.

## 6. Safe Uninstall

Stop and remove control-plane containers while **preserving** `/var/lib/dockpilot` and `/etc/dockpilot`:

```bash
sudo dockpilot uninstall
```

Permanently purge all persistent volumes, databases, backups, and secrets (irreversible):

```bash
sudo dockpilot uninstall --purge-data --confirm-purge
```

## 7. Troubleshooting

- **`Installation finished with unhealthy services`**: Run `dockpilot logs dockpilot-api dockpilot-web` and verify `dockpilot-db` passed `pg_isready`.
- **`Permission denied` on Docker socket**: `dockpilot-api` runs as root inside its container by default in `docker/Dockerfile.server` to access `/var/run/docker.sock`. Ensure `/var/run/docker.sock` exists on host and `docker.service` is active.
- **Let's Encrypt certificate fails to issue**: Verify DNS A record resolves to the VPS public IP, port `80/tcp` and `443/tcp` are reachable from the internet, and update `ACME_EMAIL` in `/etc/dockpilot/.env` followed by `dockpilot restart` (`sudo bash install/install.sh --force` if regenerating `/etc/dockpilot/traefik.yml`).
- **Port 3000 or 4000 unreachable externally**: Expected by design; use **DockPilot Desktop** over SSH or `ssh -L 3000:127.0.0.1:3000 -L 4000:127.0.0.1:4000 user@vps-ip`.
