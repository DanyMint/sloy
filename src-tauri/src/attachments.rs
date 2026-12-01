use crate::{error, same_vault, Native};
use sloy_core::storage::safe_relative;

pub(crate) fn safe_name(name: &str) -> String {
    let mut size = 0;
    let cleaned: String = name
        .chars()
        .map(|c| {
            if c.is_control() || "<>:\"/\\|?*[]#^".contains(c) {
                '_'
            } else {
                c
            }
        })
        .take_while(|character| {
            size += character.len_utf8();
            size <= 210
        })
        .collect();
    let cleaned = cleaned.trim_matches(|c: char| c == '.' || c.is_whitespace());
    let stem = cleaned.split('.').next().unwrap_or("").to_ascii_uppercase();
    if cleaned.is_empty() {
        "attachment".into()
    } else if ["CON", "PRN", "AUX", "NUL"].contains(&stem.as_str())
        || ((stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.len() == 4
            && stem.as_bytes()[3].is_ascii_digit())
    {
        format!("_{cleaned}")
    } else {
        cleaned.into()
    }
}

#[cfg(not(target_os = "android"))]
fn copy_file(
    root: &sloy_core::storage::DiskFs,
    folder: &str,
    picked: &std::path::Path,
) -> Result<String, String> {
    let name = picked
        .file_name()
        .ok_or("Файл не найден")?
        .to_string_lossy();
    let mut input = std::fs::File::open(picked).map_err(error)?;
    copy_attachment(root, folder, &name, &mut input)
}

#[cfg(not(target_os = "android"))]
fn copy_attachment(
    root: &sloy_core::storage::DiskFs,
    folder: &str,
    filename: &str,
    input: &mut impl std::io::Read,
) -> Result<String, String> {
    use std::{fs, io, path::Path};
    let name = safe_name(filename);
    let parsed = Path::new(&name);
    let stem = parsed.file_stem().unwrap_or_default().to_string_lossy();
    let extension = parsed
        .extension()
        .map(|ext| format!(".{}", ext.to_string_lossy()))
        .unwrap_or_default();
    fs::create_dir_all(root.resolve(folder)?).map_err(error)?;
    for number in 1..=1000 {
        let name = if number == 1 {
            name.clone()
        } else {
            format!("{stem} ({number}){extension}")
        };
        let relative = format!("{folder}/{name}");
        let path = root.resolve(&relative)?;
        let mut output = match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
        {
            Ok(output) => output,
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(error(e)),
        };
        let result = io::copy(input, &mut output).and_then(|_| output.sync_all());
        drop(output);
        if let Err(e) = result {
            let _ = fs::remove_file(&path);
            return Err(error(e));
        }
        return Ok(relative);
    }
    Err("Не удалось подобрать имя файла".into())
}

#[tauri::command]
pub(crate) async fn pick_task_attachment(
    app: tauri::AppHandle,
    vault_path: String,
) -> Result<Option<String>, String> {
    use tauri::Manager;
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(not(target_os = "android"))]
        let picked = {
            use tauri_plugin_dialog::DialogExt;
            app.dialog()
                .file()
                .set_title("Добавить файл")
                .blocking_pick_file()
        };
        #[cfg(target_os = "android")]
        let picked = {
            use tauri_plugin_android_fs::AndroidFsExt;
            app.android_fs()
                .picker()
                .pick_file(None, &["*/*"], true)
                .map_err(error)?
        };
        let Some(picked) = picked else {
            return Ok(None);
        };
        let native = app.state::<Native>();
        let _guard = native.io.lock().map_err(error)?;
        let settings = native.settings.lock().map_err(error)?.clone();
        same_vault(&settings, &vault_path)?;
        let folder = &settings.folders.attachments;
        #[cfg(not(target_os = "android"))]
        let path = copy_file(
            &sloy_core::storage::DiskFs::new(std::path::Path::new(&vault_path))?,
            folder,
            &picked.into_path().map_err(error)?,
        )?;
        #[cfg(target_os = "android")]
        let path = crate::android_fs::AndroidVault::new(
            &app,
            &vault_path,
            settings.android_tree_uri.as_deref(),
        )?
        .copy_attachment(folder, &picked)?;
        Ok(Some(path))
    })
    .await
    .map_err(error)?
}

#[cfg(not(target_os = "android"))]
fn text_header(request: &tauri::ipc::Request<'_>, key: &str) -> Result<String, String> {
    let value = request
        .headers()
        .get(key)
        .ok_or("Отсутствуют данные файла")?
        .to_str()
        .map_err(error)?;
    if !value.is_ascii() || value.len() % 2 != 0 {
        return Err("Некорректные данные файла".into());
    }
    let bytes = (0..value.len())
        .step_by(2)
        .map(|index| u8::from_str_radix(&value[index..index + 2], 16))
        .collect::<Result<Vec<_>, _>>()
        .map_err(error)?;
    String::from_utf8(bytes).map_err(error)
}

#[tauri::command]
pub(crate) async fn attach_dropped_file(
    app: tauri::AppHandle,
    request: tauri::ipc::Request<'_>,
) -> Result<String, String> {
    #[cfg(target_os = "android")]
    {
        let _ = (app, request);
        Err("Перетаскивание файлов доступно в версии для ПК".into())
    }
    #[cfg(not(target_os = "android"))]
    {
        use tauri::{ipc::InvokeBody, Manager};
        let filename = text_header(&request, "x-sloy-filename")?;
        let vault_path = text_header(&request, "x-sloy-vault")?;
        let InvokeBody::Raw(bytes) = request.body() else {
            return Err("Не удалось прочитать перетаскиваемый файл".into());
        };
        let bytes = bytes.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let native = app.state::<Native>();
            let _guard = native.io.lock().map_err(error)?;
            let settings = native.settings.lock().map_err(error)?.clone();
            same_vault(&settings, &vault_path)?;
            let root = sloy_core::storage::DiskFs::new(std::path::Path::new(&vault_path))?;
            copy_attachment(
                &root,
                &settings.folders.attachments,
                &filename,
                &mut bytes.as_slice(),
            )
        })
        .await
        .map_err(error)?
    }
}

#[tauri::command]
pub(crate) async fn open_task_attachment(
    app: tauri::AppHandle,
    vault_path: String,
    path: String,
) -> Result<(), String> {
    use tauri::Manager;
    safe_relative(&path)?;
    tauri::async_runtime::spawn_blocking(move || {
        let native = app.state::<Native>();
        let settings = native.settings.lock().map_err(error)?.clone();
        same_vault(&settings, &vault_path)?;
        #[cfg(not(target_os = "android"))]
        {
            use tauri_plugin_opener::OpenerExt;
            let root = sloy_core::storage::DiskFs::new(std::path::Path::new(&vault_path))?;
            app.opener()
                .open_path(root.resolve(&path)?.to_string_lossy(), None::<&str>)
                .map_err(error)
        }
        #[cfg(target_os = "android")]
        crate::android_fs::AndroidVault::new(
            &app,
            &vault_path,
            settings.android_tree_uri.as_deref(),
        )?
        .open_attachment(&path)
    })
    .await
    .map_err(error)?
}
