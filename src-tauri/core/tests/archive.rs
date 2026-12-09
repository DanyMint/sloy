use sloy_core::{
    archive::{self, Kind, Request},
    storage::{self, DiskFs, Entry, Folders, VaultFs},
};
use std::{cell::RefCell, fs};
use tempfile::TempDir;

fn request(kind: Kind) -> Request {
    Request {
        kind,
        branch: None,
        query: String::new(),
        content: false,
        cursor: None,
    }
}
fn note(kind: &str, id: &str, title: &str, body: &str) -> String {
    format!("---\nsloy_type: {kind}\nsloy_id: {id}\ntitle: {title}\n---\n{body}")
}
fn write(root: &TempDir, path: &str, text: &str) {
    let path = root.path().join(path);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

struct Guarded(DiskFs, RefCell<Vec<String>>);
impl VaultFs for Guarded {
    fn entries(&self) -> Result<Vec<Entry>, String> {
        self.0.entries()
    }
    fn archive_enabled(&self) -> Result<bool, String> {
        self.0.archive_enabled()
    }
    fn archive_entries(&self, p: &str, d: usize) -> Result<Vec<Entry>, String> {
        self.0.archive_entries(p, d)
    }
    fn read(&self, path: &str, limit: Option<usize>) -> Result<Vec<u8>, String> {
        self.1.borrow_mut().push(path.into());
        self.0.read(path, limit)
    }
    fn write(&self, _: &str, _: &[u8]) -> Result<(), String> {
        panic!("read-only")
    }
    fn trash(&self, _: &str) -> Result<(), String> {
        panic!("read-only")
    }
}

#[test]
fn active_scan_skips_archive_and_browsing_only_opens_selected_branch() {
    let root = TempDir::new().unwrap();
    write(&root, archive::ROOT_MARKER, "");
    write(&root, "Tasks/live.md", &note("task", "live", "Active", ""));
    write(
        &root,
        "Archive/Projects/p/project.md",
        &note("project", "p", "Проект", "Мысль"),
    );
    write(
        &root,
        "Archive/Projects/p/Tasks/t.md",
        &note("task", "t", "Задача проекта", "Подробности"),
    );
    write(
        &root,
        "Archive/Projects/p/Projects/s/project.md",
        &note("project", "s", "Подпроект", ""),
    );
    write(
        &root,
        "Archive/Tasks/t2.md",
        &note("task", "t2", "Задача", "Секретное слово"),
    );
    write(&root, "Archive/Ideas/i.md", &note("idea", "i", "Идея", ""));
    write(
        &root,
        "Archive/Tasks/t2.sync-conflict-test.md",
        &note("task", "t2", "Конфликт", ""),
    );
    let folders = Folders::default();
    let fs = Guarded(
        DiskFs::new(root.path())
            .unwrap()
            .with_cold_archive(&folders),
        Default::default(),
    );
    assert_eq!(
        fs.entries()
            .unwrap()
            .iter()
            .map(|e| e.path.as_str())
            .collect::<Vec<_>>(),
        ["Tasks/live.md"]
    );
    let mut db = storage::database(&root.path().join("index.sqlite")).unwrap();
    let indexed = storage::scan(&fs, &mut db, &folders, true, true).unwrap();
    assert_eq!(indexed.documents.len(), 1);
    assert!(fs
        .1
        .borrow()
        .iter()
        .all(|path| !path.starts_with("Archive/")));

    fs.1.borrow_mut().clear();
    let projects = archive::list(&fs, request(Kind::Project)).unwrap();
    assert_eq!(projects.cards.len(), 1);
    assert_eq!(projects.cards[0].id, "p");
    let branch = projects.cards[0].branch.clone();
    assert_eq!(*fs.1.borrow(), ["Archive/Projects/p/project.md"]);
    let tasks = archive::list(
        &fs,
        Request {
            branch,
            ..request(Kind::Task)
        },
    )
    .unwrap();
    assert_eq!(tasks.cards.len(), 1);
    let card = archive::read(&fs, &tasks.cards[0].path).unwrap();
    assert_eq!(card.card.id, "t");
    assert_eq!(card.body, "Подробности");
    let ideas = archive::list(&fs, request(Kind::Idea)).unwrap();
    assert_eq!(ideas.cards[0].id, "i");

    let titles = archive::list(
        &fs,
        Request {
            query: "ПОДРОБНОСТИ".into(),
            ..request(Kind::Task)
        },
    )
    .unwrap();
    assert!(titles.cards.is_empty());
    let body = archive::list(
        &fs,
        Request {
            query: "ПОДРОБНОСТИ".into(),
            content: true,
            ..request(Kind::Task)
        },
    )
    .unwrap();
    assert_eq!(body.cards[0].id, "t");
    let standalone = archive::list(&fs, request(Kind::Task)).unwrap();
    assert_eq!(standalone.cards.len(), 1);
    assert_eq!(standalone.cards[0].id, "t2");
}

#[test]
fn existing_archive_named_configuration_is_not_silently_hidden() {
    let root = TempDir::new().unwrap();
    write(&root, archive::ROOT_MARKER, "");
    write(&root, "Archive/Notes/legacy.md", "legacy");
    let folders = Folders {
        knowledge: "Archive/Notes".into(),
        ..Folders::default()
    };
    assert!(!folders.cold_archive_available());
    let fs = DiskFs::new(root.path())
        .unwrap()
        .with_cold_archive(&folders);
    assert!(fs
        .entries()
        .unwrap()
        .iter()
        .any(|e| e.path == "Archive/Notes/legacy.md"));
}

#[test]
fn unsafe_paths_and_unrelated_content_are_not_read() {
    let root = TempDir::new().unwrap();
    write(&root, archive::ROOT_MARKER, "");
    let fs = Guarded(
        DiskFs::new(root.path())
            .unwrap()
            .with_cold_archive(&Folders::default()),
        Default::default(),
    );
    for path in [
        "Tasks/private.md",
        "Archive/Tasks/../private.md",
        "/Archive/Tasks/private.md",
        "Archive/Tasks/.hidden.md",
        "Archive/Projects/bad.md",
    ] {
        assert!(archive::read(&fs, path).is_err());
    }
    assert!(fs.1.borrow().is_empty());
    assert!(archive::list(
        &fs,
        Request {
            branch: Some("Archive/Tasks".into()),
            ..request(Kind::Project)
        }
    )
    .is_err());
}

#[test]
fn pagination_moves_even_when_first_page_has_no_matches() {
    let root = TempDir::new().unwrap();
    write(&root, archive::ROOT_MARKER, "");
    for i in 0..40 {
        write(
            &root,
            &format!("Archive/Tasks/{i:03}.md"),
            &note(
                "task",
                &format!("t{i}"),
                if i == 39 { "Needle" } else { "Not it" },
                "",
            ),
        );
    }
    let fs = DiskFs::new(root.path())
        .unwrap()
        .with_cold_archive(&Folders::default());
    let req = || Request {
        query: "needle".into(),
        ..request(Kind::Task)
    };
    let first = archive::list(&fs, req()).unwrap();
    assert!(first.cards.is_empty());
    let second = archive::list(
        &fs,
        Request {
            cursor: first.cursor,
            ..req()
        },
    )
    .unwrap();
    assert_eq!(second.cards[0].id, "t39");
    assert!(second.cursor.is_none());
}

#[test]
#[ignore = "50,000-file cold archive benchmark; run with --ignored"]
fn two_thousand_active_and_forty_eight_thousand_archive() {
    let root = TempDir::new().unwrap();
    write(&root, archive::ROOT_MARKER, "");
    for i in 0..2000 {
        write(
            &root,
            &format!("Tasks/{i:05}.md"),
            &note("task", &format!("active-{i}"), "Active", ""),
        );
    }
    for i in 0..48000 {
        write(
            &root,
            &format!("Archive/Tasks/{i:05}.md"),
            &note("task", &format!("archive-{i}"), "Archived", ""),
        );
    }
    let folders = Folders::default();
    let fs = Guarded(
        DiskFs::new(root.path())
            .unwrap()
            .with_cold_archive(&folders),
        Default::default(),
    );
    let mut db = storage::database(&root.path().join("index.sqlite")).unwrap();
    let now = std::time::Instant::now();
    let result = storage::scan(&fs, &mut db, &folders, true, true).unwrap();
    assert_eq!(result.documents.len(), 2000);
    assert_eq!(fs.1.borrow().len(), 2000);
    assert!(fs.1.borrow().iter().all(|path| path.starts_with("Tasks/")));
    eprintln!("cold scan: {:?}; only active notes opened", now.elapsed());
    fs.1.borrow_mut().clear();
    let mut db = storage::database(&root.path().join("resumable.sqlite")).unwrap();
    let now = std::time::Instant::now();
    let mut progress = Vec::new();
    let result = storage::scan_resumable(&fs, &mut db, &folders, |p| progress.push(p)).unwrap();
    assert_eq!(result.documents.len(), 2000);
    assert_eq!(result.files_checked, 2000);
    assert_eq!(fs.1.borrow().len(), 2000);
    assert!(fs.1.borrow().iter().all(|path| path.starts_with("Tasks/")));
    assert!(progress
        .iter()
        .any(|p| p.total == Some(2000) && p.processed == 2000));
    assert!(progress.iter().all(|p| p.processed <= 2000));
    eprintln!(
        "resumable cold scan: {:?}; progress total excludes archive",
        now.elapsed()
    );
}

#[test]
fn unmarked_archive_preserves_existing_notes_and_conflict_discovery() {
    let root = TempDir::new().unwrap();
    let path = "Archive/Tasks/old.sync-conflict-20261209.md";
    write(
        &root,
        path,
        &note("task", "old", "Prior file", "Prior note"),
    );
    write(
        &root,
        "Archive/Tasks/old.md",
        &note("task", "old", "Prior file", "Prior note"),
    );
    let folders = Folders::default();
    let fs = DiskFs::new(root.path())
        .unwrap()
        .with_cold_archive(&folders);
    assert!(!fs.archive_enabled().unwrap());
    let page = archive::list(&fs, request(Kind::Task)).unwrap();
    assert!(!page.enabled);
    assert!(page.cards.is_empty());
    assert!(archive::read(&fs, "Archive/Tasks/old.md").is_err());
    let mut db = storage::database(&root.path().join("index.sqlite")).unwrap();
    let report = storage::scan(&fs, &mut db, &folders, true, true).unwrap();
    assert_eq!(report.conflicts, [path]);
    assert!(root.path().join("Archive/Tasks/old.md").is_file());
    fs::create_dir(root.path().join(archive::ROOT_MARKER)).unwrap();
    assert!(
        !fs.archive_enabled().unwrap(),
        "a lookalike directory is not a marker"
    );
}
