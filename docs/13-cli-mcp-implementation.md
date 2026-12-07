# 13 — Headless CLI and MCP milestone

This implementation is the first slice of the approved architecture. It uses a Node.js 22.13+ TypeScript workspace with npm workspaces (rather than requiring pnpm at this stage), a shared Core and the official MCP SDK over stdio. Commander.js owns nested CLI commands, help and option parsing; Core and MCP do not depend on it. No UI, external publishing, remote storage, database or model API key is needed.

## Build and run

```bash
npm ci
npm run build
npm test
npm run cli -- init ./my-blog --name "My Blog"
npm run cli -- --workspace ./my-blog folder create --title Knowledge
npm run cli -- --workspace ./my-blog content create --title 'What is AI?' --type article --folder Knowledge --body 'Draft text.'
npm run cli -- --workspace ./my-blog tree
npm run cli -- --workspace ./my-blog libraries
npm run cli -- --workspace ./my-blog validate
```

Use the document UUID from create/tree for read and update. Update requires the revision from read; properties can be patched with JSON (null removes optional fields). Assets are imported by the trusted CLI and classified by extension. Imports are staged before an exclusive final link. MIME sniffing, deduplication, crash recovery, and richer validation are pending.

## Connect an AI agent

Configure a local MCP client with an absolute Node executable or node on PATH and the compiled CLI entry point:

```json
{
  "mcpServers": {
    "mediabudgie": {
      "command": "node",
      "args": [
        "/absolute/path/MediaBudgie/dist/packages/cli/src/main.js",
        "--workspace", "/absolute/path/my-blog",
        "mcp",
        "--write", "019b8c21-7b42-7000-8000-000000000001",
        "--create-folder", "Knowledge"
      ]
    }
  }
}
```

Replace the sample UUID with the actual document UUID. Repeat --read/--write for each granted document. Write implies read. Without grants, no documents are returned. --create-folder is optional and designates an existing encoded path relative to content; an empty string grants creation at the root. Creation is private, with a new document read/write grant lasting only for that server session. MCP never prints normal CLI output on stdout. The server provides list_content, read_content, update_content and optionally create_content.

The MCP server is a trusted local process. The launcher defines its grants; do not grant unrestricted shell, direct workspace or Git access to restricted agents. There is no persistent ACL admin UI or OS-level agent sandbox yet. Body updates cannot change metadata, visibility, identity, or introduce new local references. The operator CLI has full workspace access and must not be exposed as an unrestricted agent tool. Asset grants and publishing authorization are future work. This is not a multi-tenant security boundary.

## Implemented scope and limitations

- Workspace init/open/config validation and discovery of the text and five media libraries.
- Selective Unicode filename codec and portable collision checks.
- Natural folder creation, document create/read/list/body/property update; stable UUID and optimistic revision.
- YAML metadata preservation, reference safety checks for common links/images/definitions and media properties; ordinary saves tolerate missing targets, while explicit validate checks target existence. Raw HTML remains rejected rather than interpreted.
- Local asset import/list; no remote URL or storage plugin sync yet.
- Single cooperating-writer lock and atomic single-document writes. External writers do not honor this lock; race-free hostile filesystem isolation and power-loss durability are not guaranteed. Multi-file transactions are not part of the design. A leftover lock after a crash must be removed only after confirming no writer remains; a legacy journal requires recovery with the previous version.
- Native document and folder move/rename are available to trusted CLI callers; copy is available to trusted CLI callers; delete remains future work. Trusted reference backlinks and explicit validation are optional read-only assistance, not prerequisites for file operations. The relocation planner has been removed; optional link migration is deferred. No platform publishing or website rendering.
- Configuration templates are placeholders, not a working editor or site theme. Markdown validation does not yet cover every extension and arbitrary CSS/template dependency.
- Automated unit and MCP in-memory protocol tests are provided; test results must be verified separately.

Next milestone: trash/restore and resource removal, stable agent policies, storage SDK, then shared renderer/editor prototype.

## Move and rename

```bash
npm run cli -- --workspace ./my-blog content move --id <uuid> --expected-path 'content/Guide.md' --revision <hash> --folder Knowledge --title 'New guide'
npm run cli -- --workspace ./my-blog folder move --path 'content/Knowledge' --title 'Tutorials'
```

Replace the UUID and hash placeholders with values from content read. Either title or folder can be omitted; omit both for a no-op. Use an empty folder argument to move to the content root. Paths use the existing filename codec, titles are unencoded display text. Moves preserve source bytes, document identity and revision, and do not update links. The destination parent must already exist. Case-only renames and cross-filesystem moves are not supported. Existing Agent/MCP grants do not expose these commands.

Both move commands return JSON with `path` and `pathConfirmed`; document moves also return the document fields. A false `pathConfirmed` is a completed rename with unverified stored spelling, not a failed operation. The CLI exits successfully in that case. Refresh `tree` or `content read` before using the exact path; do not retry from the old path. Preflight and rename errors still fail normally.

## Copy

```bash
npm run cli -- --workspace ./my-blog content copy --id <uuid> --expected-path 'content/Guide.md' --revision <hash> --title 'Guide copy'
npm run cli -- --workspace ./my-blog folder copy --path 'content/Knowledge' --title 'Knowledge copy'
```

Copies require an unoccupied destination; use --folder to select an existing parent. New documents have new UUIDs, are private and unpublished. Folder copies return path, pathConfirmed and documents (count); hidden files are skipped and collection metadata starts at defaults. References are unchanged. See [04 — Content model](04-content.md) for the exact copy contract.
