# DockPilot Release & GHCR Publishing Guide

This document explains how maintainers verify and publish `ghcr.io/spaidtech/dockpilot-api` and `ghcr.io/spaidtech/dockpilot-web` cleanly from `https://github.com/spaidtech/dockpilot`.

## 1. Pre-Release Gate

Before triggering a release, confirm both validation workflows are green on `main`:
- **CI** ([.github/workflows/ci.yml](../.github/workflows/ci.yml))
- **Docker Build & Runtime Validation** ([.github/workflows/docker-build.yml](../.github/workflows/docker-build.yml))

## 2. Publishing Images via GitHub Actions

Use [.github/workflows/publish-images.yml](../.github/workflows/publish-images.yml). Every run executes a `verify` job (`pnpm install --frozen-lockfile`, `pnpm build`, `next typegen`, `pnpm typecheck`, `pnpm test`, `docker compose config -q`) before building or pushing multi-arch (`linux/amd64`, `linux/arm64`) manifests to GHCR.

### Option A: Publish `main` + SHA Tags (Manual Pre-Release)
1. Open **GitHub -> spaidtech/dockpilot -> Actions -> Publish Docker Images to GHCR**.
2. Click **Run workflow** on branch `main`.
3. Check **`confirm_publish` = `true`** and run the workflow.
4. Resulting GHCR tags: `main` and `sha-<short>` (never moves `latest`).

### Option B: Publish Versioned Semantic Release
1. Tag and push a semantic version from a clean verified `main` commit:
   ```bash
   git tag -a v0.1.0 -m "Release v0.1.0"
   git push origin v0.1.0
   ```
2. Resulting GHCR tags for `v0.1.0`: `v0.1.0`, `0.1.0`, `0.1`, `sha-<short>`, and `latest` (for stable non-prerelease tags only; prereleases such as `v0.1.0-rc.1` do not move `latest`).

## 3. Make GHCR Packages Public

GitHub Packages created by a first workflow push default to **Private** visibility. Before running unauthenticated `curl | sudo bash` installs on a clean VPS:

1. Open `https://github.com/orgs/spaidtech/packages` (or your repository **Packages** sidebar).
2. Open **`dockpilot-api`** -> **Package settings** -> **Danger Zone** -> **Change visibility** -> select **Public**.
3. Repeat for **`dockpilot-web`** -> **Change visibility** -> **Public**.
4. Verify unauthenticated pull & multi-arch manifest inspection from any workstation with Docker:
   ```bash
   docker buildx imagetools inspect ghcr.io/spaidtech/dockpilot-api:main
   docker buildx imagetools inspect ghcr.io/spaidtech/dockpilot-web:main
   ```

## 4. Tag Consistency Across Installer & CLI

- `install/install.sh --version v0.1.0` downloads `docker/docker-compose.yml` and `packages/cli/bin/dockpilot.sh` from Git ref `v0.1.0` and writes `DOCKPILOT_VERSION=v0.1.0` into `/etc/dockpilot/.env`.
- `dockpilot update v0.2.0` pulls `ghcr.io/spaidtech/dockpilot-*:v0.2.0`, recreates containers, checks health, and updates `DOCKPILOT_VERSION=v0.2.0` in `/etc/dockpilot/.env` only after health checks succeed.
