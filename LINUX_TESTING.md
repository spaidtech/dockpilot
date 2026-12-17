# DockPilot Ubuntu 24.04 Linux Deployment & Verification Guide

This guide covers verifying and running DockPilot on a fresh **Ubuntu 24.04 LTS** VPS (such as an Azure VM).

## 1. Firewall & Security Baseline (Azure NSG + UFW)

Open only the required public ports in Azure Network Security Group and UFW:

- `22/tcp` (SSH)
- `80/tcp` (HTTP / Let's Encrypt ACME HTTP-01 challenge)
- `443/tcp` (HTTPS via Traefik)

Do **not** open `3000`, `4000`, `5432`, or `2375`/`2376` publicly. DockPilot binds the dashboard (`127.0.0.1:3000`) and API (`127.0.0.1:4000`) to loopback by default so you connect securely over an SSH tunnel (or enable `DOCKPILOT_PANEL_TRAEFIK_ENABLE=true` with a DNS-verified `DOCKPILOT_PANEL_DOMAIN` for HTTPS panel access).

## 2. Preflight Check (Before Installing)

```bash
sudo bash scripts/linux-preflight.sh
```

This checks Ubuntu version, CPU architecture, RAM, disk space, system utilities, port conflicts, Docker/Compose status, and secret/network configuration.

## 3. Install DockPilot

```bash
sudo bash install/install.sh
```

After installation completes:

```bash
sudo systemctl status dockpilot
dockpilot status
dockpilot launch
```

## 4. Connect Safely via SSH Tunnel

From your local workstation:

```bash
ssh -L 3000:127.0.0.1:3000 -L 4000:127.0.0.1:4000 <user>@<YOUR_VPS_IP>
```

Open `http://localhost:3000` in your browser (or launch the DockPilot Desktop Client), complete `/setup` to create the Instance Owner account, and inspect the Overview dashboard.

## 5. Run Real Linux & Docker Integration Tests

If you want to run the TypeScript/Node test suites (`pnpm test` and `pnpm test:docker`) directly on the Ubuntu host, ensure Node.js 22+ and `pnpm` are installed on the host, then run:

```bash
sudo bash scripts/linux-test.sh
```

## 6. First End-to-End Acceptance Milestone (React + Vite)

1. Sign in as Instance Owner.
2. Go to **Projects -> New Project -> Static Website**.
3. Connect GitHub (or paste a public React + Vite HTTPS GitHub repository URL) and select the `main` branch.
4. Review the repository analysis (`React + Vite`, build command, output directory `dist`).
5. Select **No Database** (or **Managed PostgreSQL** for full-stack).
6. Click **DEPLOY** and watch live WebSocket build/deploy/health-check logs.
7. Verify the live URL responds through Traefik, then test **Restart Recovery**:
   ```bash
   sudo systemctl restart dockpilot
   dockpilot status
   ```
   Confirm both DockPilot services and your deployed application container remain intact.
