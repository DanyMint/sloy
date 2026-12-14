# Linux directory handles for staged browser import

This follow-up to #114 exercises Linux syscalls in a private temporary tree.
It compiles as a test only and leaves the existing recovery fixture intact.

- Resolve each directory component with openat, O_DIRECTORY and O_NOFOLLOW.
  Reopen the nested parent from the bound root and compare device and inode
  with the planned handle before publishing. A substituted directory or
  symlink fails this check. Exclusive linkat refuses an existing leaf,
  including a symlink.
- A directory handle pins an inode. It does not establish that the inode is
  still below the root. The counterexample moves the validated parent out
  of the vault before linkat. The kernel writes into the moved directory.
  A later check detects the move after the publication already happened.
- With the staged inode still open, publish, sync the destination, record
  and sync the fixture receipt, then unlink and sync the private scratch
  name relative to its directory handle. A separate open verifies digest,
  inode and link count. An identical-byte replacement is distinguishable
  while the original inode remains pinned. After all handles close, a
  serialized device/inode pair cannot rule out inode reuse. Durable cleanup
  across a process restart therefore remains outside this test's guarantees.

These results define the next architecture decision. Before enabling an
executor, specify how the supported deployment keeps the authorized
directory hierarchy stable throughout publication and how recovery
authenticates the published object after removing scratch links. A private
staging namespace with controlled writers and an explicit handoff is one
candidate. A coordinated backend with durable object generations is
another. If the target cannot provide the selected guarantees, preserve
the staged material and decline publication. Keep existing Android behavior
and its SAF qualification outside this Linux test.
