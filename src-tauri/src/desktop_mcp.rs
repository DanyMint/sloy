use serde_json::{json, Value};
use sloy_core::mcp::{Bridge, Work};
use tauri::State;

pub struct DesktopMcp(pub Option<Bridge>);

#[tauri::command]
pub fn mcp_configure(
    state: State<DesktopMcp>,
    enabled: bool,
    allow_create: bool,
    token: String,
) -> Result<(), String> {
    let bridge = state.0.as_ref().ok_or("Local MCP bridge is unavailable.")?;
    bridge.configure(enabled, allow_create, &token)
}

#[tauri::command]
pub fn mcp_next(state: State<DesktopMcp>) -> Option<Work> {
    state.0.as_ref().and_then(Bridge::next)
}

#[tauri::command]
pub fn mcp_finish(state: State<DesktopMcp>, id: u64, ok: bool, value: Value) {
    if let Some(bridge) = &state.0 {
        bridge.finish(id, ok, value);
    }
}

#[tauri::command]
pub fn mcp_status(state: State<DesktopMcp>) -> Value {
    match &state.0 {
        Some(bridge) => bridge.status(),
        None => json!({"enabled":false,"active":{},"events":[],"unavailable":true}),
    }
}

#[tauri::command]
pub fn mcp_client_command(state: State<DesktopMcp>, client: String) -> Result<Value, String> {
    if !["codex", "claude", "opencode"].contains(&client.as_str()) {
        return Err("Unknown MCP client.".into());
    }
    let bridge = state.0.as_ref().ok_or("Local MCP bridge is unavailable.")?;
    // AppImages mount their binary at an ephemeral path; configure the stable launcher.
    #[cfg(target_os = "linux")]
    let launcher = std::env::var_os("APPIMAGE").map(std::path::PathBuf::from);
    #[cfg(not(target_os = "linux"))]
    let launcher: Option<std::path::PathBuf> = None;
    let exe = match launcher {
        Some(path) => path,
        None => std::env::current_exe().map_err(|err| err.to_string())?,
    };
    Ok(json!({
        "command": exe,
        "args": ["--mcp", &bridge.endpoint_path().to_string_lossy(), &client]
    }))
}
