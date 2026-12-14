# 22 — AgentController integration design

## Review status

This document reviews the exact upgraded SDK `@mastra/core@1.89.0` against MediaBudgie main at `afad6020f1fc42e8b7aa27fcded11f13a17c0437` (before upgrading). The official release was published on December 10, 2026 UTC; npm dist-tags confirmed latest = 1.89.0 during upgrade validation. Both existing dependency pins and the npm-generated lockfile are updated. The existing 46-test Linux suite passed with that dependency. The upgrade itself included no session implementation, new permissions or memory dependency. The subsequent session branch adds the compatible memory package.

D17–D19 remain authoritative. Reuse native framework capabilities; keep local content authoritative and authorization in Core. PRs #11 and #12 remain closed without merging. Persistent Agent definitions and revision-bound operator approval are retained unchanged.

## Verified native capabilities

| Need | API in 1.89.0 | Integration decision |
|---|---|---|
| Controller | `AgentController` from `@mastra/core/agent-controller` | Use canonical entrypoint, not deprecated harness alias |
| Agent configuration | config.agent, modes, defaultModeId, maxSteps | One backing Agent and one mode initially; retain 12-step bound |
| Session | controller.init(), createSession({id, resourceId, resumeLatestThread, ...}) | One fresh isolated session per approved launch |
| Messages | session.sendMessage({content, ...}) | Native multi-turn conversation; no custom replay loop |
| Events | session.subscribe(listener) returns unsubscribe | Project native message/tool/error/end events to CLI and future editor |
| Cancellation | session.abort(), session.abortSettled() | Abort and wait for settlement; already committed domain edits remain |
| Teardown | controller.deleteSession({sessionId}), controller.destroy() | Delete live session first, release application-owned filesystem resources |
| Memory | config.memory (MastraMemory), config.storage | Use compatible native in-memory implementation; prove recall and isolation before shipping |
| Tool policy | mode.availableTools, disableBuiltinTools, toolCategoryResolver | Explicitly expose only existing scoped tools; no automatic permission expansion |
| Provider behavior | config.modelFallbacks, config.registerAgents | Disable fallbacks and generic backing Agent registration |
| Thread branching | native thread operations | Defer; no history import/resume or branching in first slice |

Source: [AgentController exports](https://github.com/mastra-ai/mastra/blob/%40mastra/core%401.89.0/packages/core/src/agent-controller/index.ts), [controller configuration](https://github.com/mastra-ai/mastra/blob/%40mastra/core%401.89.0/packages/core/src/agent-controller/types.ts), [controller implementation](https://github.com/mastra-ai/mastra/blob/%40mastra/core%401.89.0/packages/core/src/agent-controller/agent-controller.ts), [Session implementation](https://github.com/mastra-ai/mastra/blob/%40mastra/core%401.89.0/packages/core/src/agent-controller/session.ts). [Release notes](https://github.com/mastra-ai/mastra/releases/tag/%40mastra/core%401.89.0).

Important differences from a naive integration: createSession defaults to resuming the latest thread; mode tools augment rather than replace backing Agent tools; availableTools uses final exposed names, which can differ from workspace tool names; default maxSteps is 1000; model fallbacks and backing Agent registration default to enabled. Controller destroy only tears down shared controller resources, not live sessions. Memory resolution throws if no memory implementation is configured where required. These are reasons to configure explicitly and test actual SDK execution, not to implement a competing controller.

## Minimal integration

Start with one controller, backing Agent, native Memory instance and session per approved chat launch. Use unique runtime IDs, a session-local resource ID, fresh thread selection (resumeLatestThread false), no persistent store, no subagents, no mode/model switching, no channel/browser/sandbox/interval services. Validate exact memory package peer compatibility and use the native in-memory storage implementation in the next PR; core upgrade alone does not prove multi-turn recall. The session branch pins @mastra/memory 1.44.0 and uses a new native InMemoryStore per launch.

```mermaid
flowchart TD
  CLI[CLI now / Editor later] --> APPROVAL[Definition revision + explicit grants]
  APPROVAL --> CONTROLLER[Native AgentController]
  CONTROLLER --> SESSION[Native Session and isolated thread memory]
  SESSION --> AGENT[Backing Agent with explicit tools]
  AGENT --> ACCESS[Session-local AgentContentAccess]
  AGENT --> ADAPTER[Authorized native filesystem tools]
  ADAPTER --> ACCESS
  ACCESS --> CORE[Core document rules and local files]
  SESSION --> EVENTS[Native events to UI]
```

Extract a small reusable backing-Agent/tool construction helper only as needed, retaining one-shot CLI behavior. For session mode prefer explicit scoped tool registration in both filesystem profiles: do not hand the controller an automatically discovered raw workspace tool surface. Preserve the existing live AsyncLocalStorage operation wrappers, virtual path constraints, read-before-edit binding, and UUID/revision validation. If native controller renaming changes exposed names, verify the exact final allowlist using the real SDK. Disable unused built-ins; do not enable ask_user/plan/task/subagent or approval workflows until an actual interaction supports them. Tool approval never substitutes for document access checks.

A fresh AgentContentAccess owns defensive copies of the approved grants and new private document grants for that session. The definition revision, model/provider, profile and grants are fixed for the session lifetime. A change in approvals, definition or model requires ending the session and starting a fresh one (old conversation memory may already contain formerly authorized content). Never revive a previous thread or reuse a session across different grants. Revalidate UUID and revision at existing mutation boundaries. A session does not guarantee protection against hostile external host writers, and cancellation does not undo already completed writes.

Snapshot default remains unchanged for one-shot runs. For chat, explicitly document the point-in-time snapshot semantics: a newly created or updated document is visible immediately through domain read/list, not through stale native snapshot files. Prefer an explicitly selected live profile when immediate native visibility is needed. Do not silently switch a saved definition's profile or add a persistent index. Native read snapshots and model memory are separate concepts.

## User-facing first slice

`agent chat --definition <id> --definition-revision <reviewed hash> [existing approval flags]` is the initial terminal interface in the session implementation branch. Accept one user turn at a time, render native event output and allow cancellation; exit cleans up sessions even on errors. Avoid custom chat history, a session registry, a server, a database, or a general-purpose filesystem API. Keep history process-local and discard it at exit. Later UI should consume the same controller events rather than depend on terminal formatting.

## Acceptance gate

- Existing one-shot and MCP behavior remains unchanged; no new grants, tools, raw mounts, hidden paths, shell or publication access.
- Use a deterministic mock model through actual AgentController/Session APIs (not a mocked sendMessage): two turns recall prior context and create/read/update one private document under approved grants. Prove native tool execution goes through the existing scoped wrappers.
- Show fresh distinct sessions cannot read each other's messages, approved UUIDs, or newly created identity grants; reject stale definition revision and out-of-scope approvals before execution.
- Verify the actual model-visible tool list and the absence of generic write, patch, delete, mkdir, shell, subagent and unapproved built-ins. Keep model fallback and mode switching disabled. Test real tool failures and stale revisions.
- Test streaming completion/error events, cancellation, wait-for-settlement, cleanup after initialization failure and exit; no further mutation after teardown returns. Report completed mutations accurately on cancellation. Confirm subscriptions and snapshots are disposed even when cleanup fails.
- Test both supported filesystem profiles, including snapshot staleness and live read-after-write; preserve performance regression tests.
- Execute real provider smoke testing with authorized content only when credentials and explicit permission are available. Do not claim provider execution or security isolation validated by unit tests alone.

Keep this integration small. If an SDK contract is not sufficient, demonstrate the gap before adding a local abstraction. Shared history, persistent chat, cross-process workers, tool approval UI, multi-agent orchestration, Knowledge and observational memory are not first-slice requirements.

The initial implementation limits memory to 40 recent messages and disables semantic recall, working memory and observational memory. Ctrl-C closes the session rather than resuming a potentially interrupted turn; already committed edits are not rolled back. No raw controller or thread handle is exported to the CLI. The CLI projects text and tool progress only, without raw tool arguments, results or provider errors. Tool admission closes before teardown and admitted tool operations are drained before filesystem disposal.
