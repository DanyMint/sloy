use sloy_core::day::{is_query_date, project_sleep};
use sloy_core::storage::{Document, Folders};

fn project(day: &str, fields: &str) -> Option<i64> {
    project_sleep(
        &Document {
            path: "Journals/Daily/J.md".into(),
            hash: "test".into(),
            text: format!("---\nperiod: day:{day}\nsloy_day:\n{fields}\n---\n"),
        },
        &Folders::default(),
    )
    .unwrap()
    .unwrap()
    .value
    .duration_minutes
}

#[test]
fn uses_calendar_minutes_and_preserves_missing_duration() {
    assert_eq!(project("2026-12-09", "  wakeTime: 07:15"), None);
    for (day, bed, start, wake, minutes) in [
        ("2026-12-09", "2026-12-09", "00:00", "00:01", 1),
        ("2026-12-09", "2026-12-08", "09:00", "09:00", 1440),
        ("2026-12-09", "2026-12-09", "01:25", "09:00", 455),
        ("2026-03-08", "2026-03-07", "23:30", "07:15", 465),
    ] {
        let values = format!("  bedDate: {bed}\n  bedTime: {start}\n  wakeTime: {wake}");
        assert_eq!(project(day, &values), Some(minutes));
    }
    assert!(is_query_date("0100-01-01"));
    assert!(!is_query_date("0099-12-31"));
    assert!(!is_query_date("2026-12-9"));
}

#[test]
fn visible_day_bypasses_a_warm_index_with_identical_file_metadata() {
    use sloy_core::day::{read_sleep, read_visible_day};
    use sloy_core::storage::{database, scan, DiskFs};
    use std::fs;
    let parent = tempfile::tempdir().unwrap();
    let root = parent.path().join("vault");
    let path = "Journals/Daily/journal.md";
    let file = root.join(path);
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    let contents = "---\nperiod: day:2026-12-09\nsloy_day:\n  bedDate: 2026-12-08\n  bedTime: 23:30\n  wakeTime: 07:15\n---\n";
    fs::write(&file, contents).unwrap();
    let disk = DiskFs::new(&root).unwrap();
    let mut db = database(&parent.path().join("cache.sqlite")).unwrap();
    let folders = Folders::default();
    let initial = scan(&disk, &mut db, &folders, true, true).unwrap();
    let day = "2026-12-09";
    assert_eq!(
        project_sleep(&initial.documents[0], &folders)
            .unwrap()
            .unwrap()
            .value
            .duration_minutes,
        Some(465)
    );
    let before = fs::metadata(&file).unwrap();
    fs::write(&file, contents.replace("07:15", "07:16")).unwrap();
    fs::File::options()
        .write(true)
        .open(&file)
        .unwrap()
        .set_modified(before.modified().unwrap())
        .unwrap();
    let after = fs::metadata(&file).unwrap();
    assert_eq!(after.modified().unwrap(), before.modified().unwrap());
    assert_eq!(after.len(), before.len());
    let warm = scan(&disk, &mut db, &folders, false, false).unwrap();
    assert_eq!(warm.files_read, 0);
    assert!(warm.documents.is_empty());
    let (_, sleep) = read_visible_day(&disk, &folders, day, path, None).unwrap();
    assert_eq!(sleep.value.duration_minutes, Some(466));
    assert_eq!(sleep.value, read_sleep(&disk, &folders, day).unwrap());
    assert_eq!(
        fs::metadata(&file).unwrap().modified().unwrap(),
        after.modified().unwrap()
    );
    assert!(read_visible_day(&disk, &folders, "2026-12-10", path, None).is_err());
    fs::remove_file(&file).unwrap();
    assert!(read_visible_day(&disk, &folders, day, path, None).is_err());
}

#[cfg(feature = "managed-read-integrity")]
#[test]
fn plausible_short_read_is_not_indexed_and_access_loss_is_not_deletion() {
    use sloy_core::storage::{database, scan, scan_resumable, Entry, VaultFs};
    use std::cell::{Cell, RefCell};

    const PATH: &str = "Journals/Day.md";
    const PREFIX: &str = "---\nperiod: day:2026-12-09\nsloy_day:\n  bedDate: 2026-12-08\n  bedTime: 23:30\n  wakeTime: 07:15\n---\n";
    const TAIL: &str = "# Actual remainder not available during a short read\n";
    struct Provider {
        short: Cell<bool>,
        denied: Cell<bool>,
        read: RefCell<Vec<(String, Option<usize>)>>,
        lists: Cell<usize>,
    }
    impl VaultFs for Provider {
        fn entries(&self) -> Result<Vec<Entry>, String> {
            self.lists.set(self.lists.get() + 1);
            if self.denied.get() {
                return Err("SAF grant revoked".into());
            }
            Ok(vec![Entry {
                path: PATH.into(),
                modified: if self.short.get() { 2 } else { 1 },
                size: (PREFIX.len() + TAIL.len()) as u64,
                created: None,
            }])
        }
        fn read(&self, path: &str, limit: Option<usize>) -> Result<Vec<u8>, String> {
            self.read.borrow_mut().push((path.to_owned(), limit));
            assert_eq!(path, PATH);
            if self.short.get() {
                return Ok(PREFIX.as_bytes().to_vec());
            }
            Ok(format!("{PREFIX}{TAIL}").into_bytes())
        }
        fn read_visible_document(
            &self,
            path: &str,
            _identity: Option<&str>,
        ) -> Result<Vec<u8>, String> {
            if self.denied.get() {
                return Err("SAF grant revoked".into());
            }
            self.read_verified_managed(&Entry {
                path: path.into(),
                size: (PREFIX.len() + TAIL.len()) as u64,
                modified: 1,
                created: None,
            })
        }
        fn write(&self, _: &str, _: &[u8]) -> Result<(), String> {
            panic!("unexpected write")
        }
        fn trash(&self, _: &str) -> Result<(), String> {
            panic!("unexpected trash")
        }
    }
    use sloy_core::day::read_visible_day;
    let provider = Provider {
        short: Cell::new(false),
        denied: Cell::new(false),
        read: RefCell::new(Vec::new()),
        lists: Cell::new(0),
    };
    let folder = tempfile::tempdir().unwrap();
    let mut db = database(&folder.path().join("index.sqlite")).unwrap();
    let cfg = Folders::default();
    let initial = scan(&provider, &mut db, &cfg, false, true).unwrap();
    let lists = provider.lists.get();
    provider.read.borrow_mut().clear();
    assert_eq!(
        read_visible_day(&provider, &cfg, "2026-12-09", PATH, None)
            .unwrap()
            .0
            .hash,
        initial.documents[0].hash
    );
    assert_eq!(
        &*provider.read.borrow(),
        &[(PATH.into(), Some(PREFIX.len() + TAIL.len() + 1))]
    );
    assert_eq!(provider.lists.get(), lists);
    provider.short.set(true);
    assert!(read_visible_day(&provider, &cfg, "2026-12-09", PATH, None).is_err());
    assert!(scan(&provider, &mut db, &cfg, false, false).is_err());
    assert!(scan_resumable(&provider, &mut db, &cfg, |_| {}).is_err());
    provider.denied.set(true);
    assert!(read_visible_day(&provider, &cfg, "2026-12-09", PATH, None).is_err());
    assert!(scan(&provider, &mut db, &cfg, false, false).is_err());
    let hash: String = db
        .query_row("SELECT hash FROM files WHERE path = ?1", [PATH], |row| {
            row.get(0)
        })
        .unwrap();
    assert_eq!(hash, initial.documents[0].hash);
}

#[test]
fn visible_disk_read_keeps_the_existing_managed_limit() {
    use sloy_core::storage::{DiskFs, VaultFs, MAX_MANAGED_BYTES};
    use std::fs::{self, File};
    let tmp = tempfile::tempdir().unwrap();
    let path = "journal.md";
    let file = tmp.path().join(path);
    let disk = DiskFs::new(tmp.path()).unwrap();
    for size in [
        0,
        MAX_MANAGED_BYTES - 1,
        MAX_MANAGED_BYTES,
        MAX_MANAGED_BYTES + 1,
    ] {
        File::create(&file).unwrap().set_len(size as u64).unwrap();
        let read = disk.read_visible_document(path, None);
        if size < MAX_MANAGED_BYTES {
            assert_eq!(read.unwrap().len(), size);
        } else {
            assert!(read.is_err(), "accepted oversized note of {size} bytes");
        }
        assert_eq!(fs::metadata(&file).unwrap().len(), size as u64);
    }
}
