# 23 — Agent packages and contributions

## Decision

Agent is the only installation unit. An author can use the workspace with zero installed Agents. The built-in editor, local libraries and site renderer must remain independent of Agent discovery. An Agent can contribute chat, manual features or both. A connector belongs to its Agent. Each storage library keeps its own provider selection, and each channel keeps its platform status.

The host reads declarative metadata before starting code. This follows the [VS Code contribution model](https://code.visualstudio.com/api/references/contribution-points) and [lazy activation](https://code.visualstudio.com/api/references/activation-events). MediaBudgie infers activation from the requested action. Mastra runs conversations. Manual operations have no model dependency.

## Try the headless implementation

Run from the repository root after npm ci and npm run build. Use a fresh directory for initialization.

```sh
npm run cli -- init ./demo --name Demo
npm run cli -- --workspace ./demo agent list
npm run cli -- --workspace ./demo agent install ./agents/writer
npm run cli -- --workspace ./demo agent install ./agents/wechat
npm run cli -- --workspace ./demo agent install ./agents/s3
npm run cli -- --workspace ./demo agent ai-off superbudgie.wechat
npm run cli -- --workspace ./demo agent invoke superbudgie.wechat preview "Hello & welcome"
npm run cli -- --workspace ./demo agent invoke superbudgie.wechat templates
npm run cli -- --workspace ./demo agent invoke superbudgie.s3 objects "images/blue bird.png"
npm run cli -- --workspace ./demo agent show superbudgie.writer
```

Inspect the resolved model, instructions and grant ceiling. To start a fresh chat with provider credentials, replace REVISION with the reviewed hash.

```sh
npm run cli -- --workspace ./demo agent chat --definition superbudgie.writer --definition-revision REVISION
npm run cli -- --workspace ./demo agent disable superbudgie.wechat
npm run cli -- --workspace ./demo agent enable superbudgie.wechat
npm run cli -- --workspace ./demo agent ai-on superbudgie.wechat
npm run cli -- --workspace ./demo agent uninstall superbudgie.wechat
```

The [legacy definitions](21-agent-definitions.md) still work under short names. Qualified package IDs use publisher.name. The existing run command accepts the same reviewed definitions. The examples request no document grants. Supply draft text directly or customize a local package's chat.grants before installation. A requested grant still needs explicit operator approval.

## Authoring

Start with [Writer](../agents/writer/agent.yaml). Schema 1 requires id, version, name, description, a short text avatar and at least one capability. Declare chat with inline instructions, model and optional filesystem profile, grant ceiling and list of private skill names. Installation snapshots each named skills/NAME/SKILL.md as text in order. The full instructions and skills together must fit 32,000 characters. This first version includes skill text in reviewed instructions on every turn. No scripts, file references, shared discovery or skill execution environment are enabled.

[WeChat](../agents/wechat/agent.yaml) and [S3](../agents/s3/agent.yaml) demonstrate trusted code bundled alongside a manifest. The build imports those implementations lazily through a fixed host map. The installer reads only data. A manifest cannot request a module import. Third-party executable packages require isolation and trusted code identity before support. The current examples are pure offline functions with no account authority. A package ID alone must never confer privileged access.

| Contribution | Example local ID | Behavior in this release |
|---|---|---|
| channels | preview | Turn plain text into escaped HTML paragraphs |
| storage | objects | Compute a URL-encoded object path |
| commands | format | Normalize paragraph spacing |
| views | templates | Return native list data for a sidebar |
| configuration | style | Return a declared default |

Local IDs must be unique across all five groups. The host resolves an action by Agent ID and local ID, checks its declaration and calls only a matching trusted handler. Missing implementations fail closed. No example publishes, syncs or authenticates to a remote service. See [storage](08-storage.md) and [publishing](09-channel-plugin.md) for future connector contracts.

## Lifecycle and trust

- Installation validates YAML, rejects duplicate keys and unsupported fields, and saves a data snapshot under agents/.installed.json in the workspace. This file can travel through Git. Keep secrets and private credentials out of it. Concurrent cooperating changes use the workspace lock and atomic replacement. Reinstall explicitly to refresh a snapshot.
- List returns metadata without loading Mastra or executing an Agent. Enable and disable affect all contributions. AI off hides chat and blocks new conversations and runs while manual actions remain available. AI on restores chat for capable Agents.
- The CLI checks the installed package revision and chat availability at startup and before each subsequent turn. Disabling chat, uninstalling the Agent or replacing its reviewed contents closes the session on the next attempted turn if that change is still in effect. A turn already in progress can finish. Ctrl-C cancels the local session and waits for admitted writes. Disable and uninstall check every library for a provider named publisher.agent.localId. Disconnect or migrate an active provider first. Removal preserves documents, assets and unrelated packages.
- The host owns an Agent instance per manual invocation or chat session. On a provider error the CLI stops consuming piped turns, emits a generic diagnostic and exits with status 1. Activation is optional. Cleanup runs on activation failure, action completion or session close. The default SkillsAgent uses the scoped session from [22](22-agent-controller-design.md). Trusted implementations can supply createSession. Each session has its own process-local memory and authorized tools. No shared Agent tool registry or history.
- Keep installation separate from consent. Revalidate the catalog on read. Chat approval covers the complete normalized snapshot, including private skills. Manual examples accept only explicit text. Future privileged contributions must also check current authorization and content visibility at execution.

## Workbench target

The Agent manager lists all packages. Conversational Agents appear as contacts with avatars. Opening a contact opens a message window with its own session. Hide the contact section if empty. Connector-only Agents stay visible in management and relevant manual workflows. Show native views in named host locations. Reserve richer custom interfaces for isolated message-based views with validated messages. UI visibility never grants permissions.

The desktop workbench, persistent conversations, remote publishing and storage, automatic updates, arbitrary custom webviews and third-party executable loading remain future work.
