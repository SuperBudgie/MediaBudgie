# MediaBudgie — Development guidance

## Language

Use English for all repository-facing engineering artifacts: design specifications, documentation, identifiers, code comments, error messages, commit messages, issue descriptions, pull requests and tests. Keep user-authored content in its original language. Multilingual fixtures are encouraged. Localizable UI messages should use translation keys rather than embedding language-specific assumptions.

## Design baseline

Read README.md and docs/12-decisions.md before changing architecture. Consult the relevant module document before implementation. Distinguish confirmed requirements from proposals and unverified assumptions. Update the corresponding design document and decision record when an approved design changes.

## Coding and documentation standards

Follow [docs/14-coding-standards.md](docs/14-coding-standards.md). Exported APIs and public service methods require valid TSDoc. Document contracts, invariants, side effects and failure conditions. Use clear names, named domain types, strict TypeScript and readable control flow. Run `npm ci` and `npm run check` before proposing a merge. Never change the dependency lockfile by hand.

## Engineering constraints

- Local files are the source of truth; avoid redundant persistent metadata.
- Follow D19 and [the framework-first filesystem design](docs/20-framework-first-filesystem.md). Reuse Mastra native tools and provider contracts. Do not add parallel generic file-management tools, CLI commands, services or a feature-completeness milestone without a demonstrated product workflow and a capability review of the pinned SDK. Implement domain semantics and authorization only where required. Keep Core and external MCP independent of Mastra; never bypass the authorized adapter through a raw local mount or shell.
- Preserve standard Markdown and YAML frontmatter; never silently discard unsupported content. Relative references are author-managed; do not require referential integrity or introduce a general-purpose transaction engine.
- Natural directories define organization; titles derive from reversibly encoded filenames.
- Preserve type-specific flat media libraries, immutable imported filenames and contents, and independent storage configurations.
- Share content styles between the editor and website; channel previews are read-only.
- Use Agent as the sole installation unit. Keep storage and channel connector contracts separate; platform-native publication state belongs to the channel.
- Enforce document and asset authorization at the service and process boundary, not just the UI.
- Never put secrets, private content or private repository history into public build artifacts.
- Add tests for multilingual paths, reference diagnostics and safety, offline saves, permissions, rendering and connector behavior. Do not claim tests passed unless executed.

Do not introduce a new database, custom content syntax, platform-specific core logic, or broad architectural changes without documenting the rationale and obtaining approval.
