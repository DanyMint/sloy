//! Edits only Sloy's entry in known desktop MCP configuration files.
use jsonc_parser::{
    cst::{CstInputValue, CstObject, CstRootNode},
    ParseOptions,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    fs::{self, File, Metadata, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};
use toml_edit::{Array, DocumentMut, InlineTable, Item, Table};

const MAX_BYTES: u64 = 2 * 1024 * 1024;
const NAME: &str = "sloy";
static INSTALL_LOCK: Mutex<()> = Mutex::new(());
type Outcome<T> = Result<T, String>;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Client {
    Codex,
    Claude,
    OpenCode,
}
impl Client {
    pub fn parse(name: &str) -> Outcome<Self> {
        match name {
            "codex" => Ok(Self::Codex),
            "claude" => Ok(Self::Claude),
            "opencode" => Ok(Self::OpenCode),
            _ => Err("Для этого агента используйте ручную настройку.".into()),
        }
    }
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Installed {
    pub path: PathBuf,
    pub backup: Option<PathBuf>,
    pub changed: bool,
}
fn env_path(var: &str) -> Option<PathBuf> {
    std::env::var_os(var)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}
fn absolute(path: PathBuf) -> Outcome<PathBuf> {
    if path.is_absolute() {
        Ok(path)
    } else {
        Err("Путь к конфигу должен быть абсолютным. Используйте ручную настройку.".into())
    }
}
fn exists(path: &Path) -> Outcome<bool> {
    match fs::symlink_metadata(path) {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(format!("Не удалось проверить путь к конфигу: {error}")),
    }
}

pub fn config_path(client: Client, home: &Path) -> Outcome<PathBuf> {
    let path = match client {
        Client::Codex => env_path("CODEX_HOME")
            .unwrap_or_else(|| home.join(".codex"))
            .join("config.toml"),
        Client::Claude => {
            #[cfg(target_os = "windows")]
            let dir = env_path("APPDATA")
                .ok_or("Не удалось определить папку Claude Desktop.")?
                .join("Claude");
            #[cfg(target_os = "macos")]
            let dir = home.join("Library/Application Support/Claude");
            #[cfg(not(any(target_os = "windows", target_os = "macos")))]
            let dir = home.join(".config/Claude");
            dir.join("claude_desktop_config.json")
        }
        Client::OpenCode => {
            // An explicit path takes precedence. An additional config directory may
            // layer settings on top of global config, so do not guess which to edit.
            if let Some(path) = env_path("OPENCODE_CONFIG") {
                if matches!(
                    path.extension().and_then(|ext| ext.to_str()),
                    Some("json" | "jsonc")
                ) {
                    return absolute(path);
                }
                return Err("Путь OPENCODE_CONFIG не указывает на JSON/JSONC. Используйте ручную настройку.".into());
            }
            if env_path("OPENCODE_CONFIG_DIR").is_some()
                || env_path("OPENCODE_CONFIG_CONTENT").is_some()
            {
                return Err(
                    "У OpenCode задана особая конфигурация. Используйте ручную настройку.".into(),
                );
            }
            let dir = env_path("XDG_CONFIG_HOME")
                .unwrap_or_else(|| home.join(".config"))
                .join("opencode");
            let json = dir.join("opencode.json");
            let jsonc = dir.join("opencode.jsonc");
            match (exists(&json)?, exists(&jsonc)?) {
                (true, true) => {
                    return Err(
                        "Найдены opencode.json и opencode.jsonc. Ни один файл не изменён.".into(),
                    )
                }
                (_, true) => jsonc,
                _ => json,
            }
        }
    };
    absolute(path)
}

const CONFLICT: &str = "Запись sloy уже существует и отличается. Конфиг не изменён.";
fn toml_update(input: &str, command: &str, args: &[String]) -> Outcome<Option<String>> {
    let mut doc = input
        .parse::<DocumentMut>()
        .map_err(|_| "Не удалось прочитать TOML без ошибок. Конфиг не изменён.")?;
    if !doc.as_table().contains_key("mcp_servers") {
        doc.as_table_mut()
            .insert("mcp_servers", Item::Table(Table::new()));
    }
    let servers = doc["mcp_servers"]
        .as_table_like_mut()
        .ok_or("Раздел mcp_servers не является таблицей. Конфиг не изменён.")?;
    if let Some(existing) = servers.get(NAME) {
        let existing = existing.as_table_like().ok_or(CONFLICT)?;
        let equal = existing.len() == 2
            && existing.get("command").and_then(Item::as_str) == Some(command)
            && existing
                .get("args")
                .and_then(Item::as_array)
                .is_some_and(|items| {
                    items.len() == args.len()
                        && items
                            .iter()
                            .zip(args)
                            .all(|(item, arg)| item.as_str() == Some(arg.as_str()))
                });
        return if equal {
            Ok(None)
        } else {
            Err(CONFLICT.into())
        };
    }
    let arguments = args
        .iter()
        .map(|arg| toml_edit::Value::from(arg.as_str()))
        .collect::<Array>();
    let mut entry = InlineTable::new();
    entry.insert("command", toml_edit::Value::from(command));
    entry.insert("args", toml_edit::Value::from(arguments));
    servers.insert(NAME, Item::Value(toml_edit::Value::InlineTable(entry)));
    let output = doc.to_string();
    output
        .parse::<DocumentMut>()
        .map_err(|_| "Не удалось проверить новый TOML. Конфиг не изменён.")?;
    Ok(Some(output))
}

fn json_options(jsonc: bool) -> ParseOptions {
    ParseOptions {
        allow_comments: jsonc,
        allow_trailing_commas: jsonc,
        allow_loose_object_property_names: false,
        allow_missing_commas: false,
        allow_single_quoted_strings: false,
        allow_hexadecimal_numbers: false,
        allow_unary_plus_numbers: false,
        allow_bare_decimal_point_numbers: false,
        allow_non_finite_numbers: false,
        allow_extended_string_escapes: false,
    }
}
fn unique_property(object: &CstObject, name: &str) -> Outcome<()> {
    if object
        .properties()
        .iter()
        .filter(|prop| prop.decoded_name().as_deref() == Some(name))
        .count()
        > 1
    {
        return Err(format!("Ключ {name} повторяется. Конфиг не изменён."));
    }
    Ok(())
}
fn json_update(
    input: &str,
    client: Client,
    command: &str,
    args: &[String],
    jsonc: bool,
) -> Outcome<Option<String>> {
    let (key, expected, entry) = if client == Client::Claude {
        (
            "mcpServers",
            json!({"command":command,"args":args}),
            CstInputValue::Object(vec![
                ("command".into(), command.into()),
                ("args".into(), args.to_vec().into()),
            ]),
        )
    } else {
        let launch = std::iter::once(command.to_owned())
            .chain(args.iter().cloned())
            .collect::<Vec<_>>();
        (
            "mcp",
            json!({"type":"local","command":launch,"enabled":true}),
            CstInputValue::Object(vec![
                ("type".into(), "local".into()),
                ("command".into(), launch.into()),
                ("enabled".into(), true.into()),
            ]),
        )
    };
    let options = json_options(jsonc);
    let root = CstRootNode::parse(input, &options)
        .map_err(|_| "Не удалось прочитать JSON/JSONC без ошибок. Конфиг не изменён.")?;
    let object = root
        .object_value()
        .ok_or("Ожидался JSON-объект. Конфиг не изменён.")?;
    unique_property(&object, key)?;
    let servers = object
        .object_value_or_create(key)
        .ok_or("Раздел MCP не является JSON-объектом. Конфиг не изменён.")?;
    unique_property(&servers, NAME)?;
    if let Some(current) = servers.get(NAME) {
        let current = current.object_value().ok_or(CONFLICT)?;
        // A duplicate property must not compare equal after JSON map conversion.
        let names: std::collections::BTreeSet<_> = current
            .properties()
            .iter()
            .filter_map(|prop| prop.decoded_name())
            .collect();
        let same =
            names.len() == current.properties().len() && current.to_serde_value() == Some(expected);
        return if same { Ok(None) } else { Err(CONFLICT.into()) };
    }
    servers.append(NAME, entry);
    let output = root.to_string();
    CstRootNode::parse(&output, &options)
        .map_err(|_| "Новый JSON не прошёл проверку. Конфиг не изменён.")?;
    if !jsonc {
        serde_json::from_str::<Value>(&output)
            .map_err(|_| "Новый JSON не прошёл строгую проверку. Конфиг не изменён.")?;
    }
    Ok(Some(output))
}

fn inspect(path: &Path) -> Outcome<Option<(Vec<u8>, Metadata)>> {
    let meta = match fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("Не удалось прочитать конфиг: {error}")),
    };
    #[cfg(windows)]
    let reparse = {
        use std::os::windows::fs::MetadataExt;
        meta.file_attributes() & 0x400 != 0
    };
    #[cfg(not(windows))]
    let reparse = false;
    if reparse || meta.file_type().is_symlink() || !meta.is_file() || meta.permissions().readonly()
    {
        return Err(
            "Конфиг является ссылкой или недоступен для записи. Используйте ручную настройку."
                .into(),
        );
    }
    let mut bytes = Vec::new();
    File::open(path)
        .and_then(|file| file.take(MAX_BYTES + 1).read_to_end(&mut bytes))
        .map_err(|error| format!("Не удалось прочитать конфиг: {error}"))?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err("Конфиг слишком большой для автоматической правки.".into());
    }
    Ok(Some((bytes, meta)))
}

fn save_backup(path: &Path, bytes: &[u8]) -> Outcome<PathBuf> {
    let timestamp = chrono::Utc::now().format("%Y%m%d-%H%M%S-%9f");
    let file_name = path
        .file_name()
        .ok_or("Не удалось определить имя конфига.")?
        .to_string_lossy();
    let backup = path.with_file_name(format!("{file_name}.sloy-backup-{timestamp}"));
    let mut opts = OpenOptions::new();
    opts.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts
        .open(&backup)
        .map_err(|error| format!("Не удалось создать резервную копию: {error}"))?;
    file.write_all(bytes)
        .and_then(|()| file.sync_all())
        .map_err(|error| format!("Не удалось сохранить резервную копию: {error}"))?;
    Ok(backup)
}
pub fn install_at(
    client: Client,
    path: &Path,
    command: &str,
    args: &[String],
) -> Outcome<Installed> {
    let _guard = INSTALL_LOCK
        .lock()
        .map_err(|_| "Настройка MCP занята другой операцией.")?;
    let original = inspect(path)?;
    let empty = if client == Client::Codex { "" } else { "{}\n" };
    let old = match &original {
        Some((bytes, _)) => {
            std::str::from_utf8(bytes).map_err(|_| "Конфиг не в UTF-8. Он не изменён.")?
        }
        None => empty,
    };
    let (prefix, input) = old
        .strip_prefix('\u{feff}')
        .map_or(("", old), |rest| ("\u{feff}", rest));
    let change = match client {
        Client::Codex => toml_update(input, command, args)?,
        _ => json_update(input, client, command, args, client == Client::OpenCode)?,
    };
    let Some(output) = change else {
        return Ok(Installed {
            path: path.into(),
            backup: None,
            changed: false,
        });
    };
    let parent = path.parent().ok_or("У конфига нет родительской папки.")?;
    if original.is_none() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("Не удалось создать папку конфига: {error}"))?;
    }
    let mut temp = tempfile::NamedTempFile::new_in(parent)
        .map_err(|error| format!("Не удалось подготовить временный файл: {error}"))?;
    temp.write_all(prefix.as_bytes())
        .and_then(|()| temp.write_all(output.as_bytes()))
        .map_err(|error| format!("Не удалось записать временный файл: {error}"))?;
    if let Some((_, metadata)) = &original {
        temp.as_file()
            .set_permissions(metadata.permissions())
            .map_err(|error| format!("Не удалось сохранить права файла: {error}"))?;
    }
    temp.as_file()
        .sync_all()
        .map_err(|error| format!("Не удалось сохранить временный файл: {error}"))?;
    let backup = if let Some((bytes, _)) = &original {
        let backup = save_backup(path, bytes)?;
        let current = inspect(path)?;
        if current.as_ref().map(|(contents, _)| contents) != Some(bytes) {
            return Err("Клиент изменил конфиг во время настройки. Попробуйте ещё раз; файл не перезаписан.".into());
        }
        temp.persist(path).map_err(|error| {
            format!(
                "Не удалось обновить конфиг: {}. Копия сохранена рядом.",
                error.error
            )
        })?;
        Some(backup)
    } else {
        temp.persist_noclobber(path).map_err(|error| {
            format!(
                "Не удалось создать новый конфиг без перезаписи: {}",
                error.error
            )
        })?;
        None
    };
    Ok(Installed {
        path: path.into(),
        backup,
        changed: true,
    })
}
