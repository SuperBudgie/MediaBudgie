# 19 — Recoverable transactions

This milestone adds a trusted Core primitive for replacing multiple **existing** Markdown documents. It does not apply ReferenceManager relocation plans, create/remove files, move directories, mutate assets, or expose an arbitrary write API to Agents or MCP. The scope is intentionally narrow while the recovery contract is established.

## Contract

The caller supplies exact canonical document paths, expected SHA-256 byte revisions, and proposed full sources. Under the existing cooperative workspace write lock:

1. Read the strict document inventory; reject malformed documents, duplicate IDs, unknown paths, portable duplicate targets and stale revisions.
2. Validate the proposed Markdown, unchanged UUID, creation timestamp, visibility and publication timestamp, and supported local references. Reject invalid Unicode. Skip identical revisions.
3. Recheck every changed path's exact spelling and revision. Publish a versioned journal of before/after UTF-8 sources and hashes using a flushed temporary file and rename before changing authoritative files.
4. Replace each file using the existing revision-checked atomic writer, then verify every final revision.
5. Remove the journal. This is the commit point; if the process stops before this point, recovery rolls back rather than completing the batch.

On a handled commit failure, attempt immediate rollback. On process interruption, a persistent journal permits explicit rollback. Recovery validates the journal schema, hashes, canonical paths, protected metadata and uniqueness before checking all current file revisions. Only the exact before or after revision is accepted. Restore after states in reverse order; before states need no change. Recheck revisions before each replacement and verify all restored states before journal removal. A conflict or failed rollback retains the journal; no arbitrary external version is overwritten. This makes interrupted rollback repeatable.

## Runtime files and security

The private journal is `.mediabudgie-transaction.tmp` at the workspace root, with mode 0600 on supporting filesystems. It contains complete source text, including private documents. The existing workspace ignore rule `.mediabudgie-*.tmp` covers it and sibling staging files. Operators with customized ignore/sync rules must exclude all transaction runtime files; do not commit, sync or publish them. No provider synchronization or public builder is implemented yet. The journal is temporary recovery state, not a content index or version history. Successful commit or recovery removes it. A process may leave an unused hidden staging file; only remove it after verifying that no writer is active and recovery is complete.

All existing cooperating writers using withWriteLock reject a pending journal, even an invalid journal. Recovery uses the same lock and is the sole pending-journal bypass. Journal and content paths use existing safe-path checks against symlinks and hard-linked files. Journal data is not authenticated against malicious trusted-host edits. Do not expose recovery to restricted agents.

## Operator recovery

```bash
npm run cli -- --workspace ./my-blog transaction status
npm run cli -- --workspace ./my-blog transaction recover
```

Status reports whether a journal and a write lock exist; it is advisory, not proof of an active writer. Recovery returns null if no journal remains. If a process crashed while holding the lock, recovery refuses to steal it. Verify that all MediaBudgie processes and other writers for this workspace have stopped, then manually remove only the stale .mediabudgie-write.lock file, and run recovery. Do not delete the journal to clear the error. If recovery reports an unexpected revision, preserve the journal and external edits, inspect the conflict as the trusted operator, and resolve it before retrying.

## Limits and next milestone

This is process-crash recovery with cooperative writers, not an ACID database or OS sandbox. Readers can see intermediate revisions, external editors are not locked, a race between a revision check and rename remains possible, and directory metadata durability across sudden power loss has not been established. Recovery never automatically steals a lock. Original source bytes are restored; filesystem metadata such as mtime and mode is not restored by the current atomic writer. Full before/after sources consume memory and disk; large-binary support requires a separate strategy.

Next extend the journal model to file creation/removal and relocation, preflight exact destination parents/collisions, validate the complete dependency closure (including theme/configuration), and gate publish/sync against pending journals. Only then expose actual document and asset move commands. No changes to Mastra or existing Agent tool grants are required.
