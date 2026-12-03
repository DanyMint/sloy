#![cfg(not(any(target_os = "android", target_os = "ios")))]
use serde_json::Value;
use sloy_core::mcp_client_config::{install_at, Client};
use std::fs;
use tempfile::tempdir;
use toml_edit::DocumentMut;

fn args() -> Vec<String> {
    vec![
        "--mcp".into(),
        "/tmp/test endpoint.json".into(),
        "qa".into(),
    ]
}

#[test]
fn codex_keeps_other_servers_comments_and_exact_backup() {
    let tmp = tempdir().unwrap();
    let path = tmp.path().join("config.toml");
    let original =
        b"# user comment\nmodel = \"my-model\"\n\n[mcp_servers.keep]\ncommand = \"unrelated\"\n";
    fs::write(&path, original).unwrap();
    let result = install_at(Client::Codex, &path, "/opt/Sloy/sloy", &args()).unwrap();
    assert!(result.changed);
    assert_eq!(fs::read(result.backup.unwrap()).unwrap(), original);
    let updated = fs::read_to_string(&path).unwrap();
    assert!(updated.contains("# user comment"));
    let doc = updated.parse::<DocumentMut>().unwrap();
    assert_eq!(doc["model"].as_str(), Some("my-model"));
    assert_eq!(
        doc["mcp_servers"]["keep"]["command"].as_str(),
        Some("unrelated")
    );
    assert_eq!(
        doc["mcp_servers"]["sloy"]["command"].as_str(),
        Some("/opt/Sloy/sloy")
    );
    let second = install_at(Client::Codex, &path, "/opt/Sloy/sloy", &args()).unwrap();
    assert!(!second.changed && second.backup.is_none());
    assert_eq!(fs::read_to_string(path).unwrap(), updated);
}
#[test]
fn claudelocal_creates_strict_json_and_does_not_overwrite_another_sloy() {
    let tmp = tempdir().unwrap();
    let path = tmp.path().join("Claude/claude_desktop_config.json");
    let result = install_at(Client::Claude, &path, "/opt/sloy", &args()).unwrap();
    assert!(result.changed && result.backup.is_none());
    let original = fs::read_to_string(&path).unwrap();
    let config: Value = serde_json::from_str(&original).unwrap();
    assert_eq!(
        config["mcpServers"]["sloy"]["args"][1],
        "/tmp/test endpoint.json"
    );
    assert!(install_at(Client::Claude, &path, "/somewhere/else", &args()).is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), original);
    assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 1);
}
#[test]
fn opencode_preserves_jsonc_comments_and_existing_servers() {
    let tmp = tempdir().unwrap();
    let path = tmp.path().join("opencode.jsonc");
    let original = "{\n // kept exactly\n \"mcp\": { \"keep\": { \"type\": \"local\", \"command\": [\"keep\"] }, },\n}\n";
    fs::write(&path, original).unwrap();
    let result = install_at(Client::OpenCode, &path, "/opt/sloy", &args()).unwrap();
    let updated = fs::read_to_string(&path).unwrap();
    assert!(updated.contains("// kept exactly"));
    let doc = jsonc_parser::cst::CstRootNode::parse(&updated, &Default::default())
        .unwrap()
        .to_serde_value()
        .unwrap();
    assert_eq!(doc["mcp"]["keep"]["command"][0], "keep");
    assert_eq!(doc["mcp"]["sloy"]["command"][1], "--mcp");
    assert_eq!(
        fs::read_to_string(result.backup.unwrap()).unwrap(),
        original
    );
}
#[test]
fn malformed_and_ambiguous_configs_are_unchanged_and_not_backed_up() {
    let tmp = tempdir().unwrap();
    let path = tmp.path().join("claude_desktop_config.json");
    for original in [
        "{bad",
        "{\"mcpServers\":{},\"mcpServers\":{}}",
        "{\"mcpServers\": []}",
        "{\"mcpServers\": {\"sloy\": {\"command\":\"foreign\"}}}",
    ] {
        fs::write(&path, original).unwrap();
        assert!(install_at(Client::Claude, &path, "sloy", &args()).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), original);
        assert_eq!(fs::read_dir(tmp.path()).unwrap().count(), 1);
    }
}
#[cfg(unix)]
#[test]
fn linked_config_is_left_intact() {
    let tmp = tempdir().unwrap();
    let source = tmp.path().join("managed.json");
    let linked = tmp.path().join("opencode.json");
    fs::write(&source, "{}").unwrap();
    std::os::unix::fs::symlink(&source, &linked).unwrap();
    assert!(install_at(Client::OpenCode, &linked, "sloy", &args()).is_err());
    assert_eq!(fs::read_to_string(source).unwrap(), "{}");
    assert!(fs::symlink_metadata(linked).unwrap().is_symlink());
}
