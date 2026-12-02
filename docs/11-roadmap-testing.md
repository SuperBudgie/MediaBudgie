# 11 — Roadmap and acceptance criteria

These are proposed implementation stages, not completed milestones.

| Stage | Deliverable | Exit criteria |
|---|---|---|
| P0 | Milkdown/Astro shared template prototype, filename codec and ACL sandbox experiments | Round-trip content, visual comparison and access isolation verified |
| P1 | Local workspace, file tree, properties, autosave, media libraries and Local/Git storage | Offline editing, native move/rename and safe independent writes |
| P2 | Website layouts, collections, AI theme editing and public snapshot renderer | Full-site preview, multilingual routes, no private leakage |
| P3 | Storage/channel SDKs, Git/S3 adapters, article/card previews | Multiple independent plugin implementations |
| P4 | Cloudflare, WeChat and Xiaohongshu as platform access permits; native statuses and Recent | Real test accounts, idempotency and withdrawal checks |
| P5 | Video tools, more channels, derived-content workflows and analytics | Per-plugin acceptance |

The initial content model includes video. Do not add a large CMS/database until a demonstrated requirement warrants it.

## Acceptance matrix

| Test | Expected outcome |
|---|---|
| CJK, Latin, Arabic, emoji, NFC | Correct filenames, UI and cross-platform Git checkout |
| ?, quotes, %, reserved names, slash, trailing dot, case collisions | Reversible codec; safe collisions; no URL double decoding |
| Move/rename content; remove immutable assets | Preserve source bytes/identity on moves; no automatic link rewrites; missing links tolerated during editing; no redirects |
| Autosave, interruption, offline and external writers | No silent data loss; conflicts visible |
| CommonMark/GFM and supported math/diagram extensions | Semantic round-trip; unsupported nodes preserved |
| Same content template | Consistent editor and site styles at equal viewport; editor has no site chrome |
| Preview dropdown | Compatible targets only; previews cannot edit content |
| Per-type flat libraries | Independent storage descriptors, no persistent global manifest or mixed media payloads in text Git |
| Git/S3 migration and failures | Same local references; remote verification; recoverable conflicts |
| Public/private and account failures | Only authorized public material enters channels; native statuses shown |
| Retry after uncertain timeout | No duplicate remote publication |
| Recent and homepage | Actual plugin events vs logical published_at ordering |
| ACL and malicious templates | No private data/metadata, history or secrets available to unauthorized principals |
| Public build outputs | No private files, search entries, RSS items or secret values |
| Withdrawal unavailable | Explicit warning rather than unverified deletion claim |

## Risks and validation priorities

Highest risk: editor/site rendering agreement, Unicode and URL path semantics, independent Git/object-store sync boundaries, actual agent/plugin isolation, and real platform APIs. Use representative Markdown fixtures, visual comparison and adversarial security tests. Verify third-party licensing and supported versions before inclusion. Real platform tests must use authorized accounts.

No application implementation, integration test, performance benchmark or security audit has been completed by this design baseline.

Reference diagnostics are optional and must not gate ordinary moves or saves. Test missing targets separately from unsafe paths, unauthorized references and stale revisions. Batch authoring assistance reports partial success without requiring rollback.
