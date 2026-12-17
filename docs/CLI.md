# Sloy CLI (headless preview)

The CLI runs with **Node.js 24** and does not require Tauri, WebView, a desktop session, or a running Sloy window. This first implementation shares the Sloy JavaScript planning rules and native Obsidian Markdown/YAML codec. It does not write to the desktop SQLite index. Run the first tests on a **copy of a vault**.

## Build and install

From this Sloy checkout:

```sh
npm ci
npm run cli:build
node release/sloy-cli.mjs --version
install -Dm755 release/sloy-cli.mjs "$HOME/.local/bin/sloy-cli"
```

This fixed Node CLI reports `sloy-cli 0.1.1 (schema 1)`. The bundled `release/sloy-cli.mjs` can be copied to a machine with Node 24; it does not need npm dependencies at runtime. On Windows, run it as `node C:\path\to\sloy-cli.mjs`. Without bundling, `node cli/sloy-cli.js` also works in the checkout after `npm ci`.

Pass `--vault /path/to/vault` and `--json` in agent integrations. Default directories match Sloy, including `Areas`, `Projects`, `Tasks`, `Ideas` and `Journals`; time zone is `Asia/Aqtobe`. If the desktop uses custom folders, provide `--settings /trusted/local/config.json` with just your overrides (e.g. `{"journals":"Journal","timezone":"Asia/Aqtobe"}`). Do not pass the private desktop settings file or its credentials. Keep the vault and settings paths in trusted integration config, not chat input. Only managed Markdown directories are scanned, not arbitrary vault notes, Obsidian plugins, attachments, or the Knowledge library.

## Agent contract

With `--json`, stdout is one JSON object: `{"ok":true,"data":...}` or `{"ok":false,"error":{"code":"...","message":"..."}}`. Errors exit nonzero; usage errors exit 2. Commands:

| Command | Effect |
|---|---|
| `search QUERY`, `get task\|project\|idea\|area ID`, `idea list` | Read entities. Search includes title and journal key/goal, not arbitrary Markdown content. |
| `today [DATE]` | Read the working day with plan, schedule, extras, and moved-task context. |
| `plan candidates\|show\|review PERIOD DATE` | Read candidate entities, initial plan, or what happened, respectively. |
| `plan propose PERIOD DATE --input FILE` | Simulate freeze against the plan rules; return named period, exact snapshot, proposal ID, and any capacity warning. No vault change. |
| `plan freeze --proposal-id ID` | Explicitly save that snapshot. Identical successful retry returns `alreadyApplied`. |
| `idea capture TITLE [--description TEXT] [--project-id ID] [--request-id ID]` | Capture a thought. Reuse the message's stable request ID to avoid duplicate ideas. |
| `task create TITLE [--project-id ID\|--area-id ID\|--parent-task-id ID] [--description TEXT] [--request-id ID]` | Create a task. Optional `--estimate HOURS` and `--suggest-on DATE`; the latter is a suggestion date, not `--due DATE`. `--recurrence none\|weekly\|weekdays` follows MCP validation; recurrence needs its initial due date. |
| `area create TITLE`, `project create TITLE [--area-id ID\|--parent-project-id ID]` | Explicit creation; expose these tools separately if your policy allows structural changes. |
| `task complete ID [--date DATE]`, `task add-overplan ID [--date DATE]` | Update completion or add an item outside an already frozen day. Neither rewrites the original snapshot. |
| `task reschedule ID --from DATE --to DATE` | Apply Sloy's existing next-day move. Later destinations are not implemented. |
| `sleep show --date DATE` | Read saved sleep for the local wake date. Missing fields and unavailable duration are JSON `null`; no vault or recovery files are created. |
| `sleep set --date DATE --bed YYYY-MM-DDTHH:MM --wake HH:MM` | Record both local times using the same daily journal and duration rules as the GUI. |
| `recovery status\|resume` | Operator-only inspection or reapplication of an interrupted write. |

`PERIOD` is `day`, `week`, `quarter`, or `year`; dates are valid `YYYY-MM-DD` calendar dates. Any date in the period selects it, with Monday as the weekly key. A proposal input is the **complete ordered selection**, not a patch; for example `{"ids":["task-123"],"goal":"Проверить сборку","capacity":3}`. Use task IDs for day/week and project IDs for quarter/year. Omitting goal/capacity leaves the current draft values unchanged. A frozen plan cannot be overwritten or unfrozen from the CLI. All dates processed by default use the configured vault time zone.

For example, `sleep set --date 2026-12-09 --bed 2026-12-08T23:30 --wake 07:15` records **465 minutes** under December 9. Use 24-hour clock with no offset. Bedtime may be on the same or previous calendar day; the interval must be greater than zero and no more than 24 hours. Both commands return `date`, `bedDate`, `bedTime`, `wakeTime`, and `durationMinutes`. Setting identical values is a no-op (`alreadyApplied: true`); filling an incomplete record succeeds if the saved fields agree. If a saved field differs, the command returns `SLEEP_EXISTS` with `error.existing` and does not edit the journal. The CLI preserves the saved plan, wellbeing, and diary text; managed journal statistics are updated.

**Schema 1 safety exception (CLI 0.1.1):** The legacy boolean `--replace` is disabled, even if the requested values already match. With `--json` it returns `{"ok":false,"error":{"code":"USAGE","message":"Unsafe --replace disabled. Prepare and approve a new replacement with a supported client."}}` on stdout, exits 2 and leaves stderr empty. This Node client has no approved sleep-replacement operation. CLI 0.1.0 and earlier bundles do not have this guard; an earlier confirmation does not tell them which sleep record the owner saw.

**Agent rollout:** Remove sleep replacement from the integration's allowed actions before switching the binary. This applies even when an old Node bundle is still installed. Pin the rebuilt CLI 0.1.1 bundle and verify the real integration stops on the legacy argv. If write permissions cannot be separated from replacement, keep that integration entry point read-only. Never respond to rejection by dropping the flag and retrying `sleep set` or invoking a previous writer. Keep the replacement ban on rollback. Deploying this CLI does not itself verify or change an external Agent's rules; do not enable replacement until a supported client and owner confirmation bound to a specific proposal have been verified there.

Expected workflow: read candidates and existing plan → propose → display the returned snapshot to the owner → call freeze with the approved ID. If the proposal becomes stale, show a new approval rather than retrying the old proposal. Proposal IDs are not an authorization mechanism. Gate write tools on a trusted owner event; pass arguments directly without shell interpolation and restrict model access to approved tools and a configured vault. Never let the agent choose arbitrary `--vault`, `--settings`, `--input`, or recovery commands. The CLI alone is **not** a sandbox.

## Conflicts, crash recovery, and limits

- A proposal is tied to its canonical vault, settings, and a hash of all managed notes. It deliberately becomes stale even on an unrelated managed-note edit. Re-proposing does not write to the vault.
- The writer checks expected hashes before writing and again before each replacement. It serializes writers sharing the same CLI state directory, uses per-file atomic replacement, and saves a recovery log before starting. **This is not a full multi-file transaction and does not lock out desktop Sloy, Obsidian, or Syncthing.** For the pilot, select one writer and avoid concurrent external edits. Symbolic links in managed directories and unresolved Syncthing conflict files are rejected.
- Local state, including proposals, completion receipts, and recovery data, stays outside the vault, under `$XDG_STATE_HOME/sloy-cli` or `~/.local/state/sloy-cli` by default. It may contain private plan text; do not put it in a synced folder or a Git repository. Use one CLI state path per owner; `SLOY_STATE_DIR` is intended for testing or explicit placement. Managed Markdown files and serialized recovery transactions are capped at 32 MiB each.
- On `RECOVERY_REQUIRED`, stop other writers, back up the affected vault files, run `recovery status`, then `recovery resume` if safe. Already applied files are left alone. If an external editor changed any file since the transaction began, recovery refuses to overwrite it. Resolve conflicting contents manually with backups.
- If the process was forcibly killed, its write lock can remain. Stop the bot and all CLI writers first. Use `recovery status` to locate the lock and PID, confirm the recorded process is not active (if in doubt, do not remove the lock until writers are conclusively stopped), remove **only the stale lock** at the reported path, and run `recovery resume` if a transaction was pending. Never remove a lock belonging to a live writer. This preview does not auto-remove stale locks.
- Read commands do not materialize missing recurring instances. They report occurrences already present in the vault; completing an existing recurring task uses the native domain's next-occurrence rule. A corrupt YAML note under a managed directory can prevent the scan. Windows command syntax is documented but the preview was tested on Linux.

## Tests

Run `node --test tests/cli.test.mjs` against source and `SLOY_CLI_TEST_BIN="$PWD/release/sloy-cli.mjs" node --test tests/cli.test.mjs` against the packaged entry point. Fixtures use temporary synthetic vaults. Optionally set `SLOY_CLI_LEGACY_TEST_BIN` to a bundle built from `44b0836135abccf1757b136ba79dadb526d51df8` to repeat the historical replacement success on a synthetic vault only.

## Native sleep preview

Build the independent preview with `cargo build --locked --release --manifest-path cli-rs/Cargo.toml`. It runs as `cli-rs/target/release/sloy-cli-preview` on Linux and `cli-rs/target/release/sloy-cli-preview.exe` on Windows. Use a synthetic vault for the preview.

```sh
sloy-cli-preview --vault "$TEST_VAULT" --json sleep show --date 2026-12-09
```

The preview implements the read-only `sleep show` command. It shares the Rust projection used by the native Journal when built with `--features core-sleep-read`. The documented Node CLI remains the command for existing integrations.
