use crate::storage::{safe_relative, DiskFs, Folders, KnowledgeMode, VaultFs};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap, VecDeque},
    fs,
    io::Write,
};

pub const MANIFEST: &str = "sloy.json";
const VERSION: u32 = 1;
const DIR_LIMIT: usize = 64;
const DIRECTORY_BUDGET: usize = 24;
const SAMPLE_LIMIT: usize = 18;
const SAMPLE_BYTES: usize = 16 * 1024;
const MANIFEST_LIMIT: usize = 64 * 1024;
type Result<T> = std::result::Result<T, String>;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ChildKind {
    Directory,
    File,
    Other,
}
#[derive(Clone, Debug)]
pub struct Child {
    pub name: String,
    pub kind: ChildKind,
}
pub trait SetupFs: VaultFs {
    fn name(&self) -> Result<String>;
    fn children(&self, directory: &str, limit: usize) -> Result<Vec<Child>>;
    fn create_directory(&self, directory: &str) -> Result<()>;
    fn create_manifest(&self, data: &[u8]) -> Result<()>;
}
impl SetupFs for DiskFs {
    fn name(&self) -> Result<String> {
        Ok(self
            .root
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_else(|| "Хранилище".into()))
    }
    fn children(&self, directory: &str, limit: usize) -> Result<Vec<Child>> {
        let path = if directory.is_empty() {
            self.root.clone()
        } else {
            self.resolve(directory)?
        };
        fs::read_dir(path)
            .map_err(|e| e.to_string())?
            .take(limit)
            .map(|item| {
                let entry = item.map_err(|e| e.to_string())?;
                let kind = entry.file_type().map_err(|e| e.to_string())?;
                let name = entry
                    .file_name()
                    .into_string()
                    .map_err(|_| "Имя файла — не UTF-8.".to_owned())?;
                Ok(Child {
                    name,
                    kind: if kind.is_dir() {
                        ChildKind::Directory
                    } else if kind.is_file() {
                        ChildKind::File
                    } else {
                        ChildKind::Other
                    },
                })
            })
            .collect()
    }
    fn create_directory(&self, directory: &str) -> Result<()> {
        fs::create_dir_all(self.resolve(directory)?).map_err(|e| e.to_string())
    }
    fn create_manifest(&self, data: &[u8]) -> Result<()> {
        let path = self.resolve(MANIFEST)?;
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(path)
            .map_err(|e| format!("Не удалось создать {MANIFEST} без перезаписи: {e}"))?;
        // create_new is exclusive, including if a different device just synced
        // its manifest. Keep any interrupted file for review, never overwrite it.
        file.write_all(data)
            .and_then(|_| file.sync_all())
            .map_err(|e| e.to_string())
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    version: u32,
    folders: Folders,
}
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SetupSource {
    Manifest,
    Legacy,
    Empty,
    Review,
}
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ManifestStatus {
    Valid,
    Missing,
    Invalid,
    Unreadable,
    Unknown,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupInspection {
    pub name: String,
    pub source: SetupSource,
    pub manifest_status: ManifestStatus,
    pub folders: Folders,
    pub warnings: Vec<String>,
}
fn portable_path(path: &str) -> Result<()> {
    safe_relative(path)?;
    if path.split('/').any(|part| {
        part.is_empty()
            || part == "."
            || part == ".."
            || part.starts_with('.')
            || part.ends_with(['.', ' '])
            || part.eq_ignore_ascii_case(MANIFEST)
            || part
                .chars()
                .any(|c| c.is_control() || "<>:\"\\|?*".contains(c))
    }) {
        return Err(format!("Путь не переносится между устройствами: {path}"));
    }
    Ok(())
}
fn validate_portable(folders: &Folders) -> Result<()> {
    folders.validate()?;
    for dir in top_dirs(folders) {
        portable_path(dir)?;
    }
    for rule in [
        &folders.knowledge_types.quotes,
        &folders.knowledge_types.reflections,
        &folders.knowledge_types.thoughts,
    ] {
        if !rule.folder.is_empty() {
            portable_path(&rule.folder)?;
        }
    }
    for field in [&folders.created_property, &folders.knowledge_type_property] {
        if field.chars().any(char::is_control) {
            return Err("В имени свойства есть недопустимые символы.".into());
        }
    }
    Ok(())
}
fn top_dirs(cfg: &Folders) -> [&str; 9] {
    [
        "Tasks",
        "Ideas",
        &cfg.areas,
        &cfg.projects,
        &cfg.habits,
        &cfg.habit_records,
        &cfg.journals,
        &cfg.knowledge,
        &cfg.attachments,
    ]
}
fn known_shape(value: &serde_json::Value, defaults: &serde_json::Value) -> bool {
    match (value, defaults) {
        (serde_json::Value::Object(value), serde_json::Value::Object(defaults)) => {
            value.len() == defaults.len()
                && value
                    .iter()
                    .all(|(k, v)| defaults.get(k).is_some_and(|d| known_shape(v, d)))
        }
        (serde_json::Value::String(_), serde_json::Value::String(_)) => true,
        _ => false,
    }
}
fn parse_manifest(bytes: &[u8]) -> Result<Folders> {
    if bytes.len() > MANIFEST_LIMIT {
        return Err("sloy.json превышает допустимый размер.".into());
    }
    let raw: serde_json::Value = serde_json::from_slice(bytes)
        .map_err(|_| "Не удалось прочитать JSON в sloy.json.".to_owned())?;
    if raw.get("version").and_then(|v| v.as_u64()) != Some(u64::from(VERSION)) {
        return Err("Неподдерживаемая версия sloy.json. Не перезаписывайте его.".into());
    }
    let defaults = serde_json::to_value(Folders::default()).map_err(|e| e.to_string())?;
    if !raw
        .get("folders")
        .is_some_and(|v| known_shape(v, &defaults))
    {
        return Err("sloy.json не содержит полного набора переносимых правил v1 или содержит неизвестные поля.".into());
    }
    let parsed: Manifest =
        serde_json::from_value(raw).map_err(|_| "Некорректный sloy.json.".to_owned())?;
    validate_portable(&parsed.folders)?;
    Ok(parsed.folders)
}

struct Walker<'a> {
    fs: &'a dyn SetupFs,
    lists: HashMap<String, Vec<Child>>,
    bounded: bool,
}
impl Walker<'_> {
    fn children(&mut self, path: &str) -> Result<Option<&[Child]>> {
        if !self.lists.contains_key(path) {
            if self.lists.len() >= DIRECTORY_BUDGET {
                self.bounded = true;
                return Ok(None);
            }
            let list = self.fs.children(path, DIR_LIMIT + 1).map_err(|e| {
                format!(
                    "Не удалось проверить каталог {}: {e}",
                    if path.is_empty() {
                        "хранилища"
                    } else {
                        path
                    }
                )
            })?;
            self.bounded |= list.len() > DIR_LIMIT;
            self.lists.insert(path.into(), list);
        }
        Ok(self.lists.get(path).map(Vec::as_slice))
    }
    fn directory(&mut self, path: &str) -> Result<Option<bool>> {
        let mut parent = String::new();
        for component in path.split('/') {
            let Some(list) = self.children(&parent)? else {
                return Ok(None);
            };
            match list.iter().find(|entry| entry.name == component) {
                Some(entry) if entry.kind == ChildKind::Directory => {}
                Some(_) => {
                    return Err(format!(
                        "Ожидалась папка, но найден файл или ссылка: {path}"
                    ))
                }
                None if list.len() > DIR_LIMIT => return Ok(None),
                None => return Ok(Some(false)),
            }
            if !parent.is_empty() {
                parent.push('/');
            }
            parent.push_str(component);
        }
        Ok(Some(true))
    }
}
fn metadata(bytes: &[u8]) -> Option<serde_yaml::Mapping> {
    let text = std::str::from_utf8(bytes).ok()?;
    let mut lines = text.lines();
    if lines.next()?.trim_end() != "---" {
        return None;
    }
    let mut yaml = String::new();
    for line in lines {
        if line.trim_end() == "---" {
            return serde_yaml::from_str(&yaml).ok();
        }
        yaml.push_str(line);
        yaml.push('\n');
    }
    None
}
fn legacy(
    walk: &mut Walker<'_>,
    mut folders: Folders,
    cold_archive: bool,
) -> Result<SetupInspection> {
    let mut queue = VecDeque::from([String::new()]);
    let mut typed: BTreeMap<&str, BTreeSet<String>> = BTreeMap::new();
    let mut count = 0;
    let mut read_failed = false;
    let mut knowledge_folders = false;
    let mut knowledge_properties = false;
    let mut found_sloy = false;
    let mut created_fields = BTreeSet::new();
    while let Some(dir) = queue.pop_front() {
        let Some(children) = walk.children(&dir)?.map(ToOwned::to_owned) else {
            break;
        };
        let mut local = 0;
        for child in children.into_iter().take(DIR_LIMIT) {
            if child.name.starts_with('.')
                || (cold_archive && dir.is_empty() && child.name == "Archive")
                || safe_relative(&child.name).is_err()
                || child.name.contains('/')
            {
                continue;
            }
            let path = if dir.is_empty() {
                child.name.clone()
            } else {
                format!("{dir}/{}", child.name)
            };
            if child.kind == ChildKind::Directory {
                if dir.matches('/').count() < 2 {
                    queue.push_back(path);
                }
                continue;
            }
            if child.kind != ChildKind::File
                || !child.name.ends_with(".md")
                || count >= SAMPLE_LIMIT
                || local >= 2
            {
                continue;
            }
            count += 1;
            local += 1;
            let Ok(bytes) = walk.fs.read(&path, Some(SAMPLE_BYTES)) else {
                read_failed = true;
                continue;
            };
            let note = metadata(&bytes);
            if let Some(note) = &note {
                if let Some(kind) = note.get("sloy_type").and_then(|v| v.as_str()) {
                    if matches!((kind, dir.as_str()), ("task", "Tasks") | ("idea", "Ideas")) {
                        found_sloy = true;
                    }
                    if !dir.is_empty()
                        && matches!(
                            kind,
                            "area" | "project" | "habit" | "habit-record" | "journal"
                        )
                    {
                        let root = if kind == "journal" {
                            match dir.rsplit_once('/') {
                                Some((
                                    root,
                                    "Daily" | "Weekly" | "Quarterly" | "Yearly" | "Legacy",
                                )) => root,
                                _ => &dir,
                            }
                        } else {
                            &dir
                        };
                        typed
                            .entry(match kind {
                                "area" => "area",
                                "project" => "project",
                                "habit" => "habit",
                                "habit-record" => "habit-record",
                                _ => "journal",
                            })
                            .or_default()
                            .insert(root.to_owned());
                        found_sloy = true;
                    }
                }
            }
            if dir == folders.knowledge || dir.starts_with(&format!("{}/", folders.knowledge)) {
                knowledge_folders |= [
                    &folders.knowledge_types.quotes,
                    &folders.knowledge_types.reflections,
                    &folders.knowledge_types.thoughts,
                ]
                .iter()
                .any(|rule| {
                    !rule.folder.is_empty()
                        && (dir == format!("{}/{}", folders.knowledge, rule.folder)
                            || dir.starts_with(&format!("{}/{}/", folders.knowledge, rule.folder)))
                });
                if let Some(note) = &note {
                    let property = note.get(&folders.knowledge_type_property);
                    let known: Vec<_> = [
                        &folders.knowledge_types.quotes,
                        &folders.knowledge_types.reflections,
                        &folders.knowledge_types.thoughts,
                    ]
                    .iter()
                    .map(|rule| rule.value.trim().to_lowercase())
                    .filter(|v| !v.is_empty())
                    .collect();
                    let matches = |v: &serde_yaml::Value| {
                        v.as_str()
                            .is_some_and(|s| known.contains(&s.trim().to_lowercase()))
                    };
                    knowledge_properties |= property.is_some_and(|v| {
                        matches(v) || v.as_sequence().is_some_and(|seq| seq.iter().any(matches))
                    });
                    for property in ["created", "createdAt", "date"] {
                        if note
                            .get(property)
                            .and_then(|v| v.as_str())
                            .and_then(|s| s.get(..10))
                            .is_some_and(|s| {
                                chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok()
                            })
                        {
                            created_fields.insert(property);
                        }
                    }
                }
            }
        }
    }
    let original = folders.clone();
    let mut warnings = Vec::new();
    let mut typed_ambiguous = false;
    for (kind, paths) in typed {
        if paths.len() != 1 {
            typed_ambiguous = true;
            warnings.push(format!(
                "Несколько папок одного типа ({kind}); проверьте путь."
            ));
            continue;
        }
        let target = match kind {
            "area" => &mut folders.areas,
            "project" => &mut folders.projects,
            "habit" => &mut folders.habits,
            "habit-record" => &mut folders.habit_records,
            _ => &mut folders.journals,
        };
        // A saved layout may intentionally use Archive despite an opt-in marker.
        // Never change that configured path based on another note elsewhere.
        if !(cold_archive
            && target
                .split('/')
                .next()
                .is_some_and(|root| root.eq_ignore_ascii_case("Archive")))
        {
            *target = paths.into_iter().next().unwrap();
        }
    }
    if knowledge_properties && !knowledge_folders {
        folders.knowledge_mode = KnowledgeMode::Properties;
    } else if knowledge_folders && !knowledge_properties {
        folders.knowledge_mode = KnowledgeMode::Folders;
    } else if knowledge_properties {
        warnings.push("Есть признаки обоих режимов Knowledge. Выберите режим вручную.".into());
    } else {
        warnings.push("Режим Knowledge не удалось определить; показаны текущие значения.".into());
    }
    let date_ambiguous = created_fields.len() != 1;
    if !date_ambiguous {
        folders.created_property = created_fields.into_iter().next().unwrap().into();
    } else {
        warnings.push("Свойство даты не определено однозначно; проверьте его.".into());
    }
    warnings
        .push("Часовой пояс не определяется по заметкам. Проверьте его перед подключением.".into());
    let invalid_inference = validate_portable(&folders).is_err();
    if invalid_inference {
        warnings.push(
            "Обнаруженные пути пересекаются или не переносимы; показаны текущие значения.".into(),
        );
        folders = original;
    }
    if walk.bounded || count == SAMPLE_LIMIT {
        warnings.push("Просмотрена только часть дерева и заметок.".into());
    }
    if read_failed {
        warnings
            .push("Некоторые заметки не удалось прочитать; безопасная проверка ограничена.".into());
    }
    if !found_sloy {
        warnings.push(
            "В папке есть файлы или каталоги, но структуру Sloy не удалось подтвердить.".into(),
        );
    }
    let review = !found_sloy
        || knowledge_properties == knowledge_folders
        || typed_ambiguous
        || date_ambiguous
        || invalid_inference
        || read_failed
        || walk.bounded;
    Ok(SetupInspection {
        name: walk.fs.name()?,
        source: if review {
            SetupSource::Review
        } else {
            SetupSource::Legacy
        },
        manifest_status: ManifestStatus::Missing,
        folders,
        warnings,
    })
}

pub fn inspect(fs: &dyn SetupFs, fallback: Folders) -> Result<SetupInspection> {
    let mut walk = Walker {
        fs,
        lists: HashMap::new(),
        bounded: false,
    };
    let root = walk.children("")?.unwrap();
    if root.is_empty() {
        return Ok(SetupInspection {
            name: fs.name()?,
            source: SetupSource::Empty,
            manifest_status: ManifestStatus::Missing,
            folders: Folders::default(),
            warnings: vec![],
        });
    }
    if let Some(entry) = root
        .iter()
        .find(|entry| entry.name.eq_ignore_ascii_case(MANIFEST))
    {
        let parsed = if entry.kind == ChildKind::File
            && entry.name == MANIFEST
            && root
                .iter()
                .filter(|entry| entry.name.eq_ignore_ascii_case(MANIFEST))
                .count()
                == 1
        {
            fs.read(MANIFEST, Some(MANIFEST_LIMIT + 1))
                .map_err(|error| {
                    (
                        ManifestStatus::Unreadable,
                        format!("Нет доступа для чтения sloy.json: {error}"),
                    )
                })
                .and_then(|bytes| {
                    parse_manifest(&bytes).map_err(|error| (ManifestStatus::Invalid, error))
                })
        } else {
            Err((
                ManifestStatus::Invalid,
                "Найден неподходящий sloy.json (имя, папка или ссылка). Он не будет перезаписан."
                    .into(),
            ))
        };
        match parsed {
            Ok(folders) => {
                let mut warnings = Vec::new();
                for path in top_dirs(&folders) {
                    match walk.directory(path) {
                        Ok(Some(true)) => {}
                        Ok(Some(false)) => {
                            warnings.push(format!("Папка пока отсутствует: {path}."))
                        }
                        Ok(None) => warnings.push(format!("Не удалось подтвердить папку: {path}.")),
                        Err(error) => warnings.push(error),
                    }
                }
                return Ok(SetupInspection {
                    name: fs.name()?,
                    source: SetupSource::Manifest,
                    manifest_status: ManifestStatus::Valid,
                    folders,
                    warnings,
                });
            }
            Err((manifest_status, error)) => {
                return Ok(SetupInspection {
                    name: fs.name()?,
                    source: SetupSource::Review,
                    manifest_status,
                    folders: fallback,
                    warnings: vec![error],
                })
            }
        }
    }
    // Only heuristic inspection excludes a marked archive. Its marker is a
    // regular root file; a folder, symlink or marker in a subtree is not opt-in.
    // A valid manifest above always takes precedence, even for Archive paths.
    let cold_archive = root
        .iter()
        .any(|entry| entry.name == crate::archive::ROOT_MARKER && entry.kind == ChildKind::File);
    if walk.bounded {
        return Ok(SetupInspection {
            name: fs.name()?, source: SetupSource::Review, manifest_status: ManifestStatus::Unknown, folders: fallback,
            warnings: vec!["В корне слишком много записей: наличие sloy.json и структуру подтвердить не удалось.".into()],
        });
    }
    legacy(&mut walk, fallback, cold_archive)
}

pub fn validate(folders: &Folders) -> Result<()> {
    validate_portable(folders)
}

fn manifest_bytes(folders: Folders) -> Result<Vec<u8>> {
    validate_portable(&folders)?;
    let data = serde_json::to_vec_pretty(&Manifest {
        version: VERSION,
        folders,
    })
    .map_err(|e| e.to_string())?;
    if data.len() > MANIFEST_LIMIT {
        return Err("Настройки хранилища слишком большие.".into());
    }
    Ok(data)
}

pub fn save_missing_manifest(fs: &dyn SetupFs, folders: Folders) -> Result<()> {
    let data = manifest_bytes(folders)?;
    let root = fs.children("", DIR_LIMIT + 1)?;
    if root
        .iter()
        .any(|entry| entry.name.eq_ignore_ascii_case(MANIFEST))
    {
        return Err("Имя sloy.json уже занято в корне. Существующий файл не изменён.".into());
    }
    if root.len() > DIR_LIMIT {
        return Err(
            "Отсутствие sloy.json не подтверждено. Файл не изменён; перечитайте папку.".into(),
        );
    }
    fs.create_manifest(&data)
}

pub fn initialize_empty(fs: &dyn SetupFs, folders: Folders) -> Result<()> {
    let data = manifest_bytes(folders.clone())?;
    if !fs.children("", 1)?.is_empty() {
        return Err(
            "Папка больше не пуста. Выберите её снова; существующие данные не изменены.".into(),
        );
    }
    for path in top_dirs(&folders) {
        fs.create_directory(path)?;
    }
    for period in ["Daily", "Weekly", "Quarterly", "Yearly"] {
        fs.create_directory(&format!("{}/{period}", folders.journals))?;
    }
    if folders.knowledge_mode == KnowledgeMode::Folders {
        for rule in [
            &folders.knowledge_types.quotes,
            &folders.knowledge_types.reflections,
            &folders.knowledge_types.thoughts,
        ] {
            if !rule.folder.is_empty() {
                fs.create_directory(&format!("{}/{}", folders.knowledge, rule.folder))?;
            }
        }
    }
    fs.create_manifest(&data)
}
