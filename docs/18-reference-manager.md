# 18 — Reference Manager

This module provides optional, trusted, read-only reference discovery and link-rewrite previews. It is not a prerequisite for file operations; there is deliberately no command that applies a move or automatically rewrites dependencies. Authors maintain standard relative references. The authoritative local Markdown files and flat media libraries remain the source of truth. No persisted backlink index is introduced.

## Supported references

- CommonMark/GFM inline links and images, including nested linked images.
- Link and image reference definitions, including unused definitions (conservatively preserved and rewritten).
- Known literal frontmatter paths: cover, video and subtitles.
- External URLs, fragment-only and query-only links are left unchanged. Code, link labels, titles and unrelated text are not rewritten.
- In a requested preview, outgoing relative links are recalculated against the proposed new directory, and incoming links against the proposed target path. These are suggestions, not automatic effects of moving a file. Multiple exact file relocations are supported by the Core planner.

The existing remark parser determines reference semantics. Micromark's destination tokens, using the same GFM syntax, provide source offsets so only affected destinations are edited. Rewrite paths by URI-encoding each physical path segment once (including literal percent escapes); preserve query/fragment semantics. Frontmatter paths remain literal. Only known media properties are changed using the YAML AST; a metadata rewrite may reserialize YAML formatting while retaining supported metadata and comments. Body-only changes preserve the original frontmatter prefix. UTF-8 decoding retains a leading file BOM; revisions hash the original valid UTF-8 bytes, and rename-only plans preserve the complete source byte-for-byte. Metadata rewrites also retain a leading BOM. Reparse the result and verify that the reference sequence round-trips before returning a plan.

Unsupported raw HTML, invalid documents, ambiguous granted-independent identities, malformed references and noncanonical aliases of relocated targets block trusted planning. The planner does not guess dynamic or unknown metadata references. It is not exposed to restricted agents or MCP.

## CLI

```bash
npm run cli -- --workspace ./my-blog reference backlinks --target 'assets/images/cover.png'
npm run cli -- --workspace ./my-blog reference plan-move \
  --from 'content/Guide.md' --to 'content/Tutorials/Guide.md'
```

The plan contains proposed relocations and complete changed document sources, stable IDs, old/new paths, expected source revisions and rewritten occurrence counts. This is trusted operator output and may include private document contents. Source files and known destinations are checked against the current document/asset inventory; portable filename collisions and occupied destinations are rejected. Every path component must satisfy the shared 255-byte and 255-UTF-16-unit limit, including the full filename and extension. The preview can model replacing one resource path with another in the same library and extension; actual imported assets remain immutable. The Core planner accepts multiple explicit file mappings, not a directory move API. Destination parents and collisions with other filesystem entries are not validated yet.

## Optional authoring assistance

Ordinary file operations do not use this planner. Missing targets are allowed during authoring; the explicit workspace validate command checks reference existence. The planner currently requires existing source paths and unoccupied proposed destinations; it is a before-move preview, not a general migration tool for already removed resources. Future migration assistance may support mapping missing old targets to existing new targets, selecting affected documents, and applying revision-checked edits individually. Failures must be reported per document without rolling back successful edits. Theme/CSS/configuration references remain author-managed and outside this utility's coverage. No guarantee of reference consistency is made.
