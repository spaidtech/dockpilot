# DockPilot — First Linux Test Readiness Report

**Report Date:** 2026-12-17  
**Target Environment:** Ubuntu 24.04 LTS Server + Windows Tauri 2 Desktop Client  
**Build & Test Host:** Windows 11 (`Node v24.19.0`, `pnpm 10.34.9`, `rustc/cargo`) without local Docker Engine and under Windows Application Control (WDAC) binary restriction.

---

## 1. Final Verdict

### **2. READY FOR LINUX TEST — Code is prepared, but real deployment is not verified.**

All monorepo builds (`pnpm build`), TypeScript typechecks (`pnpm typecheck`), 24 unit tests, 6 PGlite API integration tests, and Rust compilation checks (`cargo test --no-run`) pass after the final edits. Real Linux installation, real Docker Engine execution, Traefik ACME issuance, and live Windows-to-Ubuntu SSH tunneling require execution on the Ubuntu 24.04 VPS.

---

## 2. Issues Discovered & Fixes Applied

| Area | Issue Discovered | Fix Applied | Files |
| :--- | :--- | :--- | :--- |
| **Database Migration Compatibility** | `0001_project_services.sql` backfilled only the primary service for legacy `projects`, leaving pre-existing `fullstack` (`split` or `backend_directory` set) rows without a `backend` service, `service_dependencies` link, or populated `domains.service_id`. | Added idempotent `0002_backfill_split_services.sql` to backfill legacy backend services, `frontend -> backend` dependencies, and orphaned `service_id` foreign keys. | [0002_backfill_split_services.sql](file:///d:/hillborn/dockpilot/packages/db/drizzle/0002_backfill_split_services.sql) |
| **Desktop SSH Auth Over Tunnel** | WebView2 (`http://tauri.localhost`) calling `http://127.0.0.1:44000` is cross-site, so Chromium withholds `SameSite=Lax` cookies on subsequent `fetch` requests; custom tunnel ports (`!= 44000`) and `https://tauri.localhost` could also hit strict origin lists. | Enabled Better Auth `bearer()` plugin, exposed `set-auth-token` in CORS, accepted any loopback `127.0.0.1`/`localhost` port and `tauri.localhost` schemes in CORS/CSRF/`trustedOrigins`, and updated Desktop UI to hold bearer token strictly in React memory plus support Reconnect & Sign out. | [auth.ts](file:///d:/hillborn/dockpilot/apps/api/src/auth.ts), [app.ts](file:///d:/hillborn/dockpilot/apps/api/src/app.ts), [authz.ts](file:///d:/hillborn/dockpilot/apps/api/src/middleware/authz.ts), [App.tsx](file:///d:/hillborn/dockpilot/apps/desktop/src/App.tsx) |
| **Windows SSH Process & Paths** | Spawning `ssh`, `ssh-keyscan`, and `ssh-keygen` from a Windows GUI app could flash console windows, and unquoted `UserKnownHostsFile=<path>` breaks when Windows usernames contain spaces. | Added Windows `CREATE_NO_WINDOW` (`0x08000000`) creation flags, quoted `UserKnownHostsFile="..."`, and explicit port range validation (`ssh_port > 0`, `local_port >= 1024`). | [ssh_manager.rs](file:///d:/hillborn/dockpilot/apps/desktop/src-tauri/src/ssh_manager.rs) |
| **Custom Service Security Parity & Proxy** | `executeServiceDeployment` skipped `validateCustomCompose` for `custom` services (unlike legacy deploy), and frontend services depending on internal-only backend services did not pass `backendProxy` to Nginx generation. | Added `validateCustomCompose` check to custom service builds and wired `backendProxy` when a `frontend`/`static` service depends on a `backend` service with zero domains. | [deployment-runner.ts](file:///d:/hillborn/dockpilot/apps/api/src/services/deployment-runner.ts) |
| **Service Route Cleanup & Traefik Atomicity** | Deleting a service could leave stale container IDs on `projects`; stopping a service left its Traefik `.yml` active; `start`/`restart` missed fallback null-`serviceId` domains; `writeTraefikDynamicConfig` wrote directly without rename. | Cleared stale `projects.activeContainerId`/`activeBackendContainerId` on service deletion, removed Traefik config on container stop, included fallback domains on start/restart, and made dynamic YAML writes atomic via temp file + `fs.rename`. | [services.ts](file:///d:/hillborn/dockpilot/apps/api/src/routes/services.ts), [traefik.ts](file:///d:/hillborn/dockpilot/packages/infra/src/traefik.ts) |
| **Ubuntu Installer Re-runs** | `systemctl enable --now dockpilot.service` treated an already active `Type=oneshot` unit as a no-op during upgrades. | Replaced with `systemctl enable` + `systemctl restart` so upgrades recreate containers cleanly while keeping `/var/lib/dockpilot` intact. | [install.sh](file:///d:/hillborn/dockpilot/install/install.sh) |
| **Real Docker Test Coverage** | `docker-real.test.ts` covered single static nginx + Postgres backup/restore, lacking Node backend env injection, cross-container service communication, controlled failure preservation, resource stats, and rollback. | Expanded `docker-real.test.ts` (zero mocked adapters) to cover all required scenarios end-to-end against Docker Engine. | [docker-real.test.ts](file:///d:/hillborn/dockpilot/tests/integration/docker-real.test.ts) |

---

## 3. Verification Matrix & Classifications

| Category | Check / Scope | Classification | Details & Observed Output |
| :--- | :--- | :--- | :--- |
| **Dependencies & Build** | `pnpm.cmd install` & `pnpm.cmd build` | **PASS** | 10/10 workspace packages compiled (`vite build`, `next build` with 14 routes, `tsc` for `cli`, `crypto`, `shared`, `analyzer`, `db`, `infra`, `api`, `tests`), exit code `0`. |
| **Typecheck** | `pnpm.cmd typecheck` | **PASS** | 10/10 workspace packages typechecked with zero errors, exit code `0`. |
| **Unit Tests** | `@dockpilot/analyzer`, CLI/installer scripts, `@dockpilot/crypto`, `@dockpilot/infra`, security validators & RBAC (`pnpm.cmd test`) | **PASS** | **24 / 24 unit tests passed** (`0` failures). |
| **API Integration Tests (PGlite + Mocked Infra)** | `tests/integration/api-e2e.test.ts` via `pnpm.cmd test` | **MOCKED** | **6 / 6 integration scenarios passed** against Fastify + WebSocket + PGlite (`0000`, `0001`, `0002` SQL migrations executed cleanly), using mocked `InfraAdapter` and mocked GitHub responses. |
| **Real Docker Engine Tests** | `tests/integration/docker-real.test.ts` (`pnpm.cmd test:docker`) | **NOT TESTED** | Test skipped cleanly (`DOCKER_EXIT=0`, `# Docker daemon is unavailable on this host`). Cannot execute on host without Docker Engine. |
| **Rust Desktop Compilation** | `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --no-run` | **PASS** | Compiled `dockpilot_desktop_lib` and `dockpilot-desktop` test binaries in `9.76s`, `CARGO_NORUN_EXIT=0`. |
| **Rust Desktop Unit Tests Execution** | `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml` | **NOT TESTED** | Execution blocked by Windows Application Control policy (`CARGO_TEST_EXIT=101`, `os error 4551`). |
| **Linux Server Installation** | `scripts/linux-preflight.sh` & `install/install.sh` on Ubuntu 24.04 | **NOT TESTED** | Requires Ubuntu 24.04 VPS. |
| **Desktop Live SSH Tunneling** | Windows Desktop -> Ubuntu VPS SSH key/agent tunnel, host-key prompt, changed-key block, Better Auth Bearer/cookie login | **NOT TESTED** | Requires Ubuntu 24.04 VPS running SSH + DockPilot Server and interactive Tauri runtime. |
| **Custom Domains & Let's Encrypt HTTPS** | Traefik dynamic `.yml` routing, DNS verification, ACME HTTP-01 TLS issuance, HTTP->HTTPS redirect | **NOT TESTED** | Requires Ubuntu 24.04 VPS on public IP with ports 80/443 reachable and live DNS `A` records. |

---

## 4. Remaining Blockers Before Declaring `LINUX TEST PASSED` or `BETA READY`

1. **Ubuntu 24.04 VPS Install & Systemd Execution**: Run `./scripts/linux-preflight.sh`, `sudo bash install/install.sh`, `dockpilot status`, and `sudo systemctl restart dockpilot.service`.
2. **Real Docker Engine Suite (`MOCKED = NONE`)**: Run `pnpm test:docker` (or `./scripts/linux-test.sh`) on Ubuntu to verify `tests/integration/docker-real.test.ts` passes cleanly against live Docker Engine.
3. **End-to-End Scenario A–M (`docs/END_TO_END_TESTING.md`)**: Connect **DockPilot Desktop** over SSH from Windows to the VPS, verify unknown/changed host key prompts and tunneled Bearer login, deploy **Demo E-commerce** (split frontend + backend + PostgreSQL + domains + HTTPS + webhook + controlled failure + restart recovery).
