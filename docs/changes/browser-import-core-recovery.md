# Linux fixture for Core import recovery

This Linux-only Core test carries the process boundaries from #113 into Rust.
It uses a private temporary directory with separate target and state siblings
on the same filesystem. The target starts empty. Test input consists of named
Markdown byte strings. No product build or adapter can call the fixture.

A permanent lock file is held with the standard library OS lock. Processes
never delete it or infer ownership from a PID. The intent binds the identity
of both directories and the ordered file digests. The fixture synchronizes
each intent, staged file and receipt and its containing directory. Linux
hard-link creation publishes each complete staged file and refuses to
replace an existing name. The private staged link supplies inode evidence
during recovery. The receipt is recorded after rechecking the destination.
The temporary fixture retains its intent and private links until the harness
cleans up.

The subprocess tests kill the writer after intent, the first publication and
the receipt. Each restart uses the same target and state. A child competes
for the live lock first. The test independently checks the names and bytes
and verifies that already published files retain their inode and mtime.
Separate cases exercise an identical-byte foreign file and a competing
destination creation after preflight.

Run `cargo test --locked --manifest-path src-tauri/core/Cargo.toml --lib browser_recovery`.

Before considering a product executor, qualify an authorized coordinator
for real targets with anchored directory handles, validation of the complete
write set, and a receipt design that can retire private staged links without
weakening file provenance. This fixture assumes private stable parents and
exercises flat file names and process death on Linux. It leaves Windows,
Android SAF, nested paths, power-loss durability, and publication to a
working vault open.
