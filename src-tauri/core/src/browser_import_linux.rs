use rustix::fs::{fstatfs, fsync, mkdirat, open, openat, renameat_with, Mode, OFlags, RenameFlags};
use rustix::io::{fcntl_setfd, Errno, FdFlags};
use std::env;
use std::error::Error;
use std::fs::{self, File, TryLockError};
use std::os::fd::AsRawFd;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::process::Command;

type Result<T> = std::result::Result<T, Box<dyn Error>>;
const PRIVATE: &str = ".sloy-browser-imports";
const DIR: OFlags = OFlags::DIRECTORY
    .union(OFlags::RDONLY)
    .union(OFlags::NOFOLLOW)
    .union(OFlags::CLOEXEC);
const USAGE: &str = "browser-import-linux plan EXPORT_DIR EXPORT_SHA256\n\
    browser-import-linux apply EXPORT_DIR EXPORT_SHA256 PLAN_ID --confirm-local-unsynced";

fn hex(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn check_private(dir: &File) -> Result<()> {
    let metadata = dir.metadata()?;
    if metadata.uid() != rustix::process::geteuid().as_raw() || metadata.mode() & 0o777 != 0o700 {
        return Err("Import directory must be owned by this user and have mode 0700".into());
    }
    Ok(())
}

fn worker(
    mode: &str,
    source: &Path,
    sha: &str,
    destination: &Path,
    token: &str,
    root: Option<&File>,
) -> Result<serde_json::Value> {
    let script =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../scripts/browser-import-linux.mjs");
    let mut cmd = Command::new("node");
    cmd.arg(script)
        .arg(mode)
        .arg(source)
        .arg(sha)
        .arg(destination)
        .arg(token);
    if let Some(fd) = root {
        // The worker inherits the same locked open file description. A
        // killed parent cannot let a retry clear its still-active staging.
        fcntl_setfd(fd, FdFlags::empty())?;
        cmd.arg(format!("/proc/self/fd/{}", fd.as_raw_fd()));
    }
    let result = cmd.output();
    if let Some(fd) = root {
        fcntl_setfd(fd, FdFlags::CLOEXEC)?;
    }
    let result = result?;
    if !result.status.success() {
        return Err(String::from_utf8_lossy(&result.stderr)
            .trim()
            .to_owned()
            .into());
    }
    Ok(serde_json::from_slice(&result.stdout)?)
}

fn import_home() -> Result<PathBuf> {
    #[cfg(feature = "browser-import-fixture-home")]
    if let Some(path) = env::var_os("SLOY_BROWSER_IMPORT_TEST_HOME") {
        return Ok(fs::canonicalize(path)?);
    }
    Ok(fs::canonicalize(
        env::var_os("HOME").ok_or("HOME is required")?,
    )?)
}

pub fn run(args: Vec<std::ffi::OsString>) -> Result<()> {
    let [mode, source, sha, tail @ ..] = args.as_slice() else {
        return Err(USAGE.into());
    };
    let sha = sha.to_str().filter(|value| hex(value)).ok_or(USAGE)?;
    let source = fs::canonicalize(source)?;
    let home = import_home()?;

    let private = home.join(PRIVATE);
    if source.starts_with(&private) || private.starts_with(&source) {
        return Err("Export directory must be separate from the managed import area".into());
    }
    let published = format!("vault-{sha}");
    let destination = private.join(&published);
    if mode == "plan" && tail.is_empty() {
        println!(
            "{}",
            serde_json::to_string(&worker("plan", &source, sha, &destination, "", None)?)?
        );
        return Ok(());
    }
    let [plan, confirm] = tail else {
        return Err(USAGE.into());
    };
    if mode != "apply" || confirm != "--confirm-local-unsynced" {
        return Err(USAGE.into());
    }
    let plan = plan.to_str().filter(|value| hex(value)).ok_or(USAGE)?;

    let home_fd = open(&home, DIR, Mode::empty())?;
    let created = match mkdirat(&home_fd, PRIVATE, Mode::RUSR | Mode::WUSR | Mode::XUSR) {
        Ok(()) => true,
        Err(Errno::EXIST) => false,
        Err(error) => return Err(error.into()),
    };
    let root = File::from(openat(&home_fd, PRIVATE, DIR, Mode::empty())?);
    check_private(&root)?;
    let fs_type = fstatfs(&root)?.f_type as u64;
    // This first route is limited to tested local Btrfs on Linux. Do
    // not downgrade to a replace-capable rename on an unsupported FS.
    if fs_type != 0x9123_683E {
        return Err("Linux browser import currently requires local Btrfs".into());
    }
    if created {
        fsync(&home_fd)?;
    }
    match root.try_lock() {
        Ok(()) => (),
        Err(TryLockError::WouldBlock) => return Err("Another browser import is active".into()),
        Err(TryLockError::Error(error)) => return Err(error.into()),
    }

    let mode = match openat(&root, &published, DIR, Mode::empty()) {
        Ok(_) => "verify",
        Err(Errno::NOENT) => "stage",
        Err(error) => return Err(error.into()),
    };
    let result = worker(mode, &source, sha, &destination, plan, Some(&root))?;
    if mode == "stage" {
        let work = File::from(openat(&root, format!("job-{sha}"), DIR, Mode::empty())?);
        check_private(&work)?;
        let attached = openat(&home_fd, PRIVATE, DIR, Mode::empty())?;
        let current = File::from(attached).metadata()?;
        let bound = root.metadata()?;
        if (current.dev(), current.ino()) != (bound.dev(), bound.ino()) {
            return Err("Import root changed before publication".into());
        }
        renameat_with(&work, "staging", &root, &published, RenameFlags::NOREPLACE)?;
        fsync(&work)?;
        fsync(&root)?;
    }
    let mut result = result;
    result["status"] = serde_json::json!(if mode == "stage" {
        "published"
    } else {
        "verified-existing"
    });
    result["vault"] = serde_json::json!(PathBuf::from(destination));
    println!("{}", serde_json::to_string(&result)?);
    Ok(())
}
