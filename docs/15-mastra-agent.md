# 15 — Mastra agent integration

Mastra is the selected framework for the embedded Agent layer. The Agent package owns the dependency; Core is independent. Commander and external MCP continue to use Core services. No separate vector index, agent database, or hosted Mastra service is required for this milestone.

## Agent filesystem modes

The CLI exposes a one-shot agent run using an explicit provider/model identifier. The trusted operator supplies session-scoped UUID read/write grants and optionally one private creation folder, just as with MCP. Both adapters use AgentContentAccess, which enforces the grants and delegates validated domain operations to Core.

By default, Mastra Workspace and LocalFilesystem provide native read/list/search tools against a temporary read-only copy of granted Markdown documents. The authoritative workspace is never mounted. No shell or sandbox command tools are configured. The copy contains only granted documents and their ancestors, not media payloads, .git, .env, policies or configuration. Document content and metadata may themselves contain sensitive information: only grant documents that may be sent to the selected external provider.

The snapshot is intentionally point-in-time. Use list_content/read_content for live IDs, body and revisions; use update_content/create_content for validated writes. New private documents are immediately writable in the session. Existing references may be preserved; new local references are not yet granted. Changes to authoritative files are immediate, not a transaction across the entire agent run. No publication or visibility-change tools are enabled. Cleanup occurs on normal completion or handled errors; process termination can leave temporary files requiring local cleanup.

## CLI

```bash
npm ci
npm run build
# Set the chosen provider's API key in the process environment.
npm run cli -- --workspace ./my-blog agent run \
  --model openai/gpt-4.1-mini \
  --create-folder Knowledge \
  "Create a short private article about local-first publishing"
```

The model identifier is an example, subject to account availability. Use repeatable --read or --write UUID options for existing content. No default grants. The user supplies credentials via environment configuration outside all synchronized resource libraries. The command may incur provider costs and send authorized content to the provider. It returns JSON with final text. There is no persistent conversation or interactive controller yet.

## Filesystem selection

| CLI flags | Native filesystem | Native mutations |
|---|---|---|
| No filesystem flags, or `--no-live-filesystem` | Filtered point-in-time snapshot (default) | None |
| `--live-filesystem` | Live, grant-filtered virtual view | None |
| `--live-filesystem --native-edit` | Live, grant-filtered virtual view | Existing write-granted document body edits only |

`--native-edit` without live mode is rejected, including when combined with `--no-live-filesystem`. Neither flag grants document access. In all modes, domain create/update tools remain available subject to explicit grants. Live mode observes changes between calls but scans the workspace per native tool invocation; it remains opt-in until representative performance is evaluated. See [16 — Live filesystem](16-live-filesystem.md) and [17 — Native editing](17-native-edit.md).

## Next

Establish a representative latency budget before changing the default. Reuse native workspace tools instead of custom low-level APIs. Keep only required domain rules (identity, metadata, asset import, protected properties, preview and publishing) in Core. Generic move/rename/delete/copy/trash/restore are not the next implementation milestone. See the pinned capability review and ownership rules in [20 — Framework-first filesystem design](20-framework-first-filesystem.md). The next milestone builds on saved Agent definitions to support bounded interactive sessions with streaming and explicit grants, followed by an end-to-end authoring workflow. Do not widen filesystem permissions to support sessions.

Tests exercise the actual Mastra filesystem, shared grants, native read and scoped edit tools, and domain access without live model credentials. Live model execution, provider switching, controller sessions and OS sandbox isolation are not yet validated.

References: [Mastra agents](https://mastra.ai/docs/agents/overview), [Workspace filesystem](https://mastra.ai/docs/sandbox/filesystem), [LocalFilesystem](https://mastra.ai/reference/workspace/local-filesystem).

## Scoped document discovery

A snapshot resolves all granted UUIDs in one traversal of navigable Markdown files, reading and parsing each YAML envelope at most once. It validates the full document schema only for granted identities, and reuses those parsed documents to populate the snapshot. Zero grants require no scan. There is no persistent index. Live reads and writes independently resolve the relevant UUID to avoid stale authorization after external edits.

Undecodable UTF-8, malformed YAML or a missing/invalid literal UUID does not identify an accessible document; unrelated malformed documents are excluded, while any requested identity that is missing or invalid fails closed. Read the literal top-level UUID directly from the YAML syntax tree without converting metadata or resolving aliases. Complete duplicate checks for all granted identities before converting any granted metadata. A duplicate with an alias in an unrelated field cannot bypass the check. Full validation retains the prohibition on aliases (maxAliasCount: 0). Duplicates of requested UUIDs reject the entire scoped operation, never select an arbitrary file. Unrelated duplicate identities do not block scoped access; trusted tree/validate commands remain strict about all navigable documents. A syntactically invalid YAML envelope or undecodable file cannot reliably establish an identity. UTF-8 decoding errors are distinguished from I/O and path errors; trusted validation still rejects invalid UTF-8. Structural errors, symlinks and I/O failures remain fatal; the trusted operator must repair the workspace. Tool errors must not expose unrelated filenames or contents. This is a bounded application-level check, not race-free isolation from hostile external filesystem writers.

## Saved Agent definitions

See [21 — Persistent Agent definitions](21-agent-definitions.md) for the local YAML schema and explicit per-run authorization. A definition can select an existing filesystem profile and request a grant ceiling; it cannot grant access on its own. The next milestone is bounded interactive sessions, not additional filesystem operations.

## AgentController review

The pin is now `@mastra/core@1.89.0`. The one-shot runtime is unchanged. [22 — AgentController integration design](22-agent-controller-design.md) records the next milestone, exact native API, session authorization boundary and acceptance tests. Do not implement a separate session or memory engine.
