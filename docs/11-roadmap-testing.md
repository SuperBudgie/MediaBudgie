# 11 — Roadmap and acceptance criteria

These are proposed product stages, not completed milestones. The immediate development order is governed by D19 and [20 — Framework-first filesystem design](20-framework-first-filesystem.md), not a generic filesystem CRUD checklist.

| Stage | Deliverable | Exit criteria |
|---|---|---|
| P0 | Embedded Agent configuration, bounded interactive/streaming sessions, native tool reuse and scoped authorization tests | Real create/revise workflows, explicit grants, cancellation and sanitized results; no duplicate filesystem APIs |
| P1 | Shared Markdown renderer, content templates, Milkdown/Astro prototype, local editor and media selection | Semantic round-trip, visual comparison, offline safe saves; add only file operations needed by actual UI/Agent workflows |
| P2 | Website layouts, collections, AI theme editing and public snapshot renderer | Full-site preview, multilingual routes, no private leakage |
| P3 | Storage/channel SDKs, Git/S3 adapters, article/card previews | Multiple independent connector implementations |
| P4 | Cloudflare, WeChat and Xiaohongshu as platform access permits; native statuses and Recent | Real test accounts, idempotency and withdrawal checks |
| P5 | Video tools, more channels, derived-content workflows and analytics | Per-connector acceptance |

The initial content model includes video. Do not add a large CMS/database until a demonstrated requirement warrants it.

## Acceptance matrix

| Test | Expected outcome |
|---|---|
| CJK, Latin, Arabic, emoji, NFC | Correct filenames, UI and cross-platform Git checkout |
| ?, quotes, %, reserved names, slash, trailing dot, case collisions | Reversible codec; safe collisions; no URL double decoding |
| External relocation or authorized future move/remove workflow | Preserve source bytes/identity on moves; no automatic link rewrites; missing links tolerated during editing; no redirects |
| Native Agent tools and provider restrictions | Reuse framework schemas; deny ungranted paths, identities, protected metadata and destructive operations; no raw filesystem or shell bypass |
| Semantic document duplication (when implemented) | New identity, private unpublished content, no inherited grants; no resource mutation |
| Autosave, interruption, offline and external writers | No silent data loss; conflicts visible |
| CommonMark/GFM and supported math/diagram extensions | Semantic round-trip; unsupported nodes preserved |
| Same content template | Consistent editor and site styles at equal viewport; editor has no site chrome |
| Preview dropdown | Compatible targets only; previews cannot edit content |
| Per-type flat libraries | Independent storage descriptors, no persistent global manifest or mixed media payloads in text Git |
| Git/S3 migration and failures | Same local references; remote verification; recoverable conflicts |
| Public/private and account failures | Only authorized public material enters channels; native statuses shown |
| Retry after uncertain timeout | No duplicate remote publication |
| Recent and homepage | Actual connector events vs logical published_at ordering |
| ACL and malicious templates | No private data/metadata, history or secrets available to unauthorized principals |
| Public build outputs | No private files, search entries, RSS items or secret values |
| Withdrawal unavailable | Explicit warning rather than unverified deletion claim |

## Risks and validation priorities

Highest risk: editor/site rendering agreement, Unicode and URL path semantics, independent Git/object-store sync boundaries, actual Agent isolation, and real platform APIs. Use representative Markdown fixtures, visual comparison and adversarial security tests. Verify third-party licensing and supported versions before inclusion. Real platform tests must use authorized accounts.

The current headless implementation has automated Core, CLI, MCP and Agent tests. Full editor/publishing integration, representative Agent performance measurements and independent security audit remain unvalidated.

Reference diagnostics are optional and must not gate ordinary moves or saves. Test missing targets separately from unsafe paths, unauthorized references and stale revisions. Batch authoring assistance reports partial success without requiring rollback.

The next Agent milestone uses Mastra AgentController, not a custom session engine. See [22](22-agent-controller-design.md) for the session isolation and cleanup acceptance gate.
