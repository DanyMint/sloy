use sloy_core::{
    archive::ROOT_MARKER,
    storage::{DiskFs, Entry, Folders, KnowledgeMode, VaultFs},
    vault_setup::{
        initialize_empty, inspect, save_missing_manifest, Child, ManifestStatus, SetupFs,
        SetupSource, MANIFEST,
    },
};
use std::fs;
use tempfile::tempdir;

#[test]
fn empty_preview_is_read_only_and_confirmation_creates_structure_once() {
    let dir = tempdir().unwrap();
    let vault = DiskFs::new(dir.path()).unwrap();
    let review = inspect(&vault, Folders::default()).unwrap();
    assert_eq!(review.source, SetupSource::Empty);
    assert_eq!(review.manifest_status, ManifestStatus::Missing);
    assert!(fs::read_dir(dir.path()).unwrap().next().is_none());

    let folders = Folders {
        journals: "Calendar".into(),
        ..Folders::default()
    };
    initialize_empty(&vault, folders.clone()).unwrap();
    assert!(dir.path().join("Calendar/Daily").is_dir());
    assert!(dir.path().join("Knowledge/Cites").is_dir());
    let reviewed = inspect(&vault, Folders::default()).unwrap();
    assert_eq!(reviewed.source, SetupSource::Manifest);
    assert_eq!(reviewed.manifest_status, ManifestStatus::Valid);
    assert_eq!(reviewed.folders.journals, folders.journals);
    assert!(reviewed.warnings.is_empty());
    let before = fs::read(dir.path().join(MANIFEST)).unwrap();
    assert!(initialize_empty(&vault, Folders::default()).is_err());
    assert!(save_missing_manifest(&vault, Folders::default()).is_err());
    assert_eq!(fs::read(dir.path().join(MANIFEST)).unwrap(), before);
}

#[test]
fn legacy_samples_can_determine_tagged_paths_dates_and_knowledge_mode() {
    let dir = tempdir().unwrap();
    let vault = DiskFs::new(dir.path()).unwrap();
    vault
        .write("MyAreas/area.md", b"---\nsloy_type: area\n---\n")
        .unwrap();
    vault
        .write("Calendar/Daily/day.md", b"---\nsloy_type: journal\n---\n")
        .unwrap();
    let knowledge = b"---\ncreatedAt: 2026-12-08\ntype: quote\n---\n# A note\n";
    vault.write("Knowledge/new.md", knowledge).unwrap();
    let review = inspect(&vault, Folders::default()).unwrap();
    assert_eq!(review.source, SetupSource::Legacy);
    assert_eq!(review.manifest_status, ManifestStatus::Missing);
    assert_eq!(review.folders.areas, "MyAreas");
    assert_eq!(review.folders.journals, "Calendar");
    assert_eq!(review.folders.created_property, "createdAt");
    assert_eq!(review.folders.knowledge_mode, KnowledgeMode::Properties);
    assert!(!dir.path().join(MANIFEST).exists());
    save_missing_manifest(&vault, review.folders).unwrap();
    assert!(!dir.path().join("Attachments").exists());
    assert_eq!(
        fs::read(dir.path().join("Knowledge/new.md")).unwrap(),
        knowledge
    );
}

#[test]
fn mixed_knowledge_and_even_hidden_root_content_are_not_empty() {
    let dir = tempdir().unwrap();
    let vault = DiskFs::new(dir.path()).unwrap();
    fs::create_dir(dir.path().join(".obsidian")).unwrap();
    assert_eq!(
        inspect(&vault, Folders::default()).unwrap().source,
        SetupSource::Review
    );
    assert!(initialize_empty(&vault, Folders::default()).is_err());
    vault
        .write("Projects/P.md", b"---\nsloy_type: project\n---\n")
        .unwrap();
    vault
        .write(
            "Knowledge/Cites/note.md",
            b"---\ncreated: 2026-12-08\ntype: quote\n---\n",
        )
        .unwrap();
    let review = inspect(&vault, Folders::default()).unwrap();
    assert_eq!(review.source, SetupSource::Review);
    assert!(review
        .warnings
        .iter()
        .any(|warning| warning.contains("обоих режимов")));
}

#[test]
fn invalid_unsupported_and_nonportable_manifests_are_not_overwritten() {
    let dir = tempdir().unwrap();
    let vault = DiskFs::new(dir.path()).unwrap();
    let folders = Folders::default();
    for contents in [
        b"not json".to_vec(),
        br#"{"version":2,"folders":{}}"#.to_vec(),
        serde_json::to_vec(&serde_json::json!({"version":1,"folders":{"token":"unexpected"}})).unwrap(),
        serde_json::to_vec(&serde_json::json!({"version":1,"folders":Folders{areas:"../Areas".into(), ..folders.clone()}})).unwrap(),
    ] {
        let path = dir.path().join(MANIFEST);
        fs::write(&path, &contents).unwrap();
        let review = inspect(&vault, folders.clone()).unwrap();
        assert_eq!(review.source, SetupSource::Review);
        assert_eq!(review.manifest_status, ManifestStatus::Invalid);
        assert!(save_missing_manifest(&vault, folders.clone()).is_err());
        assert!(initialize_empty(&vault, folders.clone()).is_err());
        assert_eq!(fs::read(path).unwrap(), contents);
    }
}

struct Unreadable<'a> {
    inner: &'a DiskFs,
    root: bool,
}
impl VaultFs for Unreadable<'_> {
    fn entries(&self) -> Result<Vec<Entry>, String> {
        unreachable!()
    }
    fn read(&self, _: &str, _: Option<usize>) -> Result<Vec<u8>, String> {
        Err("Provider denied read".into())
    }
    fn write(&self, _: &str, _: &[u8]) -> Result<(), String> {
        unreachable!()
    }
    fn trash(&self, _: &str) -> Result<(), String> {
        unreachable!()
    }
}
impl SetupFs for Unreadable<'_> {
    fn name(&self) -> Result<String, String> {
        self.inner.name()
    }
    fn children(&self, dir: &str, limit: usize) -> Result<Vec<Child>, String> {
        if self.root && dir.is_empty() {
            return Err("Provider denied listing".into());
        }
        self.inner.children(dir, limit)
    }
    fn create_directory(&self, _: &str) -> Result<(), String> {
        unreachable!()
    }
    fn create_manifest(&self, _: &[u8]) -> Result<(), String> {
        unreachable!()
    }
}

#[test]
fn unreadable_or_truncated_root_can_never_be_classified_as_empty_or_manifest_absent() {
    let dir = tempdir().unwrap();
    let vault = DiskFs::new(dir.path()).unwrap();
    let bad_root = Unreadable {
        inner: &vault,
        root: true,
    };
    assert!(inspect(&bad_root, Folders::default()).is_err());
    assert!(initialize_empty(&bad_root, Folders::default()).is_err());
    fs::write(dir.path().join(MANIFEST), "{}").unwrap();
    let review = inspect(
        &Unreadable {
            inner: &vault,
            root: false,
        },
        Folders::default(),
    )
    .unwrap();
    assert_eq!(review.source, SetupSource::Review);
    assert_eq!(review.manifest_status, ManifestStatus::Unreadable);
    fs::remove_file(dir.path().join(MANIFEST)).unwrap();
    for n in 0..80 {
        fs::write(dir.path().join(format!("{n}.txt")), "keep").unwrap();
    }
    let review = inspect(&vault, Folders::default()).unwrap();
    assert_eq!(review.source, SetupSource::Review);
    assert_eq!(review.manifest_status, ManifestStatus::Unknown);
    assert!(save_missing_manifest(&vault, Folders::default()).is_err());
}

#[test]
fn confirmed_empty_folder_is_rechecked_and_manifest_is_exclusive() {
    let dir = tempdir().unwrap();
    let vault = DiskFs::new(dir.path()).unwrap();
    let review = inspect(&vault, Folders::default()).unwrap();
    assert_eq!(review.source, SetupSource::Empty);
    let path = dir.path().join(MANIFEST);
    fs::write(&path, "arrived via sync").unwrap();
    assert!(initialize_empty(&vault, review.folders).is_err());
    assert!(vault.create_manifest(b"new bytes").is_err());
    assert!(!dir.path().join("Tasks").exists());
    assert_eq!(fs::read(path).unwrap(), b"arrived via sync");
}

struct NoArchiveTraversal<'a>(&'a DiskFs);
impl VaultFs for NoArchiveTraversal<'_> {
    fn entries(&self) -> Result<Vec<Entry>, String> {
        unreachable!("the setup preview must not build a vault index")
    }
    fn read(&self, path: &str, limit: Option<usize>) -> Result<Vec<u8>, String> {
        assert!(
            !path.starts_with("Archive/"),
            "sampled a cold archive note: {path}"
        );
        self.0.read(path, limit)
    }
    fn write(&self, _: &str, _: &[u8]) -> Result<(), String> {
        unreachable!("setup preview is read-only")
    }
    fn trash(&self, _: &str) -> Result<(), String> {
        unreachable!("setup preview is read-only")
    }
}
impl SetupFs for NoArchiveTraversal<'_> {
    fn name(&self) -> Result<String, String> {
        self.0.name()
    }
    fn children(&self, dir: &str, limit: usize) -> Result<Vec<Child>, String> {
        assert!(
            dir != "Archive" && !dir.starts_with("Archive/"),
            "listed the cold archive: {dir}"
        );
        self.0.children(dir, limit)
    }
    fn create_directory(&self, _: &str) -> Result<(), String> {
        unreachable!("setup preview is read-only")
    }
    fn create_manifest(&self, _: &[u8]) -> Result<(), String> {
        unreachable!("setup preview is read-only")
    }
}

#[test]
fn marked_cold_archive_is_never_used_as_active_layout_evidence() {
    let dir = tempdir().unwrap();
    let vault = DiskFs::new(dir.path()).unwrap();
    let archived_path = "Archive/Projects/demo/project.md";
    let archived = b"---
sloy_type: project
sloy_id: cold-demo
title: Archived project
---
# Existing archive
";
    vault.write(archived_path, archived).unwrap();

    let old = inspect(&vault, Folders::default()).unwrap();
    assert_eq!(old.folders.projects, "Archive/Projects/demo");
    assert_eq!(old.manifest_status, ManifestStatus::Missing);

    fs::write(dir.path().join(ROOT_MARKER), "").unwrap();
    let marked = inspect(&NoArchiveTraversal(&vault), Folders::default()).unwrap();
    assert_eq!(marked.folders.projects, "Projects");
    assert_eq!(marked.source, SetupSource::Review);
    assert_eq!(marked.manifest_status, ManifestStatus::Missing);
    assert!(!dir.path().join(MANIFEST).exists());
    assert_eq!(vault.read(archived_path, None).unwrap(), archived);

    let configured = Folders {
        projects: "Archive/Projects/demo".into(),
        ..Folders::default()
    };
    vault
        .write(
            "Alternate/other.md",
            b"---
sloy_type: project
---
",
        )
        .unwrap();
    let legacy = inspect(&NoArchiveTraversal(&vault), configured.clone()).unwrap();
    assert_eq!(legacy.folders.projects, configured.projects);

    save_missing_manifest(&vault, configured.clone()).unwrap();
    let explicit = inspect(&vault, Folders::default()).unwrap();
    assert_eq!(explicit.source, SetupSource::Manifest);
    assert_eq!(explicit.folders.projects, configured.projects);
    assert_eq!(vault.read(archived_path, None).unwrap(), archived);
}
