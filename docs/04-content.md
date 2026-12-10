# 04 — Content model and file operations

## Types

| Type | Source content | Example destinations |
|---|---|---|
| article | Long-form Markdown, summary, cover | Website, WeChat, Zhihu |
| note | Visual notes, image collection, captions | Website, Xiaohongshu |
| post | Short text, links and images | Website, Weibo, X |
| video | Video reference, introduction, script, cover, subtitles | Website, Douyin, YouTube |
| page | Standalone webpage | Website only |
| audio | Optional extension: audio and transcript | Website, podcast platforms |

Any directory can contain mixed document types. Binary media never lives in content/. Optional source_id links AI-derived documents to source documents; changes to a source may suggest updates, not overwrite reviewed derivatives.

## Proposed YAML frontmatter

```markdown
---
id: 019b8c21-7b42-7000-8000-000000000001
type: article
visibility: private
created_at: "2026-11-29T09:00:00Z"
author: MediaBudgie
description: A sample article
cover: ../../assets/images/cover.png
template: default
channels:
  wechat:
    template: professional
  zhihu:
    enabled: false
---

Body starts here. The title is derived from the filename.
```

| Field | Semantics |
|---|---|
| id | Proposed stable UUID; rename/move preserves it; copy creates another |
| type | Required; changing type validates new fields and channel compatibility |
| visibility | private by default; public permits external publishing, independently of ACL and actual platform state |
| created_at | Creation time, ISO 8601 |
| published_at | Logical website publication timestamp; proposed default on first authorized publication, editable |
| author, description, cover | Optional type-dependent metadata |
| template | Website content template; defaults to inheritance |
| channels | Overrides only, including per-channel template and enablement |
| video, subtitles | Type-specific library references |
| source_id | Optional derived-content relationship |

Do not duplicate title, category, asset metadata or native platform status. Validate schemas without silently dropping unknown metadata. Protect identity and visibility fields from ordinary body-only editing privileges. Use CommonMark/GFM plus supported extensions.

## Folder and file operations

A directory is a website collection. Optional .folder.yaml defines collection template, description, sorting, navigation and explicit public landing-page approval. No separate category model. Support create, open, drag to move, rename, multi-select, copy, trash and restore. Manual sibling ordering, if added, is stored only when necessary.

### File management and references

Use native filesystem rename/move for files and folders on the same filesystem. Check canonical paths, existing destination parents, permissions, collisions and applicable revisions. Preserve document UUID and source bytes on rename/move. Copying a document assigns a new UUID. Deletion or trash does not rewrite other documents.

Use standard relative Markdown links and literal relative media frontmatter paths. Authors maintain these references when content moves or resources disappear. The application does not guarantee referential integrity and does not require a complete dependency graph before a file operation. Missing targets do not prevent ordinary saves; explicit validation can report broken links. Path/protocol safety, authorization, schema validation and optimistic revisions remain enforced. Rendering must never read unauthorized or unsafe targets.

Backlink lookup and explicit validation can assist authors. Optional reference migration is deferred; when implemented, it will save each selected document independently and report individual outcomes. No multi-file rollback, persistent reference manifest or SEO redirect history is required. See [18 — Reference Manager](18-reference-manager.md) and [19 — File safety](19-transactions.md).

Core provides atomic creation and updates and native file/folder move and rename. Document relocation requires UUID, expected source path and byte revision; folder relocation uses its exact current path. Both support an optional destination parent and display title. Omitted fields keep their current values. A successful native rename is the commit point. Both move APIs report path and pathConfirmed. Normally the stored spelling is confirmed, including filesystem Unicode normalization. If the post-rename lookup fails, the move remains successful with pathConfirmed false and the attempted destination (using the resolved parent); callers must refresh the tree or read the document by UUID before relying on exact spelling, not retry from the old path. No-op moves return a confirmed path. The destination parent must exist, portable collisions (including case-only renames) are rejected, and folders cannot move into themselves or their descendants. Moves do not inspect or rewrite descendant content or backlinks. Folder moves preserve all directory entries, including .folder.yaml; Core still rejects unsafe paths when subsequently accessing files. Cross-filesystem moves fail without a copy/delete fallback. Trash and restore remain future implementation work.

### Copy

Trusted Core/CLI copies use the same destination conventions as moves; a distinct unoccupied path is required. A document copy checks the original UUID, path and revision. Every copied Markdown document receives a new UUID and creation timestamp, private visibility and no published_at. Author metadata (including unknown fields and channel template preferences) and body text are retained; frontmatter may be reserialized. Links are unchanged and assets are not duplicated. Existing Agent grants do not transfer to new identities. No new Agent/MCP copy tools are exposed.

Folder copy recursively copies visible canonical directories and Markdown, including empty directories. Hidden files are not copied. Collection configurations start at defaults rather than inheriting unreviewed public landing-page approval. Unsupported visible files or unsafe filesystem entries cause the copy to fail. Copies cannot target the source or descendants. The new tree is assembled in a hidden sibling and published by one native directory rename; this is staging of new data, not a multi-file transaction or rollback of existing content. Failed preparation removes the staging tree when possible. Process interruption may leave an ignored hidden staging folder; remove it only after verifying no writer is active. As with moves, successful publication is the commit point and pathConfirmed reports whether the stored spelling was verified. External writers remain outside the cooperative lock.

Successful move and copy results include `lockReleaseFailed: true` if the workspace write lock could not be released. Treat the returned destination as committed. Before retrying any write, follow the stale-lock recovery guidance in [19 — File safety](19-transactions.md).
