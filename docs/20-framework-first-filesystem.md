# 20 — Framework-first filesystem design

## Decision and scope

D19 consolidates the embedded Agent architecture. This is an AI-native authoring and publishing product, not an alternative general-purpose file manager. Reuse Mastra's existing tools and provider contract before creating an operation. Retain MediaBudgie domain rules and access control. Keep Core and external MCP independent of Mastra (D17). Local files remain authoritative; D04, D08 and D18 are unchanged. No general-purpose transaction engine, automatic link rewriting, or persistent reference graph.

The original review baseline was MediaBudgie main at `e08df0a428bc8b1835e53f2bdc6eb8aaefa8c8fc`, with Mastra 1.86.0. The capability matrix and local move semantics were rechecked against the upgraded pin `@mastra/core@1.89.0`. The standalone file lifecycle drafts #11 and #12 are closed without merging.

## Verified framework capabilities

The filesystem provider interface and the generated Agent tool surface are different. A provider method does not imply a corresponding model-visible tool, and a native tool does not grant authorization.

| Operation | Native tool in pinned SDK | Provider contract | Current MediaBudgie exposure |
|---|---|---|---|
| Read | read_file | readFile | Snapshot and live |
| List | list_files | readdir, optional walk | Snapshot and live |
| Stat | file_stat | stat | Snapshot and live |
| Search text | grep | Optional grep, otherwise traversal/read | Snapshot and live |
| Edit | edit_file | readFile, writeFile | Opt-in live body edits only |
| Write | write_file | writeFile | Not registered |
| Patch | apply_patch | Provider reads and writes | Not registered |
| Make directory | mkdir | mkdir | Not registered |
| Delete file/directory | delete tool | deleteFile, rmdir | Not registered |
| Move/rename | No dedicated generated tool | moveFile | Provider rejects |
| Copy | No dedicated generated tool | copyFile | Provider rejects |
| Append | No dedicated generated tool | appendFile | Provider rejects |
| Execute command | Sandbox tool, not a filesystem tool | Separate sandbox | No sandbox configured |

Here "snapshot and live" describes the read-only native tool surface, not a direct mount of the authoritative workspace. Snapshot uses a contained read-only LocalFilesystem over filtered temporary files. Live uses MediaBudgieFilesystem with an explicit allowlist. The current provider deliberately rejects append, delete, copy, move, mkdir and rmdir even with native editing enabled.

Pinned upstream source reviewed:
- [WorkspaceFilesystem](https://github.com/mastra-ai/mastra/blob/%40mastra/core%401.89.0/packages/core/src/workspace/filesystem/filesystem.ts)
- [Tool factory](https://github.com/mastra-ai/mastra/blob/%40mastra/core%401.89.0/packages/core/src/workspace/tools/tools.ts)
- [LocalFilesystem](https://github.com/mastra-ai/mastra/blob/%40mastra/core%401.89.0/packages/core/src/workspace/filesystem/local-filesystem.ts)
- [Native write](https://github.com/mastra-ai/mastra/blob/%40mastra/core%401.89.0/packages/core/src/workspace/tools/write-file.ts), [delete](https://github.com/mastra-ai/mastra/blob/%40mastra/core%401.89.0/packages/core/src/workspace/tools/delete-file.ts), [mkdir](https://github.com/mastra-ai/mastra/blob/%40mastra/core%401.89.0/packages/core/src/workspace/tools/mkdir.ts).

LocalFilesystem.moveFile creates destination parents and uses copy/delete when overwrite is false, or on EXDEV after a rename attempt. That is not the single-rename contract in D18. Raw copy does not assign new document identities or clear publication fields. Containment and readOnly do not implement document UUID grants, protected metadata or resource immutability. Do not mount the authoritative workspace with LocalFilesystem for a restricted Agent. These findings concern the pinned implementation, not every later version.

## Ownership and boundaries

```mermaid
flowchart TD
  USER[Editor or trusted operator] --> CORE[Core domain rules and safe persistence]
  MODEL[Embedded Mastra Agent] --> NATIVE[Native workspace tools]
  NATIVE --> ADAPTER[Authorized WorkspaceFilesystem]
  MODEL --> DOMAIN[Small domain tool set]
  ADAPTER --> ACCESS[AgentContentAccess]
  DOMAIN --> ACCESS
  MCP[External MCP] --> ACCESS
  ACCESS --> CORE
  CORE --> DISK[Authoritative local files]
  CORE --> PUBLISH[Templates, renderer and publishing]
```

| Layer | Owns | Does not own |
|---|---|---|
| Mastra | Model execution, tool schemas/dispatch, workspace read/list/search/edit algorithms, supported session capabilities | MediaBudgie authorization, publication policy |
| Authorized provider | Virtual paths, scoped views, native operation adaptation, deny unsupported mutations | A parallel public filesystem API or unrestricted shell |
| Core | Workspace schema, filename codec, Markdown and UUID invariants, revision checks, atomic single-file writes, resource rules, authorization and rendering/publishing contracts | Generic filesystem feature parity, Mastra dependency |
| CLI / MCP | Minimal operator/development commands or scoped external domain integration | A duplicate tool for every native filesystem operation |
| Editor | Human file tree and editing experience, direct calls to trusted services | Requiring an LLM call for deterministic UI operations |

The editor must not send simple deterministic user operations through a model. A thin trusted service or provider operation can be added when the actual UI needs it. Use native OS primitives when framework semantics conflict with safety or domain requirements. No standalone FileService package is required.

## Retain the existing implemented slice

- Keep snapshot default and live opt-in; the prior scan-count and latency findings are documented in 16. Do not rewrite the provider or remove a mode speculatively.
- Keep native tool wrappers and the revision-bound edit scope. Preserve protected frontmatter, no new local reference grants, sanitized errors and fail-closed duplicate UUID detection.
- Keep list_content/read_content for authoritative identities/revisions, create_content for private schema-valid creation and update_content for revision-checked body changes. These are domain contracts, not replacements for native reading/searching/editing. In future, remove redundant embedded tool exposure only after actual workflow tests show native alternatives satisfy the same needs; external MCP remains independent.
- Keep existing Core/CLI init, tree, create/read/update, asset import/list, validate and optional backlinks. They support existing workflows; avoid needless breaking changes.
- Keep the small legacy journal guard and recovery documentation. No new transaction machinery.

## Deferred lifecycle work

[PR #11](https://github.com/SuperBudgie/MediaBudgie/pull/11) implements trusted native document/folder move with collision and revision checks, preserving bytes/identity and reporting post-rename path-confirmation failure as success. [PR #12](https://github.com/SuperBudgie/MediaBudgie/pull/12) adds fresh private document copies and staged folder copies. Neither integrates an Agent tool or expands its grants. Both are useful technical experiments, not required product milestones. Both PRs were closed without merging; retain the branches and tests as references. Revisit only the necessary portions for a demonstrated workflow, not the standalone API and CLI surface by default. Do not proceed with generic delete/trash/restore or resource deletion as infrastructure milestones.

External OS/Git file organization remains possible. MediaBudgie does not automatically maintain relative links or repair arbitrary external copies. A future semantic copy must assign a new UUID, reset creation/publication fields, default to private, preserve author content and not inherit grants. A future move must preserve UUID and bytes; permission checks use identity and appropriate source/destination scope, and successful rename is the commit point. A future delete must have a separate destructive-operation grant; a partial view of a folder never authorizes recursive deletion of unseen descendants. Folder creation and asset mutations also need their own scope. Explicit resource import/removal must respect immutable assets. Never interpret a body-write grant as permission to manipulate the surrounding workspace.

## Implementation gate and order

Before adding an operation: (1) identify the concrete authoring/UI requirement, (2) inspect the pinned SDK tool and provider semantics, (3) reuse the native tool or a small provider binding where compatible, (4) enforce domain rules and grants at the actual mutation boundary, and (5) test positive and denied paths, stale revisions, protected metadata, and accurate outcomes. A tool name, framework readOnly flag or prompt is not a security boundary. Do not introduce shell as a workaround for missing move/copy tools.

Next implementation order:
1. Persistent Agent definitions: the initial versioned YAML model, instructions, existing filesystem profile and requested data-grant ceiling are implemented in [21](21-agent-definitions.md). Skill loading and additional tool selection are deferred until supported and authorized.
2. Bounded interactive Agent sessions: use the native AgentController and Session lifecycle, with explicit tool exposure, fresh conversation isolation and a compatible in-memory memory implementation. See [22](22-agent-controller-design.md) for the reviewed 1.89.0 API and acceptance gate.
3. Validate an actual create/research/revise/derive workflow with authorized content, representative latency and a real provider when credentials are available. Maintain snapshot and live modes until evidence supports consolidation.
4. Shared Markdown renderer and content templates, website preview, then editor UX. Add only the minimal missing provider/domain operations demanded by these workflows.
5. Storage and channel plugins, authorized public builds and real publishing integration.

This is a design consolidation, not a completed runtime or security audit. No new permissions, tool registrations, dependencies, or implementation claims follow from the decision alone.
