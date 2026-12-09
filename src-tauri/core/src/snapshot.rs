//! A portable, read-only projection of a published vault scan.
//! Loading this file must never seed the authoritative file cache.
use crate::{
    storage::{digest, safe_relative, Document, Folders, VaultFs},
    vault_setup::{ChildKind, SetupFs},
};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, io::Write};

pub const FILE: &str = "sloy-index.snapshot";
pub const MAX_BYTES: usize = 128 * 1024 * 1024;
const MAX_DOCUMENTS: usize = 100_000;
const MAX_HEADER: usize = 96 * 1024;
const MAX_CARDS: usize = 20;
const MAX_ROOT_ITEMS: usize = 4096;
const MAX_CARD_TEXT: usize = 640;
const FORMAT: &str = "sloy-index-preview";
const VERSION: u32 = 1;
type Result<T> = std::result::Result<T, String>;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Card {
    pub path: String,
    pub title: String,
    pub excerpt: String,
}
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Preview {
    pub document_count: usize,
    pub cards: Vec<Card>,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Header {
    format: String,
    version: u32,
    folders_digest: String,
    preview_digest: String,
    preview: Preview,
}

fn err(error: impl std::fmt::Display) -> String {
    error.to_string()
}
fn folders_digest(cfg: &Folders) -> Result<String> {
    cfg.validate()?;
    Ok(digest(&serde_json::to_vec(cfg).map_err(err)?))
}
fn valid_path(path: &str) -> bool {
    path.len() <= 1024
        && safe_relative(path).is_ok()
        && path.ends_with(".md")
        && path
            .split('/')
            .all(|p| !p.is_empty() && !p.starts_with('.'))
        && !path.chars().any(char::is_control)
}
fn card(path: &str, text: &str) -> Option<Card> {
    if !valid_path(path) {
        return None;
    }
    let body = text
        .strip_prefix("---\n")
        .and_then(|s| s.split_once("\n---\n"))
        .map_or(text, |(_, body)| body);
    let title = body
        .lines()
        .find_map(|line| line.strip_prefix("# "))
        .filter(|value| !value.trim().is_empty())
        .or_else(|| path.rsplit('/').next()?.strip_suffix(".md"))?;
    Some(Card {
        path: path.into(),
        title: title.chars().take(160).collect(),
        excerpt: body.trim().chars().take(MAX_CARD_TEXT).collect(),
    })
}

// Prevent unbounded allocation while serializing a large local index.
#[derive(Default)]
struct Buffer(Vec<u8>);
impl Write for Buffer {
    fn write(&mut self, chunk: &[u8]) -> std::io::Result<usize> {
        if self.0.len().saturating_add(chunk.len()) > MAX_BYTES {
            return Err(std::io::Error::other("Снимок больше 128 МиБ."));
        }
        self.0.extend_from_slice(chunk);
        Ok(chunk.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}
fn row(buffer: &mut Buffer, value: &impl Serialize) -> Result<()> {
    serde_json::to_writer(&mut *buffer, value).map_err(err)?;
    buffer.write_all(b"\n").map_err(err)
}

/// Export only committed database rows; do not crawl or write Markdown.
pub fn export(fs: &dyn SetupFs, db: &Connection, cfg: &Folders) -> Result<Preview> {
    let config: String = db
        .query_row("SELECT value FROM meta WHERE key='folders'", [], |r| {
            r.get(0)
        })
        .map_err(|_| "Сначала дождитесь завершения индексации.".to_owned())?;
    if config != serde_json::to_string(cfg).map_err(err)? {
        return Err("Настройки хранилища изменились. Сначала обновите индекс.".into());
    }
    let document_count: i64 = db
        .query_row(
            "SELECT COUNT(*) FROM files WHERE text IS NOT NULL",
            [],
            |r| r.get(0),
        )
        .map_err(err)?;
    if !(0..=MAX_DOCUMENTS as i64).contains(&document_count) {
        return Err("Снимок содержит слишком много файлов.".into());
    }
    let mut preview = Preview {
        document_count: document_count as usize,
        cards: Vec::new(),
    };
    {
        let mut stmt = db.prepare("SELECT path,text FROM files WHERE text IS NOT NULL ORDER BY CASE WHEN path LIKE 'Tasks/%' THEN 0 ELSE 1 END,path LIMIT ?1").map_err(err)?;
        let rows = stmt
            .query_map([MAX_CARDS as i64], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })
            .map_err(err)?;
        for values in rows {
            let (path, text) = values.map_err(err)?;
            if let Some(card) = card(&path, &text) {
                preview.cards.push(card);
            }
        }
    }
    let header = Header {
        format: FORMAT.into(),
        version: VERSION,
        folders_digest: folders_digest(cfg)?,
        preview_digest: digest(&serde_json::to_vec(&preview).map_err(err)?),
        preview,
    };
    let mut out = Buffer::default();
    row(&mut out, &header)?;
    if out.0.len() > MAX_HEADER {
        return Err("Заголовок снимка больше допустимого.".into());
    }
    {
        let mut stmt = db
            .prepare("SELECT path,text,hash FROM files WHERE text IS NOT NULL ORDER BY path")
            .map_err(err)?;
        let rows = stmt
            .query_map([], |r| {
                Ok(Document {
                    path: r.get(0)?,
                    text: r.get(1)?,
                    hash: r.get(2)?,
                })
            })
            .map_err(err)?;
        for item in rows {
            let doc = item.map_err(err)?;
            if !valid_path(&doc.path) || digest(doc.text.as_bytes()) != doc.hash {
                return Err("Индекс содержит неподтверждённую запись. Перестройте индекс.".into());
            }
            row(&mut out, &doc)?;
        }
    }
    let checksum = digest(&out.0);
    row(&mut out, &serde_json::json!({ "sha256": checksum }))?;
    ensure_snapshot_target(fs)?;
    fs.write(FILE, &out.0)?;
    Ok(header.preview)
}

fn parse_header(bytes: &[u8]) -> Option<Header> {
    let end = bytes.iter().position(|b| *b == b'\n')?;
    let header: Header = serde_json::from_slice(&bytes[..end]).ok()?;
    if header.format != FORMAT
        || header.version != VERSION
        || header.preview_digest != digest(&serde_json::to_vec(&header.preview).ok()?)
    {
        return None;
    }
    Some(header)
}

fn ensure_snapshot_target(fs: &dyn SetupFs) -> Result<()> {
    let root = fs.children("", MAX_ROOT_ITEMS + 1)?;
    if root.len() > MAX_ROOT_ITEMS {
        return Err("Не удалось безопасно проверить имя снимка в корне хранилища.".into());
    }
    let mut matching = root
        .iter()
        .filter(|entry| entry.name.eq_ignore_ascii_case(FILE));
    let Some(entry) = matching.next() else {
        return Ok(());
    };
    let known_snapshot = matching.next().is_none()
        && entry.name == FILE
        && entry.kind == ChildKind::File
        && fs
            .read(FILE, Some(MAX_HEADER))
            .ok()
            .and_then(|bytes| parse_header(&bytes))
            .is_some();
    if !known_snapshot {
        return Err(format!(
            "Имя {FILE} занято. Переименуйте существующий файл или папку перед созданием снимка."
        ));
    }
    Ok(())
}

/// Bound preview I/O regardless of snapshot size. A valid preview is not proof
/// that the rest of the snapshot is complete, belongs to this vault, or is fresh.
pub fn read_preview(fs: &dyn VaultFs, cfg: &Folders) -> Result<Option<Preview>> {
    let bytes = match fs.read(FILE, Some(MAX_HEADER)) {
        Ok(bytes) => bytes,
        Err(_) => return Ok(None),
    };
    let Some(header) = parse_header(&bytes) else {
        return Ok(None);
    };
    let preview = header.preview;
    if header.folders_digest != folders_digest(cfg)?
        || preview.document_count > MAX_DOCUMENTS
        || preview.cards.len() > MAX_CARDS
        || preview.cards.len() > preview.document_count
    {
        return Ok(None);
    }
    let mut unique = HashSet::new();
    if !preview.cards.iter().all(|card| {
        valid_path(&card.path)
            && unique.insert(card.path.as_str())
            && !card.title.is_empty()
            && card.title.chars().count() <= 160
            && card.excerpt.chars().count() <= MAX_CARD_TEXT
    }) {
        return Ok(None);
    }
    Ok(Some(preview))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{database, scan, DiskFs};
    use std::fs;

    #[test]
    fn exports_only_committed_managed_notes_and_reads_preview_with_different_root() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        let cfg = Folders::default();
        let source = DiskFs::new(a.path()).unwrap();
        let target = DiskFs::new(b.path()).unwrap();
        let mut db = database(&a.path().join("index.sqlite")).unwrap();
        assert!(export(&source, &db, &cfg).is_err());
        source
            .write("Tasks/note.md", b"# Original\nprivate text")
            .unwrap();
        source.write("Notes/other.md", b"# Not managed").unwrap();
        scan(&source, &mut db, &cfg, false, true).unwrap();
        source.write("Tasks/note.md", b"# Edit after scan").unwrap();
        assert_eq!(export(&source, &db, &cfg).unwrap().document_count, 1);
        fs::copy(a.path().join(FILE), b.path().join(FILE)).unwrap();
        let preview = read_preview(&target, &cfg).unwrap().unwrap();
        assert_eq!(preview.cards[0].title, "Original");
        let snapshot = fs::read(a.path().join(FILE)).unwrap();
        let end = snapshot[..snapshot.len() - 1]
            .iter()
            .rposition(|b| *b == b'\n')
            .unwrap()
            + 1;
        let footer: serde_json::Value = serde_json::from_slice(&snapshot[end..]).unwrap();
        assert_eq!(footer["sha256"], digest(&snapshot[..end]));
        assert!(!String::from_utf8(snapshot)
            .unwrap()
            .contains(a.path().to_str().unwrap()));

        assert!(!b.path().join("Tasks/note.md").exists());
        let stale = Folders {
            timezone: "UTC".into(),
            ..cfg
        };
        assert!(read_preview(&target, &stale).unwrap().is_none());
    }

    #[test]
    fn damaged_header_is_ignored_and_does_not_touch_markdown() {
        let root = tempfile::tempdir().unwrap();
        let fs = DiskFs::new(root.path()).unwrap();
        let cfg = Folders::default();
        fs.write(FILE, b"wrong\n").unwrap();
        assert!(read_preview(&fs, &cfg).unwrap().is_none());
        std::fs::remove_file(root.path().join(FILE)).unwrap();
        fs.write("Tasks/note.md", b"# Real").unwrap();
        let mut db = database(&root.path().join("index.db")).unwrap();
        scan(&fs, &mut db, &cfg, false, true).unwrap();
        export(&fs, &db, &cfg).unwrap();
        let contents = String::from_utf8(fs.read(FILE, Some(MAX_BYTES)).unwrap()).unwrap();
        fs.write(FILE, contents.replacen("Real", "Fake", 1).as_bytes())
            .unwrap();
        assert!(read_preview(&fs, &cfg).unwrap().is_none());
        assert_eq!(fs.read("Tasks/note.md", None).unwrap(), b"# Real");
    }
    #[test]
    fn export_never_replaces_unrelated_file_directory_or_case_alias() {
        let root = tempfile::tempdir().unwrap();
        let fs = DiskFs::new(root.path()).unwrap();
        let cfg = Folders::default();
        let mut db = database(&root.path().join("index.db")).unwrap();
        scan(&fs, &mut db, &cfg, false, true).unwrap();
        let path = root.path().join(FILE);
        std::fs::write(&path, b"unrelated").unwrap();
        assert!(export(&fs, &db, &cfg).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"unrelated");
        std::fs::remove_file(&path).unwrap();
        std::fs::create_dir(&path).unwrap();
        let child = path.join("Important.md");
        std::fs::write(&child, b"keep").unwrap();
        assert!(export(&fs, &db, &cfg).is_err());
        assert_eq!(std::fs::read(&child).unwrap(), b"keep");
        std::fs::remove_dir_all(&path).unwrap();
        let alias = root.path().join(FILE.to_uppercase());
        std::fs::write(&alias, b"alias").unwrap();
        assert!(export(&fs, &db, &cfg).is_err());
        assert_eq!(std::fs::read(&alias).unwrap(), b"alias");
        std::fs::remove_file(&alias).unwrap();
        export(&fs, &db, &cfg).unwrap();
        export(&fs, &db, &cfg).unwrap();
    }
}
