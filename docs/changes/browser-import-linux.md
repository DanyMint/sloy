# Import a browser export into a new Linux vault

This source-checkout command is the first working vertical slice of OpenSpec
r3 B02. It requires Node with the locked repository dependencies and Linux
with the local Btrfs publication path. The Rust Core coordinator uses the
existing JavaScript planner and independent destination verifier from #110.
Tauri and MCP do not expose this command.

## Prepare and approve

Save the files from the standalone browser export page into a dedicated
directory with their original names. Keep the export and the original
browser profile. Pin the checksum JSON hash obtained when reviewing the
export rather than computing a new approval for an unexpectedly changed
source. Keep the output root outside any existing vault, mount shared with
other users, and Syncthing or other external synchronization. Check that
exclusion before confirming. The launcher never configures synchronization
and does not inspect another application's synchronization roots.

From the repository root with dependencies installed, run:

```sh
cargo build --locked --manifest-path src-tauri/core/Cargo.toml --bin browser-import-linux
importer=src-tauri/core/target/debug/browser-import-linux
"$importer" plan /absolute/path/to/export REVIEWED_EXPORT_MANIFEST_SHA256
"$importer" apply /absolute/path/to/export REVIEWED_EXPORT_MANIFEST_SHA256 REVIEWED_PLAN_ID --confirm-local-unsynced
```

Review the paths in the plan before supplying its ID. The plan reads but
does not create the target. The manifest checksum binds the exact exported
planner bytes, saved settings and any dated order keys. Settings remain
available in the original export. They are never installed in an existing
profile by this command. The existing codec reads historical months as
history and retains a global custom board even with zero tasks.

Success prints the only vault to open, under the dedicated owner-private
`~/.sloy-browser-imports` directory. Open that path manually in Sloy after
the command succeeds. The command cannot accept an arbitrary target or
external staging directory, activate the result, change a vault connection,
or merge into another vault. To back out, keep using the existing browser
profile or vault. Keep the original export for rollback. There is no
automated deletion of a published vault.

## Publication and recovery

The importer holds a kernel lock on the open managed directory. Its worker
inherits the locked descriptor so recovery cannot clear its staging while
the worker survives a killed launcher. The worker validates the supplied
source and plan before cleaning only an owned job, creates files exclusively,
syncs contents and directories, independently walks the staging tree and
verifies it using the original JSON. A synced private receipt records the
approved manifest and staged directory identity. Rust publishes the whole
directory with one same-filesystem renameat2 NOREPLACE and syncs its parents.
An existing name is never overwritten.

On retry with a published directory the command checks the receipt, the
directory identity, the entire expected inventory, exact bytes and decoded
projection. A successful repeat writes zero files. If the name exists and
evidence is missing or differs, the command returns an error and leaves all
versions in place. A retry before publication rebuilds the owned stage once
the lock is available. Keep the import root controlled by the current user
with stable parents and exclude it from synchronization; another process
acting as the same Unix user can bypass application ownership boundaries.

The tests simulate process interruption. They do not model power loss,
storage failure, arbitrary migrations between file systems, or another
same-user program renaming the private hierarchy. The protocol accepts
local Btrfs only at this stage and refuses any unsupported rename. Windows
and Android SAF import remain outside this qualification.

## Checks and OpenSpec status

Build the opt-in fixture binary on Btrfs for the subprocess tests. Its
fixture-specific home override is disabled in the default build.

```sh
cargo build --locked --manifest-path src-tauri/core/Cargo.toml --features browser-import-fixture-home --bin browser-import-linux
SLOY_BROWSER_IMPORT_BIN="$PWD/src-tauri/core/target/debug/browser-import-linux" \
SLOY_BROWSER_TEST_PARENT="$PWD" node --test native/tests/browser-import-linux.test.mjs
```

The Acer benchmark measured 10,002 files with fsync in a median 20.01 s
(range 18.97–21.13 s). The working Linux entry point also completed a
single 10,002-file synthetic publication in 20.02 s and a fresh read-only
verification in 4.57 s. These timings do not qualify user data.

| Item | Status |
|---|---|
| B02a | Preserve the checked historical month and custom board data shapes from #110. Unsupported fields still block publication. |
| B02b and B02c, Linux command | Synthetic preparation, independent disk verification, atomic publication, restart before publication, replay after a lost reply, conflict and original export preservation verified. |
| B02b and B02c, application entry | Open. Requires a Tauri chooser, approval screen and open action backed by a packaged verifier. The current Node worker resolves checkout sources and is not packaged in Tauri. |
| B02 and Z03 | Open. No real source migration or product rollback qualification. Browser stays available. |
| #111 | Separate YAML protection draft, not in main at this checkpoint. |
| #112 | Separate sleep freshness draft stacked on #111. |
| #113–115 | Separate test stacks supplying recovery and directory-handle evidence. This new-vault route publishes the whole directory and does not depend on removing individual staged hard links. |
| #103 and #107 | Safe production sleep replacement stays closed pending common writer coordination and persistent authorization and receipts. |
