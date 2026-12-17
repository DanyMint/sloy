//! Pure, test-only portion of the r3 sleep-replace-v2 protocol.
//!
//! Inputs are evidence supplied by a future trusted coordinator. This module
//! neither reads a vault nor authenticates callers, opens files, stores records,
//! claims proposals, publishes writes, or proves that a receipt is durable.

use chrono::{NaiveDate, NaiveTime};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

type Hash = [u8; 32];
const SCHEMA: &str = "sleep-replace-v2";
const TTL_MS: u64 = 10 * 60 * 1_000;

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct Scope {
    // Opaque identities assigned by the coordinator, not paths supplied by a caller.
    owner_id: String,
    vault_id: String,
    rules_sha256: Hash,
    timezone: String,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct Revision {
    relative_path: String,
    document_id: String,
    bytes_sha256: Hash,
    generation: u64,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct Snapshot {
    scope: Scope,
    wake_date: String,
    journal: Revision,
    dependencies_version: u32,
    // For an absent dependency use bytes_sha256: null; do not hash placeholder bytes.
    dependencies: Vec<Dependency>,
    sleep: Sleep,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct Dependency {
    relative_path: String,
    document_id: String,
    bytes_sha256: Option<Hash>,
    generation: u64,
}

#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct Sleep {
    bed_date: Option<String>,
    bed_time: Option<String>,
    wake_time: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct Proposal {
    schema: String,
    before: Snapshot,
    target: Sleep,
    issued_at_ms: u64,
    expires_at_ms: u64,
    nonce: Hash,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct Receipt {
    schema: String,
    proposal_id: String,
    after: Snapshot,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Refusal {
    InvalidProposal,
    NoReplacement,
    InvalidTarget,
    StaleProposal,
    RecoveryRequired,
}

#[derive(Debug, Eq, PartialEq)]
enum Decision {
    /// Eligible for an external coordinator to check approval and write gates.
    /// Does NOT authorize claiming or publishing.
    Eligible,
    AlreadyApplied,
}

enum Ledger<'a> {
    /// The coordinator verified an intact, unclaimed private entry.
    Prepared,
    /// No such proposal, or explicitly revoked by the owner.
    Unavailable,
    Expired,
    /// Pending/claimed, or completion cannot be proved. Never reopen it.
    Uncertain,
    /// The coordinator authenticated the durable receipt, not just its filename.
    Committed(&'a Receipt),
}

fn text(value: &str) -> bool {
    !value.trim().is_empty() && !value.chars().any(char::is_control)
}

fn relative(path: &str) -> bool {
    text(path)
        && !path.contains(['\\', ':'])
        && path
            .split('/')
            .all(|part| text(part) && part != "." && part != "..")
}

fn date(value: &str) -> Option<NaiveDate> {
    let date = NaiveDate::parse_from_str(value, "%Y-%m-%d").ok()?;
    (value.len() == 10 && value >= "0100-01-01" && date.to_string() == value).then_some(date)
}

fn time(value: &str) -> Option<NaiveTime> {
    let time = NaiveTime::parse_from_str(value, "%H:%M").ok()?;
    (time.format("%H:%M").to_string() == value).then_some(time)
}

impl Sleep {
    fn duration(&self, wake_date: &str) -> Option<i64> {
        let wake = date(wake_date)?.and_time(time(self.wake_time.as_deref()?)?);
        let bed = date(self.bed_date.as_deref()?)?.and_time(time(self.bed_time.as_deref()?)?);
        let minutes = wake.signed_duration_since(bed).num_minutes();
        (1..=1_440).contains(&minutes).then_some(minutes)
    }

    fn conflicts_with(&self, target: &Self) -> bool {
        [
            (&self.bed_date, &target.bed_date),
            (&self.bed_time, &target.bed_time),
            (&self.wake_time, &target.wake_time),
        ]
        .into_iter()
        .any(|(before, after)| before.is_some() && before != after)
    }
}

impl Snapshot {
    fn canonicalize(&mut self) {
        self.dependencies
            .sort_by(|a, b| a.relative_path.cmp(&b.relative_path));
    }

    fn is_valid(&self) -> bool {
        text(&self.scope.owner_id)
            && text(&self.scope.vault_id)
            && self.scope.timezone.parse::<chrono_tz::Tz>().is_ok()
            && date(&self.wake_date).is_some()
            && relative(&self.journal.relative_path)
            && text(&self.journal.document_id)
            && self.dependencies_version > 0
            && self.dependencies.iter().all(|d| {
                relative(&d.relative_path)
                    && d.relative_path != self.journal.relative_path
                    && text(&d.document_id)
            })
            && self
                .dependencies
                .windows(2)
                .all(|items| items[0].relative_path < items[1].relative_path)
    }
}

fn hash_id(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn encode<T: Serialize>(value: &T) -> Result<Vec<u8>, Refusal> {
    serde_json::to_vec(value).map_err(|_| Refusal::InvalidProposal)
}

impl Proposal {
    /// The future trusted caller must generate the nonce using an OS CSPRNG.
    fn prepare(
        mut before: Snapshot,
        target: Sleep,
        issued_at_ms: u64,
        nonce: Hash,
    ) -> Result<Self, Refusal> {
        before.canonicalize();
        let expires_at_ms = issued_at_ms
            .checked_add(TTL_MS)
            .ok_or(Refusal::InvalidProposal)?;
        let proposal = Self {
            schema: SCHEMA.into(),
            before,
            target,
            issued_at_ms,
            expires_at_ms,
            nonce,
        };
        proposal.validate()?;
        Ok(proposal)
    }

    fn validate(&self) -> Result<(), Refusal> {
        if self.schema != SCHEMA
            || !self.before.is_valid()
            || self.issued_at_ms.checked_add(TTL_MS) != Some(self.expires_at_ms)
            || self.nonce == [0; 32]
        {
            return Err(Refusal::InvalidProposal);
        }
        if self.target.duration(&self.before.wake_date).is_none() {
            return Err(Refusal::InvalidTarget);
        }
        if !self.before.sleep.conflicts_with(&self.target) {
            return Err(Refusal::NoReplacement);
        }
        Ok(())
    }

    fn envelope(&self) -> Result<(String, Vec<u8>), Refusal> {
        let bytes = encode(self)?;
        Ok((hash_id(&bytes), bytes))
    }

    fn decode(proposal_id: &str, bytes: &[u8]) -> Result<Self, Refusal> {
        // The actual content, not a trusted-looking filename, must match the ID.
        if hash_id(bytes) != proposal_id {
            return Err(Refusal::InvalidProposal);
        }
        let proposal: Self = serde_json::from_slice(bytes).map_err(|_| Refusal::InvalidProposal)?;
        proposal.validate().map_err(|_| Refusal::InvalidProposal)?;
        if encode(&proposal)? != bytes {
            return Err(Refusal::InvalidProposal);
        }
        Ok(proposal)
    }

    fn evaluate(
        proposal_id: &str,
        bytes: &[u8],
        mut current: Snapshot,
        now_ms: Option<u64>,
        ledger: Ledger<'_>,
    ) -> Result<Decision, Refusal> {
        let proposal = Self::decode(proposal_id, bytes)?;
        current.canonicalize();
        if !current.is_valid()
            || current.scope != proposal.before.scope
            || current.wake_date != proposal.before.wake_date
        {
            return Err(Refusal::StaleProposal);
        }
        match ledger {
            Ledger::Unavailable => Err(Refusal::InvalidProposal),
            Ledger::Expired => Err(Refusal::StaleProposal),
            Ledger::Uncertain => Err(Refusal::RecoveryRequired),
            Ledger::Committed(receipt) => {
                if !receipt.matches(proposal_id, &proposal) {
                    return Err(Refusal::RecoveryRequired);
                }
                if receipt.after == current {
                    Ok(Decision::AlreadyApplied)
                } else {
                    Err(Refusal::StaleProposal)
                }
            }
            Ledger::Prepared => {
                let within_ttl = now_ms.is_some_and(|now| {
                    (proposal.issued_at_ms..proposal.expires_at_ms).contains(&now)
                });
                if !within_ttl || proposal.before != current {
                    return Err(Refusal::StaleProposal);
                }
                Ok(Decision::Eligible)
            }
        }
    }
}

impl Receipt {
    fn matches(&self, proposal_id: &str, proposal: &Proposal) -> bool {
        let old = &proposal.before;
        self.schema == SCHEMA
            && self.proposal_id == proposal_id
            && self.after.is_valid()
            && self.after.scope == old.scope
            && self.after.wake_date == old.wake_date
            && self.after.sleep == proposal.target
            && self.after.journal.relative_path == old.journal.relative_path
            && self.after.journal.document_id == old.journal.document_id
            && self.after.journal.generation > old.journal.generation
            && self.after.journal.bytes_sha256 != old.journal.bytes_sha256
            && self.after.dependencies_version == old.dependencies_version
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ISSUED: u64 = 5_000_000;

    fn sleep(wake_time: &str) -> Sleep {
        Sleep {
            bed_date: Some("2026-12-08".into()),
            bed_time: Some("23:30".into()),
            wake_time: Some(wake_time.into()),
        }
    }

    fn before() -> Snapshot {
        Snapshot {
            scope: Scope {
                owner_id: "local-owner".into(),
                vault_id: "test-vault-root-binding".into(),
                rules_sha256: [3; 32],
                timezone: "Asia/Aqtobe".into(),
            },
            wake_date: "2026-12-09".into(),
            journal: Revision {
                relative_path: "Journals/Daily/2026-12-09.md".into(),
                document_id: "day:2026-12-09".into(),
                bytes_sha256: [4; 32],
                generation: 15,
            },
            dependencies_version: 1,
            dependencies: vec![
                Dependency {
                    relative_path: "Journals/Week/2026-12-07.md".into(),
                    document_id: "week:2026-12-07".into(),
                    bytes_sha256: Some([5; 32]),
                    generation: 7,
                },
                Dependency {
                    relative_path: "Journals/Month/2026-12.md".into(),
                    document_id: "month:2026-12".into(),
                    bytes_sha256: None,
                    generation: 0,
                },
            ],
            sleep: sleep("07:15"),
        }
    }

    fn fixture() -> (Proposal, String, Vec<u8>, Snapshot) {
        let mut old = before();
        old.canonicalize();
        let proposal = Proposal::prepare(old.clone(), sleep("07:45"), ISSUED, [8; 32]).unwrap();
        let (id, bytes) = proposal.envelope().unwrap();
        (proposal, id, bytes, old)
    }

    #[test]
    fn canonical_envelope_and_content_address_are_stable() {
        let (proposal, id, bytes, mut old) = fixture();
        old.dependencies.reverse();
        assert_eq!(
            Proposal::prepare(old.clone(), sleep("07:45"), ISSUED, [8; 32])
                .unwrap()
                .envelope()
                .unwrap(),
            (id.clone(), bytes.clone())
        );
        assert_eq!(
            id,
            "9d1231e93a0b97c2b8800bf3f89940b5d4b45a385de463db1488b6eac44143dc"
        );
        assert_eq!(Proposal::decode(&id, &bytes), Ok(proposal));
        for (target, nonce) in [(sleep("07:30"), [8; 32]), (sleep("07:45"), [9; 32])] {
            assert_ne!(
                Proposal::prepare(old.clone(), target, ISSUED, nonce)
                    .unwrap()
                    .envelope()
                    .unwrap()
                    .0,
                id
            );
        }
    }

    #[test]
    fn a_new_process_can_validate_the_same_envelope_without_shared_memory() {
        use std::io::{Read, Write};
        use std::process::{Command, Stdio};

        const CHILD_ID: &str = "SLOY_TEST_SLEEP_REPLACE_CHILD_ID";
        if let Ok(id) = std::env::var(CHILD_ID) {
            let mut bytes = Vec::new();
            std::io::stdin().read_to_end(&mut bytes).unwrap();
            let proposal = Proposal::decode(&id, &bytes).unwrap();
            assert_eq!(proposal.before.sleep, sleep("07:15"));
            assert_eq!(proposal.target, sleep("07:45"));
            return;
        }

        let (_, id, bytes, _) = fixture();
        let mut child = Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "sleep_replace::tests::a_new_process_can_validate_the_same_envelope_without_shared_memory",
            ])
            .env(CHILD_ID, id)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        child.stdin.take().unwrap().write_all(&bytes).unwrap();
        let output = child.wait_with_output().unwrap();
        assert!(
            output.status.success() && String::from_utf8_lossy(&output.stdout).contains("1 passed"),
            "stdout: {}; stderr: {}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
    }

    #[test]
    fn requires_an_actual_replacement_and_a_real_interval() {
        let mut old = before();
        let target = sleep("07:15");
        for current in [
            target.clone(),
            Sleep::default(),
            Sleep {
                wake_time: target.wake_time.clone(),
                ..Sleep::default()
            },
        ] {
            old.sleep = current;
            assert_eq!(
                Proposal::prepare(old.clone(), target.clone(), ISSUED, [8; 32]),
                Err(Refusal::NoReplacement)
            );
        }
        let mut invalid = sleep("25:30");
        for bad in [
            invalid.clone(),
            Sleep {
                bed_date: None,
                ..target.clone()
            },
            Sleep {
                bed_date: Some("2026-02-30".into()),
                ..target.clone()
            },
        ] {
            assert_eq!(
                Proposal::prepare(before(), bad, ISSUED, [8; 32]),
                Err(Refusal::InvalidTarget)
            );
        }
        invalid.wake_time = Some("23:31".into());
        assert_eq!(invalid.duration("2026-12-09"), None);
        assert_eq!(sleep("23:30").duration("2026-12-09"), Some(1440));
        assert_eq!(sleep("07:45").duration("2026-12-09"), Some(495));
    }

    #[test]
    fn refuses_tampering_noncanonical_schema_and_invalid_bindings() {
        let (mut proposal, id, mut bytes, old) = fixture();
        bytes.push(b' ');
        assert_eq!(Proposal::decode(&id, &bytes), Err(Refusal::InvalidProposal));
        assert_eq!(
            Proposal::decode(&hash_id(&bytes), &bytes),
            Err(Refusal::InvalidProposal)
        );
        proposal.schema = "sleep-replace-v3".into();
        let (bad_id, bad_bytes) = proposal.envelope().unwrap();
        assert_eq!(
            Proposal::decode(&bad_id, &bad_bytes),
            Err(Refusal::InvalidProposal)
        );
        let mut bad = old.clone();
        bad.journal.relative_path = "../other.md".into();
        assert_eq!(
            Proposal::prepare(bad, sleep("07:45"), ISSUED, [8; 32]),
            Err(Refusal::InvalidProposal)
        );
        let mut bad = old.clone();
        bad.dependencies.push(bad.dependencies[0].clone());
        assert_eq!(
            Proposal::prepare(bad, sleep("07:45"), ISSUED, [8; 32]),
            Err(Refusal::InvalidProposal)
        );
        assert_eq!(
            Proposal::prepare(old.clone(), sleep("07:45"), u64::MAX, [8; 32]),
            Err(Refusal::InvalidProposal)
        );
        assert_eq!(
            Proposal::prepare(old, sleep("07:45"), ISSUED, [0; 32]),
            Err(Refusal::InvalidProposal)
        );
    }

    #[test]
    fn ttl_rejects_rollback_expiry_and_an_uncertain_clock() {
        let (_, id, bytes, old) = fixture();
        for now in [None, Some(ISSUED - 1), Some(ISSUED + TTL_MS)] {
            assert_eq!(
                Proposal::evaluate(&id, &bytes, old.clone(), now, Ledger::Prepared),
                Err(Refusal::StaleProposal)
            );
        }
        for instant in [ISSUED, ISSUED + TTL_MS - 1] {
            assert_eq!(
                Proposal::evaluate(&id, &bytes, old.clone(), Some(instant), Ledger::Prepared),
                Ok(Decision::Eligible)
            );
        }
    }

    #[test]
    fn rejects_each_external_change_including_independently_reached_target() {
        let (_, id, bytes, old) = fixture();
        let changes: [fn(&mut Snapshot); 14] = [
            |s| s.sleep.wake_time = Some("07:30".into()),
            |s| s.sleep = sleep("07:45"),
            |s| s.sleep.bed_date = None,
            |s| s.sleep.bed_time = Some("23:29".into()),
            |s| s.scope.owner_id = "another-owner".into(),
            |s| s.scope.vault_id = "another-vault".into(),
            |s| s.scope.timezone = "UTC".into(),
            |s| s.scope.rules_sha256 = [6; 32],
            |s| s.wake_date = "2026-12-10".into(),
            |s| s.journal.relative_path = "other.md".into(),
            |s| s.journal.document_id = "other-id".into(),
            |s| s.journal.bytes_sha256 = [12; 32],
            |s| s.journal.generation += 1,
            |s| s.dependencies[0].bytes_sha256 = Some([9; 32]),
        ];
        for change in changes {
            let mut current = old.clone();
            change(&mut current);
            assert_eq!(
                Proposal::evaluate(&id, &bytes, current, Some(ISSUED + 1), Ledger::Prepared),
                Err(Refusal::StaleProposal)
            );
        }
        let mut current = old.clone();
        current.dependencies_version += 1;
        assert_eq!(
            Proposal::evaluate(&id, &bytes, current, Some(ISSUED + 1), Ledger::Prepared),
            Err(Refusal::StaleProposal)
        );
    }

    #[test]
    fn replay_requires_matching_authenticated_receipt_and_current_effect() {
        let (proposal, id, bytes, old) = fixture();
        let mut after = old.clone();
        after.sleep = proposal.target;
        after.journal.bytes_sha256 = [42; 32];
        after.journal.generation += 1;
        let receipt = Receipt {
            schema: SCHEMA.into(),
            proposal_id: id.clone(),
            after: after.clone(),
        };
        assert_eq!(
            Proposal::evaluate(
                &id,
                &bytes,
                after.clone(),
                Some(ISSUED + TTL_MS),
                Ledger::Committed(&receipt)
            ),
            Ok(Decision::AlreadyApplied)
        );
        assert_eq!(
            Proposal::evaluate(&id, &bytes, old.clone(), Some(ISSUED), Ledger::Uncertain),
            Err(Refusal::RecoveryRequired)
        );
        assert_eq!(
            Proposal::evaluate(&id, &bytes, old.clone(), Some(ISSUED), Ledger::Unavailable),
            Err(Refusal::InvalidProposal)
        );
        assert_eq!(
            Proposal::evaluate(&id, &bytes, old, Some(ISSUED), Ledger::Expired),
            Err(Refusal::StaleProposal)
        );
        let mut bad = receipt.clone();
        bad.proposal_id = "other-id".into();
        assert_eq!(
            Proposal::evaluate(
                &id,
                &bytes,
                after.clone(),
                Some(ISSUED),
                Ledger::Committed(&bad)
            ),
            Err(Refusal::RecoveryRequired)
        );
        let mut later = after;
        later.journal.generation += 1;
        assert_eq!(
            Proposal::evaluate(
                &id,
                &bytes,
                later,
                Some(ISSUED),
                Ledger::Committed(&receipt)
            ),
            Err(Refusal::StaleProposal)
        );
    }
}
