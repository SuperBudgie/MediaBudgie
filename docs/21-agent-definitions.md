# 21 — Persistent Agent definitions

The first Agent configuration slice is a local, versioned YAML definition, selected explicitly by a trusted operator. No new storage engine, provider dependency, file-management tools, or persistent ACL is introduced.

## File format

Create `agents/writer.yaml` in the workspace using any text editor:

```yaml
schema_version: 1
name: Content Writer
model: openai/gpt-4.1-mini
instructions: |
  Draft practical articles in the user's language.
  Preserve the author's voice and cite supplied sources.
filesystem: snapshot
grants:
  read: []
  write: []
  createFolder: Knowledge
```

The identifier is the lowercase ASCII filename stem (a letter followed by up to 63 lowercase letters, digits or hyphens; reserved device names are rejected). The definition has a strict versioned schema. Duplicate YAML keys, alias expansion, unknown fields, malformed identifiers, ambiguous case aliases and unsafe filesystem entries are rejected. No arbitrary path, environment expansion, executable configuration, credential field, or raw tool name is supported. Instructions are plain text. Never place secrets or confidential prompt material in a synchronized definition; the selected model provider receives the authoring instructions and authorized tool results.

The filesystem profile selects an existing mode: snapshot (default), live, or live-edit. Selecting a definition explicitly opts into its profile, but does not expand document access. Native edit still requires a current authorized read and body-write grant. No new mutation tools are enabled. Skill references and arbitrary tool selection are deferred until there is a supported skill-loading and tool-authorization contract; unknown fields fail closed rather than being silently accepted.

## Authorization

The file describes the maximum requested document grants. The trusted operator supplies actual grants for each run, exactly as with the existing CLI. No flags means no document access and no creation permission, even if the definition requests them. A read flag may select a UUID from either requested read or requested write. A write flag requires a requested write UUID. A creation flag must exactly match the requested encoded folder (empty string means content root). Out-of-scope approvals fail before model execution. Private creation still grants access to the newly created identity for that session only. Grants do not authorize movement, deletion, asset access, publication or metadata edits.

This is a two-sided ceiling, not a persistent authorization database. Review the selected definition with `agent show` before approving a run. Supply the displayed revision with `--definition-revision`. If synchronization changes the definition, the run fails before executing a model. Do not give a restricted agent the trusted CLI, source file access or permission to modify definitions. The existing Core authorization boundary remains unchanged. The file is read once per run, and config/grant arrays are defensively parsed.

## CLI

```bash
npm run build
npm run cli -- --workspace ./my-blog agent show writer
npm run cli -- --workspace ./my-blog agent run --definition writer --definition-revision "<revision from agent show>" \
  --create-folder Knowledge "Draft an article on local-first publishing"
```

The existing `agent run --model provider/model` command remains available for ad-hoc tasks. Choose exactly one of --model and --definition. With a definition, its profile controls native filesystem mode; explicit CLI filesystem flags are not accepted. Use repeatable --read/--write UUID flags for approved documents within the ceiling. The example assumes Knowledge exists and provider credentials are supplied via the local process environment, outside synchronized files. The model identifier is illustrative.

`agent show` validates and displays a definition and its revision locally without invoking a model or granting access. There is no definition creation/update/list CLI, no automatic discovery/execution, and no credential or session persistence in this milestone. A later interactive session may reuse the validated definition and explicit approvals; session lifecycle and real model-provider integration remain separate acceptance work.

For future interactive sessions, bind the same reviewed definition revision and explicit approvals for the lifetime of one session. Do not silently reload synchronized changes or resume another conversation. See [22 — AgentController integration design](22-agent-controller-design.md).
