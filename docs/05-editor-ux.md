# 05 — Content management and editor UX

See [desktop authoring](24-desktop.md) for the implemented subset and preview limitations.

## Workspace layout

```text
+----------------------------------------------------------------+
| Workspace v    Local / sync status           Preview v  Sync  |
+----------------+----------------------------+------------------+
| Search         | Breadcrumb / Saved        | Properties / AI  |
| Recent         |                            |                  |
| Content      + | Comparable company guide   | Type: Article    |
| v Knowledge    |                            | Public / Private |
|   v Market     | Directly editable body     | Author / date    |
|     Guide      |                            | Cover / template |
|     Draft      | Heading                    | Channel options  |
| v Tutorials    | Image, table, video        | Native statuses  |
|     Video      |                            | Permissions      |
| Assets         | Type / to insert           |                  |
| Themes         |                            |                  |
| Channels       |                            |                  |
+----------------+----------------------------+------------------+
```

The sidebar mirrors the actual file tree, hides .md extensions and decodes filenames. Type icons distinguish article, note, post, video and page; globe/lock indicators convey public/private state with accessible labels. Documents with no read access do not appear. Folders expand/collapse; drag target highlights, multi-select supports batch operations. New content is created by choosing a type and typing a title; it defaults to private.

## Editing

Use a clean Notion/Wiki-style editor. Content inherits the website Content Template, but header, footer, sidebar and navigation are not rendered in editing mode. Direct title editing renames the file. Body supports Markdown shortcuts, slash commands, contextual formatting toolbar, block dragging and asset selection. Paste/drag media imports into the appropriate library before inserting a reference. Avoid a large permanent toolbar. Read-only principals cannot edit content.

## Preview dropdown

One dropdown contains Edit document, Website preview and dynamically discovered compatible channel previews. Full website preview adds layout chrome and can offer responsive viewport sizes. Channel previews show connector-rendered output. All previews are read-only; selecting a template or channel configuration is separate from editing content. Save or retain pending edits before switching. Restore cursor/scroll on return where possible.

## Properties and AI

A collapsible right pane shows Properties. Enabled conversational Agents appear as contacts with avatars. Opening one starts a chat session in a message pane. Hide the contacts section when empty. Agent-contributed views occupy host-defined locations. Manual connector actions remain available with AI off. Properties are type-aware: visibility, author, publication date, description, cover, template, per-channel overrides; video adds video and subtitles. Title remains editable in content. Channel connectors supply additional property schema, native status labels and available actions. ACL controls restrict actions independently. Agents can edit only authorized files, create media, design reusable templates and expose diffs.

## Autosave and external changes

Proposed debounce: approximately 500 ms after input; flush on close or navigation. Distinguish Saving, Saved locally, Pending storage sync, Synced and Sync failed. Retain unsaved draft on errors. Batch Git commits rather than commit each keystroke. Watch external changes and show a diff/merge choice on conflict rather than overwrite. Autosave is not a publish action.

## Recent

A virtual view lists actual public publication events from channel connectors, sorted newest first. Show document type, path, time, channels and native status; optionally group events for the same document. Drafts, pending reviews and rejections are not successful public events. If status cannot be fetched, mark it unknown. Never expose unreadable content or infer publication times. The site's homepage uses the logical publication date instead.

## UX acceptance

Test keyboard navigation, accessible icon labels, RTL names, narrow windows, tree drag/drop, multilingual filenames, autosave offline, conflict handling, read-only previews and permission-filtered content. This is an interaction specification, not an implemented prototype.

File and folder moves or renames do not automatically rewrite relative links. Authors can use optional backlinks or broken-link diagnostics. Imported media is immutable; import replacements under new names and, once optional migration assistance is implemented, migrate selected references using independent saves.
