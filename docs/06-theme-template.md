# 06 — Theme and template system

## Separation of concerns

Theme defines brand tokens; Layout defines header, footer, sidebar and site shell; Content Template defines document structure and Markdown visual styling; Collection Template defines folder or feed presentation. The editor shares Content Template but not Layout.

```text
theme/
  theme.yaml
  tokens.css
  layouts/{Header,Footer,Sidebar,Default}.astro
  templates/article/{template.yaml,style.css}
  templates/{note,post,video,page}/
  collections/{list,grid,timeline,gallery}/
```

## Proposed content template: CSS and declarative slots

```yaml
name: professional-article
type: article
styles: style.css
slots:
  - title
  - metadata
  - cover
  - body
```

```css
.content { color: var(--color-text); line-height: 1.8; }
.content h2 {
  color: var(--color-primary);
  border-inline-start: 4px solid var(--color-primary);
  padding-inline-start: 12px;
}
.content img { max-width: 100%; border-radius: 8px; }
.content table { width: 100%; border-collapse: collapse; }
.content th { background: var(--color-surface); }
```

Tokens are CSS variables for colors, typography, spacing and brand identity. Scope CSS to content, not application controls. AI generates token values, CSS and slot order; arbitrary JavaScript is not required. Restrict CSS imports and external resource loads as part of sandboxing.

| Slot | Source | Editing |
|---|---|---|
| title | Decoded filename | Direct title editing |
| body | Markdown | Rich-text editing |
| metadata | Frontmatter | Properties |
| cover | Image library | Asset picker |
| video | Video library | Asset picker |
| gallery | Image references | Asset picker |
| children | Public folder collection | Read-only |

Default article: title/metadata/cover/body; note: title/gallery/body; post: metadata/body; video: title/video/metadata/body; page: title/body. Missing optional slots do not leave empty gaps. Body appears once. Collections have separate templates.

## Markdown element contract

| Markdown / mdast | Editor and site semantic HTML |
|---|---|
| heading | h1–h6 |
| paragraph | p |
| strong, emphasis, delete | strong, em, del |
| blockquote | blockquote |
| list, listItem | ul/ol/li |
| GFM task | li and checkbox |
| image, link | img, a |
| table | table/thead/tbody/tr/th/td |
| inlineCode, code | code, pre/code |
| thematicBreak | hr |
| math | Shared math node / KaTeX |
| Mermaid | Source code block and diagram renderer |
| media / callout | Explicit extension with round-trip support |

CommonMark + GFM are the baseline. Math, Mermaid and directives are proposed extensions. Every supported extension needs parsing, editing, Markdown serialization and website rendering. Preserve unsupported nodes as source with a clear warning rather than silently discard them. No arbitrary executable MDX in document bodies. The filename title and Markdown heading nodes are separate.

```mermaid
flowchart LR
  MD[Markdown] <--> AST[Shared semantic model]
  AST <--> PM[Milkdown / ProseMirror]
  AST --> HTML[remark / rehype / Astro]
  CSS[Tokens + CSS + slots] --> PM
  CSS --> HTML
  HTML --> SITE[Full website layout]
```

Editor DOM can differ from static HTML because of controls and selection. Require semantic round-trip integrity and visual consistency at equal viewport and fonts, not byte-identical HTML.

## Channel inheritance

Resolve in order: document's explicit channel template; workspace default for that channel/type; compatible document-level template; workspace website type template; plugin fallback. Tokens inherit independently. Plugins may inline CSS, convert to cards or video styling, or degrade unsupported elements; do not send the full website layout to social media. Expose incompatibilities and allow custom templates. Keep reusable templates versioned and test AI-generated designs on representative documents.

The slot schema and editor-renderer agreement require an integration prototype.
