#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# DockPilot Ubuntu 24.04 Preflight Verification Script
# ==============================================================================

PASS=0
WARN=0
FAIL=0

ok()   { printf "\033[1;32m[PASS]\033[0m %s\n" "$*"; PASS=$((PASS + 1)); }
warn() { printf "\033[1;33m[WARN]\033[0m %s\n" "$*"; WARN=$((WARN + 1)); }
fail() { printf "\033[1;31m[FAIL]\033[0m %s\n" "$*"; FAIL=$((FAIL + 1)); }

echo "=== DockPilot Linux Preflight Check ==="

# 1. OS & Ubuntu version
if [ "$(uname -s)" != "Linux" ]; then
  fail "OS is not Linux ($(uname -s))"
elif [ -f /etc/os-release ]; then
  # shellcheck disable=SC1091
  . /etc/os-release
  if [ "${ID:-}" = "ubuntu" ]; then
    MAJOR="${VERSION_ID%%.*}"
    if [ "${MAJOR:-0}" -ge 22 ]; then
      ok "Supported Ubuntu version detected: ${PRETTY_NAME:-$VERSION_ID}"
    else
      fail "Ubuntu 22.04+ required (detected ${VERSION_ID:-unknown})"
    fi
  else
    warn "Detected Linux distro '${ID:-unknown}' (primary target is Ubuntu 24.04)"
  fi
else
  fail "/etc/os-release missing"
fi

# 2. CPU Architecture
ARCH="$(uname -m)"
case "$ARCH" in
  x86_64|amd64|aarch64|arm64) ok "Supported architecture: ${ARCH}" ;;
  *) fail "Unsupported architecture: ${ARCH}" ;;
esac

# 3. RAM & Disk
TOTAL_RAM_MB="$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)"
if [ "${TOTAL_RAM_MB:-0}" -ge 950 ]; then
  ok "Available RAM: ${TOTAL_RAM_MB} MB (>= 950 MB minimum)"
else
  fail "Insufficient RAM: ${TOTAL_RAM_MB:-0} MB (< 950 MB minimum)"
fi

AVAIL_DISK_GB="$(df -BG /var | awk 'NR==2 {gsub(/G/,"",$4); print int($4)}')"
if [ "${AVAIL_DISK_GB:-0}" -ge 8 ]; then
  ok "Free disk space on /var: ${AVAIL_DISK_GB} GB (>= 8 GB minimum)"
else
  fail "Insufficient disk space on /var: ${AVAIL_DISK_GB:-0} GB (< 8 GB minimum)"
fi

# 4. System utilities
for util in curl git openssl jq awk ss; do
  if command -v "$util" >/dev/null 2>&1; then
    ok "Utility installed: ${util}"
  else
    warn "Utility missing (installer will install apt packages except ss/iproute2): ${util}"
  fi
done

# 5. Docker Engine & Docker Compose v2
if command -v docker >/dev/null 2>&1; then
  if docker info >/dev/null 2>&1; then
    ok "Docker daemon reachable: $(docker --version)"
  else
    fail "Docker binary installed but daemon not reachable (check permissions or systemctl status docker)"
  fi
  if docker compose version >/dev/null 2>&1; then
    ok "Docker Compose v2 available: $(docker compose version --short 2>/dev/null || echo ok)"
  else
    fail "Docker Compose v2 plugin missing"
  fi
else
  warn "Docker Engine not yet installed (install/install.sh will install it)"
fi

# 6. Security & Port checks
if command -v ss >/dev/null 2>&1; then
  LISTENERS="$(ss -tuln 2>/dev/null || true)"
  for port in 80 443; do
    if echo "$LISTENERS" | grep -qE "[:.]${port}[[:space:]]"; then
      warn "Port ${port} already has an active listener (expected if DockPilot Traefik is already running)"
    else
      ok "Port ${port} is free for Traefik"
    fi
  done

  if echo "$LISTENERS" | grep -qE "0\.0\.0\.0:(2375|2376)[[:space:]]"; then
    fail "Insecure public Docker daemon TCP port (2375/2376) is listening!"
  else
    ok "Docker daemon is not exposed on public TCP ports 2375/2376"
  fi

  if echo "$LISTENERS" | grep -qE "0\.0\.0\.0:(3000|4000|5432)[[:space:]]"; then
    fail "Internal service port (3000, 4000, or 5432) is bound publicly on 0.0.0.0!"
  else
    ok "Ports 3000, 4000, and 5432 are not exposed publicly on 0.0.0.0"
  fi
fi

# 7. Environment configuration check (values never printed)
ENV_FILE=""
if [ -f /etc/dockpilot/.env ]; then
  ENV_FILE="/etc/dockpilot/.env"
elif [ -f .env ]; then
  ENV_FILE=".env"
fi

if [ -n "$ENV_FILE" ]; then
  ok "Found environment file: ${ENV_FILE}"
  for var in DATABASE_URL BETTER_AUTH_SECRET DOCKPILOT_MASTER_KEY DOCKPILOT_BASE_DOMAIN; do
    VAL="$(grep "^${var}=" "$ENV_FILE" | head -n1 | cut -d= -f2- || true)"
    if [ -n "$VAL" ]; then
      ok "Env variable configured: ${var}"
    else
      fail "Missing or empty env variable in ${ENV_FILE}: ${var}"
    fi
  done
else
  warn "No /etc/dockpilot/.env or .env found yet (install/install.sh generates /etc/dockpilot/.env)"
fi

echo ""
echo "Preflight summary: PASS=${PASS} WARN=${WARN} FAIL=${FAIL}"
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
