# 16 — Live Mastra filesystem adapter prototype

MediaBudgieFilesystem implements Mastra's WorkspaceFilesystem contract as a read-only virtual view. It has no physical basePath or absolute-path resolver. The adapter exposes validated Markdown and ancestor directories of granted UUIDs only. It does not mount the workspace, assets, policies, secrets or Git history. All required mutation methods reject regardless of grants. Domain tools remain the sole mutation path.

## Opt-in

```bash
npm run cli -- --workspace ./my-blog agent run --live-filesystem \
  --model openai/gpt-4.1-mini --create-folder Knowledge "Write a private article"
```

The default remains the existing filtered snapshot pending review of native tool behavior and performance. Both modes use identical AgentContentAccess grants. Live reads observe updates and newly created documents on the next call. The adapter returns reconstructed Markdown, not exact source bytes. File size reflects the virtual content. Timestamps are synthetic; they cannot support optimistic writes. No host paths or unrelated validation errors should reach the model.

## Path and authorization policy

Paths are POSIX virtual paths with an optional leading slash; root is dot or slash. Dot segments are normalized, parent traversal and hidden segments rejected, backslashes and drive paths rejected. Percent escapes are literal canonical filename characters, not URI-decoded. Every visible directory is derived from granted documents, so even an existing empty or private folder is not visible. The previous scoped identity checks apply to every operation. Filesystem errors from a failed scan are sanitized and fail closed.

## Performance and next gate

Each provider call scans once and builds a transient authorized view; bulk walk uses one scan. Mastra's native grep falls back to readdir/readFile and can therefore repeat scans across a single tool call. This is why the adapter is opt-in rather than the default. Do not add a persistent index or turn on native writes to avoid this cost. Next, establish a consistent per-tool scoped view or bulk search without weakening fresh identity checks, measure scan counts, and verify all actual tool paths. Native editing requires explicit revision semantics, metadata protection and tests before enablement.

Reference: https://mastra.ai/reference/workspace/filesystem
