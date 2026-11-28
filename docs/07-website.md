# 07 — Website rendering

The built-in renderer supports local site preview, build and export without any deployment plugin. Astro is the recommended implementation. Cloudflare Pages, GitHub Pages and other hosts consume the same static build via workspace-scoped channel plugins.

## Routing and collections

Real content directories map to collection pages; document paths and filenames determine routes. Encode and validate each URL segment independently of disk filename encoding. Detect reserved routes and collisions. Moving or renaming a document creates the new route only; **do not maintain SEO redirects**.

Each folder has a collection template (list, grid, wiki index, timeline, video gallery). By default show eligible documents in the directory and eligible child collections; recursive aggregation is configurable. Only public content is exposed. Do not reveal private folder names, counts or navigation entries when they have no approved public content.

```yaml
# content/Knowledge/.folder.yaml
description: Valuation guides
website:
  template: grid
  navigation: true
  sidebar: true
sort:
  by: published_at
  direction: desc
```

## Homepage

Default homepage is a Recent Collection over all public article/note/post/video documents, sorted by published_at descending. Pages such as About are excluded from the feed by default. Editing existing content does not reset its original publication date. Resolve ties deterministically. Custom homepage and pagination are proposed extensions. The logical date is independent of actual channel publication events.

## Site layout

Header, footer and sidebar are workspace-level components or configuration. Full-site preview includes them; the content editor does not. Layout changes are made in the theme/design workspace. Preview can navigate accessible pages and select responsive widths.

## Public build pipeline

1. Freeze an authorized public snapshot with only eligible documents, approved assets, theme/layout and necessary configuration.
2. Resolve references and validate routes/templates.
3. Generate static site, navigation, RSS, sitemap and search index from the snapshot.
4. Inspect build outputs for private data and secrets; deploy through the chosen plugin.
5. Rebuild when documents become private or are removed; invoke the host's removal/deployment lifecycle. Existing external caches may persist.

Never build directly from unrestricted workspace files, .git history or .env. Preview of private content is separately authenticated and does not create a public URL. Restrict theme execution, asset dependency discovery and network access. Test private-data leakage in HTML, bundles, RSS, search, source maps and media outputs.
