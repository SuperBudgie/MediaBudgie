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

### Move/rename transaction

1. Normalize paths; validate collisions and permissions.
2. Resolve old internal links and resource references; calculate updated references relative to new paths.
3. Check all affected files for permissions and concurrent modifications. If a dependency cannot be safely updated, block the operation without exposing unauthorized metadata.
4. Apply recoverable multi-file changes; rollback or resume on failure.
5. Preserve document IDs; update file tree, sync and rebuild as appropriate.
6. Do not create SEO redirects or retain obsolete site routes.

Use Markdown link syntax for relative references. The URL-encoded link representation and literal frontmatter file paths have different escaping rules; see [storage](08-storage.md).

The implemented read-only reference planner is described in [18 — Reference Manager](18-reference-manager.md). Actual moves and recoverable commits are not yet implemented.

The initial recoverable existing-document replacement primitive is described in [19 — Recoverable transactions](19-transactions.md). Actual file and folder relocations remain disabled.
