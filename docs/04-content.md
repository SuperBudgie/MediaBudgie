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

File/folder organization is a user-facing requirement, not a separate backend milestone. When an actual workflow needs relocation, reuse the provider contract with a native same-filesystem rename where required. Check canonical paths, existing destination parents, permissions, collisions and applicable revisions. Preserve document UUID and source bytes on rename/move. Copying a document assigns a new UUID. Deletion or trash does not rewrite other documents.

Use standard relative Markdown links and literal relative media frontmatter paths. Authors maintain these references when content moves or resources disappear. The application does not guarantee referential integrity and does not require a complete dependency graph before a file operation. Missing targets do not prevent ordinary saves; explicit validation can report broken links. Path/protocol safety, authorization, schema validation and optimistic revisions remain enforced. Rendering must never read unauthorized or unsafe targets.

Backlink lookup and explicit validation can assist authors. Optional reference migration is deferred; when implemented, it will save each selected document independently and report individual outcomes. No multi-file rollback, persistent reference manifest or SEO redirect history is required. See [18 — Reference Manager](18-reference-manager.md) and [19 — File safety](19-transactions.md).

The current merged Core provides atomic creation and updates. Standalone move/copy PRs are deferred; no generic move/rename/delete/trash/restore API or CLI milestone is required. External file managers can operate on local files; the application must detect invalid or duplicate identities before granting access or publishing. Raw external copying is not a supported way to create a second document identity. When a semantic duplicate workflow is needed, generate a fresh UUID and creation timestamp, default to private, clear publication state, preserve author content and do not transfer grants. A native framework copy must not bypass those rules. See [20 — Framework-first filesystem design](20-framework-first-filesystem.md).
