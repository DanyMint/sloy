//! Read-only sleep projection shared by the native Journal and CLI.
use crate::storage::{DiskFs, Document, Folders, VaultFs, MAX_MANAGED_BYTES};
use chrono::{NaiveDate, NaiveTime};
use serde::Serialize;
use serde_yaml::Value;

const EMPTY: Value = Value::Null;

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SleepView {
    pub date: String,
    pub bed_date: Option<String>,
    pub bed_time: Option<String>,
    pub wake_time: Option<String>,
    pub duration_minutes: Option<i64>,
}

impl SleepView {
    fn missing(date: &str) -> Self {
        Self {
            date: date.to_owned(),
            bed_date: None,
            bed_time: None,
            wake_time: None,
            duration_minutes: None,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct BoundSleep {
    pub hash: String,
    pub value: SleepView,
}

pub fn is_query_date(date: &str) -> bool {
    date >= "0100-01-01" && parse_date(date).is_some()
}

fn parse_date(raw: &str) -> Option<NaiveDate> {
    let date = NaiveDate::parse_from_str(raw, "%Y-%m-%d").ok()?;
    (raw.len() == 10 && date.format("%Y-%m-%d").to_string() == raw).then_some(date)
}

fn parse_time(raw: &str) -> Option<NaiveTime> {
    let time = NaiveTime::parse_from_str(raw, "%H:%M").ok()?;
    (raw.len() == 5 && time.format("%H:%M").to_string() == raw).then_some(time)
}

fn frontmatter(text: &str) -> Result<Value, String> {
    let mut lines = text.split_inclusive('\n');
    if !matches!(lines.next(), Some("---\n" | "---\r\n")) {
        return Ok(Value::Null);
    }
    let mut len = 0;
    for line in lines {
        if matches!(line, "---\n" | "---\r\n" | "---") {
            let start = text.find('\n').unwrap() + 1;
            let yaml: Value = serde_yaml::from_str(&text[start..start + len])
                .map_err(|_| "Invalid YAML frontmatter.")?;
            return if yaml.is_mapping() || yaml.is_null() {
                Ok(yaml)
            } else {
                Err("YAML frontmatter must be a mapping.".into())
            };
        }
        len += line.len();
    }
    // Without a closing delimiter this is Markdown, as in the legacy codec.
    Ok(Value::Null)
}

fn project_metadata(
    path: &str,
    meta: &Value,
    folders: &Folders,
) -> Result<Option<SleepView>, String> {
    // Tasks and Ideas have their own explicit types, even if their metadata
    // contains a journal period. Other notes can fall back to folder rules.
    if path.starts_with("Tasks/") || path.starts_with("Ideas/") {
        return Ok(None);
    }
    let in_journals = path
        .strip_prefix(folders.journals.trim_end_matches('/'))
        .is_some_and(|suffix| suffix.starts_with('/'));
    match meta.get("sloy_type") {
        Some(Value::String(kind)) if kind == "journal" => {}
        None | Some(Value::Null) if in_journals => {}
        Some(Value::String(kind)) if kind.is_empty() && in_journals => {}
        _ => return Ok(None),
    }
    let Some(date) = meta
        .get("period")
        .and_then(Value::as_str)
        .and_then(|p| p.strip_prefix("day:"))
    else {
        return Ok(None);
    };
    let Some(day) = parse_date(date) else {
        return Err("Invalid journal date.".into());
    };
    let log = meta.get("sloy_day").unwrap_or(&EMPTY);
    if !log.is_null() && !log.is_mapping() {
        return Err("Invalid sloy_day mapping.".into());
    }
    let field = |key| match log.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(value)) if value.is_empty() => Ok(None),
        Some(Value::String(value)) => Ok(Some(value.as_str())),
        _ => Err("Invalid saved sleep field."),
    };
    let bed_date = field("bedDate")?;
    let bed_time = field("bedTime")?;
    let wake_time = field("wakeTime")?;
    let parsed_bed_date = bed_date
        .map(|d| parse_date(d).ok_or("Invalid saved bedtime date."))
        .transpose()?;
    let parsed_bed = bed_time
        .map(|t| parse_time(t).ok_or("Invalid saved bedtime."))
        .transpose()?;
    let parsed_wake = wake_time
        .map(|t| parse_time(t).ok_or("Invalid saved wake time."))
        .transpose()?;
    let duration_minutes = match (parsed_bed, parsed_wake) {
        (Some(bed), Some(wake)) => {
            let start = parsed_bed_date
                .ok_or("Missing saved bedtime date.")?
                .and_time(bed);
            let minutes = (day.and_time(wake) - start).num_minutes();
            if !(1..=1440).contains(&minutes) {
                return Err("Invalid saved sleep interval.".into());
            }
            Some(minutes)
        }
        _ => None,
    };
    Ok(Some(SleepView {
        date: date.to_owned(),
        bed_date: bed_date.map(str::to_owned),
        bed_time: bed_time.map(str::to_owned),
        wake_time: wake_time.map(str::to_owned),
        duration_minutes,
    }))
}

pub fn project_sleep(document: &Document, folders: &Folders) -> Result<Option<BoundSleep>, String> {
    frontmatter(&document.text)
        .and_then(|meta| project_metadata(&document.path, &meta, folders))
        .map(|value| {
            value.map(|value| BoundSleep {
                hash: document.hash.clone(),
                value,
            })
        })
        .map_err(|message| format!("{}: {message}", document.path))
}

/// Refresh a previously bound document, even when its size and mtime did not change.
pub fn read_visible_day(
    fs: &dyn VaultFs,
    folders: &Folders,
    date: &str,
    path: &str,
    identity: Option<&str>,
) -> Result<(Document, BoundSleep), String> {
    if !is_query_date(date)
        || !path.starts_with(&format!("{}/", folders.journals))
        || !path.ends_with(".md")
        || path.contains(".sync-conflict-")
    {
        return Err("Некорректная привязка дневника".into());
    }
    crate::storage::safe_relative(path)?;
    let bytes = fs.read_visible_document(path, identity)?;
    let hash = crate::storage::digest(&bytes);
    let text = String::from_utf8(bytes).map_err(|_| "Заметка не UTF-8")?;
    let document = Document {
        path: path.into(),
        text,
        hash,
    };
    let sleep = project_sleep(&document, folders)?
        .filter(|bound| bound.value.date == date)
        .ok_or("Дневник перемещён или относится к другой дате. Обновите хранилище.")?;
    Ok((document, sleep))
}

/// Build a consistent projection from the read-only managed Markdown scan.
/// All daily periods are checked for ambiguity, even if a different date was requested.
pub fn read_sleep(fs: &DiskFs, folders: &Folders, date: &str) -> Result<SleepView, ReadError> {
    let entries = fs.managed_entries(folders).map_err(ReadError::Source)?;
    read_sleep_entries(fs, folders, date, &entries)
}

#[derive(Debug)]
pub enum ReadError {
    Source(String),
    Conflict(String),
}

fn read_sleep_entries(
    fs: &impl VaultFs,
    folders: &Folders,
    date: &str,
    entries: &[crate::storage::Entry],
) -> Result<SleepView, ReadError> {
    let mut days = std::collections::HashSet::new();
    let mut selected = SleepView::missing(date);
    if let Some(entry) = entries
        .iter()
        .find(|entry| entry.path.contains(".sync-conflict-"))
    {
        return Err(ReadError::Conflict(format!(
            "Resolve Syncthing conflict first: {}",
            entry.path
        )));
    }
    for entry in entries {
        let bytes = fs
            .read(&entry.path, Some(MAX_MANAGED_BYTES + 1))
            .map_err(ReadError::Source)?;
        if bytes.len() > MAX_MANAGED_BYTES || bytes.len() as u64 != entry.size {
            return Err(ReadError::Source(format!(
                "{}: Incomplete or oversized Markdown file.",
                entry.path
            )));
        }
        let text = String::from_utf8(bytes)
            .map_err(|_| ReadError::Source(format!("{}: Invalid UTF-8.", entry.path)))?;
        let value = frontmatter(&text)
            .and_then(|meta| project_metadata(&entry.path, &meta, folders))
            .map_err(|message| ReadError::Source(format!("{}: {message}", entry.path)))?;
        if let Some(value) = value {
            if !days.insert(value.date.clone()) {
                return Err(ReadError::Source(format!(
                    "Duplicate daily journal: {}",
                    value.date
                )));
            }
            if value.date == date {
                selected = value;
            }
        }
    }
    Ok(selected)
}
