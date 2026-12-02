# 18 — Reference Manager

Authors maintain standard relative references. The local Markdown files and immutable media libraries remain authoritative. This module provides reference parsing, safe path resolution, explicit validation and optional trusted backlink lookup. It does not rewrite documents, maintain a reference graph or guarantee reference consistency.

## Supported references

- CommonMark/GFM inline links and images, including nested linked images.
- Link and image reference definitions, including unused definitions.
- Known literal frontmatter paths: cover, video and subtitles.
- Allowed external hyperlinks and same-document fragments or queries are not local file targets. Code examples and plain filenames are not local links.

Remark with GFM determines reference semantics. Markdown URLs decode URI segments once; media frontmatter paths are literal. Path and protocol checks enforce the allowed content and flat media namespaces. Explicit validation reports the referring document and original destination when a local target is missing. Ordinary authoring allows missing targets but still rejects unsafe references and unsafe existing filesystem entries. Restricted Agent/MCP reference policies remain unchanged.

## CLI

```bash
npm run cli -- --workspace ./my-blog reference backlinks --target 'assets/images/cover.png'
npm run cli -- --workspace ./my-blog validate
```

Backlink lookup accepts an exact canonical workspace-relative physical path, whether or not its target still exists. It scans navigable Markdown documents once, returning each matching occurrence with its document UUID, path and reference. Duplicate occurrences are retained; noncanonical portable aliases, invalid documents or unsafe references can cause lookup to fail. The command is read-only and intended only for trusted operators; it can disclose private document names. It is not exposed to restricted Agents or MCP. Theme, CSS and configuration references are outside the current lookup scope.

## Deferred authoring assistance

The speculative relocation planner and Markdown destination rewriting engine are removed. File moves and resource removal do not depend on backlink lookup. Future optional migration assistance may map old references to existing new resources and independently save selected documents with revision checks and per-file outcomes. No multi-file rollback or automatic link maintenance is required.
