# 18 — Reference Manager

This milestone implements trusted, read-only reference discovery and relocation planning. It is a prerequisite for recoverable file transactions; there is deliberately no command that applies a move. The authoritative local Markdown files and flat media libraries remain the source of truth. No persisted backlink index is introduced.

## Supported references

- CommonMark/GFM inline links and images, including nested linked images.
- Link and image reference definitions, including unused definitions (conservatively preserved and rewritten).
- Known literal frontmatter paths: cover, video and subtitles.
- External URLs, fragment-only and query-only links are left unchanged. Code, link labels, titles and unrelated text are not rewritten.
- For a moved document, outgoing relative links are recalculated against its new directory. Incoming links in other documents are recalculated when a target moves. Multiple exact file relocations are supported by the Core planner.

The existing remark parser determines reference semantics. Micromark's destination tokens, using the same GFM syntax, provide source offsets so only affected destinations are edited. Rewrite paths by URI-encoding each physical path segment once (including literal percent escapes); preserve query/fragment semantics. Frontmatter paths remain literal. Only known media properties are changed using the YAML AST; a metadata rewrite may reserialize YAML formatting while retaining supported metadata and comments. Body-only changes preserve the original frontmatter prefix. UTF-8 decoding retains a leading file BOM; revisions hash the original valid UTF-8 bytes, and rename-only plans preserve the complete source byte-for-byte. Metadata rewrites also retain a leading BOM. Reparse the result and verify that the reference sequence round-trips before returning a plan.

Unsupported raw HTML, invalid documents, ambiguous granted-independent identities, malformed references and noncanonical aliases of relocated targets block trusted planning. The planner does not guess dynamic or unknown metadata references. It is not exposed to restricted agents or MCP.

## CLI

```bash
npm run cli -- --workspace ./my-blog reference backlinks --target 'assets/images/cover.png'
npm run cli -- --workspace ./my-blog reference plan-move \
  --from 'content/Guide.md' --to 'content/Tutorials/Guide.md'
```

The plan contains proposed relocations and complete changed document sources, stable IDs, old/new paths, expected source revisions and rewritten occurrence counts. This is trusted operator output and may include private document contents. Source files and known destinations are checked against the current document/asset inventory; portable filename collisions and occupied destinations are rejected. Every path component must satisfy the shared 255-byte and 255-UTF-16-unit limit, including the full filename and extension. Initial asset renames preserve library and extension. The Core planner accepts multiple explicit file mappings, not a directory move API. Destination parents and collisions with other filesystem entries are not validated yet.

## Next gate

The journal in [19 — Recoverable transactions](19-transactions.md) supports existing Markdown replacement, creation and removal. It does not apply relocation plans. Integrate the planner and complete dependency validation before exposing moves. Recompute and validate the plan under the write lock, including all affected sources, source/destination existence, canonical paths, permissions, collisions, external changes, and references. Handle journals, rollback/resume and crash recovery. Theme/layout/CSS/configuration reference discovery is not implemented; actual moves must not assume those dependencies are safe. Unknown or dynamic references require an explicit convention or fail-closed policy. No SEO redirects.

Tests are provider-free and exercise source rewriting and read-only plans. There is no publishing, remote storage migration or relocation transaction in this milestone.
