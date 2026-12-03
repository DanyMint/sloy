use serde_json::{json, Value};
use sloy_core::{
    mcp::{Bridge, Work},
    mcp_client_config::{self, Client, Installed},
};
use tauri::{AppHandle, Manager, State};

pub struct DesktopMcp(pub Option<Bridge>);

#[tauri::command]
pub fn mcp_configure(
    state: State<DesktopMcp>,
    enabled: bool,
    allow_create: bool,
    allow_create_structure: Option<bool>,
    token: String,
) -> Result<(), String> {
    let bridge = state.0.as_ref().ok_or("Local MCP bridge is unavailable.")?;
    bridge.configure(
        enabled,
        allow_create,
        allow_create_structure.unwrap_or(false),
        &token,
    )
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

fn client_launch(state: &DesktopMcp, client: &str) -> Result<(String, Vec<String>), String> {
    if !["codex", "claude", "opencode", "other"].contains(&client) {
        return Err("Неизвестный клиент MCP.".into());
    }
    let bridge = state.0.as_ref().ok_or("Локальный MCP-сервер недоступен.")?;
    // AppImages mount their binary at an ephemeral path; configure the stable launcher.
    #[cfg(target_os = "linux")]
    let launcher = std::env::var_os("APPIMAGE").map(std::path::PathBuf::from);
    #[cfg(not(target_os = "linux"))]
    let launcher: Option<std::path::PathBuf> = None;
    let exe = match launcher {
        Some(path) => path,
        None => std::env::current_exe().map_err(|err| err.to_string())?,
    };
    let command = exe.to_str().ok_or("Путь к Sloy не в UTF-8.")?.to_owned();
    let endpoint = bridge
        .endpoint_path()
        .to_str()
        .ok_or("Путь к настройкам MCP не в UTF-8.")?;
    Ok((
        command,
        vec!["--mcp".into(), endpoint.into(), client.into()],
    ))
}

#[tauri::command]
pub fn mcp_client_command(state: State<DesktopMcp>, client: String) -> Result<Value, String> {
    let (command, args) = client_launch(&state, &client)?;
    Ok(json!({"command":command,"args":args}))
}

#[tauri::command]
pub async fn mcp_install_client(app: AppHandle, client: String) -> Result<Installed, String> {
    let kind = Client::parse(&client)?;
    let state = app.state::<DesktopMcp>();
    if !state
        .0
        .as_ref()
        .is_some_and(|bridge| bridge.status()["enabled"] == true)
    {
        return Err("Сначала включите MCP в Sloy.".into());
    }
    let (command, args) = client_launch(&state, &client)?;
    let home = app.path().home_dir().map_err(|err| err.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let path = mcp_client_config::config_path(kind, &home)?;
        mcp_client_config::install_at(kind, &path, &command, &args)
    })
    .await
    .map_err(|err| err.to_string())?
}
