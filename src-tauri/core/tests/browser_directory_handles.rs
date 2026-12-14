#![cfg(target_os = "linux")]

use rustix::fs::{linkat, openat, unlinkat, AtFlags, Mode, OFlags};
use rustix::io::Errno;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::os::unix::fs::{symlink, MetadataExt};
use std::path::Path;

const CONTENT: &[u8] = b"---\nperiod: month:2026-12\n---\n";

fn child(parent: &File, name: &str) -> Result<File, Errno> {
    assert!(!name.is_empty() && !name.contains('/') && name != "." && name != "..");
    openat(
        parent,
        name,
        OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC,
        Mode::empty(),
    )
    .map(File::from)
}

fn journal_parent(root: &File) -> Result<File, Errno> {
    child(&child(root, "Journals")?, "Legacy")
}

fn id(file: &File) -> (u64, u64) {
    let meta = file.metadata().unwrap();
    (meta.dev(), meta.ino())
}

fn checked_parent(root: &File, expected: &File) -> Result<File, Errno> {
    let actual = journal_parent(root)?;
    if id(&actual) != id(expected) {
        return Err(Errno::STALE);
    }
    Ok(actual)
}

fn make(root: &Path) -> (File, File) {
    fs::create_dir_all(root.join("vault/Journals/Legacy")).unwrap();
    fs::create_dir(root.join("state")).unwrap();
    let vault = File::open(root.join("vault")).unwrap();
    let state = File::open(root.join("state")).unwrap();
    (vault, state)
}

fn stage(state: &File) -> File {
    let mut file = File::from(
        openat(
            state,
            "scratch",
            OFlags::RDWR | OFlags::CREATE | OFlags::EXCL | OFlags::NOFOLLOW | OFlags::CLOEXEC,
            Mode::RUSR | Mode::WUSR,
        )
        .unwrap(),
    );
    file.write_all(CONTENT).unwrap();
    file.sync_all().unwrap();
    state.sync_all().unwrap();
    file
}

fn publish(state: &File, parent: &File) -> Result<(), Errno> {
    linkat(state, "scratch", parent, "month.md", AtFlags::empty())?;
    rustix::fs::fsync(parent)
}

fn open_note(parent: &File, name: &str) -> File {
    File::from(
        openat(
            parent,
            name,
            OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::CLOEXEC,
            Mode::empty(),
        )
        .unwrap(),
    )
}

fn bytes(mut file: &File) -> Vec<u8> {
    file.seek(SeekFrom::Start(0)).unwrap();
    let mut data = Vec::new();
    file.read_to_end(&mut data).unwrap();
    data
}

#[test]
fn nested_publication_refuses_existing_leaf_and_parent_substitution() {
    let tmp = tempfile::tempdir().unwrap();
    let (root, state) = make(tmp.path());
    let planned = journal_parent(&root).unwrap();
    let _staged = stage(&state);
    let journals = tmp.path().join("vault/Journals");
    let intended = journals.join("Legacy");
    fs::rename(&intended, journals.join("moved")).unwrap();
    fs::create_dir(&intended).unwrap();
    assert!(matches!(checked_parent(&root, &planned), Err(Errno::STALE)));

    let outside = tmp.path().join("outside");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("month.md"), b"outside").unwrap();
    fs::remove_dir(&intended).unwrap();
    symlink(&outside, &intended).unwrap();
    assert!(checked_parent(&root, &planned).is_err());
    assert_eq!(fs::read(outside.join("month.md")).unwrap(), b"outside");
    assert!(!journals.join("moved/month.md").exists());

    fs::remove_file(&intended).unwrap();
    fs::rename(journals.join("moved"), &intended).unwrap();
    let parent = checked_parent(&root, &planned).unwrap();
    symlink(outside.join("month.md"), intended.join("month.md")).unwrap();
    assert_eq!(publish(&state, &parent), Err(Errno::EXIST));
    assert_eq!(fs::read(outside.join("month.md")).unwrap(), b"outside");
}

#[test]
fn descriptor_pins_inode_but_does_not_pin_vault_membership() {
    let tmp = tempfile::tempdir().unwrap();
    let (root, state) = make(tmp.path());
    let parent = journal_parent(&root).unwrap();
    let _staged = stage(&state);
    let original = tmp.path().join("vault/Journals/Legacy");
    let outside = tmp.path().join("moved-out-of-vault");
    let checked = checked_parent(&root, &parent).unwrap();
    fs::rename(&original, &outside).unwrap();
    fs::create_dir(&original).unwrap();

    // Deliberately bypass the product gate to demonstrate the race after
    // the last successful identity check. linkat stays with the old inode.
    publish(&state, &checked).unwrap();
    assert_eq!(fs::read(outside.join("month.md")).unwrap(), CONTENT);
    assert!(!original.join("month.md").exists());
    assert!(matches!(checked_parent(&root, &parent), Err(Errno::STALE)));
}

#[test]
fn cleanup_keeps_independent_verification_while_original_inode_is_pinned() {
    let tmp = tempfile::tempdir().unwrap();
    let (root, state) = make(tmp.path());
    let parent = journal_parent(&root).unwrap();
    let staged = stage(&state);
    publish(&state, &parent).unwrap();
    let published = open_note(&parent, "month.md");
    assert_eq!(id(&published), id(&staged));
    assert_eq!(published.metadata().unwrap().nlink(), 2);

    // Fixture receipt. A persisted (dev, ino) pair is not a durable
    // generation token once the original inode is no longer pinned.
    let receipt_bytes =
        serde_json::to_vec(&(id(&staged), sloy_core::storage::digest(CONTENT))).unwrap();
    let mut receipt = File::from(
        openat(
            &state,
            "receipt",
            OFlags::WRONLY | OFlags::CREATE | OFlags::EXCL | OFlags::NOFOLLOW,
            Mode::RUSR | Mode::WUSR,
        )
        .unwrap(),
    );
    receipt.write_all(&receipt_bytes).unwrap();
    receipt.sync_all().unwrap();
    state.sync_all().unwrap();
    assert_eq!(id(&open_note(&state, "scratch")), id(&staged));
    unlinkat(&state, "scratch", AtFlags::empty()).unwrap();
    state.sync_all().unwrap();

    let fresh = open_note(&journal_parent(&root).unwrap(), "month.md");
    let heard: ((u64, u64), String) =
        serde_json::from_slice(&bytes(&open_note(&state, "receipt"))).unwrap();
    assert_eq!(
        (id(&fresh), sloy_core::storage::digest(&bytes(&fresh))),
        heard
    );
    assert_eq!(bytes(&fresh), CONTENT);
    assert_eq!(fresh.metadata().unwrap().nlink(), 1);
    assert!(!tmp.path().join("state/scratch").exists());

    unlinkat(&parent, "month.md", AtFlags::empty()).unwrap();
    fs::write(tmp.path().join("vault/Journals/Legacy/month.md"), CONTENT).unwrap();
    let foreign = open_note(&parent, "month.md");
    assert_eq!(bytes(&foreign), CONTENT);
    assert_ne!(id(&foreign), heard.0);
    assert_eq!(bytes(&staged), CONTENT);
}
