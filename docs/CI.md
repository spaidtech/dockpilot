# DockPilot Continuous Integration (CI)

This document describes the GitHub Actions CI pipeline defined in [.github/workflows/ci.yml](../.github/workflows/ci.yml).

## 1. Workflow Triggers & Controls

- **Runner**: `ubuntu-24.04` (matches DockPilot's supported Ubuntu 24.04 LTS server target).
- **Triggers**:
  - `push` to `main`
  - `pull_request` targeting `main`
  - `workflow_dispatch` (manual trigger from GitHub Actions UI)
- **Permissions**: Least-privilege `contents: read` only (no package publishing, release creation, or deployment permissions).
- **Concurrency**: Cancels obsolete runs for the same pull request ref (`cancel-in-progress: ${{ github.event_name == 'pull_request' }}`) without canceling `main` pushes.

---

## 2. CI Jobs

| Job | Depends On | Responsibility |
| :--- | :--- | :--- |
| `build` | — | Installs workspace dependencies with `pnpm install --frozen-lockfile` (Node 22, pnpm `10.34.9` via `packageManager` with pnpm store caching), runs `pnpm build`, and uploads `workspace-dist` (`packages/*/dist`, `apps/api/dist`, `apps/desktop/dist`). |
| `typecheck` | `build` | Installs dependencies with `pnpm install --frozen-lockfile` (store-cached when warm), downloads `workspace-dist`, generates Next.js route declarations via `pnpm --filter @dockpilot/web exec next typegen`, and runs `pnpm typecheck` across all buildable workspace TypeScript projects. |
| `test` | `build` | Installs dependencies with `pnpm install --frozen-lockfile`, downloads `workspace-dist`, and runs `pnpm test` (`tsc -p tests/tsconfig.json` compiling `tests/` from source + Node test runner for `tests/unit` & `tests/integration`). |
| `db-migrations` | `build` | Spins up an ephemeral `postgres:16-alpine` service container checked over TCP (`pg_isready -h 127.0.0.1 -p 5432`), downloads `workspace-dist`, installs `@dockpilot/db...`, and runs `pnpm db:migrate` **twice** in sequence to verify forward SQL migration application (`0000`–`0002`) and migration tracking idempotency. |
| `desktop-rust` | `build` | Downloads `apps/desktop/dist` (required by `tauri::generate_context!()`), installs Linux Tauri validation dependencies (`build-essential`, `librsvg2-dev`, `libssl-dev`, `libwebkit2gtk-4.1-dev`, `openssh-client`, `pkg-config`), and runs `cargo fmt --check`, `cargo clippy --all-targets`, and `cargo test`. Does **not** build release installers. |
| `go-monitor` | — | Sets up Go per [agent/monitor/go.mod](../agent/monitor/go.mod) (`go 1.22`) and runs `gofmt -l .`, `go vet ./...`, `go test ./...`, and `go build`. |
| `infra-lint` | — | Runs `bash -n` and `shellcheck` across `install/install.sh`, `packages/cli/bin/dockpilot.sh`, `scripts/linux-preflight.sh`, and `scripts/linux-test.sh`, and validates `docker/docker-compose.yml` against `.env.example` with `docker compose config -q`. |

---

## 3. Environment Variables Used in CI

CI uses strictly ephemeral, non-production test values—no GitHub Actions repository secrets are required:

- **`test` job**:
  - `NODE_ENV=test`
  - `DOCKPILOT_MASTER_KEY` (ephemeral 64-char hex test key)
  - `BETTER_AUTH_SECRET` (ephemeral test session secret)
- **`db-migrations` job**:
  - `DATABASE_URL=postgresql://dockpilot_ci:dockpilot_ci_password@127.0.0.1:5432/dockpilot_ci` (temporary job-scoped service container)
- **`infra-lint` job**:
  - `DOCKPILOT_ENV_FILE=${{ github.workspace }}/.env.example` (absolute path required so `docker/docker-compose.yml`'s `env_file` directive resolves root `.env.example` instead of `docker/.env.example`)

---

## 4. Test Coverage: Mocked vs. Real vs. Not Covered by CI

| Suite / Check | Backing Infrastructure in CI | Status in CI |
| :--- | :--- | :--- |
| `tests/unit/*.test.ts` | Pure Node unit tests (`@dockpilot/analyzer`, `@dockpilot/cli`, `@dockpilot/crypto`, `@dockpilot/infra`, RBAC/security validators) | **Real / Executed** |
| `tests/integration/api-and-auth.test.ts` | Real Fastify + WebSocket + Better Auth + in-process PGlite DB, using **mocked** `InfraAdapter` and **mocked** GitHub API calls | **Executed (Mocked Infra)** |
| `pnpm db:migrate` x2 (`db-migrations` job) | Real ephemeral `postgres:16-alpine` container | **Real / Executed** |
| `apps/desktop/src-tauri` `cargo test` | Real Rust unit tests + Linux `openssh-client` (`ssh-keygen`) | **Real / Executed** |
| `go-monitor` checks | Real `gofmt`, `go vet`, `go test`, and `go build` | **Real / Executed** |
| `infra-lint` checks | Real `bash -n`, `shellcheck`, and `docker compose config -q` | **Real / Executed** |
| `tests/integration/docker-real.test.ts` (`pnpm test:docker`) | Requires live host Docker Engine (`DOCKPILOT_RUN_DOCKER_TESTS=1`) | **Skipped in standard CI** |
| Ubuntu 24.04 VPS `install/install.sh` + systemd + Traefik HTTPS | Requires clean Ubuntu VPS, systemd, public IP, ports 80/443, and live DNS | **Not covered by CI** |
| Live Windows Tauri Desktop -> VPS SSH tunnel | Requires interactive Desktop GUI and remote SSH target | **Not covered by CI** |
| Release Docker image builds & Tauri `.msi`/`.AppImage` bundles | Excluded intentionally until source CI and manual Linux testing are verified | **Not in CI yet** |

---

## 5. Troubleshooting Failures

- **`pnpm install --frozen-lockfile` fails**: Run `pnpm install` locally and commit the updated `pnpm-lock.yaml`.
- **`typecheck` fails in `apps/web`**: Ensure `pnpm --filter @dockpilot/web exec next typegen` and upstream `packages/*/dist` build artifacts succeeded cleanly.
- **`test` fails with missing `@dockpilot/*` modules**: Verify the upstream `build` job uploaded `packages/*/dist` and `apps/api/dist`.
- **`db-migrations` fails**: Test `pnpm db:migrate` twice against a clean PostgreSQL 16 instance locally and ensure all SQL files in `packages/db/drizzle/` are idempotent.
- **`desktop-rust` fails `cargo fmt --check` or `cargo clippy`**: Run `cargo fmt --manifest-path apps/desktop/src-tauri/Cargo.toml` locally and ensure `apps/desktop/dist` is present.
- **`go-monitor` fails**: Run `gofmt -l .`, `go vet ./...`, and `go test ./...` inside `agent/monitor` on Linux.
- **`infra-lint` fails**: Inspect ShellCheck warnings or `docker compose config` errors on the reported script or Compose file.
