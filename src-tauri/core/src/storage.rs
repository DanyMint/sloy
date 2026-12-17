use chrono::{DateTime, Utc};
use chrono_tz::Tz;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    io::Read,
    path::{Component, Path, PathBuf},
    time::UNIX_EPOCH,
};
use walkdir::WalkDir;
type Result<T> = std::result::Result<T, String>;
pub const MAX_MANAGED_BYTES: usize = 32 * 1024 * 1024;
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum KnowledgeMode {
    #[default]
    Folders,
    Properties,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct KnowledgeRule {
    pub folder: String,
    pub value: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct KnowledgeTypes {
    pub quotes: KnowledgeRule,
    pub reflections: KnowledgeRule,
    pub thoughts: KnowledgeRule,
}
impl Default for KnowledgeTypes {
    fn default() -> Self {
        let rule = |folder: &str, value: &str| KnowledgeRule {
            folder: folder.into(),
            value: value.into(),
        };
        Self {
            quotes: rule("Cites", "quote"),
            reflections: rule("Reflections", "reflection"),
            thoughts: rule("Thoughts", "thought"),
        }
    }
}
impl KnowledgeTypes {
    fn rules(&self) -> [(&str, &KnowledgeRule); 3] {
        [
            ("quotes", &self.quotes),
            ("reflections", &self.reflections),
            ("thoughts", &self.thoughts),
        ]
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Folders {
    pub areas: String,
    pub projects: String,
    pub attachments: String,
    pub habits: String,
    pub habit_records: String,
    pub journals: String,
    pub knowledge: String,
    pub knowledge_mode: KnowledgeMode,
    pub knowledge_type_property: String,
    pub knowledge_types: KnowledgeTypes,
    pub created_property: String,
    pub timezone: String,
}
impl Default for Folders {
    fn default() -> Self {
        Self {
            areas: "Areas".into(),
            projects: "Projects".into(),
            attachments: "Attachments".into(),
            habits: "Habits/Definitions".into(),
            habit_records: "Habits/Records".into(),
            journals: "Journals".into(),
            knowledge: "Knowledge".into(),
            knowledge_mode: KnowledgeMode::Folders,
            knowledge_type_property: "type".into(),
            knowledge_types: KnowledgeTypes::default(),
            created_property: "created".into(),
            timezone: "Asia/Aqtobe".into(),
        }
    }
}
impl Folders {
    /// Older vaults may already have a configured folder at Archive.
    pub fn cold_archive_available(&self) -> bool {
        [
            &self.areas,
            &self.projects,
            &self.habits,
            &self.habit_records,
            &self.journals,
            &self.knowledge,
            &self.attachments,
        ]
        .iter()
        .all(|path| {
            !path
                .split('/')
                .next()
                .unwrap_or_default()
                .eq_ignore_ascii_case("Archive")
        })
    }

    pub fn validate(&self) -> Result<()> {
        if self.attachments.split('/').any(|part| {
            part.starts_with('.')
                || part.ends_with(['.', ' '])
                || part
                    .chars()
                    .any(|c| c.is_control() || "<>:\"\\|?*[]#^".contains(c))
        }) {
            return Err("Недопустимое имя папки вложений".into());
        }
        let dirs: [&str; 9] = [
            &self.areas,
            &self.projects,
            &self.habits,
            &self.habit_records,
            &self.journals,
            &self.knowledge,
            &self.attachments,
            "Tasks",
            "Ideas",
        ];
        for d in dirs {
            safe_relative(d)?;
        }
        for (i, a) in dirs.iter().enumerate() {
            for b in dirs.iter().skip(i + 1) {
                let a = a.to_lowercase();
                let b = b.to_lowercase();
                if a == b || a.starts_with(&format!("{b}/")) || b.starts_with(&format!("{a}/")) {
                    return Err("Папки сущностей не должны пересекаться".into());
                }
            }
        }
        self.timezone
            .parse::<Tz>()
            .map_err(|_| "Неизвестный часовой пояс")?;
        if self.created_property.trim().is_empty() {
            return Err("Укажите свойство даты создания".into());
        }
        if self.knowledge_mode == KnowledgeMode::Properties
            && self.knowledge_type_property.trim().is_empty()
        {
            return Err("Укажите свойство типа Knowledge".into());
        }
        let mut folders = HashSet::new();
        let mut values = HashSet::new();
        for (_, rule) in self.knowledge_types.rules() {
            if self.knowledge_mode == KnowledgeMode::Folders && !rule.folder.is_empty() {
                safe_relative(&rule.folder)?;
                if !folders.insert(rule.folder.clone()) {
                    return Err("Подпапки типов Knowledge должны различаться".into());
                }
            }
            if self.knowledge_mode == KnowledgeMode::Properties
                && !rule.value.trim().is_empty()
                && !values.insert(rule.value.trim().to_lowercase())
            {
                return Err("Значения свойства типов Knowledge должны различаться".into());
            }
        }
        Ok(())
    }
    fn managed(&self, p: &str) -> bool {
        if p.starts_with("Tasks/") || p.starts_with("Ideas/") {
            return true;
        }
        [
            &self.areas,
            &self.projects,
            &self.habits,
            &self.habit_records,
            &self.journals,
        ]
        .iter()
        .any(|d| p.starts_with(&format!("{d}/")))
    }
    fn knowledge(&self, p: &str) -> bool {
        p.starts_with(&format!("{}/", self.knowledge))
    }
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Entry {
    pub path: String,
    pub modified: i64,
    pub size: u64,
    pub created: Option<i64>,
}
pub trait VaultFs {
    fn entries(&self) -> Result<Vec<Entry>>;
    fn entries_with_progress(&self, progress: &mut dyn FnMut(usize)) -> Result<Vec<Entry>> {
        let entries = self.entries()?;
        progress(entries.len());
        Ok(entries)
    }
    fn archive_enabled(&self) -> Result<bool> {
        Ok(false)
    }
    fn archive_entries(&self, _prefix: &str, _depth: usize) -> Result<Vec<Entry>> {
        Err("Этот тип хранилища не поддерживает отдельный архив".into())
    }
    fn read(&self, path: &str, limit: Option<usize>) -> Result<Vec<u8>>;
    /// Capture a provider locator from the scan without performing any additional I/O.
    fn visible_identity(&self, _path: &str) -> Option<String> {
        None
    }
    /// Read one explicitly selected document without using the index or a directory scan.
    fn read_visible_document(&self, _path: &str, _identity: Option<&str>) -> Result<Vec<u8>> {
        Err("Хранилище не может подтвердить полноту чтения".into())
    }
    /// The index consumes complete managed Markdown, never a plausible prefix.
    fn read_verified_managed(&self, entry: &Entry) -> Result<Vec<u8>> {
        let bytes = self.read(&entry.path, Some(entry.size as usize + 1))?;
        if bytes.len() as u64 != entry.size {
            return Err(format!(
                "Размер заметки изменился или данные прочитаны не полностью: {}. Повторите чтение.",
                entry.path
            ));
        }
        Ok(bytes)
    }
    fn write(&self, path: &str, data: &[u8]) -> Result<()>;
    fn trash(&self, path: &str) -> Result<()>;
}
fn cli_link(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // FILE_ATTRIBUTE_REPARSE_POINT includes junctions.
        meta.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    meta.is_symlink()
}

pub struct DiskFs {
    pub root: PathBuf,
    skip_archive: bool,
}
pub fn safe_relative(value: &str) -> Result<PathBuf> {
    let p = Path::new(value);
    if value.is_empty()
        || value.contains('\\')
        || value.contains(':')
        || p.is_absolute()
        || p.components().any(|c| !matches!(c, Component::Normal(_)))
    {
        return Err(format!("Недопустимый путь: {value}"));
    }
    Ok(p.into())
}
impl DiskFs {
    pub fn new(root: &Path) -> Result<Self> {
        let root = fs::canonicalize(root).map_err(|e| e.to_string())?;
        if !root.is_dir() {
            return Err("Выберите каталог хранилища".into());
        }
        Ok(Self {
            root,
            skip_archive: false,
        })
    }
    pub fn with_cold_archive(mut self, folders: &Folders) -> Self {
        self.skip_archive = folders.cold_archive_available();
        self
    }
    /// Enumerate the CLI-managed directories only. Unlike the desktop scan,
    /// a visible link in those directories is an error.
    pub(crate) fn managed_entries(&self, folders: &Folders) -> Result<Vec<Entry>> {
        folders.validate()?;
        let mut files = Vec::new();
        for folder in [
            "Tasks",
            "Ideas",
            &folders.areas,
            &folders.projects,
            &folders.habits,
            &folders.habit_records,
            &folders.journals,
        ] {
            let mut root = self.root.clone();
            let mut missing = false;
            for component in safe_relative(folder)?.components() {
                root.push(component);
                match fs::symlink_metadata(&root) {
                    Ok(meta) if cli_link(&meta) || !meta.is_dir() => {
                        return Err(format!("Unsafe managed directory: {folder}"));
                    }
                    Ok(_) => {}
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                        missing = true;
                        break;
                    }
                    Err(e) => return Err(e.to_string()),
                }
            }
            if missing {
                continue;
            }
            for entry in WalkDir::new(root)
                .follow_links(false)
                .into_iter()
                .filter_entry(|e| {
                    e.depth() == 0 || !e.file_name().to_string_lossy().starts_with('.')
                })
            {
                let entry = entry.map_err(|e| e.to_string())?;
                let meta = fs::symlink_metadata(entry.path()).map_err(|e| e.to_string())?;
                if cli_link(&meta) {
                    return Err(format!("Unsafe link: {}", entry.path().display()));
                }
                if !meta.is_file()
                    || entry.path().extension().and_then(|e| e.to_str()) != Some("md")
                {
                    continue;
                }
                let relative = entry
                    .path()
                    .strip_prefix(&self.root)
                    .map_err(|e| e.to_string())?;
                let mut parts = Vec::new();
                for part in relative.components() {
                    let part = part.as_os_str().to_str().ok_or("Invalid UTF-8 path.")?;
                    if part.contains([':', '\\']) || part.chars().any(char::is_control) {
                        return Err(format!("Unsafe path: {}", relative.display()));
                    }
                    parts.push(part);
                }
                let path = parts.join("/");
                files.push(Entry {
                    path,
                    modified: 0,
                    size: meta.len(),
                    created: None,
                });
            }
        }
        files.sort_unstable_by(|a, b| a.path.cmp(&b.path));
        Ok(files)
    }

    pub fn resolve(&self, path: &str) -> Result<PathBuf> {
        let rel = safe_relative(path)?;
        let mut current = self.root.clone();
        for part in rel.components() {
            current.push(part);
            if current.exists()
                && fs::symlink_metadata(&current)
                    .map_err(|e| e.to_string())?
                    .file_type()
                    .is_symlink()
            {
                return Err("Символические ссылки внутри хранилища не поддерживаются".into());
            }
        }
        Ok(current)
    }
}
fn millis(t: std::time::SystemTime) -> i64 {
    t.duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as i64
}
impl DiskFs {
    fn list_markdown(
        &self,
        dir: &Path,
        max_depth: usize,
        skip_archive: bool,
    ) -> Result<Vec<Entry>> {
        let mut entries = vec![];
        for entry in WalkDir::new(dir)
            .follow_links(false)
            .max_depth(max_depth)
            .into_iter()
            .filter_entry(|e| {
                let name = e.file_name().to_string_lossy();
                e.depth() == 0
                    || (!name.starts_with('.')
                        && !(skip_archive && e.depth() == 1 && name == "Archive"))
            })
        {
            let entry = entry.map_err(|e| e.to_string())?;
            if !entry.file_type().is_file()
                || entry.path().extension().and_then(|v| v.to_str()) != Some("md")
            {
                continue;
            }
            let meta = entry.metadata().map_err(|e| e.to_string())?;
            entries.push(Entry {
                path: entry
                    .path()
                    .strip_prefix(&self.root)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/"),
                modified: millis(meta.modified().map_err(|e| e.to_string())?),
                size: meta.len(),
                created: meta.created().ok().map(millis),
            });
        }
        Ok(entries)
    }
}
impl VaultFs for DiskFs {
    fn entries(&self) -> Result<Vec<Entry>> {
        self.list_markdown(&self.root, usize::MAX, self.archive_enabled()?)
    }
    fn archive_enabled(&self) -> Result<bool> {
        if !self.skip_archive {
            return Ok(false);
        }
        match fs::symlink_metadata(self.root.join(crate::archive::ROOT_MARKER)) {
            Ok(meta) => Ok(meta.file_type().is_file()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
            Err(e) => Err(e.to_string()),
        }
    }
    fn archive_entries(&self, prefix: &str, depth: usize) -> Result<Vec<Entry>> {
        crate::archive::validate_path(prefix)?;
        let dir = self.resolve(prefix)?;
        match fs::symlink_metadata(&dir) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(vec![]),
            Err(e) => Err(e.to_string()),
            Ok(meta) if meta.is_dir() => self.list_markdown(&dir, depth, false),
            _ => Err("Путь архива не является папкой".into()),
        }
    }
    fn read(&self, path: &str, limit: Option<usize>) -> Result<Vec<u8>> {
        let file = fs::File::open(self.resolve(path)?).map_err(|e| e.to_string())?;
        let mut b = vec![];
        file.take(limit.unwrap_or(32 * 1024 * 1024) as u64)
            .read_to_end(&mut b)
            .map_err(|e| e.to_string())?;
        Ok(b)
    }
    fn read_visible_document(&self, path: &str, _identity: Option<&str>) -> Result<Vec<u8>> {
        let visible_path = || {
            let mut current = self.root.clone();
            for part in safe_relative(path)?.components() {
                current.push(part);
                let meta = fs::symlink_metadata(&current).map_err(|e| e.to_string())?;
                if cli_link(&meta) {
                    return Err("Ссылки в пути видимой заметки не поддерживаются".into());
                }
            }
            Ok::<_, String>(current)
        };
        let resolved = visible_path()?;
        let mut file = fs::File::open(&resolved).map_err(|e| e.to_string())?;
        let before = file.metadata().map_err(|e| e.to_string())?;
        if !before.is_file() || before.len() >= MAX_MANAGED_BYTES as u64 {
            return Err("Некорректный размер заметки".into());
        }
        let mut bytes = Vec::new();
        (&mut file)
            .take(before.len() + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        let after = file.metadata().map_err(|e| e.to_string())?;
        #[cfg(windows)]
        let open_id = same_file::Handle::from_file(file).map_err(|e| e.to_string())?;
        let current_path = visible_path()?;
        let current = fs::symlink_metadata(&current_path).map_err(|e| e.to_string())?;
        #[cfg(windows)]
        if open_id != same_file::Handle::from_path(&current_path).map_err(|e| e.to_string())? {
            return Err("Видимая заметка заменена во время чтения".into());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            if (after.dev(), after.ino()) != (current.dev(), current.ino()) {
                return Err("Видимая заметка заменена во время чтения".into());
            }
        }
        if !current.is_file()
            || bytes.len() as u64 != before.len()
            || current.len() != before.len()
            || after.len() != before.len()
            || after.modified().ok() != before.modified().ok()
            || current.modified().ok() != before.modified().ok()
        {
            return Err("Видимая заметка изменилась или прочитана не полностью".into());
        }
        Ok(bytes)
    }
    fn read_verified_managed(&self, entry: &Entry) -> Result<Vec<u8>> {
        let bytes = self.read_visible_document(&entry.path, None)?;
        if bytes.len() as u64 != entry.size {
            return Err(format!(
                "Размер заметки изменился после перечисления файлов: {}",
                entry.path
            ));
        }
        Ok(bytes)
    }
    fn write(&self, path: &str, data: &[u8]) -> Result<()> {
        let path = self.resolve(path)?;
        let parent = path.parent().ok_or("Нет родителя")?;
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        let tmp = parent.join(format!(
            ".syncthing.sloy-{}-{}.tmp",
            std::process::id(),
            Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ));
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)
            .map_err(|e| e.to_string())?;
        use std::io::Write;
        f.write_all(data)
            .and_then(|_| f.sync_all())
            .map_err(|e| e.to_string())?;
        drop(f);
        #[cfg(windows)]
        {
            if path.exists() {
                let backup = path.with_extension("sloy-backup");
                fs::rename(&path, &backup).map_err(|e| e.to_string())?;
                match fs::rename(&tmp, &path) {
                    Ok(_) => {
                        let _ = fs::remove_file(backup);
                    }
                    Err(e) => {
                        let _ = fs::rename(backup, &path);
                        return Err(e.to_string());
                    }
                }
            } else {
                fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
            }
        }
        #[cfg(not(windows))]
        fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
        Ok(())
    }
    fn trash(&self, path: &str) -> Result<()> {
        let from = self.resolve(path)?;
        let dest = self.resolve(&format!(
            ".trash/sloy/{}-{path}",
            Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ))?;
        fs::create_dir_all(dest.parent().unwrap()).map_err(|e| e.to_string())?;
        fs::rename(from, dest).map_err(|e| e.to_string())
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Document {
    pub path: String,
    pub text: String,
    pub hash: String,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Scan {
    pub documents: Vec<Document>,
    pub full: bool,
    pub deleted_paths: Vec<String>,
    pub knowledge: BTreeMap<String, u64>,
    pub knowledge_by_type: BTreeMap<String, BTreeMap<String, u64>>,
    pub conflicts: Vec<String>,
    pub files_checked: usize,
    pub files_read: usize,
    pub unknown_dates: usize,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Write {
    pub path: String,
    pub text: String,
    pub expected_hash: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Delete {
    pub path: String,
    pub expected_hash: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Changes {
    pub writes: Vec<Write>,
    pub deletes: Vec<Delete>,
}
pub fn digest(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}
pub fn database(path: &Path) -> Result<Connection> {
    let db = Connection::open(path).map_err(|e| e.to_string())?;
    db.execute_batch("PRAGMA journal_mode=WAL;CREATE TABLE IF NOT EXISTS files(path TEXT PRIMARY KEY, modified INTEGER, size INTEGER, hash TEXT, text TEXT, day TEXT);CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT);").map_err(|e|e.to_string())?;
    let has_kind = db.prepare("SELECT kind FROM files LIMIT 0").is_ok();
    if !has_kind {
        db.execute_batch("ALTER TABLE files ADD COLUMN kind TEXT")
            .map_err(|e| e.to_string())?;
    }
    Ok(db)
}
fn knowledge_kind(bytes: &[u8], path: &str, cfg: &Folders) -> String {
    let text = String::from_utf8_lossy(bytes);
    let rules = cfg.knowledge_types.rules();
    // Only the selected mode participates in classification.
    if cfg.knowledge_mode == KnowledgeMode::Properties {
        if let Some(yaml) = text
            .strip_prefix("---\n")
            .or_else(|| text.strip_prefix("---\r\n"))
            .and_then(|s| s.split("\n---").next())
        {
            if let Ok(v) = serde_yaml::from_str::<serde_yaml::Value>(yaml) {
                if let Some(value) = v.get(&cfg.knowledge_type_property) {
                    let values: Vec<_> = match value {
                        serde_yaml::Value::Sequence(list) => {
                            list.iter().filter_map(|v| v.as_str()).collect()
                        }
                        _ => value.as_str().into_iter().collect(),
                    };
                    let matches: Vec<_> = rules
                        .iter()
                        .filter(|(_, rule)| {
                            !rule.value.trim().is_empty()
                                && values.iter().any(|v| {
                                    v.trim().to_lowercase() == rule.value.trim().to_lowercase()
                                })
                        })
                        .collect();
                    if matches.len() == 1 {
                        return matches[0].0.into();
                    }
                }
            }
        }
        return "other".into();
    }
    let relative = path
        .strip_prefix(&format!("{}/", cfg.knowledge))
        .unwrap_or("");
    rules
        .iter()
        .filter(|(_, rule)| {
            !rule.folder.is_empty() && relative.starts_with(&format!("{}/", rule.folder))
        })
        .max_by_key(|(_, rule)| rule.folder.len())
        .map(|(kind, _)| *kind)
        .unwrap_or("other")
        .into()
}
fn created_day(bytes: &[u8], created: Option<i64>, cfg: &Folders) -> Option<String> {
    let text = String::from_utf8_lossy(bytes);
    let zone = cfg.timezone.parse::<Tz>().ok()?;
    if let Some(yaml) = text
        .strip_prefix("---\n")
        .or_else(|| text.strip_prefix("---\r\n"))
        .and_then(|s| s.split("\n---").next())
    {
        if let Ok(v) = serde_yaml::from_str::<serde_yaml::Value>(yaml) {
            if let Some(s) = v.get(&cfg.created_property).and_then(|x| x.as_str()) {
                if s.len() == 10 && chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok() {
                    return Some(s.into());
                }
                if (chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S").is_ok()
                    || chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M").is_ok())
                    && s.len() >= 10
                {
                    return Some(s[..10].into());
                }
                if let Ok(d) = DateTime::parse_from_rfc3339(s) {
                    return Some(d.with_timezone(&zone).format("%Y-%m-%d").to_string());
                }
            }
        }
    }
    created
        .and_then(DateTime::<Utc>::from_timestamp_millis)
        .map(|d| d.with_timezone(&zone).format("%Y-%m-%d").to_string())
}
type IndexedNote = (String, Option<String>, Option<String>, Option<String>);

fn read_indexed(
    fs: &dyn VaultFs,
    entry: &Entry,
    cfg: &Folders,
    verify_length: bool,
) -> Result<IndexedNote> {
    let is_knowledge = cfg.knowledge(&entry.path);
    let managed_integrity =
        cfg!(feature = "managed-read-integrity") && cfg.managed(&entry.path) && !is_knowledge;
    if managed_integrity && entry.size >= MAX_MANAGED_BYTES as u64 {
        return Err(format!("Слишком большая заметка: {}", entry.path));
    }
    let bytes = if managed_integrity {
        fs.read_verified_managed(entry)?
    } else {
        fs.read(
            &entry.path,
            if is_knowledge { Some(256 * 1024) } else { None },
        )?
    };
    let expected = if is_knowledge {
        entry.size.min(256 * 1024)
    } else {
        entry.size
    };
    if verify_length
        && expected > 0
        && expected <= 32 * 1024 * 1024
        && bytes.len() as u64 != expected
    {
        return Err(format!(
            "Размер заметки изменился или данные прочитаны не полностью: {}. Повторите чтение.",
            entry.path
        ));
    }
    let (day, kind) = if is_knowledge {
        (
            created_day(&bytes, entry.created, cfg),
            Some(knowledge_kind(&bytes, &entry.path, cfg)),
        )
    } else {
        (None, None)
    };
    let hash = digest(&bytes);
    let text = if cfg.managed(&entry.path) {
        if bytes.len() >= 32 * 1024 * 1024 {
            return Err(format!("Слишком большая заметка: {}", entry.path));
        }
        Some(String::from_utf8(bytes).map_err(|_| format!("Заметка не UTF-8: {}", entry.path))?)
    } else {
        None
    };
    Ok((hash, text, day, kind))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum IndexPhase {
    Listing,
    Reading,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexProgress {
    pub phase: IndexPhase,
    pub processed: usize,
    pub total: Option<usize>,
    pub reused: usize,
    pub retry: usize,
}

const CHECKPOINT_FILES: usize = 16;
const CHECKPOINT_BYTES: usize = 4 * 1024 * 1024;
const CHECKPOINT_TIME: std::time::Duration = std::time::Duration::from_millis(750);
const PROGRESS_INTERVAL: std::time::Duration = std::time::Duration::from_millis(200);
const STAGING_CONFIG: &str = "resumable.v1.folders";

fn index_schema(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS index_checkpoint (
            path TEXT PRIMARY KEY, modified INTEGER NOT NULL, size INTEGER NOT NULL,
            created INTEGER, hash TEXT NOT NULL, text TEXT, day TEXT, kind TEXT
        );",
    )
    .map_err(|e| e.to_string())
}

fn config_for(db: &Connection, key: &str) -> Result<Option<String>> {
    use rusqlite::OptionalExtension;
    db.query_row("SELECT value FROM meta WHERE key=?1", [key], |row| {
        row.get(0)
    })
    .optional()
    .map_err(|e| e.to_string())
}

fn flush_checkpoint(db: &mut Connection, rows: &mut Vec<(&Entry, IndexedNote)>) -> Result<()> {
    if rows.is_empty() {
        return Ok(());
    }
    let tx = db.transaction().map_err(|e| e.to_string())?;
    {
        let mut put = tx
            .prepare("INSERT OR REPLACE INTO index_checkpoint VALUES (?1,?2,?3,?4,?5,?6,?7,?8)")
            .map_err(|e| e.to_string())?;
        for (e, (hash, text, day, kind)) in rows.drain(..) {
            put.execute(params![
                e.path,
                e.modified,
                e.size as i64,
                e.created,
                hash,
                text,
                day,
                kind
            ])
            .map_err(|e| e.to_string())?;
        }
    }
    tx.commit().map_err(|e| e.to_string())
}

fn listed(fs: &dyn VaultFs, progress: &mut impl FnMut(IndexProgress)) -> Result<Vec<Entry>> {
    let event = |processed| IndexProgress {
        phase: IndexPhase::Listing,
        processed,
        total: None,
        reused: 0,
        retry: 0,
    };
    progress(event(0));
    let mut last = std::time::Instant::now();
    let entries = fs.entries_with_progress(&mut |processed| {
        if last.elapsed() >= PROGRESS_INTERVAL {
            progress(event(processed));
            last = std::time::Instant::now();
        }
    })?;
    sort_entries(entries)
}

fn sort_entries(mut entries: Vec<Entry>) -> Result<Vec<Entry>> {
    entries.sort_unstable_by(|a, b| a.path.cmp(&b.path));
    if let Some(pair) = entries.windows(2).find(|pair| pair[0].path == pair[1].path) {
        return Err(format!("Неоднозначный путь заметки: {}", pair[0].path));
    }
    Ok(entries)
}

/// Index a full snapshot without mutating the vault. Checkpoints are durable
/// batches separate from the published index. Provider reads never hold a
/// SQLite write transaction. An interrupted run keeps the old published index.
pub fn scan_resumable(
    fs: &dyn VaultFs,
    db: &mut Connection,
    cfg: &Folders,
    mut progress: impl FnMut(IndexProgress),
) -> Result<Scan> {
    cfg.validate()?;
    index_schema(db)?;
    let config = serde_json::to_string(cfg).map_err(|e| e.to_string())?;
    if config_for(db, STAGING_CONFIG)?.as_deref() != Some(config.as_str()) {
        let tx = db.transaction().map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM index_checkpoint", [])
            .map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT OR REPLACE INTO meta VALUES (?1,?2)",
            params![STAGING_CONFIG, config],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
    }
    let mut entries = listed(fs, &mut progress)?;
    let mut files_read = 0;
    let mut retry = 0;
    let relevant = |e: &&Entry| {
        e.path.contains(".sync-conflict-") || cfg.managed(&e.path) || cfg.knowledge(&e.path)
    };

    'refresh: loop {
        let selected: Vec<_> = entries
            .iter()
            .filter(|entry| {
                !entry.path.contains(".sync-conflict-")
                    && (cfg.managed(&entry.path) || cfg.knowledge(&entry.path))
            })
            .collect();
        let total = selected.len();
        let reading = |processed, reused| IndexProgress {
            phase: IndexPhase::Reading,
            processed,
            total: Some(total),
            reused,
            retry,
        };
        progress(reading(0, 0));
        let mut batch = Vec::new();
        let mut bytes = 0;
        let mut reused = 0;
        let mut last_checkpoint = std::time::Instant::now();
        let mut last_progress = std::time::Instant::now();
        for (i, e) in selected.iter().enumerate() {
            // Android providers can return 0 for an unknown last-modified date.
            // Never reuse such a row from another pass, even if size matches.
            let fresh = e.modified > 0
                && e.size > 0
                && db
                    .prepare_cached(
                        "SELECT EXISTS(SELECT 1 FROM index_checkpoint
                 WHERE path=?1 AND modified=?2 AND size=?3 AND created IS ?4)",
                    )
                    .map_err(|error| error.to_string())?
                    .query_row(
                        params![e.path, e.modified, e.size as i64, e.created],
                        |row| row.get::<_, bool>(0),
                    )
                    .map_err(|error| error.to_string())?;
            if fresh {
                reused += 1;
            } else {
                let row = match read_indexed(fs, e, cfg, true) {
                    Ok(row) => row,
                    Err(error) => {
                        flush_checkpoint(db, &mut batch)?;
                        // A disappearing/replaced note is often a concurrent
                        // sync, not a lasting access failure. Revalidate once
                        // and continue only when the read set really changed.
                        if let Ok(current) = fs.entries().and_then(sort_entries) {
                            if !entries
                                .iter()
                                .filter(relevant)
                                .eq(current.iter().filter(relevant))
                            {
                                entries = current;
                                retry += 1;
                                continue 'refresh;
                            }
                        }
                        return Err(error);
                    }
                };
                files_read += 1;
                bytes += row.1.as_ref().map_or(0, String::len);
                batch.push((*e, row));
            }
            if batch.len() >= CHECKPOINT_FILES
                || bytes >= CHECKPOINT_BYTES
                || last_checkpoint.elapsed() >= CHECKPOINT_TIME
            {
                flush_checkpoint(db, &mut batch)?;
                bytes = 0;
                last_checkpoint = std::time::Instant::now();
            }
            if i + 1 == total || last_progress.elapsed() >= PROGRESS_INTERVAL {
                progress(reading(i + 1, reused));
                last_progress = std::time::Instant::now();
            }
        }
        flush_checkpoint(db, &mut batch)?;

        // Changes during a read are not published. Restart from the fresh
        // listing and reuse only matching checkpoint revisions.
        let current = sort_entries(fs.entries()?)?;
        if !entries
            .iter()
            .filter(relevant)
            .eq(current.iter().filter(relevant))
        {
            entries = current;
            retry += 1;
            continue;
        }
        let tx = db.transaction().map_err(|e| e.to_string())?;
        let mut documents = Vec::new();
        let mut knowledge = BTreeMap::new();
        let mut knowledge_by_type: BTreeMap<String, BTreeMap<String, u64>> = BTreeMap::new();
        let mut unknown_dates = 0;
        let conflicts = entries
            .iter()
            .filter(|e| e.path.contains(".sync-conflict-"))
            .map(|e| e.path.clone())
            .collect();
        let active: HashSet<_> = selected.iter().map(|e| e.path.as_str()).collect();
        let deleted_paths = {
            let mut existing = tx
                .prepare("SELECT path FROM files")
                .map_err(|e| e.to_string())?;
            let rows = existing
                .query_map([], |row| row.get::<_, String>(0))
                .map_err(|e| e.to_string())?;
            let mut stale = Vec::new();
            for row in rows {
                let path = row.map_err(|e| e.to_string())?;
                if !active.contains(path.as_str()) {
                    stale.push(path);
                }
            }
            stale
        };
        for path in &deleted_paths {
            tx.execute("DELETE FROM files WHERE path=?1", [path])
                .map_err(|e| e.to_string())?;
        }
        {
            let mut get = tx.prepare(
                "SELECT hash,text,day,kind FROM index_checkpoint WHERE path=?1 AND modified=?2 AND size=?3 AND created IS ?4"
            ).map_err(|e| e.to_string())?;
            let mut publish = tx.prepare(
                "INSERT OR REPLACE INTO files (path,modified,size,hash,text,day,kind) VALUES (?1,?2,?3,?4,?5,?6,?7)"
            ).map_err(|e| e.to_string())?;
            for e in selected {
                let (hash, text, day, kind): IndexedNote = get
                    .query_row(
                        params![e.path, e.modified, e.size as i64, e.created],
                        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
                    )
                    .map_err(|err| format!("Индекс не удалось завершить для {}: {err}", e.path))?;
                publish
                    .execute(params![
                        e.path,
                        e.modified,
                        e.size as i64,
                        hash,
                        text,
                        day,
                        kind
                    ])
                    .map_err(|e| e.to_string())?;
                if cfg.knowledge(&e.path) {
                    if let Some(day) = day {
                        *knowledge.entry(day.clone()).or_default() += 1;
                        *knowledge_by_type
                            .entry(day)
                            .or_default()
                            .entry(kind.unwrap_or_else(|| "other".into()))
                            .or_default() += 1;
                    } else {
                        unknown_dates += 1;
                    }
                }
                if let Some(text) = text {
                    documents.push(Document {
                        path: e.path.clone(),
                        text,
                        hash,
                    });
                }
            }
        }
        tx.execute(
            "INSERT OR REPLACE INTO meta VALUES ('folders',?1)",
            [config],
        )
        .map_err(|e| e.to_string())?;
        // Keep warmed checkpoint rows for future opens, but prune deleted or
        // reconfigured entries in the same transaction as publication.
        tx.execute(
            "DELETE FROM index_checkpoint WHERE path NOT IN (SELECT path FROM files)",
            [],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        return Ok(Scan {
            documents,
            full: true,
            deleted_paths,
            knowledge,
            knowledge_by_type,
            conflicts,
            files_checked: current.len(),
            files_read,
            unknown_dates,
        });
    }
}
pub fn scan(
    fs: &dyn VaultFs,
    db: &mut Connection,
    cfg: &Folders,
    rebuild: bool,
    initial: bool,
) -> Result<Scan> {
    scan_with_written_paths(fs, db, cfg, rebuild, initial, &[])
}

pub fn scan_with_written_paths(
    fs: &dyn VaultFs,
    db: &mut Connection,
    cfg: &Folders,
    rebuild: bool,
    initial: bool,
    written_paths: &[String],
) -> Result<Scan> {
    cfg.validate()?;
    let config = serde_json::to_string(cfg).unwrap();
    let prev_config: String = db
        .query_row("SELECT value FROM meta WHERE key='folders'", [], |r| {
            r.get(0)
        })
        .unwrap_or_default();
    let rebuild = rebuild || config != prev_config;
    let written_paths: HashSet<&str> = written_paths.iter().map(String::as_str).collect();
    let entries = fs.entries()?;
    let mut old = HashMap::new();
    {
        let mut stmt = db
            .prepare(
                "SELECT path,modified,size,hash,CASE WHEN ?1 THEN text END,day,kind FROM files",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([initial && !rebuild], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    (
                        r.get::<_, i64>(1)?,
                        r.get::<_, i64>(2)? as u64,
                        r.get::<_, String>(3)?,
                        r.get::<_, Option<String>>(4)?,
                        r.get::<_, Option<String>>(5)?,
                        r.get::<_, Option<String>>(6)?,
                    ),
                ))
            })
            .map_err(|e| e.to_string())?;
        for row in rows {
            let (p, v) = row.map_err(|e| e.to_string())?;
            old.insert(p, v);
        }
    }
    let mut documents = vec![];
    let mut knowledge = BTreeMap::new();
    let mut knowledge_by_type: BTreeMap<String, BTreeMap<String, u64>> = BTreeMap::new();
    let mut conflicts = vec![];
    let mut files_read = 0;
    let mut unknown_dates = 0;
    let tx = db.transaction().map_err(|e| e.to_string())?;
    let checkpoints = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='index_checkpoint')",
        [], |row| row.get::<_, bool>(0),
    ).map_err(|e| e.to_string())?;
    let mut upsert = tx
        .prepare(
            "INSERT OR REPLACE INTO files (path,modified,size,hash,text,day,kind) VALUES (?1,?2,?3,?4,?5,?6,?7)",
        )
        .map_err(|e| e.to_string())?;
    for e in &entries {
        if e.path.contains(".sync-conflict-") {
            conflicts.push(e.path.clone());
            continue;
        }
        let managed = cfg.managed(&e.path);
        let is_knowledge = cfg.knowledge(&e.path);
        if !managed && !is_knowledge {
            continue;
        }
        let cached = old.remove(&e.path);
        let changed = rebuild
            || written_paths.contains(e.path.as_str())
            || cached
                .as_ref()
                .map(|c| c.0 != e.modified || c.1 != e.size)
                .unwrap_or(true);
        let (hash, text, day, kind) = if changed {
            files_read += 1;
            read_indexed(fs, e, cfg, false)?
        } else {
            let (_, _, hash, text, day, kind) = cached.unwrap();
            (hash, text, day, kind)
        };
        if is_knowledge {
            if let Some(day) = &day {
                *knowledge.entry(day.clone()).or_default() += 1;
                *knowledge_by_type
                    .entry(day.clone())
                    .or_default()
                    .entry(kind.clone().unwrap_or_else(|| "other".into()))
                    .or_default() += 1;
            } else {
                unknown_dates += 1;
            }
        }
        if changed {
            if checkpoints {
                tx.execute(
                    "DELETE FROM index_checkpoint WHERE path=?1 AND hash<>?2",
                    params![e.path, hash],
                )
                .map_err(|e| e.to_string())?;
            }
            upsert
                .execute(params![
                    e.path,
                    e.modified,
                    e.size as i64,
                    hash,
                    text,
                    day,
                    kind
                ])
                .map_err(|e| e.to_string())?;
        }
        if let Some(text) = text {
            documents.push(Document {
                path: e.path.clone(),
                text,
                hash,
            });
        }
    }
    drop(upsert);
    let deleted_paths: Vec<_> = old.into_keys().collect();
    for p in &deleted_paths {
        if checkpoints {
            tx.execute("DELETE FROM index_checkpoint WHERE path=?1", [p])
                .map_err(|e| e.to_string())?;
        }
        tx.execute("DELETE FROM files WHERE path=?1", [p])
            .map_err(|e| e.to_string())?;
    }
    if config != prev_config {
        tx.execute(
            "INSERT OR REPLACE INTO meta VALUES ('folders',?1)",
            [config],
        )
        .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(Scan {
        documents,
        full: initial || rebuild,
        deleted_paths,
        knowledge,
        knowledge_by_type,
        conflicts,
        files_checked: entries.len(),
        files_read,
        unknown_dates,
    })
}
pub fn commit(fs: &dyn VaultFs, changes: &Changes) -> Result<()> {
    let mut paths = HashSet::new();
    // Missing files are common in a new batch of journal notes. SAF listings
    // are recursive provider calls, so reuse one snapshot during validation.
    let mut existing: Option<HashSet<String>> = None;
    for (path, expected) in changes
        .writes
        .iter()
        .map(|w| (&w.path, &w.expected_hash))
        .chain(changes.deletes.iter().map(|w| (&w.path, &w.expected_hash)))
    {
        safe_relative(path)?;
        if !paths.insert(path) {
            return Err(format!("Два изменения одного файла: {path}"));
        }
        let actual = match fs.read(path, None) {
            Ok(b) => Some(digest(&b)),
            Err(_) => {
                if existing.is_none() {
                    existing = Some(fs.entries()?.into_iter().map(|entry| entry.path).collect());
                }
                if existing.as_ref().is_some_and(|paths| paths.contains(path)) {
                    return Err(format!("Не удалось прочитать {path}"));
                }
                None
            }
        };
        if &actual != expected {
            return Err(format!(
                "Файл изменён в Obsidian или Syncthing: {path}. Черновик сохранён локально."
            ));
        }
    }
    for w in &changes.writes {
        fs.write(&w.path, w.text.as_bytes())?;
    }
    for d in &changes.deletes {
        fs.trash(&d.path)?;
    }
    Ok(())
}
