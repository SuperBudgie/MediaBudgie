# 17 — Controlled native Mastra editing

The filtered read-only snapshot is the default for embedded Agent runs. The live filesystem is selected with `--live-filesystem`. Native editing is an opt-in experiment requiring both `--live-filesystem` and `--native-edit`; it cannot be combined with the snapshot.

## Contract

Reuse Mastra's native edit_file tool, including its exact string replacement and replace_all behavior. Do not expose write_file, apply_patch, delete, mkdir, move, append or shell. The provider advertises write capability only when native editing is enabled; the explicit tool allowlist and operation guard restrict the actual mutation path.

A successful native read of a write-granted document records the canonical virtual path, stable UUID and authoritative source revision in session memory. This record is not an authorization grant. Before each edit, resolve a fresh scoped view, verify the recorded identity and revision, and require the write grant. The native tool reads and edits the same operation-scoped view. Its internal writeFile call must target that exact path, supply string content, and occur at most once. No direct writes are allowed. The complete virtual YAML prefix must remain byte-for-byte unchanged. Extract only the replacement body and commit using AgentContentAccess and ContentService.update with the expected revision and path. Core retains its original on-disk metadata formatting, reference validation and cooperative write lock.

A write attempt consumes the read record before invoking Core. Read again for a subsequent edit. A failed exact text match or invalid frontmatter may be retried against the same revision. A stale or moved document must be reread. Concurrent edits against the same source cannot overwrite a newer revision; the Core lock may reject one writer. Native synthetic timestamps are not used for concurrency. No persistent read cache, new dependency, or general-purpose file mutation API is introduced.

## CLI

```bash
npm run cli -- --workspace ./my-blog agent run --live-filesystem --native-edit \
  --model openai/gpt-4.1-mini --write DOCUMENT_UUID "Improve the introduction"
```

The operator grants write access to the document UUID. Without `--native-edit`, only domain tools can modify content. The native-edit flag does not grant write access. External MCP is unchanged.

## Limits

No new local references or protected metadata changes, no file creation via native tools, no multi-file atomic patch, no OS sandbox, no persistent authorization policy, and no live model-provider validation in CI. The underlying Core write lock coordinates MediaBudgie operations, not hostile external filesystem writers. The exact virtual prefix is intentionally stricter than semantic YAML equivalence.
