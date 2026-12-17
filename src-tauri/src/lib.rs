mod android_fs;
mod attachments;
#[cfg(desktop)]
mod desktop_mcp;
#[cfg(feature = "core-sleep-read")]
mod fresh_sleep;
use serde::{Deserialize, Serialize};
use sloy_core::{
    snapshot,
    storage::{self, Changes, Folders, VaultFs},
    sync::{self, SyncReport, SyncSettings},
    vault_setup::{self, SetupFs, SetupInspection},
};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{Manager, State};
#[cfg(not(target_os = "android"))]
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Settings {
    vault_path: String,
    android_tree_uri: Option<String>,
    folders: Folders,
    syncthing: SyncSettings,
}
struct Native {
    settings: Mutex<Settings>,
    io: Mutex<()>,
    preview: Mutex<()>,
    preview_progress: Mutex<Option<storage::IndexProgress>>,
    #[cfg(feature = "core-sleep-read")]
    sleep_registry: Mutex<fresh_sleep::Registry>,
    data: PathBuf,
}
fn error(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn settings_write(data: &Path, s: &Settings) -> Result<(), String> {
    let path = data.join("settings.json");
    let tmp = data.join("settings.tmp");
    fs::write(&tmp, serde_json::to_vec_pretty(s).map_err(error)?).map_err(error)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600)).map_err(error)?;
    }
    fs::rename(tmp, path).map_err(error)
}
fn redact(mut s: Settings) -> serde_json::Value {
    let configured = !s.syncthing.api_key.is_empty();
    s.syncthing.api_key.clear();
    let mut v = serde_json::to_value(s).unwrap();
    v["apiKeyConfigured"] = configured.into();
    v
}
#[tauri::command]
fn settings_get(n: State<Native>) -> Result<serde_json::Value, String> {
    let mut settings = redact(n.settings.lock().map_err(error)?.clone());
    settings["requiresVaultSetup"] = cfg!(target_os = "android").into();
    Ok(settings)
}
#[tauri::command]
fn settings_save(n: State<Native>, mut settings: Settings) -> Result<serde_json::Value, String> {
    let _io = n.io.lock().map_err(error)?;
    settings.folders.validate()?;
    if settings.syncthing.enabled {
        sync::validate_url(&settings.syncthing.url)?;
    }
    let mut current = n.settings.lock().map_err(error)?;
    if settings.syncthing.api_key.is_empty() {
        settings.syncthing.api_key = current.syncthing.api_key.clone();
    }
    settings_write(&n.data, &settings)?;
    *current = settings.clone();
    #[cfg(feature = "core-sleep-read")]
    n.sleep_registry.lock().map_err(error)?.activate(&settings);
    Ok(redact(settings))
}
fn file_system(app: &tauri::AppHandle, s: &Settings) -> Result<Box<dyn VaultFs>, String> {
    if s.vault_path.trim().is_empty() {
        return Err("Сначала выберите хранилище в настройках".into());
    }
    #[cfg(target_os = "android")]
    {
        return Ok(Box::new(
            android_fs::AndroidVault::new(app, &s.vault_path, s.android_tree_uri.as_deref())?
                .with_cold_archive(&s.folders),
        ));
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(Box::new(
            storage::DiskFs::new(Path::new(&s.vault_path))?.with_cold_archive(&s.folders),
        ))
    }
}
fn setup_files(
    app: &tauri::AppHandle,
    path: &str,
    tree: Option<&str>,
) -> Result<Box<dyn SetupFs>, String> {
    if path.trim().is_empty() {
        return Err("Сначала выберите хранилище в настройках".into());
    }
    #[cfg(target_os = "android")]
    if path.starts_with("content://") {
        return Ok(Box::new(android_fs::AndroidVault::new(app, path, tree)?));
    }
    let _ = (app, tree);
    Ok(Box::new(storage::DiskFs::new(Path::new(path))?))
}
#[tauri::command]
async fn vault_setup_inspect(
    app: tauri::AppHandle,
    vault_path: String,
    android_tree_uri: Option<String>,
) -> Result<SetupInspection, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let n = app.state::<Native>();
        let _preview = n.preview.try_lock().map_err(|_| {
            "Предыдущая проверка папки ещё выполняется. Подождите и повторите попытку."
        })?;
        let fallback = {
            let current = n.settings.lock().map_err(error)?;
            if current.vault_path == vault_path {
                current.folders.clone()
            } else {
                Folders::default()
            }
        };
        let fs = setup_files(&app, &vault_path, android_tree_uri.as_deref())?;
        vault_setup::inspect(fs.as_ref(), fallback)
    })
    .await
    .map_err(error)?
}
#[cfg(desktop)]
#[tauri::command]
async fn vault_manifest_export(app: tauri::AppHandle, vault_path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let n = app.state::<Native>();
        let _io = n.io.lock().map_err(error)?;
        let s = n.settings.lock().map_err(error)?.clone();
        same_vault(&s, &vault_path)?;
        let fs = setup_files(&app, &s.vault_path, None)?;
        vault_setup::save_missing_manifest(fs.as_ref(), s.folders)
    })
    .await
    .map_err(error)?
}

#[tauri::command]
async fn vault_setup_apply(
    app: tauri::AppHandle,
    vault_path: String,
    android_tree_uri: Option<String>,
    folders: Folders,
    mode: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let n = app.state::<Native>();
        let _preview = n
            .preview
            .try_lock()
            .map_err(|_| "Дождитесь проверки папки.")?;
        vault_setup::validate(&folders)?;
        if mode == "local" {
            return Ok(());
        }
        let fs = setup_files(&app, &vault_path, android_tree_uri.as_deref())?;
        match mode.as_str() {
            "initialize" => vault_setup::initialize_empty(fs.as_ref(), folders),
            "saveManifest" => vault_setup::save_missing_manifest(fs.as_ref(), folders),
            _ => Err("Неизвестный режим настройки хранилища.".into()),
        }
    })
    .await
    .map_err(error)?
}
fn same_vault(s: &Settings, path: &str) -> Result<(), String> {
    if s.vault_path != path {
        return Err("Хранилище изменилось. Перечитайте данные перед записью.".into());
    }
    Ok(())
}
fn db_path(n: &Native, s: &Settings) -> PathBuf {
    n.data.join(format!(
        "index-{}.sqlite",
        storage::digest(s.vault_path.as_bytes())
    ))
}
#[tauri::command]
async fn vault_snapshot_export(
    app: tauri::AppHandle,
    vault_path: String,
) -> Result<snapshot::Preview, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let n = app.state::<Native>();
        let _io = n.io.lock().map_err(error)?;
        let settings = n.settings.lock().map_err(error)?.clone();
        same_vault(&settings, &vault_path)?;
        let fs = setup_files(
            &app,
            &settings.vault_path,
            settings.android_tree_uri.as_deref(),
        )?;
        let db = storage::database(&db_path(&n, &settings))?;
        snapshot::export(fs.as_ref(), &db, &settings.folders)
    })
    .await
    .map_err(error)?
}

#[tauri::command]
async fn vault_snapshot_preview(
    app: tauri::AppHandle,
    settings: Settings,
) -> Result<Option<snapshot::Preview>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let fs = file_system(&app, &settings)?;
        snapshot::read_preview(fs.as_ref(), &settings.folders)
    })
    .await
    .map_err(error)?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct JournalScan {
    #[serde(flatten)]
    scan: storage::Scan,
    #[cfg(feature = "core-sleep-read")]
    sleep_by_path: std::collections::BTreeMap<String, sloy_core::day::BoundSleep>,
    #[cfg(feature = "core-sleep-read")]
    sleep_bindings: std::collections::BTreeMap<String, String>,
}

fn journal_scan(scan: storage::Scan, _folders: &storage::Folders) -> Result<JournalScan, String> {
    #[cfg(feature = "core-sleep-read")]
    {
        let mut sleep_by_path = std::collections::BTreeMap::new();
        for document in &scan.documents {
            if let Some(sleep) = sloy_core::day::project_sleep(document, _folders)? {
                sleep_by_path.insert(document.path.clone(), sleep);
            }
        }
        Ok(JournalScan {
            scan,
            sleep_by_path,
            sleep_bindings: Default::default(),
        })
    }
    #[cfg(not(feature = "core-sleep-read"))]
    Ok(JournalScan { scan })
}

#[tauri::command]
async fn vault_scan(
    app: tauri::AppHandle,
    rebuild: bool,
    initial: bool,
    vault_path: String,
    written_paths: Option<Vec<String>>,
) -> Result<JournalScan, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let n = app.state::<Native>();
        let _io = n.io.lock().map_err(error)?;
        let s = n.settings.lock().map_err(error)?.clone();
        same_vault(&s, &vault_path)?;
        let fs = file_system(&app, &s)?;
        let mut db = storage::database(&db_path(&n, &s))?;
        let written_paths = written_paths.unwrap_or_default();
        #[cfg(feature = "core-sleep-read")]
        let written_paths = {
            let mut paths = written_paths;
            paths.extend(n.sleep_registry.lock().map_err(error)?.dirty_paths(&s));
            paths
        };
        let report = storage::scan_with_written_paths(
            fs.as_ref(),
            &mut db,
            &s.folders,
            rebuild,
            initial,
            &written_paths,
        )?;
        let report = journal_scan(report, &s.folders)?;
        #[cfg(feature = "core-sleep-read")]
        let report = {
            let mut report = report;
            n.sleep_registry
                .lock()
                .map_err(error)?
                .bind_scan(&s, fs.as_ref(), &mut report, false);
            report
        };
        Ok(report)
    })
    .await
    .map_err(error)?
}
// Record the intended Android folder separately from active settings. Do not persist
// the Syncthing configuration or its credentials in an indexing checkpoint.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PendingVault {
    vault_path: String,
    android_tree_uri: Option<String>,
    folders: Folders,
}
fn pending_path(n: &Native) -> PathBuf {
    n.data.join("pending-vault-index.json")
}
fn remember_preview(n: &Native, s: &Settings) -> Result<(), String> {
    use std::io::Write;
    let pending = PendingVault {
        vault_path: s.vault_path.clone(),
        android_tree_uri: s.android_tree_uri.clone(),
        folders: s.folders.clone(),
    };
    let bytes = serde_json::to_vec(&pending).map_err(error)?;
    let path = pending_path(n);
    let temp = path.with_extension("tmp");
    let mut out = fs::File::create(&temp).map_err(error)?;
    out.write_all(&bytes)
        .and_then(|_| out.sync_all())
        .map_err(error)?;
    drop(out);
    fs::rename(temp, path).map_err(error)?;
    #[cfg(unix)]
    fs::File::open(&n.data)
        .and_then(|f| f.sync_all())
        .map_err(error)?;
    Ok(())
}
#[tauri::command]
fn vault_preview_pending(n: State<Native>) -> Result<Option<serde_json::Value>, String> {
    if !cfg!(target_os = "android") {
        return Ok(None);
    }
    let bytes = match fs::read(pending_path(&n)) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(error(e)),
    };
    let pending: PendingVault = serde_json::from_slice(&bytes).map_err(error)?;
    if !pending.vault_path.starts_with("content://") {
        return Err("Не удалось восстановить выбранную папку Android.".into());
    }
    pending.folders.validate()?;
    let current = n.settings.lock().map_err(error)?;
    Ok(Some(redact(Settings {
        vault_path: pending.vault_path,
        android_tree_uri: pending.android_tree_uri,
        folders: pending.folders,
        syncthing: current.syncthing.clone(),
    })))
}
#[tauri::command]
fn vault_preview_status(n: State<Native>) -> Result<Option<serde_json::Value>, String> {
    let progress = n.preview_progress.lock().map_err(error)?;
    progress
        .as_ref()
        .map(serde_json::to_value)
        .transpose()
        .map_err(error)
}
#[tauri::command]
fn vault_preview_clear(n: State<Native>) -> Result<(), String> {
    if !cfg!(target_os = "android") {
        return Ok(());
    }
    let _preview = n
        .preview
        .try_lock()
        .map_err(|_| "Индексация ещё выполняется.")?;
    #[cfg(feature = "core-sleep-read")]
    n.sleep_registry.lock().map_err(error)?.discard_candidate();
    match fs::remove_file(pending_path(&n)) {
        Ok(()) => {
            #[cfg(unix)]
            fs::File::open(&n.data)
                .and_then(|f| f.sync_all())
                .map_err(error)?;
            Ok(())
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(error(e)),
    }
}

// Read and validate a candidate vault without changing the active vault.
#[tauri::command]
async fn vault_preview(app: tauri::AppHandle, settings: Settings) -> Result<JournalScan, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let n = app.state::<Native>();
        // When Android recreates the WebView before the native worker finishes,
        // its restored request can reuse the completed checkpoint. Waiting here
        // does not block the WebView or I/O for a different active vault.
        let _preview = n.preview.lock().map_err(error)?;
        settings.folders.validate()?;
        let resumable =
            cfg!(target_os = "android") && settings.vault_path.starts_with("content://");
        if resumable {
            remember_preview(&n, &settings)?;
        }
        // A reconfiguration of the active folder uses its SQLite file as well;
        // serialize only that case, leaving a different active vault independent.
        let is_current = n.settings.lock().map_err(error)?.vault_path == settings.vault_path;
        let _same_vault_io = if is_current {
            Some(n.io.lock().map_err(error)?)
        } else {
            None
        };
        let fs = file_system(&app, &settings)?;
        let mut db = storage::database(&db_path(&n, &settings))?;
        let scan = if !resumable {
            storage::scan(fs.as_ref(), &mut db, &settings.folders, false, true)
        } else {
            let report = storage::scan_resumable(fs.as_ref(), &mut db, &settings.folders, |p| {
                if let Ok(mut current) = n.preview_progress.lock() {
                    *current = Some(p);
                }
            });
            if let Ok(mut current) = n.preview_progress.lock() {
                *current = None;
            }
            report
        };
        let report = journal_scan(scan?, &settings.folders)?;
        #[cfg(feature = "core-sleep-read")]
        let report = {
            let mut report = report;
            n.sleep_registry.lock().map_err(error)?.bind_scan(
                &settings,
                fs.as_ref(),
                &mut report,
                true,
            );
            report
        };
        Ok(report)
    })
    .await
    .map_err(error)?
}
#[tauri::command]
async fn vault_archive_list(
    app: tauri::AppHandle,
    vault_path: String,
    request: sloy_core::archive::Request,
) -> Result<sloy_core::archive::Page, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let n = app.state::<Native>();
        let s = n.settings.lock().map_err(error)?.clone();
        same_vault(&s, &vault_path)?;
        if !s.folders.cold_archive_available() {
            return Err("Папка Archive используется в настройках хранилища.".into());
        }
        sloy_core::archive::list(file_system(&app, &s)?.as_ref(), request)
    })
    .await
    .map_err(error)?
}

#[tauri::command]
async fn vault_archive_read(
    app: tauri::AppHandle,
    vault_path: String,
    path: String,
) -> Result<sloy_core::archive::Note, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let n = app.state::<Native>();
        let s = n.settings.lock().map_err(error)?.clone();
        same_vault(&s, &vault_path)?;
        if !s.folders.cold_archive_available() {
            return Err("Папка Archive используется в настройках хранилища.".into());
        }
        sloy_core::archive::read(file_system(&app, &s)?.as_ref(), &path)
    })
    .await
    .map_err(error)?
}

#[tauri::command]
async fn vault_commit(
    app: tauri::AppHandle,
    changes: Changes,
    vault_path: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let n = app.state::<Native>();
        let _io = n.io.lock().map_err(error)?;
        let s = n.settings.lock().map_err(error)?.clone();
        same_vault(&s, &vault_path)?;
        let fs = file_system(&app, &s)?;
        let recovery = n.data.join("recovery");
        fs::create_dir_all(&recovery).map_err(error)?;
        let pending = recovery.join(format!(
            "{}-{}.json",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        let bytes =
            serde_json::to_vec_pretty(&serde_json::json!({"vault":s.vault_path,"changes":changes}))
                .map_err(error)?;
        use std::io::Write;
        let mut intent = fs::File::create(&pending).map_err(error)?;
        intent
            .write_all(&bytes)
            .and_then(|_| intent.sync_all())
            .map_err(error)?;
        drop(intent);
        storage::commit(fs.as_ref(), &changes)?;
        fs::remove_file(pending).map_err(error)?;
        Ok(())
    })
    .await
    .map_err(error)?
}
#[cfg(target_os = "android")]
struct DefaultVault(tauri::plugin::PluginHandle<tauri::Wry>);

#[tauri::command]
async fn vault_default(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "android")]
    {
        app.state::<DefaultVault>()
            .0
            .run_mobile_plugin_async("prepare", ())
            .await
            .map_err(error)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Err("Папка по умолчанию доступна на Android".into())
    }
}

#[tauri::command]
async fn vault_pick(app: tauri::AppHandle) -> Result<Option<serde_json::Value>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "android")]
        {
            android_fs::pick(&app)
        }
        #[cfg(not(target_os = "android"))]
        {
            Ok(app
                .dialog()
                .file()
                .set_title("Хранилище Obsidian")
                .blocking_pick_folder()
                .map(|f| serde_json::json!({"path":f.to_string()})))
        }
    })
    .await
    .map_err(error)?
}
#[tauri::command]
async fn syncthing_sync(n: State<'_, Native>) -> Result<SyncReport, String> {
    let s = n.settings.lock().map_err(error)?.syncthing.clone();
    sync::synchronize(&s).await
}
#[tauri::command]
fn vault_recovery(n: State<Native>) -> Result<Vec<serde_json::Value>, String> {
    let dir = n.data.join("recovery");
    if !dir.exists() {
        return Ok(vec![]);
    }
    let mut out = vec![];
    for entry in fs::read_dir(dir).map_err(error)? {
        let p = entry.map_err(error)?.path();
        if p.extension().and_then(|v| v.to_str()) == Some("json") {
            let text = fs::read_to_string(&p).map_err(error)?;
            out.push(
                serde_json::json!({"name":p.file_name().unwrap().to_string_lossy(),"text":text}),
            );
        }
    }
    Ok(out)
}
#[tauri::command]
fn open_obsidian(app: tauri::AppHandle, url: String) -> Result<(), String> {
    if !url.starts_with("obsidian://open?") {
        return Err("Поддерживаются только ссылки открытия Obsidian".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(error)
}
#[tauri::command]
async fn task_link_html(url: String) -> Option<String> {
    sloy_core::page_preview::page_html(&url).await
}
#[tauri::command]
fn open_task_link(app: tauri::AppHandle, url: String) -> Result<(), String> {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("Поддерживаются ссылки HTTP и HTTPS".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(error)
}
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "android")]
    let builder = builder.plugin(
        tauri::plugin::Builder::<_, ()>::new("default-vault")
            .setup(|app, api| {
                let handle =
                    api.register_android_plugin("app.sloy.journal", "DefaultVaultPlugin")?;
                app.manage(DefaultVault(handle));
                Ok(())
            })
            .build(),
    );
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_android_fs::builder().build())
        .setup(|app| {
            let data = app.path().app_data_dir()?;
            fs::create_dir_all(&data)?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&data, fs::Permissions::from_mode(0o700))?;
            }
            let path = data.join("settings.json");
            let settings = if path.exists() {
                serde_json::from_slice(&fs::read(path)?)?
            } else {
                Settings::default()
            };
            #[cfg(desktop)]
            app.manage(desktop_mcp::DesktopMcp(
                sloy_core::mcp::Bridge::start(&data).ok(),
            ));
            app.manage(Native {
                settings: Mutex::new(settings),
                io: Mutex::new(()),
                preview: Mutex::new(()),
                preview_progress: Mutex::new(None),
                #[cfg(feature = "core-sleep-read")]
                sleep_registry: Mutex::new(Default::default()),
                data,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            settings_get,
            settings_save,
            vault_pick,
            vault_default,
            vault_scan,
            #[cfg(feature = "core-sleep-read")]
            fresh_sleep::vault_visible_sleep,
            vault_snapshot_export,
            vault_snapshot_preview,
            vault_preview,
            vault_preview_status,
            vault_preview_pending,
            vault_preview_clear,
            vault_setup_inspect,
            vault_setup_apply,
            #[cfg(desktop)]
            vault_manifest_export,
            vault_commit,
            vault_archive_list,
            vault_archive_read,
            syncthing_sync,
            vault_recovery,
            attachments::pick_task_attachment,
            attachments::attach_dropped_file,
            attachments::open_task_attachment,
            task_link_html,
            open_task_link,
            open_obsidian,
            #[cfg(desktop)]
            desktop_mcp::mcp_configure,
            #[cfg(desktop)]
            desktop_mcp::mcp_next,
            #[cfg(desktop)]
            desktop_mcp::mcp_finish,
            #[cfg(desktop)]
            desktop_mcp::mcp_status,
            #[cfg(desktop)]
            desktop_mcp::mcp_client_command,
            #[cfg(desktop)]
            desktop_mcp::mcp_install_client
        ])
        .run(tauri::generate_context!())
        .expect("Sloy native application failed");
}
