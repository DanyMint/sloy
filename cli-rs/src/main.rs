use serde_json::{json, Value};
use sloy_core::{
    day::{is_query_date, read_sleep, ReadError, SleepView},
    storage::{digest, DiskFs, Folders},
};
use std::{
    env, fs, io,
    path::{Path, PathBuf},
    process::ExitCode,
};

const USAGE: &str =
    "sloy-cli-preview --vault PATH [--settings FILE] [--json] sleep show --date YYYY-MM-DD";
const MAX_INPUT: u64 = 32 * 1024 * 1024;

type Error = (&'static str, String);

fn usage() -> Error {
    ("USAGE", USAGE.into())
}

enum Request {
    Help,
    Sleep {
        vault: PathBuf,
        settings: Option<PathBuf>,
        date: String,
    },
}

fn parse(args: Vec<String>) -> Result<Request, Error> {
    let mut vault = None;
    let mut settings = None;
    let mut date = None;
    let mut positional = Vec::new();
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        if arg == "--" {
            positional.extend(args);
            break;
        }
        let (name, inline) = arg
            .split_once('=')
            .map_or((arg.as_str(), None), |(k, v)| (k, Some(v)));
        let target = match name {
            "--json" if inline.is_none() => continue,
            "--help" | "-h" if inline.is_none() => return Ok(Request::Help),
            "--vault" => &mut vault,
            "--settings" => &mut settings,
            "--date" => &mut date,
            _ if arg.starts_with('-') => return Err(usage()),
            _ => {
                positional.push(arg);
                continue;
            }
        };
        let value = match inline {
            Some(value) => value.to_owned(),
            None => args
                .next()
                .filter(|value| !value.starts_with('-'))
                .ok_or_else(usage)?,
        };
        if value.is_empty() {
            return Err(usage());
        }
        *target = Some(value);
    }
    if positional != ["sleep", "show"] {
        return Err(usage());
    }
    Ok(Request::Sleep {
        vault: PathBuf::from(vault.ok_or_else(usage)?),
        settings: settings.map(PathBuf::from),
        date: date.ok_or_else(usage)?,
    })
}

fn config(file: Option<&Path>) -> Result<Folders, Error> {
    let Some(path) = file else {
        return Ok(Folders::default());
    };
    let metadata = fs::symlink_metadata(path).map_err(file_error)?;
    if !metadata.is_file() || metadata.len() > MAX_INPUT {
        return Err((
            "UNSAFE_FILE",
            "Expected a regular settings file of at most 32 MiB.".into(),
        ));
    }
    let bytes = fs::read(path).map_err(file_error)?;
    let value: Value =
        serde_json::from_slice(&bytes).map_err(|e| ("INVALID_JSON", e.to_string()))?;
    const SETTINGS: [&str; 8] = [
        "areas",
        "projects",
        "attachments",
        "habits",
        "habitRecords",
        "journals",
        "knowledge",
        "timezone",
    ];
    let Some(fields) = value.as_object() else {
        return Err((
            "INVALID_CONFIG",
            "Expected an object of folder and timezone overrides.".into(),
        ));
    };
    if fields.iter().any(|(key, value)| {
        !SETTINGS.contains(&key.as_str())
            || value.as_str().is_none_or(|s| {
                key != "timezone"
                    && s.split('/').any(|part| {
                        part.is_empty()
                            || part.starts_with('.')
                            || part.chars().any(char::is_control)
                    })
            })
    }) {
        return Err((
            "INVALID_CONFIG",
            "Expected only folder and timezone overrides.".into(),
        ));
    }
    let folders: Folders =
        serde_json::from_value(value).map_err(|e| ("INVALID_CONFIG", e.to_string()))?;
    folders.validate().map_err(|e| ("INVALID_CONFIG", e))?;
    Ok(folders)
}

fn file_error(error: io::Error) -> Error {
    let code = if error.kind() == io::ErrorKind::NotFound {
        "NOT_FOUND"
    } else {
        "OPERATION_FAILED"
    };
    (code, error.to_string())
}

fn node_root_key(root: &Path) -> String {
    let path = root.to_string_lossy();
    if cfg!(windows) {
        if let Some(unc) = path.strip_prefix(r"\\?\UNC\") {
            format!(r"\\{unc}").to_lowercase()
        } else {
            path.strip_prefix(r"\\?\").unwrap_or(&path).to_lowercase()
        }
    } else {
        path.into_owned()
    }
}

fn guard_recovery(root: &Path) -> Result<(), Error> {
    let data = env::var_os("SLOY_STATE_DIR")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            env::var_os("XDG_STATE_HOME")
                .filter(|v| !v.is_empty())
                .map(|v| PathBuf::from(v).join("sloy-cli"))
        })
        .or_else(|| env::home_dir().map(|home| home.join(".local/state/sloy-cli")));
    let Some(data) = data else {
        return Ok(());
    };
    let pending = data
        .join(digest(node_root_key(root).as_bytes()))
        .join("recovery.json");
    for path in pending.ancestors() {
        match fs::symlink_metadata(path) {
            Ok(meta) if meta.file_type().is_symlink() => {
                return Err((
                    "UNSAFE_PATH",
                    "Recovery path contains a symbolic link.".into(),
                ))
            }
            Ok(_) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(file_error(error)),
        }
    }
    match fs::symlink_metadata(pending) {
        Ok(_) => Err((
            "RECOVERY_REQUIRED",
            "An interrupted write needs recovery. Use the existing Sloy CLI.".into(),
        )),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(file_error(error)),
    }
}

fn sleep(vault: PathBuf, settings: Option<PathBuf>, date: &str) -> Result<SleepView, Error> {
    let fs = DiskFs::new(&vault).map_err(|e| ("OPERATION_FAILED", e))?;
    let folders = config(settings.as_deref())?;
    if !is_query_date(date) {
        return Err((
            "INVALID_DATE",
            "Use a real calendar date in YYYY-MM-DD format.".into(),
        ));
    }
    guard_recovery(&fs.root)?;
    read_sleep(&fs, &folders, date).map_err(|e| match e {
        ReadError::Conflict(message) => ("CONFLICT", message),
        ReadError::Source(message) => ("OPERATION_FAILED", message),
    })
}

fn main() -> ExitCode {
    let args: Vec<_> = env::args().skip(1).collect();
    let json_mode = args.iter().any(|arg| arg == "--json");
    let result = parse(args).and_then(|request| match request {
        Request::Help => Ok(json!({"text": USAGE})),
        Request::Sleep {
            vault,
            settings,
            date,
        } => sleep(vault, settings, &date).map(|view| json!(view)),
    });
    match result {
        Ok(data) => {
            if json_mode {
                println!("{}", json!({"ok": true, "data": data}));
            } else if let Some(help) = data.get("text").and_then(Value::as_str) {
                println!("{help}");
            } else {
                println!("{data:#}");
            }
            ExitCode::SUCCESS
        }
        Err((code, message)) => {
            if json_mode {
                println!(
                    "{}",
                    json!({"ok": false, "error": {"code": code, "message": message}})
                );
            } else {
                eprintln!("{code}: {message}");
            }
            ExitCode::from(if code == "USAGE" { 2 } else { 1 })
        }
    }
}
