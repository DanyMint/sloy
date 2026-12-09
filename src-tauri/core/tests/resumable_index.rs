use sloy_core::storage::{
    database, scan, scan_resumable, scan_with_written_paths, Entry, Folders, IndexPhase, VaultFs,
};
use std::{
    cell::{Cell, RefCell},
    collections::BTreeMap,
    panic::{catch_unwind, AssertUnwindSafe},
};
use tempfile::tempdir;

type Result<T> = std::result::Result<T, String>;
type Revision = (i64, Option<i64>, Vec<u8>);

#[derive(Default)]
struct Provider {
    files: RefCell<BTreeMap<String, Revision>>,
    reads: Cell<usize>,
    crash: Cell<Option<usize>>,
    mutate: Cell<bool>,
    deny: Cell<bool>,
    unrelated: Cell<bool>,
    lists: Cell<usize>,
}
impl Provider {
    fn put(&self, path: &str, revision: i64, bytes: impl Into<Vec<u8>>) {
        self.files
            .borrow_mut()
            .insert(path.to_owned(), (revision, None, bytes.into()));
    }
}
impl VaultFs for Provider {
    fn entries(&self) -> Result<Vec<Entry>> {
        let call = self.lists.get() + 1;
        self.lists.set(call);
        if self.unrelated.get() {
            self.put(
                "Unmanaged/frequent.md",
                call as i64,
                "changed independently",
            );
        }
        Ok(self
            .files
            .borrow()
            .iter()
            .map(|(path, (modified, created, bytes))| Entry {
                path: path.clone(),
                modified: *modified,
                size: bytes.len() as u64,
                created: *created,
            })
            .collect())
    }
    fn read(&self, path: &str, limit: Option<usize>) -> Result<Vec<u8>> {
        let count = self.reads.get() + 1;
        self.reads.set(count);
        if self.crash.get() == Some(count) {
            panic!("process interrupted");
        }
        if self.deny.get() {
            return Err("provider denied doc read".into());
        }
        let (_, _, old) = self
            .files
            .borrow()
            .get(path)
            .cloned()
            .ok_or("missing test fixture")?;
        if path == "Projects/a.md" && self.mutate.replace(false) {
            self.put(path, 2, "new_a");
            self.files.borrow_mut().remove("Projects/b.md");
            self.put("Projects/deep/c.md", 3, "new c");
        }
        let n = limit.unwrap_or(old.len()).min(old.len());
        Ok(old[..n].to_vec())
    }
    fn write(&self, _: &str, _: &[u8]) -> Result<()> {
        panic!("indexing must not write notes")
    }
    fn trash(&self, _: &str) -> Result<()> {
        panic!("indexing must not trash notes")
    }
}

#[test]
fn interruption_preserves_the_published_index_and_resume_reuses_unchanged_nested_notes() {
    let dir = tempdir().unwrap();
    let file = dir.path().join("index.sqlite");
    let cfg = Folders::default();
    let fs = Provider::default();
    fs.put("Projects/published.md", 1, "original");
    let mut db = database(&file).unwrap();
    scan(&fs, &mut db, &cfg, false, true).unwrap();

    fs.files.borrow_mut().clear();
    for i in 0..512 {
        fs.put(&format!("Projects/sub/nested/{i:03}.md"), 1, "old words");
    }
    fs.put(
        "Knowledge/Cites/one.md",
        1,
        "---\ncreated: 2026-12-08\n---\n",
    );
    fs.reads.set(0);
    fs.crash.set(Some(20));
    assert!(catch_unwind(AssertUnwindSafe(|| scan_resumable(
        &fs,
        &mut db,
        &cfg,
        |_| {}
    )))
    .is_err());
    assert_eq!(
        db.query_row("SELECT path FROM files", [], |r| r.get::<_, String>(0))
            .unwrap(),
        "Projects/published.md"
    );
    let checkpoint = db
        .query_row("SELECT COUNT(*) FROM index_checkpoint", [], |r| {
            r.get::<_, i64>(0)
        })
        .unwrap() as usize;
    assert!((16..20).contains(&checkpoint));
    drop(db);

    // One already checkpointed note has the same length but a newer mtime.
    fs.put("Projects/sub/nested/000.md", 8, "new words");
    fs.crash.set(None);
    fs.reads.set(0);
    let mut events = Vec::new();
    let report = scan_resumable(&fs, &mut database(&file).unwrap(), &cfg, |event| {
        events.push(event)
    })
    .unwrap();
    assert!(report.full);
    assert_eq!(report.documents.len(), 512);
    assert_eq!(report.files_read, 513 - checkpoint + 1);
    assert_eq!(report.files_read, fs.reads.get());
    assert_eq!(report.deleted_paths, ["Projects/published.md"]);
    assert_eq!(report.knowledge["2026-12-08"], 1);
    assert_eq!(report.knowledge_by_type["2026-12-08"]["quotes"], 1);
    assert_eq!(report.documents[0].text, "new words");
    assert_eq!(events[0].phase, IndexPhase::Listing);
    assert_eq!(events[0].total, None);
    assert_eq!(events.last().unwrap().processed, 513);
    assert_eq!(events.last().unwrap().total, Some(513));
    assert_eq!(events.last().unwrap().reused, checkpoint - 1);
    let wire = serde_json::to_value(events.last().unwrap()).unwrap();
    assert_eq!(wire["phase"], "reading");
}

#[test]
fn changes_during_read_are_relisted_and_unrelated_edits_do_not_delay_publication() {
    let dir = tempdir().unwrap();
    let fs = Provider::default();
    fs.put("Projects/a.md", 1, "old_a");
    fs.put("Projects/b.md", 1, "old_b");
    fs.mutate.set(true);
    fs.unrelated.set(true);
    let mut progress = Vec::new();
    let result = scan_resumable(
        &fs,
        &mut database(&dir.path().join("i.sqlite")).unwrap(),
        &Folders::default(),
        |e| progress.push(e),
    )
    .unwrap();
    assert_eq!(
        result
            .documents
            .iter()
            .map(|d| (d.path.as_str(), d.text.as_str()))
            .collect::<Vec<_>>(),
        [("Projects/a.md", "new_a"), ("Projects/deep/c.md", "new c")]
    );
    assert_eq!(fs.lists.get(), 3);
    assert!(progress.iter().any(|e| e.retry == 1));
}

#[test]
fn forbidden_provider_does_not_publish_partial_results() {
    let dir = tempdir().unwrap();
    let mut db = database(&dir.path().join("index.sqlite")).unwrap();
    let fs = Provider::default();
    let cfg = Folders::default();
    fs.put("Projects/old.md", 1, "old");
    scan_resumable(&fs, &mut db, &cfg, |_| {}).unwrap();
    fs.files.borrow_mut().clear();
    fs.put("Projects/new.md", 2, "new");
    fs.deny.set(true);
    assert!(scan_resumable(&fs, &mut db, &cfg, |_| {})
        .unwrap_err()
        .contains("denied"));
    assert_eq!(
        db.query_row("SELECT path FROM files", [], |r| r.get::<_, String>(0))
            .unwrap(),
        "Projects/old.md"
    );
}

#[test]
fn unidentified_timestamps_and_changed_configuration_are_not_reused() {
    let dir = tempdir().unwrap();
    let mut db = database(&dir.path().join("index.sqlite")).unwrap();
    let fs = Provider::default();
    let cfg = Folders::default();
    fs.put("Projects/unknown.md", 0, "old");
    fs.put("Projects/reliable.md", 1, "stay");
    scan_resumable(&fs, &mut db, &cfg, |_| {}).unwrap();
    fs.put("Projects/unknown.md", 0, "new");
    let warm = scan_resumable(&fs, &mut db, &cfg, |_| {}).unwrap();
    assert_eq!(warm.files_read, 1);
    assert_eq!(warm.documents[1].text, "new");
    let edited = Folders {
        created_property: "createdAt".into(),
        ..cfg
    };
    assert_eq!(
        scan_resumable(&fs, &mut db, &edited, |_| {})
            .unwrap()
            .files_read,
        2
    );
}

#[test]
fn explicit_write_readback_invalidates_checkpoint_with_equal_mtime_and_size() {
    let dir = tempdir().unwrap();
    let mut db = database(&dir.path().join("index.sqlite")).unwrap();
    let fs = Provider::default();
    let cfg = Folders::default();
    let path = "Projects/P.md";
    fs.put(path, 1, "old");
    scan_resumable(&fs, &mut db, &cfg, |_| {}).unwrap();
    fs.put(path, 1, "new");
    scan_with_written_paths(&fs, &mut db, &cfg, false, false, &[path.into()]).unwrap();
    let result = scan_resumable(&fs, &mut db, &cfg, |_| {}).unwrap();
    assert_eq!(result.documents[0].text, "new");
    assert_eq!(result.files_read, 1);
}
