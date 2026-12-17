#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# DockPilot Real Linux & Docker Integration Test Runner
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "$REPO_ROOT"

PASS=0
FAIL=0
SKIP=0

report_pass() { printf "\033[1;32m[PASS]\033[0m %s\n" "$*"; PASS=$((PASS + 1)); }
report_fail() { printf "\033[1;31m[FAIL]\033[0m %s\n" "$*"; FAIL=$((FAIL + 1)); }
report_skip() { printf "\033[1;33m[SKIP]\033[0m %s\n" "$*"; SKIP=$((SKIP + 1)); }

echo "=== 1. Preflight Checks ==="
if bash "${SCRIPT_DIR}/linux-preflight.sh"; then
  report_pass "Linux preflight checks"
else
  report_fail "Linux preflight checks"
fi

echo ""
echo "=== 2. Node.js Build, Typecheck & Unit/API Tests ==="
if command -v node >/dev/null 2>&1 && command -v pnpm >/dev/null 2>&1; then
  if pnpm build; then report_pass "pnpm build"; else report_fail "pnpm build"; fi
  if pnpm typecheck; then report_pass "pnpm typecheck"; else report_fail "pnpm typecheck"; fi
  if pnpm test; then report_pass "pnpm test (unit + PGlite API integration)"; else report_fail "pnpm test"; fi

  echo ""
  echo "=== 3. Real Docker Engine Integration Tests ==="
  if docker info >/dev/null 2>&1; then
    if pnpm test:docker; then
      report_pass "pnpm test:docker (real image build, container lifecycle, networking, health check, Postgres volume, backup/restore)"
    else
      report_fail "pnpm test:docker"
    fi
  else
    report_fail "Docker daemon unreachable; cannot run real Docker integration tests"
  fi
else
  report_skip "Host Node.js/pnpm not installed; skipping workspace build/test on host"
fi

echo ""
echo "=== 4. Live Control Plane Service Verification (if installed) ==="
if systemctl list-unit-files 2>/dev/null | grep -q '^dockpilot.service'; then
  if curl -fsS http://127.0.0.1:4000/api/health >/dev/null 2>&1; then
    report_pass "dockpilot-api health endpoint (http://127.0.0.1:4000/api/health)"
  else
    report_fail "dockpilot-api health endpoint unreachable"
  fi

  if curl -fsS http://127.0.0.1:3000/ >/dev/null 2>&1; then
    report_pass "dockpilot-web dashboard reachable (http://127.0.0.1:3000/)"
  else
    report_fail "dockpilot-web dashboard unreachable"
  fi

  if docker ps --format '{{.Names}}' | grep -q '^dockpilot-traefik$'; then
    report_pass "dockpilot-traefik container running"
  else
    report_fail "dockpilot-traefik container not running"
  fi

  if docker exec dockpilot-db pg_isready -U dockpilot >/dev/null 2>&1; then
    report_pass "dockpilot-db PostgreSQL ready"
  else
    report_fail "dockpilot-db PostgreSQL not ready"
  fi
else
  report_skip "dockpilot.service not installed yet; run 'sudo bash install/install.sh' first"
fi

echo ""
echo "=== Linux Test Summary: PASS=${PASS} SKIP=${SKIP} FAIL=${FAIL} ==="
if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
