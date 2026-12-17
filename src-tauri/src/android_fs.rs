use sloy_core::storage::{safe_relative, Entry, VaultFs};
use std::{
    cell::RefCell,
    collections::HashMap,
    io::Read,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri_plugin_android_fs::{AndroidFsExt, FsUri};
type Result<T> = std::result::Result<T, String>;
#[allow(dead_code)]
pub struct AndroidVault {
    app: tauri::AppHandle,
    root: FsUri,
    cache: RefCell<HashMap<String, FsUri>>,
    skip_archive: bool,
}
#[allow(dead_code)]
impl AndroidVault {
    pub fn new(app: &tauri::AppHandle, path: &str, tree: Option<&str>) -> Result<Self> {
        let root = if path.starts_with("content://") {
            FsUri {
                uri: path.into(),
                document_top_tree_uri: tree.map(str::to_owned).or(Some(path.into())),
            }
        } else {
            FsUri::from_path(path)
        };
        Ok(Self {
            app: app.clone(),
            root,
            cache: RefCell::new(HashMap::new()),
            skip_archive: false,
        })
    }
    pub fn with_cold_archive(mut self, folders: &sloy_core::storage::Folders) -> Self {
        self.skip_archive = folders.cold_archive_available();
        self
    }
    fn resolve(&self, path: &str) -> Result<FsUri> {
        safe_relative(path)?;
        if let Some(u) = self.cache.borrow().get(path) {
            return Ok(u.clone());
        }
        self.app
            .android_fs()
            .resolve_file_uri(&self.root, path)
            .map_err(|e| e.to_string())
    }
    #[cfg(target_os = "android")]
    pub fn copy_attachment(&self, folder: &str, picked: &FsUri) -> Result<String> {
        use crate::attachments::safe_name;
        let fs = self.app.android_fs();
        let name = safe_name(fs.get_metadata(picked).map_err(|e| e.to_string())?.name());
        let path = format!("{folder}/{name}");
        safe_relative(&path)?;
        let mut input = fs.open_file_readable(picked).map_err(|e| e.to_string())?;
        let (target, relative) = fs
            .create_new_file_and_return_relative_path(&self.root, &path, None)
            .map_err(|e| e.to_string())?;
        let copied = fs
            .open_file_writable(&target)
            .map_err(|e| e.to_string())
            .and_then(|mut output| {
                std::io::copy(&mut input, &mut output)
                    .and_then(|_| output.sync_all())
                    .map_err(|e| e.to_string())
            });
        if let Err(e) = copied {
            let _ = fs.remove_file(&target);
            return Err(e);
        }
        Ok(relative.to_string_lossy().into_owned())
    }
    #[cfg(target_os = "android")]
    pub fn open_attachment(&self, path: &str) -> Result<()> {
        let uri = self.resolve(path)?;
        self.app
            .android_fs()
            .opener()
            .open_file(&uri)
            .map_err(|e| e.to_string())
    }
    #[cfg(all(target_os = "android", feature = "core-sleep-read"))]
    fn read_complete(&self, uri: &FsUri, path: &str, expected: Option<u64>) -> Result<Vec<u8>> {
        use sloy_core::storage::MAX_MANAGED_BYTES;
        let fs = self.app.android_fs();
        let before = fs.get_metadata(uri).map_err(|e| e.to_string())?;
        let name = path.rsplit('/').next().ok_or("Нет имени заметки")?;
        let reported = before
            .file_len()
            .ok_or("Провайдер не сообщил размер заметки")?;
        if before.is_dir() || before.name() != name || reported >= MAX_MANAGED_BYTES as u64 {
            return Err("Заметка перемещена или превышает допустимый размер".into());
        }
        let mut file = fs.open_file_readable(uri).map_err(|e| e.to_string())?;
        // The plugin maps a null COLUMN_SIZE to 0. For zero, require proof from
        // the open regular file descriptor; never equate unknown stream size with empty.
        let size = if reported > 0 {
            reported
        } else {
            file.metadata()
                .ok()
                .filter(|metadata| metadata.is_file() && metadata.len() == 0)
                .map(|metadata| metadata.len())
                .ok_or("Провайдер не подтвердил размер заметки")?
        };
        if expected.is_some_and(|bytes| bytes != size) {
            return Err("Размер заметки изменился после перечисления файлов".into());
        }
        let mut bytes = Vec::new();
        (&mut file)
            .take(size + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        let after = fs.get_metadata(uri).map_err(|e| e.to_string())?;
        if after.name() != name
            || after.is_dir()
            || after.file_len() != Some(reported)
            || after.last_modified() != before.last_modified()
            || bytes.len() as u64 != size
        {
            return Err("Заметка изменилась или прочитана не полностью".into());
        }
        Ok(bytes)
    }

    fn walk(
        &self,
        uri: &FsUri,
        prefix: &str,
        out: &mut Vec<Entry>,
        depth: usize,
        progress: &mut dyn FnMut(usize),
    ) -> Result<()> {
        progress(out.len());
        let children = self.app.android_fs().read_dir(uri).map_err(|e| {
            let folder = if prefix.is_empty() {
                "корень"
            } else {
                prefix
            };
            format!("Не удалось открыть каталог ({folder}): {e}")
        })?;
        let skip_archive = prefix.is_empty()
            && self.skip_archive
            && children
                .iter()
                .any(|entry| !entry.is_dir() && entry.name() == sloy_core::archive::ROOT_MARKER);
        for e in children {
            if e.name().starts_with('.') || (skip_archive && e.name() == "Archive") {
                continue;
            }
            let path = if prefix.is_empty() {
                e.name().to_owned()
            } else {
                format!("{prefix}/{}", e.name())
            };
            if e.is_dir() {
                if depth > 1 {
                    self.walk(e.uri(), &path, out, depth - 1, progress)?;
                }
            } else if path.ends_with(".md") {
                self.cache
                    .borrow_mut()
                    .insert(path.clone(), e.uri().clone());
                out.push(Entry {
                    path,
                    modified: e
                        .last_modified()
                        .duration_since(UNIX_EPOCH)
                        .unwrap_or_default()
                        .as_millis() as i64,
                    size: e.file_len().unwrap_or(0),
                    created: None,
                });
                progress(out.len());
            }
        }
        Ok(())
    }
}
impl VaultFs for AndroidVault {
    fn entries(&self) -> Result<Vec<Entry>> {
        self.entries_with_progress(&mut |_| {})
    }
    fn entries_with_progress(&self, progress: &mut dyn FnMut(usize)) -> Result<Vec<Entry>> {
        let mut out = vec![];
        self.cache.borrow_mut().clear();
        self.walk(&self.root, "", &mut out, usize::MAX, progress)?;
        Ok(out)
    }
    fn archive_enabled(&self) -> Result<bool> {
        if !self.skip_archive {
            return Ok(false);
        }
        let entries = self
            .app
            .android_fs()
            .read_dir(&self.root)
            .map_err(|e| e.to_string())?;
        Ok(entries
            .iter()
            .any(|entry| !entry.is_dir() && entry.name() == sloy_core::archive::ROOT_MARKER))
    }
    fn archive_entries(&self, prefix: &str, depth: usize) -> Result<Vec<Entry>> {
        sloy_core::archive::validate_path(prefix)?;
        let mut uri = self.root.clone();
        for part in prefix.split('/') {
            let fs = self.app.android_fs();
            let child = fs
                .read_dir(&uri)
                .map_err(|e| e.to_string())?
                .into_iter()
                .find(|entry| entry.is_dir() && entry.name() == part);
            let Some(child) = child else {
                return Ok(Vec::new());
            };
            uri = child.uri().clone();
        }
        let mut out = Vec::new();
        self.walk(&uri, prefix, &mut out, depth, &mut |_| {})?;
        Ok(out)
    }
    fn read(&self, path: &str, limit: Option<usize>) -> Result<Vec<u8>> {
        let uri = self
            .resolve(path)
            .map_err(|e| format!("Не удалось найти заметку {path}: {e}"))?;
        let file = self
            .app
            .android_fs()
            .open_file_readable(&uri)
            .map_err(|e| format!("Не удалось открыть заметку {path}: {e}"))?;
        let mut b = vec![];
        file.take(limit.unwrap_or(32 * 1024 * 1024) as u64)
            .read_to_end(&mut b)
            .map_err(|e| e.to_string())?;
        Ok(b)
    }
    #[cfg(all(target_os = "android", feature = "core-sleep-read"))]
    fn visible_identity(&self, path: &str) -> Option<String> {
        self.cache
            .borrow()
            .get(path)
            .and_then(|uri| uri.to_json_string().ok())
    }

    #[cfg(all(target_os = "android", feature = "core-sleep-read"))]
    fn read_visible_document(&self, path: &str, identity: Option<&str>) -> Result<Vec<u8>> {
        use tauri_plugin_android_fs::UriPermission;
        let fs = self.app.android_fs();
        if !fs
            .picker()
            .check_persisted_uri_permission(&self.root, UriPermission::Read)
            .map_err(|e| e.to_string())?
        {
            return Err("Доступ к папке отозван. Выберите её снова.".into());
        }
        let uri = FsUri::from_json_str(identity.ok_or("Нет принятой SAF-привязки")?)
            .map_err(|e| e.to_string())?;
        if !local_tree_document(&self.root, &uri, path) {
            return Err("Провайдер не подтверждает расположение заметки без сверки папки.".into());
        }
        self.read_complete(&uri, path, None)
    }

    #[cfg(all(target_os = "android", feature = "core-sleep-read"))]
    fn read_verified_managed(&self, entry: &Entry) -> Result<Vec<u8>> {
        self.read_complete(&self.resolve(&entry.path)?, &entry.path, Some(entry.size))
    }

    fn write(&self, path: &str, data: &[u8]) -> Result<()> {
        safe_relative(path)?;
        let fs = self.app.android_fs();
        let p = std::path::Path::new(path);
        let parent = p.parent().unwrap_or(std::path::Path::new(""));
        let name = p.file_name().unwrap().to_string_lossy();
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let tmp_path = parent.join(format!(".syncthing.sloy-{unique}.tmp"));
        let tmp = fs
            .create_new_file(&self.root, &tmp_path, Some("application/octet-stream"))
            .map_err(|e| e.to_string())?;
        if let Err(e) = fs.write(&tmp, data) {
            let _ = fs.remove_file(&tmp);
            return Err(e.to_string());
        }
        let old = fs.resolve_file_uri(&self.root, path).ok();
        let backup = if let Some(old) = old {
            Some(
                fs.rename(&old, format!(".syncthing.sloy-backup-{unique}.tmp"))
                    .map_err(|e| e.to_string())?,
            )
        } else {
            None
        };
        match fs.rename(&tmp, &name) {
            Ok(u) => {
                if fs.get_metadata(&u).map_err(|e| e.to_string())?.name() != name.as_ref() {
                    let _ = fs.remove_file(&u);
                    if let Some(b) = backup {
                        let _ = fs.rename(&b, &name);
                    }
                    return Err(
                        "Провайдер Android изменил имя заметки. Выберите локальную папку.".into(),
                    );
                }
                if let Some(b) = backup {
                    fs.remove_file(&b).map_err(|e| e.to_string())?;
                }
                self.cache.borrow_mut().insert(path.into(), u);
                Ok(())
            }
            Err(e) => {
                if let Some(b) = backup {
                    let _ = fs.rename(&b, &name);
                }
                let _ = fs.remove_file(&tmp);
                Err(e.to_string())
            }
        }
    }
    fn trash(&self, path: &str) -> Result<()> {
        let original = self.resolve(path)?;
        let data = self.read(path, None)?;
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        self.write(&format!(".trash/sloy/{stamp}-{path}"), &data)?;
        self.app
            .android_fs()
            .remove_file(&original)
            .map_err(|e| e.to_string())?;
        self.cache.borrow_mut().remove(path);
        Ok(())
    }
}
#[cfg(target_os = "android")]
impl sloy_core::vault_setup::SetupFs for AndroidVault {
    fn name(&self) -> Result<String> {
        Ok(self
            .app
            .android_fs()
            .get_metadata(&self.root)
            .map(|entry| entry.name().to_owned())
            .unwrap_or_else(|_| "Выбранная папка".into()))
    }
    fn children(
        &self,
        directory: &str,
        limit: usize,
    ) -> Result<Vec<sloy_core::vault_setup::Child>> {
        use sloy_core::vault_setup::{Child, ChildKind};
        let fs = self.app.android_fs();
        let uri = if directory.is_empty() {
            self.root.clone()
        } else {
            safe_relative(directory)?;
            fs.resolve_dir_uri(&self.root, directory)
                .map_err(|e| e.to_string())?
        };
        fs.read_dir_with_range(&uri, ..limit as u64)
            .map_err(|e| e.to_string())
            .map(|children| {
                children
                    .into_iter()
                    .map(|entry| Child {
                        name: entry.name().to_owned(),
                        kind: if entry.is_dir() {
                            ChildKind::Directory
                        } else {
                            ChildKind::File
                        },
                    })
                    .collect()
            })
    }
    fn create_directory(&self, directory: &str) -> Result<()> {
        let path = safe_relative(directory)?;
        let (_, actual) = self
            .app
            .android_fs()
            .create_dir_all_and_return_relative_path(&self.root, &path)
            .map_err(|e| e.to_string())?;
        if actual != path {
            return Err(format!("Провайдер Android изменил имя папки: {directory}"));
        }
        Ok(())
    }
    fn create_manifest(&self, data: &[u8]) -> Result<()> {
        use sloy_core::vault_setup::MANIFEST;
        let fs = self.app.android_fs();
        // SAF's relative-path helper prefixes root-level files with '/',
        // so verify the returned document's actual provider-assigned name.
        let uri = fs
            .create_new_file(&self.root, MANIFEST, Some("application/json"))
            .map_err(|e| e.to_string())?;
        let name = match fs.get_metadata(&uri) {
            Ok(entry) => entry.name().to_owned(),
            Err(e) => {
                let _ = fs.remove_file(&uri);
                return Err(e.to_string());
            }
        };
        if name != MANIFEST {
            let _ = fs.remove_file(&uri);
            return Err(
                "Не удалось создать sloy.json без перезаписи; проверьте выбранную папку.".into(),
            );
        }
        fs.write(&uri, data).map_err(|e| e.to_string())
    }
}
#[allow(dead_code)]
pub fn pick(app: &tauri::AppHandle) -> Result<Option<serde_json::Value>> {
    let fs = app.android_fs();
    let picked = fs
        .picker()
        .pick_dir(None, true)
        .map_err(|e| e.to_string())?;
    if let Some(uri) = picked {
        fs.picker()
            .persist_uri_permission(&uri)
            .map_err(|e| e.to_string())?;
        Ok(Some(
            serde_json::json!({"path":uri.uri,"androidTreeUri":uri.document_top_tree_uri}),
        ))
    } else {
        Ok(None)
    }
}

// ExternalStorageProvider uses volume-relative paths as document IDs. For
// other providers, IDs may survive a move and need not describe ancestry.
// Do not enumerate the tree, guess, or claim freshness for opaque providers.
#[cfg(all(target_os = "android", feature = "core-sleep-read"))]
fn local_tree_document(root: &FsUri, entry: &FsUri, path: &str) -> bool {
    use percent_encoding::percent_decode_str;
    const PREFIX: &str = "content://com.android.externalstorage.documents/tree/";
    let Some(tree) = root.document_top_tree_uri.as_deref() else {
        return false;
    };
    if entry.document_top_tree_uri.as_deref() != Some(tree) {
        return false;
    }
    let Some(root_id) = tree.strip_prefix(PREFIX).filter(|id| !id.contains('/')) else {
        return false;
    };
    let Some(entry_id) = entry
        .uri
        .strip_prefix(tree)
        .and_then(|suffix| suffix.strip_prefix("/document/"))
    else {
        return false;
    };
    let Ok(root_id) = percent_decode_str(root_id).decode_utf8() else {
        return false;
    };
    let Ok(entry_id) = percent_decode_str(entry_id).decode_utf8() else {
        return false;
    };
    let join = if root_id.ends_with(':') { "" } else { "/" };
    entry_id == format!("{root_id}{join}{path}")
}
