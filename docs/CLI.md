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

The bundled `release/sloy-cli.mjs` can be copied to a machine with Node 24; it does not need npm dependencies at runtime. On Windows, run it as `node C:\path\to\sloy-cli.mjs`. Without bundling, `node cli/sloy-cli.js` also works in the checkout after `npm ci`.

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
| `recovery status\|resume` | Operator-only inspection or reapplication of an interrupted write. |

`PERIOD` is `day`, `week`, `quarter`, or `year`; dates are valid `YYYY-MM-DD` calendar dates. Any date in the period selects it, with Monday as the weekly key. A proposal input is the **complete ordered selection**, not a patch; for example `{"ids":["task-123"],"goal":"Проверить сборку","capacity":3}`. Use task IDs for day/week and project IDs for quarter/year. Omitting goal/capacity leaves the current draft values unchanged. A frozen plan cannot be overwritten or unfrozen from the CLI. All dates processed by default use the configured vault time zone.

Expected workflow: read candidates and existing plan → propose → display the returned snapshot to the owner → call freeze with the approved ID. If the proposal becomes stale, show a new approval rather than retrying the old proposal. Proposal IDs are not an authorization mechanism. Gate write tools on a trusted owner event; pass arguments directly without shell interpolation and restrict model access to approved tools and a configured vault. Never let the agent choose arbitrary `--vault`, `--settings`, `--input`, or recovery commands. The CLI alone is **not** a sandbox.

## Conflicts, crash recovery, and limits

- A proposal is tied to its canonical vault, settings, and a hash of all managed notes. It deliberately becomes stale even on an unrelated managed-note edit. Re-proposing does not write to the vault.
- The writer checks expected hashes before writing and again before each replacement. It serializes writers sharing the same CLI state directory, uses per-file atomic replacement, and saves a recovery log before starting. **This is not a full multi-file transaction and does not lock out desktop Sloy, Obsidian, or Syncthing.** For the pilot, select one writer and avoid concurrent external edits. Symbolic links in managed directories and unresolved Syncthing conflict files are rejected.
- Local state, including proposals, completion receipts, and recovery data, stays outside the vault, under `$XDG_STATE_HOME/sloy-cli` or `~/.local/state/sloy-cli` by default. It may contain private plan text; do not put it in a synced folder or a Git repository. Use one CLI state path per owner; `SLOY_STATE_DIR` is intended for testing or explicit placement. Managed Markdown files and serialized recovery transactions are capped at 32 MiB each.
- On `RECOVERY_REQUIRED`, stop other writers, back up the affected vault files, run `recovery status`, then `recovery resume` if safe. Already applied files are left alone. If an external editor changed any file since the transaction began, recovery refuses to overwrite it. Resolve conflicting contents manually with backups.
- If the process was forcibly killed, its write lock can remain. Stop the bot and all CLI writers first. Use `recovery status` to locate the lock and PID, confirm the recorded process is not active (if in doubt, do not remove the lock until writers are conclusively stopped), remove **only the stale lock** at the reported path, and run `recovery resume` if a transaction was pending. Never remove a lock belonging to a live writer. This preview does not auto-remove stale locks.
- Read commands do not materialize missing recurring instances. They report occurrences already present in the vault; completing an existing recurring task uses the native domain's next-occurrence rule. A corrupt YAML note under a managed directory can prevent the scan. Windows command syntax is documented but the preview was tested on Linux.

## Tests

Run `node --test tests/cli.test.mjs` against source and `SLOY_CLI_TEST_BIN="$PWD/release/sloy-cli.mjs" node --test tests/cli.test.mjs` against the packaged entry point. Fixtures use temporary synthetic vaults.
