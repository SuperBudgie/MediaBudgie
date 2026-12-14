# 01 — Product requirements

## Vision and audience

MediaBudgie serves creators, independent developers and brands that need consistent, AI-assisted publishing across a global market. A workspace is a local content library, brand design system and independent website. The website is the canonical public collection; external media channels are optional extensions.

Create once means reuse a source and its assets, not force identical prose or media onto every platform. AI may produce derived documents of different types, with explicit relationships and independent edits.

## Confirmed requirements

| Area | Requirement |
|---|---|
| Agents | Optional installation unit for chat, connectors and custom UI. Manual features remain usable with AI off. |
| Content | Markdown documents for articles, visual notes, short posts, videos and pages |
| Organization | Real files and folders; mixed document types; folders replace categories |
| Identity | Filename is title; reversible selective encoding supports multilingual titles |
| Editing | Notion/Wiki-style WYSIWYG, autosave, editable properties |
| Preview | One dropdown, full website or channel, all read-only; editor excludes site chrome |
| Design | Workspace default theme, header/footer/sidebar, content and collection templates; per-document/per-channel template selection |
| Assets | Separate flat directories by media type; imported assets retain names and contents; author-managed references |
| Storage | Local files always accessible; text and each media library independently select remote storage connectors |
| Publishing | Public documents sync to enabled compatible channels; pages only to website channels |
| Status | Platform-native states maintained by channel connectors |
| Permissions | Users and agents have per-document none/read/write access; publication and policy changes separately authorized |
| Recent | Recent actual publications; website homepage defaults to publication-date descending |
| Secrets | Local .env outside all resource libraries |
| Language | English official for engineering; multilingual content and internationalized UI |

## Core workflow

1. Create or open a local workspace and choose a theme. Configure remote storage and channels if desired.
2. Create folders and documents; edit content and properties in place. Import or generate media into the appropriate library before referencing it.
3. Ask an authorized agent to research, draft, revise, derive content, generate images, or design reusable templates.
4. Edit using the site's content style. Select full-site or channel preview when needed.
5. Mark the document Public with appropriate authorization; synchronize stable versions to compatible enabled connectors. Inspect their native statuses.
6. Continue editing offline; sync when possible. Remote failures must not destroy local edits.

## Non-goals for the initial release

No separate category database, global persistent asset manifest, proprietary asset URI, SEO redirect history, global publication-status enum, or standalone general-purpose file-management backend. File organization remains a product UX requirement, not a requirement to duplicate the Agent framework's tools. Arbitrary executable MDX in documents is not required. Video creation, analytics and advanced automation may follow the MVP; the video content type must be available from the initial data model.

## Success criteria

The same source can be edited with consistent visual styling, built into a website, and rendered to channel-specific previews. Moving or renaming files preserves document identity but may break relative references; authors maintain links, optionally assisted by diagnostics and migration tools. Private content is excluded from public builds. Unauthorized agents cannot read documents, titles, assets or Git history. Local content can be recovered independently of any publishing platform.
