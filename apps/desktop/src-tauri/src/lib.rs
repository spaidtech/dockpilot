mod ssh_manager;

use serde::Serialize;
use ssh_manager::{
    desktop_data_dir, evaluate_known_hosts_content, load_profiles, probe_local_api_health,
    save_profiles, scan_server_host_key, spawn_ssh_tunnel, upsert_trusted_host_key,
    validate_host_or_user, ActiveTunnel, HostKeyCheckResult, ServerProfile,
};
use std::fs;
use std::sync::Mutex;
use tauri::State;

struct DesktopState {
    tunnel: Mutex<Option<ActiveTunnel>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TunnelStatusResponse {
    connected: bool,
    profile_id: Option<String>,
    local_port: Option<u16>,
    api_base_url: Option<String>,
    healthy: bool,
}

#[tauri::command]
fn list_server_profiles() -> Vec<ServerProfile> {
    load_profiles(&desktop_data_dir().join("servers.json"))
}

#[tauri::command]
fn save_server_profile(profile: ServerProfile) -> Result<Vec<ServerProfile>, String> {
    validate_host_or_user(&profile.host, "host")?;
    validate_host_or_user(&profile.username, "username")?;
    let path = desktop_data_dir().join("servers.json");
    let mut profiles = load_profiles(&path);
    profiles.retain(|p| p.id != profile.id);
    profiles.insert(0, profile);
    save_profiles(&path, &profiles)?;
    Ok(profiles)
}

#[tauri::command]
fn delete_server_profile(profile_id: String) -> Result<Vec<ServerProfile>, String> {
    let path = desktop_data_dir().join("servers.json");
    let mut profiles = load_profiles(&path);
    profiles.retain(|p| p.id != profile_id);
    save_profiles(&path, &profiles)?;
    Ok(profiles)
}

#[tauri::command]
fn inspect_ssh_host_key(host: String, ssh_port: u16) -> Result<HostKeyCheckResult, String> {
    let (scanned_line, scanned_fp) = scan_server_host_key(&host, ssh_port)?;
    let kh_path = desktop_data_dir().join("known_hosts");
    let kh_text = fs::read_to_string(&kh_path).unwrap_or_default();
    Ok(evaluate_known_hosts_content(
        &kh_text,
        &host,
        ssh_port,
        &scanned_line,
        &scanned_fp,
    ))
}

#[tauri::command]
fn trust_ssh_host_key(public_key_line: String) -> Result<(), String> {
    let kh_path = desktop_data_dir().join("known_hosts");
    upsert_trusted_host_key(&kh_path, &public_key_line)
}

#[tauri::command]
fn connect_ssh_tunnel(
    state: State<'_, DesktopState>,
    profile: ServerProfile,
) -> Result<TunnelStatusResponse, String> {
    let mut guard = state
        .tunnel
        .lock()
        .map_err(|_| "State lock poisoned".to_string())?;
    if let Some(mut old) = guard.take() {
        let _ = old.child.kill();
        let _ = old.child.wait();
    }

    let kh_path = desktop_data_dir().join("known_hosts");
    let tunnel = spawn_ssh_tunnel(&profile, &kh_path)?;
    let port = tunnel.local_port;
    let id = tunnel.profile_id.clone();
    *guard = Some(tunnel);

    Ok(TunnelStatusResponse {
        connected: true,
        profile_id: Some(id),
        local_port: Some(port),
        api_base_url: Some(format!("http://127.0.0.1:{port}")),
        healthy: true,
    })
}

#[tauri::command]
fn disconnect_ssh_tunnel(state: State<'_, DesktopState>) -> Result<TunnelStatusResponse, String> {
    let mut guard = state
        .tunnel
        .lock()
        .map_err(|_| "State lock poisoned".to_string())?;
    if let Some(mut active) = guard.take() {
        let _ = active.child.kill();
        let _ = active.child.wait();
    }
    Ok(TunnelStatusResponse {
        connected: false,
        profile_id: None,
        local_port: None,
        api_base_url: None,
        healthy: false,
    })
}

#[tauri::command]
fn get_tunnel_status(state: State<'_, DesktopState>) -> TunnelStatusResponse {
    let mut guard = match state.tunnel.lock() {
        Ok(g) => g,
        Err(_) => {
            return TunnelStatusResponse {
                connected: false,
                profile_id: None,
                local_port: None,
                api_base_url: None,
                healthy: false,
            };
        }
    };

    if let Some(active) = guard.as_mut() {
        if let Ok(None) = active.child.try_wait() {
            let healthy = probe_local_api_health(active.local_port);
            return TunnelStatusResponse {
                connected: true,
                profile_id: Some(active.profile_id.clone()),
                local_port: Some(active.local_port),
                api_base_url: Some(format!("http://127.0.0.1:{}", active.local_port)),
                healthy,
            };
        }
        *guard = None;
    }

    TunnelStatusResponse {
        connected: false,
        profile_id: None,
        local_port: None,
        api_base_url: None,
        healthy: false,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(DesktopState {
            tunnel: Mutex::new(None),
        })
        .invoke_handler(tauri::generate_handler![
            list_server_profiles,
            save_server_profile,
            delete_server_profile,
            inspect_ssh_host_key,
            trust_ssh_host_key,
            connect_ssh_tunnel,
            disconnect_ssh_tunnel,
            get_tunnel_status
        ])
        .run(tauri::generate_context!())
        .expect("error while running DockPilot desktop client");
}
