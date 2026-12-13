# 08 — Resource libraries and storage connectors

## Model

The text resource library stores Markdown, theme and non-secret configuration. Media libraries are separate physical directories by type, each internally flat and independently configured. Every resource has a local working copy. Do not flatten different media types into a single directory.

```text
assets/
  images/.storage.yaml
  images/logo.svg
  images/screenshot.png
  videos/.storage.yaml
  videos/tutorial.mp4
  audios/.storage.yaml
  subtitles/.storage.yaml
  attachments/.storage.yaml
```

A media resource is uniquely identified by library type plus canonical filename. No independent global ID or persistent manifest is required. Derive file names, paths, type and size from the filesystem, and dimensions/duration from file metadata. Hashes, thumbnails and backlinks may be cached but remain rebuildable.

## Storage configuration

```yaml
# assets/images/.storage.yaml
provider: git
config:
  repository: example/images
  branch: main
```
```yaml
# assets/videos/.storage.yaml
provider: s3
config:
  bucket: example-videos
  endpoint: ${S3_ENDPOINT}
  accessKey: ${S3_ACCESS_KEY}
  secretKey: ${S3_SECRET_KEY}
```

The root .storage.yaml configures the text library. Media payloads are excluded from its sync scope. Each media type can use a distinct provider or a shared bucket with a library-specific prefix. Object keys within a library can be filenames. Only environment variable names appear in configuration; values live outside all libraries.

## Standard references and management

```markdown
![Product screenshot](../../assets/images/screenshot.png)
```

Frontmatter media fields resolve relative to the document using a defined literal file path convention. Markdown links use URI encoding: a disk file named a%3F.png is referenced using a%253F.png. Decode the URI layer once; validate the resolved path against the library boundary. Do not interpret the filename's escaped slash as a directory delimiter.

Import external images before referencing them; ordinary hyperlinks are allowed. Asset picker supports search, type filter, preview, import, AI generation, explicit removal, optional backlinks and library storage settings. Imported resources retain their canonical filenames and contents; import a modified resource under a new filename rather than renaming or overwriting an existing resource. Paste/drag auto-imports. Matching hashes can reuse a file; same-name different contents require a conflict choice. There are no subfolders within a type. Media files remain in their original type-specific library.

References are author-managed. Explicit resource removal can leave broken references; it does not require a complete backlink scan or modify other files. Backlinks and explicit validation help authors locate links to missing resources. Optional migration tools may later help authors update selected references. Theme/CSS/configuration references are the theme author's responsibility. Filter diagnostics by permissions and never expose private document names.

## Proposed storage SDK

```ts
interface StorageConnector {
  manifest: StorageManifest;
  validateConfig(config: StorageConfig): Promise<void>;
  push(input: SyncInput): Promise<SyncResult>;
  pull(input: SyncInput): Promise<SyncResult>;
  status(input: SyncInput): Promise<SyncStatus>;
  resolveUrl(path: string, context: StorageContext): Promise<string | null>;
}
```

SyncInput includes library identity, authorized relative paths and revisions. Report per-file outcomes and conflicts. Core manages authorization and safe local file operations; provider manages remote file semantics. resolveUrl may return null if no public URL exists. Signed URLs are temporary and must not be embedded as durable links; the channel may upload the local bytes instead.

Candidate providers: local-only, generic Git/GitHub, S3/R2, later WebDAV. Remote failures retain local changes. Provider migration copies and verifies remote data before switching configuration; references remain unchanged. Storage migration is independently retryable. Retain previously published media objects until it is safe to remove them. Never make private assets public just to generate a URL.

## Resource resolver

For each authorized document reference, resolve to local resource library, validate existence/type/access and return local bytes for editing or a permitted remote URL/stream for publication. Pin resource versions or hashes in a publication snapshot. Deny paths outside libraries, secrets and unauthorized assets. Channel connectors do not need to know which storage provider owns a resource.

Backlink lookup supports Markdown and known media frontmatter only. It is advisory and never a prerequisite for ordinary saves or removal. See [18 — Reference Manager](18-reference-manager.md).
