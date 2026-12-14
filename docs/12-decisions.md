# 12 — Design decisions (v0.1)

Latest explicit requirements take precedence over previous proposals.

## Confirmed

| ID | Decision |
|---|---|
| D01 | AI-native, local-first, Git-native; one workspace corresponds to one website |
| D02 | Markdown content types article/note/post/video/page; real directories replace categories |
| D03 | Title derives from filename using reversible selective Unicode encoding; no separate title field |
| D04 | Standard relative links are author-managed; move/rename does not rewrite links or guarantee reference consistency; no SEO redirects |
| D05 | Clean Notion/Wiki-style editor using site content template, without header/footer/sidebar |
| D06 | Publish contains one destination selector with read-only website and channel previews. Visibility belongs to the document. |
| D07 | Editable properties, autosave, Recent for actual publications; homepage sorted by publication time |
| D08 | Flat type-specific media libraries; imported resource filenames and contents are immutable in MediaBudgie; removal is explicit, reference migration optional |
| D09 | Text and each media library choose independent remote storage connectors; local disk working copies |
| D10 | Storage connectors provide synchronization and URL resolution; .env outside all resource libraries |
| D11 | Channel connectors declare supported types, render, preview, publish, customize templates and own status |
| D12 | Public content syncs to enabled compatible channels; pages only to website; no global publication state |
| D13 | Per-document/per-channel templates default to workspace website styling |
| D14 | Workspace header/footer/sidebar and directory collection templates |
| D15 | Unified user/agent authorization with document-level none/read/write |
| D16 | English is the official development and documentation language; multilingual user content is supported |
| D17 | Adopt Mastra as the embedded Agent framework; keep Core and external MCP independent of it |
| D18 | Use filesystem-native operations, atomic single-file writes and a cooperative write lock; no general-purpose multi-file transaction engine or referential integrity guarantee. Optional reference tools use independent revision-checked saves. |
| D19 | Framework-first embedded Agent: reuse Mastra Workspace tools and provider contracts; keep MediaBudgie code for required domain invariants, access enforcement and authoring/publishing workflows. Do not build a parallel generic file manager or enable raw host access. Defer standalone move/copy/delete/trash/restore milestones; add only demonstrated workflow gaps after reviewing the pinned SDK. See [20 — Framework-first filesystem design](20-framework-first-filesystem.md). |
| D20 | [Agent](23-agent-packages.md) is the only installation unit. Core works with zero Agents. |
| D21 | An Agent may contribute chat, channels, storage, commands, views and settings. Manual actions run independently of AI. |
| D22 | Mastra runs default skills-based sessions. Trusted implementations can customize behavior. Skills, tools and conversations are private to each Agent. |
| D23 | Discover metadata before activation. Treat chat contacts, scoped sessions and connector lifecycle separately. Protect active storage on removal. |

## Desktop experiment

[Desktop authoring](24-desktop.md) evaluates Electron against the existing Node services. The distribution format and production editor remain open.

## Recommended implementation (not yet validated)

CSS + declarative slots; shared Markdown semantics via Milkdown/ProseMirror and Astro. Stable document UUID; assets identified by type directory and filename; standard relative links; no persistent global resource manifest. Library-level .storage.yaml and explicit sync scopes. Protected ACL and restricted API/MCP/sandbox. Actual publication events for Recent, logical published_at for homepage. Stable-version sync batching, atomic single-file writes, revision checks and safe cleanup of obsolete remote assets.

## Open questions

| Topic | Validation |
|---|---|
| Codec boundaries and external import percent escapes | Cross-platform fixtures |
| Slot schema and Markdown extensions | Editor/site prototype |
| Folder configuration and published_at defaults | UX prototype |
| Multi-library Git worktree and migration | Storage prototype |
| Connector state persistence across devices | SDK design |
| Public auto-sync triggers, initial confirmation and draft policies | Channel prototype |
| ACL inheritance, Agent sandbox | Security tests |
| Platform account capabilities and dependency licenses | Real integration review |
| Desktop versus local web and model providers | Technology selection |

Superseded: fixed content directories by media type, a single mixed flat asset directory, full-width punctuation substitution, SEO redirects, website chrome in editor, multiple permanent channel preview tabs and a global publication status enum.
