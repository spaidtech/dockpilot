# DockPilot Security Architecture

## 1. Threat Model & Known Architectural Boundaries

DockPilot is designed for **one organization running its own self-hosted server**.

> **CRITICAL LIMITATION — SHARED DOCKER DAEMON**:
> A shared Docker daemon on a single Linux host is **not** a strong security boundary against malicious or compromised container workloads attempting kernel or daemon escapes. Department or project RBAC inside DockPilot prevents unauthorized API/data access between teams, **not** kernel-level escape from untrusted code running inside a container.
>
> For untrusted third-party code, isolate workloads into separate VMs or dedicated build/runtime worker nodes in a future phase.

## 2. Container & Build Hardening

- **No Docker Socket Mounting**: Customer application containers NEVER receive `/var/run/docker.sock`.
- **No Privileged Containers**: `Privileged: false` is enforced unconditionally.
- **Capability Dropping**: Containers run with `CapDrop: ["ALL"]` and `SecurityOpt: ["no-new-privileges:true"]`.
- **Resource Limits**: Memory and CPU quotas are enforced on both builds and runtime containers.
- **Network Segmentation**:
  - Control plane PostgreSQL (`dockpilot-db`) sits only on `dockpilot-control` and is unreachable from customer containers.
  - Project PostgreSQL containers sit only on `dockpilot-proj-<projectId>` with **no host port bindings** by default.
  - Only the public-facing web/frontend/API entrypoint attaches to `dockpilot-proxy` for Traefik routing.
- **Secrets Excluded from Build Layers**: Runtime environment variables and `DATABASE_URL` are injected at container start, never written into Dockerfiles or `ARG`/`ENV` build layers.
- **Custom Dockerfile / Compose Validation**: User-supplied Dockerfiles and Compose files are statically validated to reject `--privileged`, `docker.sock` mounts, `host` network mode, `cap_add: ALL/SYS_ADMIN`, sensitive host bind mounts (`/`, `/etc`, `/var/run`), and shell injection patterns before execution.

## 3. Secrets & Cryptography

- **Encryption at Rest**: Sensitive fields (GitHub OAuth tokens, project environment variables, project database passwords, webhook secrets) are encrypted using **AES-256-GCM** with unique 96-bit IVs and authentication tags derived from `DOCKPILOT_MASTER_KEY`.
- **No Plaintext Secret Leakage**:
  - Environment variable list endpoints return masked values (`••••••••`) unless an authorized user calls the explicit reveal endpoint (which writes an audit log entry).
  - Deployment logs and API errors redact known secret values before persistence or broadcast.
- **Webhook Integrity**: GitHub webhooks require `X-Hub-Signature-256` validated via `crypto.timingSafeEqual`.

## 4. Authentication & Authorization

- **Instance Initialization Lock**: Public registration is disabled. Only `/api/setup/initialize` can create the first user (Instance Owner) inside an atomic transaction when `COUNT(users) == 0`.
- **Invitations**: Subsequent users must redeem a cryptographically random, single-use, expiring invitation token created by an authorized administrator.
- **Backend RBAC**: Every REST route and WebSocket subscription verifies session validity, role hierarchy, department membership, and project assignment on the server.
- **WebSocket Security**: Connections authenticate via session cookie/token during upgrade; channel subscriptions (`deployment:<id>`, `project:<id>`, `database:<id>`, `system:metrics`) verify RBAC before streaming events.
- **Rate Limiting & CSRF**: Auth endpoints apply strict per-IP/email rate limiting; mutating requests verify `Origin` / `Referer` and `SameSite=Lax` HttpOnly cookies.

## 5. Input, Path, Command & SSRF Protections

- **No Shell String Interpolation for Git/Docker/Postgres**: Subprocesses use `execFile` / `spawn` with argument arrays (`shell: false`) or the Dockerode HTTP/Unix-socket API directly.
- **SSRF Guards**: Repository clone URLs and external callbacks reject private/loopback/link-local IP ranges unless explicitly configured for local testing, and only allow `https://` GitHub/Git remotes in production.
- **Path Traversal Guards**: All repository workspace paths and backup file paths are resolved and verified to remain strictly inside their designated base directory (`path.resolve` prefix check).
- **Destructive Action Safeguards**: Database restores and permanent volume/database deletions require an explicit confirmation phrase and write to `audit_logs`.
