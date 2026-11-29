# 14 — Coding and documentation standards

English is the official engineering language. User-authored content and multilingual fixtures are unrestricted.

## TypeScript

- Use strict TypeScript, named domain types and small cohesive modules. Prefer validation and narrowing over unsafe assertions; justify any necessary assertion.
- PascalCase for classes and types, camelCase for functions and variables. Persisted schema names are unchanged. Use descriptive names, explicit return types at API boundaries where useful and meaningful errors.
- Two-space indentation, double quotes, semicolons and readable multiline control flow. Prefer braces and early returns; avoid dense statements, duplicated logic and unrelated refactoring.
- Separate parsing, filesystem, authorization and transport responsibilities. Validate external input before writing. Do not expose private data through agent errors.
- Add regression tests for defects. Keep changes scoped and preserve behavior unless a fix requires a change.

## TSDoc

Follow the [TSDoc standard](https://tsdoc.org/). Use a concise summary, optional @remarks for invariants or limitations, @param name - Description for each parameter, @typeParam for generics, @returns for meaningful results, and @throws for expected failures. TypeScript supplies the types: do not use JSDoc-style type annotations in tags. Use inline links where useful. Document exported declarations and public service methods; document non-obvious fields. Implementation comments explain why, not what obvious code does.

```ts
/**
 * Reads a document using its stable identity.
 *
 * @param id - Document UUID.
 * @returns Current document and revision.
 * @throws Error if the document is unavailable.
 */
async function readDocument(id: string): Promise<Document> {
  return service.read(id);
}
```

## Quality gates

Run npm run check:docs (Microsoft TSDoc parser and public declaration/method coverage) and npm test (strict build and regression tests). Both run in CI on Linux, macOS and Windows. The parser checks syntax, not accuracy; code review is required. Run npm run format to format source and tests using Prettier. Full formatting normalization and enforcement may be performed separately to avoid mixing unrelated diffs. Dependency lockfile and broader lint enforcement remain follow-up work.

Review authorization, reference integrity, input validation, concurrency, error handling and tests. Never claim tests passed unless executed.
