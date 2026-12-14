use super::{error, file_system, JournalScan, Native, Settings};
use serde::{Deserialize, Serialize};
use sloy_core::{
    day::{self, BoundSleep},
    storage::{Document, VaultFs},
};
use std::{
    collections::{BTreeMap, BTreeSet},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::Manager;

#[derive(Default)]
pub(crate) struct Registry {
    active: Snapshot,
    candidate: Option<Snapshot>,
    next_token: u64,
}

#[derive(Default)]
struct Snapshot {
    key: String,
    by_path: BTreeMap<String, Binding>,
    unique_days: BTreeMap<String, Option<String>>,
    dirty: BTreeSet<String>,
}

struct Binding {
    token: String,
    date: String,
    hash: String,
    identity: Option<String>,
}

fn key(settings: &Settings) -> String {
    serde_json::to_string(&(
        &settings.vault_path,
        &settings.android_tree_uri,
        &settings.folders,
    ))
    .expect("vault path, SAF URI and folder settings are serializable")
}

impl Registry {
    pub(crate) fn activate(&mut self, settings: &Settings) {
        let key = key(settings);
        if let Some(candidate) = self
            .candidate
            .take()
            .filter(|candidate| candidate.key == key)
        {
            self.active = candidate;
        } else if self.active.key != key {
            self.active = Snapshot {
                key,
                ..Default::default()
            };
        }
    }

    pub(crate) fn discard_candidate(&mut self) {
        self.candidate = None;
    }

    pub(crate) fn dirty_paths(&self, settings: &Settings) -> Vec<String> {
        if self.active.key != key(settings) {
            return Vec::new();
        }
        self.active.dirty.iter().cloned().collect()
    }

    pub(crate) fn bind_scan(
        &mut self,
        settings: &Settings,
        filesystem: &dyn VaultFs,
        report: &mut JournalScan,
        preview: bool,
    ) {
        let key = key(settings);
        let snapshot = if preview {
            self.candidate.insert(Snapshot {
                key,
                ..Default::default()
            })
        } else {
            if self.active.key != key {
                self.active = Snapshot {
                    key,
                    ..Default::default()
                };
            }
            &mut self.active
        };
        snapshot.dirty.clear();
        let mut previous = if report.scan.full {
            std::mem::take(&mut snapshot.by_path)
        } else {
            BTreeMap::new()
        };
        for path in &report.scan.deleted_paths {
            snapshot.by_path.remove(path);
        }
        for document in &report.scan.documents {
            let path = &document.path;
            let old = snapshot
                .by_path
                .remove(path)
                .or_else(|| previous.remove(path));
            let Some(sleep) = report.sleep_by_path.get(path) else {
                continue;
            };
            let identity = filesystem.visible_identity(path);
            let date = sleep.value.date.clone();
            let token = old
                .filter(|old| old.date == date && old.identity == identity)
                .map(|old| old.token)
                .unwrap_or_else(|| {
                    self.next_token += 1;
                    self.next_token.to_string()
                });
            report.sleep_bindings.insert(path.clone(), token.clone());
            snapshot.by_path.insert(
                path.clone(),
                Binding {
                    token,
                    date,
                    hash: sleep.hash.clone(),
                    identity,
                },
            );
        }
        snapshot.unique_days.clear();
        for (path, binding) in &snapshot.by_path {
            snapshot
                .unique_days
                .entry(binding.date.clone())
                .and_modify(|entry| *entry = None)
                .or_insert_with(|| Some(path.clone()));
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Request {
    date: String,
    binding: String,
}

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub(crate) enum Outcome {
    Stale,
    Unavailable,
    VerifiedAtRead {
        document: Document,
        sleep: BoundSleep,
        #[serde(rename = "verifiedAt")]
        verified_at: u64,
    },
}

#[tauri::command]
pub(crate) async fn vault_visible_sleep(
    app: tauri::AppHandle,
    request: Request,
) -> Result<Outcome, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let native = app.state::<Native>();
        let _io = native.io.lock().map_err(error)?;
        let settings = native.settings.lock().map_err(error)?.clone();
        let mut registry = native.sleep_registry.lock().map_err(error)?;
        let active = &mut registry.active;
        if active.key != key(&settings) {
            return Ok(Outcome::Stale);
        }
        let Some(Some(path)) = active.unique_days.get(&request.date) else {
            return Ok(Outcome::Stale);
        };
        let Some(binding) = active
            .by_path
            .get(path)
            .filter(|binding| binding.token == request.binding)
        else {
            return Ok(Outcome::Stale);
        };
        let Ok(fs) = file_system(&app, &settings) else {
            return Ok(Outcome::Unavailable);
        };
        match day::read_visible_day(
            fs.as_ref(),
            &settings.folders,
            &request.date,
            path,
            binding.identity.as_deref(),
        ) {
            Ok((document, sleep)) => {
                if document.hash != binding.hash {
                    // Only the next ordinary scan's cached record for this document is
                    // invalidated. This path reads a single note and never initiates a scan.
                    active.dirty.insert(path.clone());
                }
                let verified_at = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map_err(error)?
                    .as_millis() as u64;
                Ok(Outcome::VerifiedAtRead {
                    document,
                    sleep,
                    verified_at,
                })
            }
            Err(_) => Ok(Outcome::Unavailable),
        }
    })
    .await
    .map_err(error)?
}
