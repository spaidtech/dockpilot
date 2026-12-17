# DockPilot Desktop SSH Setup Guide

**DockPilot Desktop** (Tauri 2 + React + Rust) is the primary management UI on your local workstation (Windows / macOS / Linux). It connects strictly through an authenticated SSH local port-forwarding tunnel to `127.0.0.1:4000` on your Linux VPS.

## 1. Prerequisites on Workstation

- OpenSSH client binaries available in `PATH`:
  - `ssh`
  - `ssh-keyscan`
  - `ssh-keygen`
  - *Windows 11 / 10*: Built-in Windows OpenSSH Client (`C:\Windows\System32\OpenSSH\`) provides all three binaries. Verify in PowerShell:
    ```powershell
    ssh -V
    where.exe ssh ssh-keyscan ssh-keygen
    ```
- An SSH key pair (`ed25519` recommended) authorized in `~/.ssh/authorized_keys` on the Linux VPS.

## 2. Authentication Modes

### Mode A: SSH Private Key File (`key_file`)
1. Open DockPilot Desktop.
2. Fill in:
   - **Server Name**: e.g. `Production Ubuntu VPS`
   - **Server IP or Hostname**: e.g. `203.0.113.10`
   - **SSH Port**: `22` (or your custom SSH port)
   - **SSH Username**: e.g. `ubuntu`
   - **Local Tunnel Port**: `44000` (must be >= `1024`; change if connecting to multiple servers)
   - **Authentication**: `SSH Private Key File`
   - **Private Key File Path**: e.g. `C:\Users\you\.ssh\id_ed25519`
3. Your private key path is referenced directly by native `ssh -i <path>`; private key contents are never read by or passed to React.

> Note: `BatchMode=yes` is enforced by `spawn_ssh_tunnel` (`apps/desktop/src-tauri/src/ssh_manager.rs`), meaning SSH cannot prompt interactively for a passphrase. If your private key uses a passphrase, load it into `ssh-agent` and use **Mode B (SSH Agent)**.

### Mode B: SSH Agent (`agent`)
1. On Windows, ensure the `OpenSSH Authentication Agent` (`ssh-agent`) service is running and load your key:
   ```powershell
   Start-Service ssh-agent
   ssh-add C:\Users\you\.ssh\id_ed25519
   ssh-add -l
   ```
2. Select **Authentication -> SSH Agent** in DockPilot Desktop.

## 3. Host-Key Verification Workflow

DockPilot Desktop never enables `StrictHostKeyChecking=no` and never auto-trusts unknown keys:
1. On **Connect via SSH Tunnel**, Rust executes `inspect_ssh_host_key`, running `ssh-keyscan -p <port> -T 5 -t ed25519,rsa <host>` and `ssh-keygen -lf -`.
2. Status **Unknown**: Desktop displays the server's key type (`ssh-ed25519` / `ssh-rsa`) and `SHA256:...` fingerprint. Verify it against your VPS console (`ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`) and click **Trust Host Key & Connect**, which appends it to `~/.dockpilot-desktop/known_hosts`.
3. Status **Changed**: Connection is **blocked** with a MITM security alert showing both stored and scanned fingerprints. Only remove the stale entry from `~/.dockpilot-desktop/known_hosts` if you intentionally rebuilt or re-imaged the VPS.

## 4. Signing In Over the Tunnel

Once connected (`127.0.0.1:44000 -> 127.0.0.1:4000`), sign in using your DockPilot user email and password:
- Better Auth `bearer()` issues an in-memory session token via `set-auth-token` header alongside cookie auth.
- Token state stays in React memory (`sessionToken`) and is cleared immediately on Sign out or Disconnect.

## 5. Browser Fallback Dashboard via Manual SSH Tunnel

If you want to access the full **DockPilot Web** dashboard directly in a browser:

```bash
ssh -N -L 3000:127.0.0.1:3000 -L 4000:127.0.0.1:4000 ubuntu@203.0.113.10
```

Then open `http://localhost:3000` locally.
