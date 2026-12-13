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
