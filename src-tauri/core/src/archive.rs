//! Explicit, read-only browsing. No archived Markdown is opened by active vault scans.
use crate::storage::{safe_relative, VaultFs};
use serde::{Deserialize, Serialize};

type Result<T> = std::result::Result<T, String>;
pub const ROOT_MARKER: &str = ".sloy-cold-archive-v1";
const HEADER_BYTES: usize = 16 * 1024;
const SEARCH_BYTES: usize = 512 * 1024;
const NOTE_BYTES: usize = 2 * 1024 * 1024;
const SCAN_LIMIT: usize = 32;

#[derive(Clone, Copy, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Project,
    Task,
    Idea,
}
impl Kind {
    fn folder(self) -> &'static str {
        match self {
            Self::Project => "Projects",
            Self::Task => "Tasks",
            Self::Idea => "Ideas",
        }
    }
}

/// Avoid platform-dependent normalization, hidden files and untrusted external paths.
pub fn validate_path(path: &str) -> Result<()> {
    safe_relative(path)?;
    if !path.starts_with("Archive/")
        || path
            .split('/')
            .any(|p| p.is_empty() || p.starts_with('.') || p.chars().any(char::is_control))
    {
        return Err("Недопустимый путь архива".into());
    }
    Ok(())
}

fn branch_path(path: &str) -> bool {
    if validate_path(path).is_err() {
        return false;
    }
    let parts: Vec<_> = path.split('/').skip(1).collect();
    parts.len() >= 2 && parts.len() % 2 == 0 && parts.chunks_exact(2).all(|p| p[0] == "Projects")
}

fn path_kind(path: &str) -> Option<Kind> {
    validate_path(path).ok()?;
    let (folder, name) = path.rsplit_once('/')?;
    if !name.ends_with(".md") || name.contains(".sync-conflict-") {
        return None;
    }
    if name == "project.md" && branch_path(folder) {
        return Some(Kind::Project);
    }
    if folder == "Archive/Ideas" {
        return Some(Kind::Idea);
    }
    if folder == "Archive/Tasks" || folder.strip_suffix("/Tasks").is_some_and(branch_path) {
        return Some(Kind::Task);
    }
    None
}

#[derive(Debug, Deserialize)]
struct Header {
    sloy_id: String,
    sloy_type: Kind,
    title: Option<String>,
    name: Option<String>,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Card {
    pub id: String,
    pub kind: Kind,
    pub path: String,
    pub title: String,
    pub branch: Option<String>,
}
#[derive(Debug, Serialize)]
pub struct Note {
    pub card: Card,
    pub body: String,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    pub kind: Kind,
    pub branch: Option<String>,
    #[serde(default)]
    pub query: String,
    #[serde(default)]
    pub content: bool,
    pub cursor: Option<String>,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    pub enabled: bool,
    pub cards: Vec<Card>,
    pub cursor: Option<String>,
    pub bytes_limited: bool,
}

fn unline(bytes: &[u8]) -> &[u8] {
    let bytes = bytes.strip_suffix(b"\n").unwrap_or(bytes);
    bytes.strip_suffix(b"\r").unwrap_or(bytes)
}
fn parse(path: &str, bytes: &[u8]) -> Option<(Card, String)> {
    let kind = path_kind(path)?;
    let mut lines = bytes.split_inclusive(|b| *b == b'\n');
    let first = unline(lines.next()?);
    if first.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&first) != b"---" {
        return None;
    }
    let mut header_bytes = Vec::new();
    let mut separator = false;
    for l in lines.by_ref() {
        if unline(l) == b"---" {
            separator = true;
            break;
        }
        if header_bytes.len() + l.len() > HEADER_BYTES {
            return None;
        }
        header_bytes.extend_from_slice(l);
    }
    if !separator {
        return None;
    }
    let header: Header = serde_yaml::from_slice(&header_bytes).ok()?;
    if header.sloy_type != kind || header.sloy_id.trim().is_empty() {
        return None;
    }
    let title = header
        .title
        .or(header.name)
        .filter(|value| !value.trim().is_empty())?;
    let body = String::from_utf8_lossy(&lines.flatten().copied().collect::<Vec<_>>()).into_owned();
    let branch = (kind == Kind::Project).then(|| path.rsplit_once('/').unwrap().0.to_owned());
    Some((
        Card {
            id: header.sloy_id,
            kind,
            path: path.into(),
            title,
            branch,
        },
        body,
    ))
}

pub fn list(fs: &dyn VaultFs, request: Request) -> Result<Page> {
    let query = request.query.trim().to_lowercase();
    if query.chars().count() > 256 {
        return Err("Поисковый запрос слишком длинный".into());
    }
    if !fs.archive_enabled()? {
        return Ok(Page {
            enabled: false,
            cards: Vec::new(),
            cursor: None,
            bytes_limited: false,
        });
    }
    let search = !query.is_empty();
    let content = search && request.content;
    let depth = if search {
        usize::MAX
    } else if request.kind == Kind::Project {
        2
    } else {
        1
    };
    let folder = if let Some(branch) = request.branch {
        if !branch_path(&branch) || request.kind == Kind::Idea {
            return Err("Недопустимая ветка архива".into());
        }
        format!("{}/{}", branch, request.kind.folder())
    } else {
        format!("Archive/{}", request.kind.folder())
    };
    if let Some(cursor) = &request.cursor {
        validate_path(cursor)?;
    }
    let tasks_in_projects = search && request.kind == Kind::Task && folder == "Archive/Tasks";
    let mut entries = fs.archive_entries(&folder, depth)?;
    if tasks_in_projects {
        entries.extend(fs.archive_entries("Archive/Projects", usize::MAX)?);
    }
    entries.retain(|e| {
        (e.path.starts_with(&format!("{folder}/"))
            || tasks_in_projects && e.path.starts_with("Archive/Projects/"))
            && path_kind(&e.path) == Some(request.kind)
            && request.cursor.as_ref().is_none_or(|c| &e.path > c)
    });
    entries.sort_unstable_by(|a, b| a.path.cmp(&b.path));
    entries.dedup_by(|a, b| a.path == b.path);
    let cursor = (entries.len() > SCAN_LIMIT).then(|| entries[SCAN_LIMIT - 1].path.clone());
    let mut cards = Vec::new();
    let mut bytes_limited = false;
    for entry in entries.into_iter().take(SCAN_LIMIT) {
        let limit = if content { SEARCH_BYTES } else { HEADER_BYTES };
        bytes_limited |= content && entry.size > limit as u64;
        let bytes = fs.read(&entry.path, Some(limit))?;
        let Some((card, body)) = parse(&entry.path, &bytes) else {
            continue;
        };
        if !search
            || card.title.to_lowercase().contains(&query)
            || content && body.to_lowercase().contains(&query)
        {
            cards.push(card);
        }
    }
    Ok(Page {
        enabled: true,
        cards,
        cursor,
        bytes_limited,
    })
}

pub fn read(fs: &dyn VaultFs, path: &str) -> Result<Note> {
    path_kind(path).ok_or("Недопустимый путь архивной карточки")?;
    if !fs.archive_enabled()? {
        return Err("Отдельный архив файлов не настроен".into());
    }
    let bytes = fs.read(path, Some(NOTE_BYTES + 1))?;
    if bytes.len() > NOTE_BYTES {
        return Err("Архивная карточка слишком велика для просмотра".into());
    }
    let (card, body) = parse(path, &bytes).ok_or("Не удалось прочитать архивную карточку")?;
    Ok(Note { card, body })
}
