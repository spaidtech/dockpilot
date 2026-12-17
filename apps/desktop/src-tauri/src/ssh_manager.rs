use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

fn apply_platform_flags(cmd: &mut Command) {
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    {
        let _ = cmd;
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerProfile {
    pub id: String,
    pub name: String,
    pub host: String,
    pub ssh_port: u16,
    pub username: String,
    pub auth_mode: String, // "key_file" | "agent"
    pub private_key_path: Option<String>,
    pub local_port: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum HostKeyStatus {
    Trusted,
    Unknown,
    Changed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostKeyCheckResult {
    pub status: HostKeyStatus,
    pub host_entry: String,
    pub key_type: String,
    pub fingerprint: String,
    pub stored_fingerprint: Option<String>,
    pub public_key_line: String,
}

pub struct ActiveTunnel {
    pub profile_id: String,
    pub local_port: u16,
    pub child: Child,
}

pub fn format_known_hosts_entry(host: &str, ssh_port: u16) -> String {
    if ssh_port == 22 {
        host.trim().to_string()
    } else {
        format!("[{}]:{}", host.trim(), ssh_port)
    }
}

pub fn validate_host_or_user(value: &str, field: &str) -> Result<String, String> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.len() > 253 {
        return Err(format!("{field} is invalid"));
    }
    if trimmed.starts_with('-') {
        return Err(format!("{field} cannot start with '-'"));
    }
    if trimmed
        .chars()
        .any(|c| c.is_whitespace() || c == '\0' || c == ';' || c == '&' || c == '|')
    {
        return Err(format!("{field} contains disallowed characters"));
    }
    Ok(trimmed.to_string())
}

pub fn evaluate_known_hosts_content(
    known_hosts_text: &str,
    host: &str,
    ssh_port: u16,
    scanned_line: &str,
    scanned_fingerprint: &str,
) -> HostKeyCheckResult {
    let target_entry = format_known_hosts_entry(host, ssh_port);
    let mut parts = scanned_line.split_whitespace();
    let _host_col = parts.next().unwrap_or("");
    let key_type = parts.next().unwrap_or("unknown").to_string();
    let key_data = parts.next().unwrap_or("").to_string();
    let normalized_line = format!("{} {} {}", target_entry, key_type, key_data);

    for raw_line in known_hosts_text.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() < 3 {
            continue;
        }
        let hosts_col = cols[0];
        let entry_matches = hosts_col.split(',').any(|h| h == target_entry);
        if !entry_matches {
            continue;
        }

        if cols[1] == key_type && cols[2] == key_data {
            return HostKeyCheckResult {
                status: HostKeyStatus::Trusted,
                host_entry: target_entry,
                key_type,
                fingerprint: scanned_fingerprint.to_string(),
                stored_fingerprint: Some(scanned_fingerprint.to_string()),
                public_key_line: normalized_line,
            };
        }

        let stored_fp = compute_fingerprint_via_ssh_keygen(line)
            .unwrap_or_else(|_| "stored-key-mismatch".to_string());
        return HostKeyCheckResult {
            status: HostKeyStatus::Changed,
            host_entry: target_entry,
            key_type,
            fingerprint: scanned_fingerprint.to_string(),
            stored_fingerprint: Some(stored_fp),
            public_key_line: normalized_line,
        };
    }

    HostKeyCheckResult {
        status: HostKeyStatus::Unknown,
        host_entry: target_entry,
        key_type,
        fingerprint: scanned_fingerprint.to_string(),
        stored_fingerprint: None,
        public_key_line: normalized_line,
    }
}

pub fn compute_fingerprint_via_ssh_keygen(key_line: &str) -> Result<String, String> {
    let mut cmd = Command::new("ssh-keygen");
    apply_platform_flags(&mut cmd);
    let mut child = cmd
        .args(["-lf", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to invoke ssh-keygen: {e}"))?;

    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(format!("{key_line}\n").as_bytes())
            .map_err(|e| format!("Failed writing key to ssh-keygen: {e}"))?;
    }

    let output = child
        .wait_with_output()
        .map_err(|e| format!("ssh-keygen execution failed: {e}"))?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let fp = stdout
        .split_whitespace()
        .nth(1)
        .unwrap_or(stdout.trim())
        .to_string();
    Ok(fp)
}

pub fn scan_server_host_key(host: &str, ssh_port: u16) -> Result<(String, String), String> {
    if ssh_port == 0 {
        return Err("SSH port must be between 1 and 65535".to_string());
    }
    let safe_host = validate_host_or_user(host, "host")?;
    let port_str = ssh_port.to_string();
    let mut cmd = Command::new("ssh-keyscan");
    apply_platform_flags(&mut cmd);
    let output = cmd
        .args(["-p", &port_str, "-T", "5", "-t", "ed25519,rsa", &safe_host])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| format!("Failed to execute ssh-keyscan: {e}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    let key_line = stdout
        .lines()
        .map(|l| l.trim())
        .find(|l| !l.is_empty() && !l.starts_with('#'))
        .ok_or_else(|| {
            let err = String::from_utf8_lossy(&output.stderr).trim().to_string();
            if err.is_empty() {
                "Server did not return an SSH host key".to_string()
            } else {
                format!("ssh-keyscan failed: {err}")
            }
        })?
        .to_string();

    let fp = compute_fingerprint_via_ssh_keygen(&key_line)?;
    Ok((key_line, fp))
}

pub fn upsert_trusted_host_key(
    known_hosts_path: &Path,
    public_key_line: &str,
) -> Result<(), String> {
    if let Some(parent) = known_hosts_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed creating known_hosts dir: {e}"))?;
    }
    let existing = fs::read_to_string(known_hosts_path).unwrap_or_default();
    let target_host = public_key_line.split_whitespace().next().unwrap_or("");
    let mut filtered: Vec<String> = existing
        .lines()
        .filter(|l| {
            let trimmed = l.trim();
            if trimmed.is_empty() {
                return false;
            }
            trimmed.split_whitespace().next().unwrap_or("") != target_host
        })
        .map(|l| l.to_string())
        .collect();
    filtered.push(public_key_line.trim().to_string());
    fs::write(known_hosts_path, format!("{}\n", filtered.join("\n")))
        .map_err(|e| format!("Failed writing known_hosts: {e}"))
}

pub fn spawn_ssh_tunnel(
    profile: &ServerProfile,
    known_hosts_path: &Path,
) -> Result<ActiveTunnel, String> {
    if profile.ssh_port == 0 {
        return Err("SSH port must be between 1 and 65535".to_string());
    }
    if profile.local_port < 1024 {
        return Err("Local tunnel port must be 1024 or higher".to_string());
    }
    let safe_host = validate_host_or_user(&profile.host, "host")?;
    let safe_user = validate_host_or_user(&profile.username, "username")?;

    if !known_hosts_path.exists() {
        return Err("SSH host key has not been verified yet".to_string());
    }

    let (scanned_line, scanned_fp) = scan_server_host_key(&safe_host, profile.ssh_port)?;
    let kh_text = fs::read_to_string(known_hosts_path).unwrap_or_default();
    let check = evaluate_known_hosts_content(
        &kh_text,
        &safe_host,
        profile.ssh_port,
        &scanned_line,
        &scanned_fp,
    );
    match check.status {
        HostKeyStatus::Trusted => {}
        HostKeyStatus::Unknown => {
            return Err(
                "Unknown SSH host key. Verify and trust the fingerprint before connecting."
                    .to_string(),
            );
        }
        HostKeyStatus::Changed => {
            return Err(format!(
                "SECURITY WARNING: SSH host key for {} has CHANGED! Expected {}, got {}. Connection blocked.",
                check.host_entry,
                check.stored_fingerprint.unwrap_or_default(),
                check.fingerprint
            ));
        }
    }

    let mut args = vec![
        "-N".to_string(),
        "-o".to_string(),
        "BatchMode=yes".to_string(),
        "-o".to_string(),
        "ExitOnForwardFailure=yes".to_string(),
        "-o".to_string(),
        "StrictHostKeyChecking=yes".to_string(),
        "-o".to_string(),
        format!(
            "UserKnownHostsFile=\"{}\"",
            known_hosts_path.to_string_lossy()
        ),
        "-o".to_string(),
        "ServerAliveInterval=15".to_string(),
        "-o".to_string(),
        "ServerAliveCountMax=3".to_string(),
        "-p".to_string(),
        profile.ssh_port.to_string(),
        "-L".to_string(),
        format!("127.0.0.1:{}:127.0.0.1:4000", profile.local_port),
    ];

    if profile.auth_mode == "key_file" {
        let key_path = profile
            .private_key_path
            .as_deref()
            .map(|p| p.trim())
            .filter(|p| !p.is_empty())
            .ok_or_else(|| {
                "Private key file path is required for key_file authentication".to_string()
            })?;
        if !Path::new(key_path).exists() {
            return Err(format!("SSH private key file not found: {key_path}"));
        }
        args.push("-o".to_string());
        args.push("IdentitiesOnly=yes".to_string());
        args.push("-i".to_string());
        args.push(key_path.to_string());
    }

    args.push(format!("{safe_user}@{safe_host}"));

    let mut cmd = Command::new("ssh");
    apply_platform_flags(&mut cmd);
    let mut child = cmd
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to start ssh tunnel process: {e}"))?;

    let deadline = Instant::now() + Duration::from_secs(12);
    while Instant::now() < deadline {
        if let Ok(Some(status)) = child.try_wait() {
            let mut err_msg = String::new();
            if let Some(mut stderr) = child.stderr.take() {
                let _ = stderr.read_to_string(&mut err_msg);
            }
            return Err(format!("SSH tunnel exited ({status}): {}", err_msg.trim()));
        }

        if probe_local_api_health(profile.local_port) {
            return Ok(ActiveTunnel {
                profile_id: profile.id.clone(),
                local_port: profile.local_port,
                child,
            });
        }
        std::thread::sleep(Duration::from_millis(250));
    }

    let _ = child.kill();
    Err("Timed out waiting for SSH tunnel to forward 127.0.0.1:4000".to_string())
}

pub fn probe_local_api_health(local_port: u16) -> bool {
    let addr = format!("127.0.0.1:{local_port}");
    if let Ok(mut stream) =
        TcpStream::connect_timeout(&addr.parse().unwrap(), Duration::from_millis(500))
    {
        let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
        let req = format!(
            "GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:{local_port}\r\nConnection: close\r\n\r\n"
        );
        if stream.write_all(req.as_bytes()).is_ok() {
            let mut buf = [0u8; 256];
            if let Ok(n) = stream.read(&mut buf) {
                let text = String::from_utf8_lossy(&buf[..n]);
                return text.contains("200 OK");
            }
        }
    }
    false
}

pub fn load_profiles(path: &Path) -> Vec<ServerProfile> {
    fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn save_profiles(path: &Path, profiles: &[ServerProfile]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed creating config dir: {e}"))?;
    }
    let json = serde_json::to_string_pretty(profiles).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| format!("Failed saving profiles: {e}"))
}

pub fn desktop_data_dir() -> PathBuf {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    home.join(".dockpilot-desktop")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_known_hosts_entry_with_non_default_port() {
        assert_eq!(format_known_hosts_entry("10.0.0.5", 22), "10.0.0.5");
        assert_eq!(
            format_known_hosts_entry("10.0.0.5", 2222),
            "[10.0.0.5]:2222"
        );
    }

    #[test]
    fn detects_unknown_trusted_and_changed_host_keys() {
        let key1 = "203.0.113.10 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKeyOne";
        let key2 = "203.0.113.10 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKeyTwo";

        let unknown = evaluate_known_hosts_content("", "203.0.113.10", 22, key1, "SHA256:fp1");
        assert_eq!(unknown.status, HostKeyStatus::Unknown);

        let trusted = evaluate_known_hosts_content(key1, "203.0.113.10", 22, key1, "SHA256:fp1");
        assert_eq!(trusted.status, HostKeyStatus::Trusted);

        let changed = evaluate_known_hosts_content(key1, "203.0.113.10", 22, key2, "SHA256:fp2");
        assert_eq!(changed.status, HostKeyStatus::Changed);
    }

    #[test]
    fn rejects_command_injection_in_ssh_fields() {
        assert!(validate_host_or_user("-oProxyCommand=evil", "host").is_err());
        assert!(validate_host_or_user("host;rm -rf /", "host").is_err());
        assert!(validate_host_or_user("ubuntu", "username").is_ok());
    }
}
