# 02 — System architecture

## Principles

[Agent packages](23-agent-packages.md) own all optional contributions. Core never imports Agent implementations. The host discovers manifests and activates the selected handler or conversation on demand.

Local files are authoritative; indexes are derived and rebuildable. Core owns content semantics, access rules and extension contracts. Mastra owns embedded Agent orchestration and generic workspace tools. Its authorized filesystem provider bridges those tools to Core only where MediaBudgie rules apply; the provider is not an unrestricted host filesystem mount. Storage connectors handle remote files; channel connectors handle external publication. The website renderer is built in, while Cloudflare and other hosting targets are deployment connectors.

```mermaid
flowchart TD
  U[User workspace] --> API[Workspace API]
  REG[Agent manager] --> A[Optional chat] --> M[Mastra workspace tools]
  M --> P[Authorized filesystem provider]
  A --> D[Content and publishing domain tools]
  P --> ACL[Authorization and domain invariants]
  D --> ACL
  X[External MCP / trusted CLI] --> API
  API --> ACL
  ACL --> CORE[Workspace / Content / Theme / Assets]
  CORE --> FS[Local files]
  CORE --> EDIT[Shared content model and templates]
  EDIT --> WYS[WYSIWYG editor]
  EDIT --> SITE[Built-in website renderer]
  REG --> ST
  REG --> CH
  CORE --> ST[Storage connector runtime]
  ST --> REM[Git / S3 / R2]
  CORE --> SNAP[Authorized public snapshot]
  SNAP --> CH[Channel connector runtime]
  SITE --> CH
  ST --> RES[Resource resolver]
  RES --> CH
  CH --> EXT[Website hosting and media platforms]
  CH --> REC[Native status and Recent]
```

## Module boundaries

| Module | Responsibility |
|---|---|
| Workspace | Open, initialize and configure local workspaces and libraries |
| Content | Content schemas, file tree and document identity |
| Filesystem safety helpers (within Core) | Path and filename rules, exclusive creation, atomic writes, revision checks; only the operations required by domain workflows |
| Mastra integration | Native workspace tool reuse, authorized provider, session lifecycle and explicit tool allowlist |
| Editor | Content editing, properties, autosave and preview selection |
| Theme | Tokens, layout, content and collection templates |
| Website | Routes, collections, full-site preview and public static builds |
| Asset | Immutable import, type validation, explicit removal, optional reference diagnostics and resolution |
| Storage runtime | Library sync, migration, remote URL resolution |
| Channel runtime | Discovery, compatibility, snapshot authorization and dispatch |
| Agent and ACL | Principals, permissions, tools, process isolation and auditing |
| Recent | Read-only aggregation of actual publication events |

Local persistence, remote storage synchronization and publishing are separate operations. A successful local save says nothing about the remote state. Publishing freezes content, theme, template and asset versions before dispatch. Platform business states remain connector-owned.

## Persistence and trust boundaries

The default text library contains content, themes and non-secret configuration. Each media library has independent storage. Private workspaces must not be directly deployed. Runtime caches, job data, credentials and private audit records live outside synchronized libraries. Connector runtime state is isolated by workspace and account; cross-device state synchronization is an open design question.

## Candidate technology stack (proposal)

| Area | Candidates |
|---|---|
| Desktop/workspace UI | Tauri, React, TypeScript; local web prototype first if useful |
| Editor | Milkdown / ProseMirror |
| Markdown | unified, remark, rehype |
| Schema | YAML, Zod / JSON Schema |
| Website | Astro |
| Storage | Git CLI, S3-compatible SDK |
| Agent | Mastra (selected), MCP and restricted workspace access |
| Authorization | Lightweight ACL or OpenFGA; OS sandbox/container |
| Channel adapters | Wenyan Core, Wechatsync, md2, Postiz, FFmpeg where appropriate |

Galley and Stencila may be studied as architectural references; no CMS fork is required. Verify current APIs, licenses, security and suitability before adoption.

## Proposed repository layout

```text
apps/desktop/
packages/{core,agent,cli}/                 # Existing implementation
packages/{editor,theme,website}/           # Add as real workflows require
agents/{writer,wechat,s3}/
examples/workspace/
```

Version SDK contracts and content schemas. Keep core domain tests independent of the GUI and external platforms.

File operations do not depend on a complete reference graph. Authoring tolerates missing reference targets; explicit diagnostics and rendering resolve targets when needed. Optional link migration edits each selected document independently with revision checks and per-file results. The general-purpose multi-file journal is retired.

See [20 — Framework-first filesystem design](20-framework-first-filesystem.md) for the pinned Mastra capability matrix, implementation ownership, existing PR disposition and roadmap. Do not require a complete CRUD layer before building the Agent, renderer or editor.
