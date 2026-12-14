# 10 — Agents, permissions and security

## Principals and authorization

User, Agent and Service are principals. Default deny; grant workspace and document access explicitly. Per-document levels are none, read and write; operations such as delete, approve public visibility, publish, modify themes and manage permissions are separately authorized. Stable document identity is recommended for ACL and remote association. Moving a document must not silently expand access. Proposed inheritance uses explicit deny precedence.

| Resource/action | Writer | Designer | Publisher |
|---|---|---|---|
| Granted documents | Read/write | Read | Authorized public snapshot |
| Ungranted private documents | None | None | None |
| Brand templates | Read | Read/write | Read |
| Policies | None | None | None |
| Make public or publish | Separate grant | None | Authorized tasks |

Public means eligibility for external distribution, not unrestricted source-file access. Public websites themselves are readable externally. Ordinary body-edit permission must not enable changes to identity, ACL or visibility. Enforce list, read, search, render, edit and publish authorization independently.

## Isolation

Git does not enforce per-document read access. Any agent with the full repository or its .git history can bypass a UI-only ACL. A trusted local service holds source files; agents use authorized API/MCP/CLI tools. Direct file access uses isolated, filtered working copies without private history, host secrets or unrelated files. Validate returned changes and revisions before writing back.

Filter names, indexes, search, backlinks, thumbnails, cache, logs, preview and derived documents. Connectors receive minimum authorized files or public snapshots, scoped network access and individual credentials, not an unrestricted workspace. Sandbox generated themes and executable connector code; guard path traversal, symlink escape and outbound requests. A process already granted unrestricted host access is outside this security boundary.

## AI tools

```text
Mastra native workspace tools (explicitly authorized)
list_content, read_content, create_content, update_content
import_asset (future domain capability)
list_templates, get_template_schema, create_template, update_template
preview_website, render_content, list_channels, get_channel_capabilities
prepare_publication, publish_content, get_publication_status
```

Embedded Agents reuse Mastra's native schemas and tool execution. External MCP remains a separate, deliberately small domain contract. The lists above include future domain tools, not a promise to expose all of them. Generic filesystem mutations are denied until a real workflow and an explicit authorization contract justify enabling them. A write grant currently means body edits only, not copy, rename, delete, folder creation, asset import or publication. Internal and external agents share authorization and audit mechanisms. Discover connector capabilities dynamically. Agent definitions can specify model, prompt, skills and tool grants. Generate documents, media and templates as ordinary files. Treat content and external page instructions as untrusted data. Sending private material to an external model requires appropriate permission. Default new content to private.

## Secret handling

Keep .env in a local runtime location outside every synchronized resource library and build directory. Ignore it as additional defense, not as the primary boundary. Configuration uses variable references; never commit actual keys. Credential broker supplies only the required secret or performs the authorized call. Do not allow arbitrary Agent reads of .env. Never log credentials or include them in preview/build output. Rotate exposed secrets.

## Acceptance

An ungranted agent cannot read restricted titles, files, assets, history, indexes or caches. Attempts to escalate ACL or visibility fail. Sandbox tests cover filesystem traversal, arbitrary network access, secret reads and malicious template dependencies. Revalidate permissions immediately before publication.

## Embedded Mastra agent

Mastra is the selected embedded framework. See [Agent implementation](15-mastra-agent.md) for filesystem mode selection, shared scoped domain access and limitations. Do not expose the authoritative workspace via unrestricted native tools or shell.

Scoped content access resolves granted identities in one scan, rejects missing/invalid/duplicate granted identities, and excludes unrelated malformed documents, including invalid UTF-8. Literal UUIDs are checked in the YAML syntax tree before metadata conversion; aliases remain prohibited in full validation. Trusted global validation remains strict. See the scoped discovery policy in [Agent integration](15-mastra-agent.md).

The default filtered snapshot and the opt-in live filesystem provider expose only granted documents and their ancestor paths. The live provider has no host-path resolver. Native mutations are denied in snapshot mode and in read-only live mode. The sole exception is the explicitly enabled native edit operation described below. See [live filesystem](16-live-filesystem.md).

Native editing requires both `--live-filesystem` and `--native-edit` and is limited to existing write-granted document bodies. The flags do not expand the grants. It requires a preceding native read and revalidates UUID, path, revision and unchanged virtual frontmatter before committing through Core. See [17 — Native editing](17-native-edit.md). No raw write, patch, shell or generic destructive tool is exposed.
