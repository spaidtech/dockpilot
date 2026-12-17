#!/usr/bin/env bash
set -euo pipefail

OPT_DIR="${DOCKPILOT_OPT_DIR:-/opt/dockpilot}"
COMPOSE_FILE="${DOCKPILOT_COMPOSE_FILE:-${OPT_DIR}/docker/docker-compose.yml}"
ENV_FILE="${DOCKPILOT_ENV_FILE:-/etc/dockpilot/.env}"

compose_cmd() {
  if [ -f "$ENV_FILE" ]; then
    docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"
  else
    docker compose -f "$COMPOSE_FILE" "$@"
  fi
}

cmd="${1:-status}"
shift || true

case "$cmd" in
  launch)
    WEB_URL="http://localhost:3000"
    SERVER_HOST="your-server-ip"
    if [ -f "$ENV_FILE" ]; then
      VAL_WEB="$(grep '^WEB_PUBLIC_URL=' "$ENV_FILE" | head -n1 | cut -d= -f2- || true)"
      [ -n "$VAL_WEB" ] && WEB_URL="$VAL_WEB"
      VAL_IP="$(grep '^SERVER_PUBLIC_IP=' "$ENV_FILE" | head -n1 | cut -d= -f2- || true)"
      [ -n "$VAL_IP" ] && SERVER_HOST="$VAL_IP"
    fi

    IS_SSH=0
    if [ -n "${SSH_CONNECTION:-}" ] || [ -n "${SSH_CLIENT:-}" ] || [ -n "${SSH_TTY:-}" ]; then
      IS_SSH=1
    fi

    if [ "$IS_SSH" -eq 0 ] && { [ -n "${DISPLAY:-}" ] || [ -n "${WAYLAND_DISPLAY:-}" ]; } && command -v dockpilot-desktop >/dev/null 2>&1; then
      echo "Launching DockPilot Desktop Client..."
      exec dockpilot-desktop "$WEB_URL"
    fi

    echo "DockPilot Server is running in headless mode."
    echo ""
    echo "Dashboard URL: ${WEB_URL}"
    echo "SSH Tunnel (recommended; control plane binds 127.0.0.1 only):"
    echo "  ssh -L 3000:127.0.0.1:3000 -L 4000:127.0.0.1:4000 root@${SERVER_HOST}"
    echo "  Then open http://localhost:3000 in your browser or connect via the DockPilot Desktop Client."
    ;;

  status)
    compose_cmd ps
    ;;

  logs)
    compose_cmd logs -f --tail 100 "$@"
    ;;

  restart)
    compose_cmd restart
    ;;

  update)
    if [ -d "${OPT_DIR}/.git" ]; then
      git -C "${OPT_DIR}" pull --ff-only
    fi
    compose_cmd up -d --build
    ;;

  uninstall)
    PURGE_DATA=0
    CONFIRM_PURGE=0
    for arg in "$@"; do
      case "$arg" in
        --purge-data) PURGE_DATA=1 ;;
        --confirm-purge) CONFIRM_PURGE=1 ;;
      esac
    done

    if [ "$PURGE_DATA" -eq 1 ] && [ "$CONFIRM_PURGE" -ne 1 ]; then
      echo "Refusing to purge persistent data without --confirm-purge." >&2
      exit 1
    fi

    if [ -f "$COMPOSE_FILE" ]; then
      if [ "$PURGE_DATA" -eq 1 ] && [ "$CONFIRM_PURGE" -eq 1 ]; then
        compose_cmd down --volumes
      else
        compose_cmd down
      fi
    fi

    if [ "$PURGE_DATA" -eq 1 ] && [ "$CONFIRM_PURGE" -eq 1 ]; then
      echo "Removing /var/lib/dockpilot and /etc/dockpilot..."
      rm -rf /var/lib/dockpilot /etc/dockpilot
    else
      echo "DockPilot services stopped. Persistent application data in /var/lib/dockpilot was preserved."
    fi
    ;;

  *)
    echo "Usage: dockpilot <launch|status|logs|restart|update|uninstall>"
    exit 1
    ;;
esac
