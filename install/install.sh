#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# DockPilot One-Command Linux Server Installer (Prebuilt GHCR Image Mode)
# ==============================================================================

DOCKPILOT_ETC="/etc/dockpilot"
DOCKPILOT_OPT="/opt/dockpilot"
DOCKPILOT_VAR="/var/lib/dockpilot"
MIN_RAM_MB=950
MIN_DISK_GB=8
FORCE_RECONFIG=0
EXPLICIT_VERSION=0
DOCKPILOT_VERSION="${DOCKPILOT_VERSION:-main}"
DOCKPILOT_RAW_BASE_URL="${DOCKPILOT_RAW_BASE_URL:-https://raw.githubusercontent.com/spaidtech/dockpilot}"

log()  { printf "\033[1;34m[dockpilot]\033[0m %s\n" "$*"; }
warn() { printf "\033[1;33m[warn]\033[0m %s\n" "$*" >&2; }
err()  { printf "\033[1;31m[error]\033[0m %s\n" "$*" >&2; exit 1; }

while [ "$#" -gt 0 ]; do
  case "$1" in
    --force) FORCE_RECONFIG=1 ;;
    --version)
      shift
      [ "$#" -gt 0 ] || err "--version requires a value (e.g. --version main or --version v0.1.0)"
      DOCKPILOT_VERSION="$1"
      EXPLICIT_VERSION=1
      ;;
  esac
  shift
done

download_to_file() {
  local url="$1"
  local dest="$2"
  local tmp="${dest}.tmp.$$"
  mkdir -p "$(dirname "$dest")"
  if ! curl -fsSL "$url" -o "$tmp"; then
    rm -f "$tmp"
    err "Failed to download required asset from ${url}"
  fi
  if [ ! -s "$tmp" ]; then
    rm -f "$tmp"
    err "Downloaded empty file from ${url}"
  fi
  mv -f "$tmp" "$dest"
}

if [ "$(id -u)" -ne 0 ]; then
  err "Please run as root (e.g. sudo bash install.sh)"
fi

if [ "$(uname -s)" != "Linux" ]; then
  err "DockPilot Server requires a Linux host."
fi

ARCH="$(uname -m)"
case "$ARCH" in
  x86_64|amd64) ARCH_NORM="amd64" ;;
  aarch64|arm64) ARCH_NORM="arm64" ;;
  *) err "Unsupported CPU architecture: $ARCH (supported: x86_64, aarch64)" ;;
esac

if [ ! -f /etc/os-release ]; then
  err "Cannot detect Linux distribution (/etc/os-release missing)."
fi
# shellcheck disable=SC1091
. /etc/os-release
DISTRO_ID="${ID:-unknown}"
VERSION_NUM="${VERSION_ID:-0}"

log "Detected Linux distro=${DISTRO_ID} version=${VERSION_NUM} arch=${ARCH_NORM}"

case "$DISTRO_ID" in
  ubuntu)
    MAJOR="${VERSION_NUM%%.*}"
    if [ "${MAJOR:-0}" -lt 22 ]; then
      err "Ubuntu 22.04 LTS or newer is required (detected ${VERSION_NUM})."
    fi
    ;;
  debian)
    MAJOR="${VERSION_NUM%%.*}"
    if [ "${MAJOR:-0}" -lt 12 ]; then
      err "Debian 12 or newer is required (detected ${VERSION_NUM})."
    fi
    ;;
  rocky|almalinux|rhel)
    MAJOR="${VERSION_NUM%%.*}"
    if [ "${MAJOR:-0}" -lt 9 ]; then
      err "${DISTRO_ID} 9 or newer is required."
    fi
    ;;
  *)
    warn "Untested distribution '${DISTRO_ID}'. Attempting compatible installation."
    ;;
esac

# Check RAM and Disk
TOTAL_RAM_MB="$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)"
if [ "${TOTAL_RAM_MB:-0}" -lt "$MIN_RAM_MB" ]; then
  err "Insufficient RAM: ${TOTAL_RAM_MB}MB detected, minimum ${MIN_RAM_MB}MB required."
fi

AVAIL_DISK_GB="$(df -BG /var | awk 'NR==2 {gsub(/G/,"",$4); print int($4)}')"
if [ "${AVAIL_DISK_GB:-0}" -lt "$MIN_DISK_GB" ]; then
  err "Insufficient disk space in /var: ${AVAIL_DISK_GB}GB free, minimum ${MIN_DISK_GB}GB required."
fi

log "System resources OK (${TOTAL_RAM_MB}MB RAM, ${AVAIL_DISK_GB}GB free disk)."

# Install prerequisites
if command -v apt-get >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -y -qq curl git ca-certificates gnupg openssl jq >/dev/null
elif command -v dnf >/dev/null 2>&1; then
  dnf install -y -q curl git ca-certificates openssl jq >/dev/null
else
  err "Neither apt-get nor dnf found."
fi

# Install Docker Engine if not installed
if ! command -v docker >/dev/null 2>&1; then
  log "Installing Docker Engine..."
  curl -fsSL https://get.docker.com | sh
  systemctl enable --now docker
else
  log "Docker Engine already installed: $(docker --version)"
  systemctl enable --now docker || true
fi

if ! docker compose version >/dev/null 2>&1; then
  err "Docker Compose v2 plugin is required."
fi

# Create persistent directories without overwriting existing data
mkdir -p "$DOCKPILOT_ETC" "$DOCKPILOT_OPT/docker" "$DOCKPILOT_OPT/packages/cli/bin" "$DOCKPILOT_VAR"/{workspaces,backups,traefik/dynamic,traefik/acme,postgres}
chmod 700 "$DOCKPILOT_ETC" "$DOCKPILOT_VAR/backups"

# Ensure isolated Traefik proxy network exists
docker network inspect dockpilot-proxy >/dev/null 2>&1 || docker network create --driver bridge dockpilot-proxy >/dev/null

# Generate secrets safely if .env does not already exist (never overwrite initialized Postgres credentials)
ENV_FILE="${DOCKPILOT_ETC}/.env"
if [ -f "$ENV_FILE" ] && [ -f "${DOCKPILOT_VAR}/postgres/PG_VERSION" ] && [ "$FORCE_RECONFIG" -eq 1 ]; then
  warn "Existing PostgreSQL cluster detected at ${DOCKPILOT_VAR}/postgres; preserving secrets in ${ENV_FILE} despite --force."
elif [ -f "$ENV_FILE" ] && [ "$FORCE_RECONFIG" -ne 1 ]; then
  warn "Existing configuration found at ${ENV_FILE}; preserving secrets and settings."
else
  log "Generating secure credentials in ${ENV_FILE}..."
  AUTH_SECRET="$(openssl rand -hex 32)"
  MASTER_KEY="$(openssl rand -hex 32)"
  PG_PASS="$(openssl rand -hex 24)"
  PUBLIC_IP="$(curl -fsS --max-time 3 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')"

  cat > "$ENV_FILE" <<EOF
NODE_ENV=production
DOCKPILOT_VERSION=${DOCKPILOT_VERSION}
API_HOST=0.0.0.0
API_PORT=4000
API_PUBLIC_URL=http://localhost:4000
WEB_PUBLIC_URL=http://localhost:3000
INTERNAL_API_URL=http://dockpilot-api:4000
DOCKPILOT_PANEL_TRAEFIK_ENABLE=false
DOCKPILOT_PANEL_DOMAIN=
SERVER_PUBLIC_IP=${PUBLIC_IP}

POSTGRES_USER=dockpilot
POSTGRES_PASSWORD=${PG_PASS}
POSTGRES_DB=dockpilot
DATABASE_URL=postgresql://dockpilot:${PG_PASS}@dockpilot-db:5432/dockpilot

BETTER_AUTH_SECRET=${AUTH_SECRET}
BETTER_AUTH_URL=http://localhost:4000
DOCKPILOT_MASTER_KEY=${MASTER_KEY}

DOCKPILOT_BASE_DOMAIN=dockpilot.local
ACME_EMAIL=admin@example.com
TRAEFIK_PROXY_NETWORK=dockpilot-proxy
TRAEFIK_CERT_RESOLVER=letsencrypt

DOCKPILOT_DATA_DIR=${DOCKPILOT_VAR}
DOCKPILOT_WORKSPACES_DIR=${DOCKPILOT_VAR}/workspaces
DOCKPILOT_BACKUPS_DIR=${DOCKPILOT_VAR}/backups
DOCKPILOT_TRAEFIK_DYNAMIC_DIR=${DOCKPILOT_VAR}/traefik/dynamic
EOF
  chmod 600 "$ENV_FILE"
fi

# Install Traefik static configuration if absent
TRAEFIK_CFG="${DOCKPILOT_ETC}/traefik.yml"
if [ ! -f "$TRAEFIK_CFG" ] || [ "$FORCE_RECONFIG" -eq 1 ]; then
  ACME_EMAIL_VAL="$(grep '^ACME_EMAIL=' "$ENV_FILE" | cut -d= -f2- || echo 'admin@example.com')"
  cat > "$TRAEFIK_CFG" <<EOF
api:
  dashboard: false
  insecure: false

entryPoints:
  web:
    address: ":80"
  websecure:
    address: ":443"

providers:
  docker:
    exposedByDefault: false
    network: dockpilot-proxy
  file:
    directory: /etc/traefik/dynamic
    watch: true

certificatesResolvers:
  letsencrypt:
    acme:
      email: ${ACME_EMAIL_VAL}
      storage: /acme/acme.json
      httpChallenge:
        entryPoint: web
EOF
fi

touch "${DOCKPILOT_VAR}/traefik/acme/acme.json"
chmod 600 "${DOCKPILOT_VAR}/traefik/acme/acme.json"

# Install runtime Compose and CLI files (local checkout when present, otherwise versioned GitHub raw assets)
SCRIPT_PATH="${BASH_SOURCE[0]:-}"
REPO_ROOT=""
if [ -n "$SCRIPT_PATH" ]; then
  REPO_ROOT="$(if cd "$(dirname "$SCRIPT_PATH")/.." 2>/dev/null; then pwd; fi)"
fi

if [ -n "${REPO_ROOT}" ] && [ -f "${REPO_ROOT}/docker/docker-compose.yml" ] && [ -f "${REPO_ROOT}/packages/cli/bin/dockpilot.sh" ]; then
  if [ "${REPO_ROOT}" != "${DOCKPILOT_OPT}" ]; then
    log "Installing control plane runtime files from ${REPO_ROOT}..."
    cp -f "${REPO_ROOT}/docker/docker-compose.yml" "${DOCKPILOT_OPT}/docker/docker-compose.yml"
    cp -f "${REPO_ROOT}/packages/cli/bin/dockpilot.sh" "${DOCKPILOT_OPT}/packages/cli/bin/dockpilot.sh"
  fi
else
  log "Downloading DockPilot runtime manifests (ref: ${DOCKPILOT_VERSION})..."
  download_to_file \
    "${DOCKPILOT_RAW_BASE_URL}/${DOCKPILOT_VERSION}/docker/docker-compose.yml" \
    "${DOCKPILOT_OPT}/docker/docker-compose.yml"
  download_to_file \
    "${DOCKPILOT_RAW_BASE_URL}/${DOCKPILOT_VERSION}/packages/cli/bin/dockpilot.sh" \
    "${DOCKPILOT_OPT}/packages/cli/bin/dockpilot.sh"
fi

chmod +x "${DOCKPILOT_OPT}/packages/cli/bin/dockpilot.sh"
ln -sf "${DOCKPILOT_OPT}/packages/cli/bin/dockpilot.sh" /usr/local/bin/dockpilot

cat > /etc/systemd/system/dockpilot.service <<EOF
[Unit]
Description=DockPilot Application Hosting Platform
Requires=docker.service
After=docker.service network-online.target

[Service]
Type=oneshot
RemainAfterExit=yes
WorkingDirectory=${DOCKPILOT_OPT}
Environment=DOCKPILOT_ENV_FILE=${ENV_FILE}
ExecStart=/usr/bin/docker compose --env-file ${ENV_FILE} -f ${DOCKPILOT_OPT}/docker/docker-compose.yml up -d --remove-orphans
ExecStop=/usr/bin/docker compose --env-file ${ENV_FILE} -f ${DOCKPILOT_OPT}/docker/docker-compose.yml down
TimeoutStartSec=0

[Install]
WantedBy=multi-user.target
EOF

INSTALLED_TAG="$(grep '^DOCKPILOT_VERSION=' "$ENV_FILE" | head -n1 | cut -d= -f2- || true)"
if [ "$EXPLICIT_VERSION" -eq 1 ]; then
  TARGET_TAG="$DOCKPILOT_VERSION"
else
  TARGET_TAG="${INSTALLED_TAG:-$DOCKPILOT_VERSION}"
fi

log "Pulling prebuilt DockPilot container images (tag: ${TARGET_TAG})..."
if ! DOCKPILOT_VERSION="$TARGET_TAG" docker compose --env-file "${ENV_FILE}" -f "${DOCKPILOT_OPT}/docker/docker-compose.yml" pull; then
  err "Failed to pull container images. Verify network connectivity, GHCR package visibility, and DOCKPILOT_VERSION=${TARGET_TAG}."
fi

if ! DOCKPILOT_VERSION="$TARGET_TAG" docker compose --env-file "${ENV_FILE}" -f "${DOCKPILOT_OPT}/docker/docker-compose.yml" up -d --remove-orphans; then
  err "Failed to start DockPilot services."
fi

systemctl daemon-reload
systemctl enable dockpilot.service

log "Waiting for DockPilot API and Web health checks..."
API_HEALTHY=0
ATTEMPT=0
while [ "$ATTEMPT" -lt 90 ]; do
  ATTEMPT=$((ATTEMPT + 1))
  if curl -fsS http://127.0.0.1:4000/api/health >/dev/null 2>&1 && curl -fsS http://127.0.0.1:3000/ >/dev/null 2>&1; then
    API_HEALTHY=1
    log "DockPilot API and Web Dashboard are healthy!"
    break
  fi
  sleep 2
done

if [ "$API_HEALTHY" -ne 1 ]; then
  warn "DockPilot services did not pass health checks within 180s. Recent logs:"
  docker compose --env-file "${ENV_FILE}" -f "${DOCKPILOT_OPT}/docker/docker-compose.yml" logs --tail=50 dockpilot-api dockpilot-web || true
  err "Installation finished with unhealthy services. Inspect logs with 'dockpilot logs'."
fi

if [ "$TARGET_TAG" != "$INSTALLED_TAG" ] && [ -f "$ENV_FILE" ]; then
  TMP_ENV="${ENV_FILE}.tmp.$$"
  grep -v '^DOCKPILOT_VERSION=' "$ENV_FILE" > "$TMP_ENV" || true
  printf 'DOCKPILOT_VERSION=%s\n' "$TARGET_TAG" >> "$TMP_ENV"
  chmod 600 "$TMP_ENV"
  mv -f "$TMP_ENV" "$ENV_FILE"
fi

# Firewall guidance
if command -v ufw >/dev/null 2>&1; then
  log "Firewall guidance (UFW detected):"
  log "  Recommended: ufw allow 22/tcp && ufw allow 80/tcp && ufw allow 443/tcp"
  log "  Do NOT expose port 5432 publicly."
fi

log "Installation complete! Run 'dockpilot launch' to view connection details."
