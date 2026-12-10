# 19 — File safety and legacy recovery

The general-purpose multi-file Transaction Manager and transaction CLI have been retired. See D04, D08 and D18 in [Design decisions](12-decisions.md). Local files remain authoritative. Relative references are author-managed, and optional diagnostics or migration assistance never gate ordinary file operations.

## File safety

- Create files exclusively and replace individual Markdown files atomically using flushed temporary files.
- Check revisions, canonical paths, permissions, supported file types and portable filename collisions.
- Serialize cooperating writers with the workspace lock. Do not automatically steal a stale lock.
- When a concrete workflow requires relocation, use native same-filesystem rename/move with appropriate provider enforcement. Preserve source bytes and UUIDs. No automatic link rewriting. Standalone lifecycle APIs are deferred under D19.
- Imported assets are immutable; import a new resource rather than changing an existing one. Explicit removal may break links.
- Optional multi-document edits are independent optimistic saves with per-file results. No global rollback or journal is required.

Missing link targets do not prevent ordinary saves. Unsafe path/protocol references, unsafe existing filesystem entries, schema errors, unexpected I/O failures and unauthorized operations remain errors. Explicit validation checks target existence. This policy does not guarantee references remain valid between validation and rendering; rendering must resolve and authorize the actual target.

Atomic single-file replacement does not guarantee power-loss durability or race-free isolation from noncooperating external writers. The existing lock coordinates MediaBudgie writers only. Git can provide history and restoration for tracked files; it is not a substitute for backups of untracked media.

## Upgrade from the retired transaction engine

The last merged version containing the journal recovery command is commit `b31e7f959d4247ec3cada2f71e9a02ef66e35e2e`. A workspace containing `.mediabudgie-transaction.tmp` is blocked from writes by the new Core, even if the journal is invalid. No new journals are created. The guard does not read, change or delete the journal. The transaction CLI is no longer available in the new version.

If a legacy journal exists, stop all writers to the workspace. Use a separate checkout of the previous version (do not downgrade or modify the workspace itself):

```bash
git worktree add --detach ../mediabudgie-recovery b31e7f959d4247ec3cada2f71e9a02ef66e35e2e
cd ../mediabudgie-recovery
npm ci
npm run build
npm run cli -- --workspace /absolute/path/to/workspace transaction status
npm run cli -- --workspace /absolute/path/to/workspace transaction recover
```

If a crashed process left a lock, verify no writer is active before removing only the stale `.mediabudgie-write.lock` and retrying recovery. If recovery detects conflicting external revisions, preserve the journal and external edits and resolve the conflict with the previous version. Never remove the journal simply to bypass the guard. Journals from the unmerged experimental lifecycle branch require that branch's recovery implementation rather than the merged commit above.

The private journal and hidden staging files may contain private content and must remain excluded from Git, synchronization and public builds. The existing ignore pattern is retained. Read-only operations may still inspect a workspace with a pending journal; do not publish an interrupted workspace. Once recovery succeeds and no journal remains, ordinary writes can resume on the new version.
