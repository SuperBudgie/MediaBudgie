# 15 — Mastra agent integration

Mastra is the selected framework for the embedded Agent layer. The Agent package owns the dependency; Core is independent. Commander and external MCP continue to use Core services. No separate vector index, agent database, or hosted Mastra service is required for this milestone.

## Initial implementation

The CLI exposes a one-shot agent run using an explicit provider/model identifier. The trusted operator supplies session-scoped UUID read/write grants and optionally one private creation folder, just as with MCP. Both adapters use AgentContentAccess, which enforces the grants and delegates validated domain operations to Core.

Mastra Workspace and LocalFilesystem provide native read/list/search tools against a temporary read-only copy of granted Markdown documents. The authoritative workspace is never mounted. No shell or sandbox command tools are configured. The copy contains only granted documents and their ancestors, not media payloads, .git, .env, policies or configuration. Document content and metadata may themselves contain sensitive information: only grant documents that may be sent to the selected external provider.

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

## Next

Replace the temporary snapshot with a fully reviewed permission-aware WorkspaceFilesystem adapter if it can enforce every operation including grep, listing, patches, path containment and revision validation. Prefer native tools over custom low-level APIs. Keep semantic move/rename/delete/import, resource references, protected properties, preview and publishing in Core. Add streaming, session persistence, agent configuration, asset grants and controlled write-through only after their security and lifecycle contracts are tested.

Tests in this milestone exercise the actual Mastra filesystem, shared grants, native provider write denial and domain access without live model credentials. A real model task, provider switching, controller sessions, custom filesystem implementation and OS sandbox are not yet validated.

References: [Mastra agents](https://mastra.ai/docs/agents/overview), [Workspace filesystem](https://mastra.ai/docs/sandbox/filesystem), [LocalFilesystem](https://mastra.ai/reference/workspace/local-filesystem).
