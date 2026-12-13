use serde_json::{json, Value};
use sloy_core::storage::digest;
use std::{fs, path::Path, process::Command};
use tempfile::tempdir;

const DATE: &str = "2026-12-09";

fn run(root: &Path, state: &Path, args: &[&str]) -> (i32, Value) {
    let result = Command::new(env!("CARGO_BIN_EXE_sloy-cli-preview"))
        .arg("--vault")
        .arg(root)
        .arg("--json")
        .args(args)
        .env("SLOY_STATE_DIR", state)
        .output()
        .unwrap();
    assert!(result.stderr.is_empty(), "{:?}", result.stderr);
    (
        result.status.code().unwrap(),
        serde_json::from_slice(&result.stdout).unwrap(),
    )
}

fn note(bed: &str, wake: &str) -> String {
    format!("---\r\nperiod: day:{DATE}\r\nsloy_day:\r\n  bedDate: 2026-12-08\r\n  bedTime: {bed}\r\n  wakeTime: {wake}\r\n  wellbeing: 7 # comment\r\n  extra: keep\r\n---\r\nUser prose.\r\n")
}

#[test]
fn reads_the_existing_file_without_writing_any_state() {
    let dir = tempdir().unwrap();
    let vault = dir.path().join("test с пробелом");
    let state = dir.path().join("unused-state");
    let options = dir.path().join("settings.json");
    fs::create_dir_all(vault.join("Journal")).unwrap();
    fs::create_dir(vault.join("Knowledge")).unwrap();
    fs::write(vault.join("Knowledge/ignored.md"), "---\n[bad: YAML\n---\n").unwrap();
    fs::write(
        &options,
        r#"{"journals":"Journal","timezone":"Asia/Aqtobe"}"#,
    )
    .unwrap();
    let file = vault.join("Journal/Личное утро.md");
    let args = [
        "sleep",
        "show",
        "--date",
        DATE,
        "--settings",
        options.to_str().unwrap(),
    ];
    let (_, absent) = run(&vault, &state, &args);
    assert_eq!(
        absent["data"],
        json!({"date": DATE, "bedDate": null, "bedTime": null, "wakeTime": null, "durationMinutes": null})
    );
    let body = note("23:30", "07:15");
    fs::write(&file, &body).unwrap();
    let before = fs::metadata(&file).unwrap().modified().unwrap();
    let manifest = [
        fs::read_dir(&vault).unwrap().count(),
        fs::read_dir(vault.join("Journal")).unwrap().count(),
    ];
    for _ in 0..2 {
        let (status, result) = run(&vault, &state, &args);
        assert_eq!(status, 0);
        assert_eq!(
            result,
            json!({"ok":true,"data":{"date":DATE,"bedDate":"2026-12-08","bedTime":"23:30","wakeTime":"07:15","durationMinutes":465}})
        );
    }
    assert_eq!(fs::read_to_string(&file).unwrap(), body);
    assert_eq!(fs::metadata(&file).unwrap().modified().unwrap(), before);
    assert_eq!(
        [
            fs::read_dir(&vault).unwrap().count(),
            fs::read_dir(vault.join("Journal")).unwrap().count()
        ],
        manifest
    );
    assert!(!state.exists());
}

#[test]
fn errors_distinguish_usage_dates_corruption_conflict_and_recovery() {
    let dir = tempdir().unwrap();
    let vault = dir.path().join("vault");
    let journals = vault.join("Journals");
    let state = dir.path().join("state");
    fs::create_dir_all(&journals).unwrap();
    let show = ["sleep", "show", "--date", DATE];
    let check = |args: &[&str], status: i32, code: &str| {
        let (actual, value) = run(&vault, &state, args);
        assert_eq!(actual, status, "{value}");
        assert_eq!(value["error"]["code"], code);
    };
    check(&["sleep", "show"], 2, "USAGE");
    check(&["sleep", "show", "--date", DATE, "--replace"], 2, "USAGE");
    check(
        &["sleep", "show", "--date", "2026-02-30"],
        1,
        "INVALID_DATE",
    );
    let file = journals.join("day.md");
    fs::write(&file, note("23:30", "25:00")).unwrap();
    check(&show, 1, "OPERATION_FAILED");
    fs::write(&file, note("07:00", "08:00")).unwrap();
    check(&show, 1, "OPERATION_FAILED");
    fs::write(&file, "---\nperiod: broken\nperiod: day:2026-12-09\n---\n").unwrap();
    check(&show, 1, "OPERATION_FAILED");
    let other = journals.join("second.md");
    fs::write(&file, note("23:30", "07:15")).unwrap();
    fs::copy(&file, &other).unwrap();
    check(&show, 1, "OPERATION_FAILED");
    let conflict = journals.join("day.sync-conflict-copy.md");
    fs::rename(&other, &conflict).unwrap();
    check(&show, 1, "CONFLICT");
    fs::remove_file(conflict).unwrap();
    assert!(!state.exists());
    let path = vault.canonicalize().unwrap();
    let root = path.to_str().unwrap();
    let key = if cfg!(windows) {
        root.trim_start_matches(r"\\?\").to_lowercase()
    } else {
        root.into()
    };
    let pending = state.join(digest(key.as_bytes()));
    fs::create_dir_all(&pending).unwrap();
    fs::write(pending.join("recovery.json"), "{}").unwrap();
    check(&show, 1, "RECOVERY_REQUIRED");
}
