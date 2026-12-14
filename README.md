# MediaBudgie

**Create once. Design with AI. Publish everywhere.**

MediaBudgie is an AI-native, local-first, Git-native multimedia publishing workspace. Each workspace is both a content library and an independent website. Users and authorized AI agents collaborate on Markdown, media assets, reusable design templates, and channel connectors.

This repository contains the v0.1 design baseline and a desktop authoring preview, headless CLI, Core and Agent implementation; the full publishing product is not yet implemented.

## Desktop preview

After npm ci, run npm run desktop:install and npm run desktop from the repository root. [Desktop authoring](docs/24-desktop.md) covers workspace setup, Markdown autosave, previews, optional Agent chat and testing.

## Documentation

| Document | Scope |
|---|---|
| [01 — Product requirements](docs/01-product-requirements.md) | Product scope, requirements and workflows |
| [02 — Architecture](docs/02-architecture.md) | Module boundaries, data flows and candidate technologies |
| [03 — Workspace](docs/03-workspace.md) | File conventions, multilingual names and Git |
| [04 — Content](docs/04-content.md) | Content types, frontmatter and file operations |
| [05 — Editor UX](docs/05-editor-ux.md) | File tree, editing, properties, previews and Recent |
| [06 — Themes and templates](docs/06-theme-template.md) | CSS, slots, Markdown mapping and inheritance |
| [07 — Website](docs/07-website.md) | Layout, collections, routes and public builds |
| [08 — Storage](docs/08-storage.md) | Resource libraries, references and storage connector SDK |
| [09 — Channel connectors](docs/09-channel-plugin.md) | Rendering, publishing, native status and lifecycle |
| [10 — Agent security](docs/10-agent-security.md) | Authorization, sandboxing, MCP and secrets |
| [11 — Roadmap and testing](docs/11-roadmap-testing.md) | Development sequence and acceptance criteria |
| [12 — Design decisions](docs/12-decisions.md) | Confirmed requirements, proposals and open questions |

## Headless CLI and MCP (in development)

Node.js 22.13+ is required.

```bash
npm ci
npm run build
npm run check
npm run cli -- --help
npm run cli -- init ./my-blog --name "My Blog"
npm run cli -- --workspace ./my-blog tree
```

See [CLI and MCP implementation](docs/13-cli-mcp-implementation.md) for commands, scoped agent grants, MCP configuration and current limitations.

See [coding standards](docs/14-coding-standards.md) for formatting, linting and TSDoc requirements.

## Agent packages

[Agent packages and contributions](docs/23-agent-packages.md) covers installation, manual actions and reviewed chat. Try the Writer, WeChat and S3 examples in [agents](agents/). The CLI works with an empty Agent list.

## Embedded Agent

See [Mastra Agent integration](docs/15-mastra-agent.md) for the scoped CLI agent, native workspace tools and model setup. [Framework-first filesystem design](docs/20-framework-first-filesystem.md) is the authoritative implementation boundary and capability review. Reuse framework tools; implement only necessary domain rules and authorized provider behavior. The headless CLI is a development/operator interface, not a second general-purpose file manager. See [Persistent Agent definitions](docs/21-agent-definitions.md) for reusable local YAML configuration and explicit session approvals.

## File management and references

MediaBudgie uses standard relative Markdown links, immutable imported media, atomic single-file writes and author-managed references. Backlink lookup and explicit reference validation are optional authoring assistance, not prerequisites for file operations. Link migration is deferred. See [Reference Manager](docs/18-reference-manager.md) and [File safety and legacy recovery](docs/19-transactions.md).

## Development language

English is the official project language, including design documents, source identifiers, comments, commit messages, issues, pull requests, SDK documentation and default interface strings. This does not restrict user content: Unicode, internationalization and localized interfaces are core requirements.

See [AGENTS.md](AGENTS.md) for repository-wide development guidance. Confirmed requirements take precedence over earlier proposals. All interfaces in the design documents are illustrative until implemented and validated.

The pinned Mastra version and proposed native session integration are reviewed in [22 — AgentController integration design](docs/22-agent-controller-design.md).
