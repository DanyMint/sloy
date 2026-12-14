//! A test-only recovery slice. Both directories belong to a private fixture.
//! This test supplies no production vault discovery or import authorization.

use crate::storage::digest;
use serde::Serialize;
use std::fs::{self, File, OpenOptions, TryLockError};
use std::io::{self, Write};
use std::os::unix::fs::MetadataExt;
use std::path::Path;

#[derive(Debug)]
enum Failure {
    Busy,
    Conflict,
    Io(io::Error),
}

impl From<io::Error> for Failure {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}

type Result<T> = std::result::Result<T, Failure>;

#[derive(Clone, Copy, Debug, PartialEq)]
enum Boundary {
    Intent,
    Publication,
    Receipt,
}

#[derive(Serialize)]
struct Entry<'a> {
    name: &'a str,
    digest: String,
}

fn identity(path: &Path) -> Result<(u64, u64)> {
    let m = fs::symlink_metadata(path)?;
    if !m.is_dir() {
        return Err(Failure::Conflict);
    }
    Ok((m.dev(), m.ino()))
}

fn exists(path: &Path) -> Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(m) if m.is_file() => Ok(true),
        Ok(_) => Err(Failure::Conflict),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error.into()),
    }
}

fn equals(path: &Path, expected: &[u8]) -> Result<bool> {
    Ok(exists(path)?
        && fs::metadata(path)?.len() == expected.len() as u64
        && fs::read(path)? == expected)
}

fn verify(path: &Path, expected: &[u8]) -> Result<()> {
    if equals(path, expected)? {
        Ok(())
    } else {
        Err(Failure::Conflict)
    }
}

fn create(path: &Path, bytes: &[u8]) -> Result<()> {
    let dir = path.parent().expect("fixture path has a parent");
    let mut temp = tempfile::NamedTempFile::new_in(dir)?;
    temp.write_all(bytes)?;
    temp.as_file().sync_all()?;
    temp.persist_noclobber(path).map_err(|error| error.error)?;
    File::open(dir)?.sync_all()?;
    Ok(())
}

// The permanent lock file stays in the private fixture directory. The
// kernel releases its advisory lock when a process exits, including SIGKILL.
fn acquire(state: &Path) -> Result<File> {
    let lock_path = state.join("lock");
    exists(&lock_path)?;
    let lock = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(lock_path)?;
    match lock.try_lock() {
        Ok(()) => Ok(lock),
        Err(TryLockError::WouldBlock) => Err(Failure::Busy),
        Err(TryLockError::Error(error)) => Err(error.into()),
    }
}

fn verify_owned(destination: &Path, scratch: &Path, bytes: &[u8]) -> Result<()> {
    verify(destination, bytes)?;
    verify(scratch, bytes)?;
    let a = fs::symlink_metadata(destination)?;
    let b = fs::symlink_metadata(scratch)?;
    if (a.dev(), a.ino()) != (b.dev(), b.ino()) {
        return Err(Failure::Conflict);
    }
    Ok(())
}

// Flat fixtures only. Scratch links remain private for the lifetime of the
// temporary fixture so a matching foreign byte string cannot prove ownership.
fn recover(
    target: &Path,
    state: &Path,
    files: &[(&str, &[u8])],
    mut checkpoint: impl FnMut(Boundary),
) -> Result<usize> {
    let (target_id, state_id) = (identity(target)?, identity(state)?);
    if target.starts_with(state) || state.starts_with(target) || target_id.0 != state_id.0 {
        return Err(Failure::Conflict);
    }
    let mut entries = Vec::new();
    for (name, bytes) in files {
        if !name.ends_with(".md")
            || name.starts_with('.')
            || !name
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"-_.".contains(&byte))
            || entries.iter().any(|entry: &Entry<'_>| entry.name == *name)
        {
            return Err(Failure::Conflict);
        }
        entries.push(Entry {
            name,
            digest: digest(bytes),
        });
    }
    let manifest =
        serde_json::to_vec(&(1, target_id, state_id, &entries)).expect("serializable manifest");
    let _lock = acquire(state)?;
    let intent = state.join("intent");
    let receipt = state.join("receipt");
    let observed = fs::read_dir(target)?.collect::<io::Result<Vec<_>>>()?;
    for entry in &observed {
        if !entries
            .iter()
            .any(|expected| entry.file_name() == expected.name)
        {
            return Err(Failure::Conflict);
        }
    }

    let completed = exists(&receipt)?;
    if exists(&intent)? {
        verify(&intent, &manifest)?;
    } else {
        if completed || !observed.is_empty() {
            return Err(Failure::Conflict);
        }
        create(&intent, &manifest)?;
        checkpoint(Boundary::Intent);
    }
    if completed {
        verify(&receipt, &manifest)?;
    }

    // Check the entire target before publishing any additional artifact.
    let mut missing = Vec::new();
    for (index, (name, bytes)) in files.iter().enumerate() {
        let destination = target.join(name);
        let scratch = state.join(format!("artifact-{index}"));
        if exists(&destination)? {
            verify_owned(&destination, &scratch, bytes)?;
        } else if completed {
            return Err(Failure::Conflict);
        } else {
            if exists(&scratch)? {
                verify(&scratch, bytes)?;
            }
            missing.push((scratch, destination, bytes));
        }
    }
    if completed {
        return Ok(0);
    }
    for (scratch, destination, bytes) in &missing {
        if !exists(scratch)? {
            create(scratch, bytes)?;
        }
        // The syscall performs exclusive creation even if a different
        // writer claims the destination name after the preflight.
        fs::hard_link(scratch, destination)?;
        File::open(target)?.sync_all()?;
        checkpoint(Boundary::Publication);
    }
    if fs::read_dir(target)?.collect::<io::Result<Vec<_>>>()?.len() != files.len() {
        return Err(Failure::Conflict);
    }
    for (index, (name, bytes)) in files.iter().enumerate() {
        verify_owned(
            &target.join(name),
            &state.join(format!("artifact-{index}")),
            bytes,
        )?;
    }
    create(&receipt, &manifest)?;
    checkpoint(Boundary::Receipt);
    Ok(missing.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    const FILES: &[(&str, &[u8])] = &[
        ("month.md", b"period: month:2026-12\n"),
        ("board.md", b"kanban:\n  columns: []\n"),
    ];

    #[test]
    fn child_entry() {
        let Some(root) = std::env::var_os("SLOY_RECOVERY_FIXTURE") else {
            return;
        };
        let root = Path::new(&root);
        let phase = std::env::var("SLOY_RECOVERY_PAUSE").unwrap();
        let result = recover(&root.join("vault"), &root.join("state"), FILES, |step| {
            if phase == format!("{step:?}") {
                println!("SLOY_PAUSED");
                io::stdout().flush().unwrap();
                loop {
                    std::thread::park();
                }
            }
        });
        match result {
            Ok(count) => println!("SLOY_WRITES={count}"),
            Err(Failure::Busy) => println!("SLOY_BUSY"),
            Err(Failure::Conflict) => panic!("unexpected fixture conflict"),
            Err(Failure::Io(error)) => panic!("fixture I/O: {error}"),
        }
    }

    fn fixture() -> tempfile::TempDir {
        let root = tempfile::tempdir().unwrap();
        fs::create_dir(root.path().join("state")).unwrap();
        fs::create_dir(root.path().join("vault")).unwrap();
        root
    }

    fn child(root: &Path, phase: &str) -> std::process::Command {
        let mut command = std::process::Command::new(std::env::current_exe().unwrap());
        command
            .args([
                "--exact",
                "browser_recovery::tests::child_entry",
                "--nocapture",
            ])
            .env("SLOY_RECOVERY_FIXTURE", root)
            .env("SLOY_RECOVERY_PAUSE", phase);
        command
    }

    #[test]
    fn kernel_releases_lock_after_process_death_at_each_boundary() {
        use std::io::{BufRead, BufReader};
        use std::process::Stdio;
        use std::sync::mpsc;
        use std::time::Duration;

        for (phase, before_count) in [("Intent", 0), ("Publication", 1), ("Receipt", 2)] {
            let root = fixture();
            let vault = root.path().join("vault");
            let mut first = child(root.path(), phase)
                .stdout(Stdio::piped())
                .spawn()
                .unwrap();
            let stdout = first.stdout.take().unwrap();
            let (send, receive) = mpsc::channel();
            let monitor = std::thread::spawn(move || {
                for line in BufReader::new(stdout)
                    .lines()
                    .map_while(std::result::Result::ok)
                {
                    if line == "SLOY_PAUSED" {
                        let _ = send.send(());
                    }
                }
            });
            let paused = receive.recv_timeout(Duration::from_secs(10));
            let competing = paused.is_ok().then(|| child(root.path(), "").output());
            first.kill().unwrap();
            let dead = first.wait().unwrap();
            monitor.join().unwrap();
            paused.unwrap();
            use std::os::unix::process::ExitStatusExt;
            assert_eq!(dead.signal(), Some(9));
            let competing = competing.unwrap().unwrap();
            assert!(competing.status.success());
            assert!(String::from_utf8_lossy(&competing.stdout).contains("SLOY_BUSY"));

            let before: Vec<_> = fs::read_dir(&vault)
                .unwrap()
                .map(|entry| {
                    let path = entry.unwrap().path();
                    let m = fs::metadata(&path).unwrap();
                    (
                        path.clone(),
                        m.ino(),
                        m.modified().unwrap(),
                        fs::read(path).unwrap(),
                    )
                })
                .collect();
            assert_eq!(before.len(), before_count);
            let resumed = child(root.path(), "").output().unwrap();
            assert!(resumed.status.success(), "{:?}", resumed);
            assert!(String::from_utf8_lossy(&resumed.stdout)
                .contains(&format!("SLOY_WRITES={}", 2 - before_count)));
            assert_eq!(fs::read_dir(&vault).unwrap().count(), 2);
            for (name, bytes) in FILES {
                assert_eq!(fs::read(vault.join(name)).unwrap(), *bytes);
            }
            for (path, expected_inode, expected_mtime, bytes) in before {
                let m = fs::metadata(&path).unwrap();
                assert_eq!(
                    (m.ino(), m.modified().unwrap()),
                    (expected_inode, expected_mtime)
                );
                assert_eq!(fs::read(path).unwrap(), bytes);
            }
            let replay = child(root.path(), "").output().unwrap();
            assert!(replay.status.success());
            assert!(String::from_utf8_lossy(&replay.stdout).contains("SLOY_WRITES=0"));
        }
    }

    #[test]
    fn foreign_identical_note_does_not_authorize_recovery() {
        let root = fixture();
        let vault = root.path().join("vault");
        let state = root.path().join("state");
        assert_eq!(recover(&vault, &state, FILES, |_| {}).unwrap(), 2);
        let file = vault.join(FILES[0].0);
        fs::remove_file(&state.join("receipt")).unwrap();
        fs::remove_file(&file).unwrap();
        fs::write(&file, FILES[0].1).unwrap();
        let inode = fs::metadata(&file).unwrap().ino();
        assert!(matches!(
            recover(&vault, &state, FILES, |_| {}),
            Err(Failure::Conflict)
        ));
        assert_eq!(fs::metadata(&file).unwrap().ino(), inode);
        assert_eq!(fs::read(&file).unwrap(), FILES[0].1);
    }

    #[test]
    fn publication_does_not_replace_a_name_claimed_after_preflight() {
        let root = fixture();
        let vault = root.path().join("vault");
        let state = root.path().join("state");
        let foreign = vault.join(FILES[1].0);
        let mut inserted = false;
        let attempted = recover(&vault, &state, FILES, |step| {
            if step == Boundary::Publication && !inserted {
                fs::write(&foreign, b"foreign").unwrap();
                inserted = true;
            }
        });
        assert!(
            matches!(attempted, Err(Failure::Io(error)) if error.kind()==io::ErrorKind::AlreadyExists)
        );
        assert!(matches!(
            recover(&vault, &state, FILES, |_| {}),
            Err(Failure::Conflict)
        ));
        assert_eq!(fs::read(foreign).unwrap(), b"foreign");
        assert!(!state.join("receipt").exists());
    }
}
