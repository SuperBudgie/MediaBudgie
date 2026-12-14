# 09 — Channel connectors and publishing

A channel connector owns its format, supported types, templates, rendering, preview, validation, publication and native status. Rendering and preview work without publication credentials whenever possible. Core never hardcodes platform business states.

| Scope | Examples | Input |
|---|---|---|
| workspace | Cloudflare Pages, GitHub Pages | Public website snapshot and static build |
| content | WeChat, Zhihu, Xiaohongshu, Douyin, YouTube, X | One authorized public document and its resources |

Pages only match website channels. Other types match declared support and account-specific capabilities. Per-document configuration can override template or disable a channel.

## Proposed connector descriptor

This describes a future channel contract inside an [Agent package](23-agent-packages.md). Only the smaller preview example is implemented today.

```yaml
id: wechat
name: WeChat Official Accounts
version: 0.1.0
apiVersion: 1
scope: content
supportedContentTypes: [article]
capabilities:
  render: true
  preview: true
  publish: true
  draft: true
  customTemplate: true
theme:
  inherit: workspace
permissions:
  network: [api.weixin.qq.com]
  credentials: [wechat.account]
```

Declare template and settings schemas, supported tokens/elements, fallback templates, degradation rules, permissions and runtime compatibility.

## Proposed SDK

```ts
interface ChannelConnector {
  manifest: ChannelDescriptor;
  templates: TemplateProvider;
  render(input: RenderInput, ctx: RenderContext): Promise<RenderResult>;
  preview(result: RenderResult, ctx: PreviewContext): Promise<PreviewResult>;
  validate(result: RenderResult): Promise<ValidationResult>;
  publish(result: RenderResult, ctx: PublishContext): Promise<PublishResult>;
  update?(target: RemoteTarget, result: RenderResult, ctx: PublishContext): Promise<PublishResult>;
  unpublish?(target: RemoteTarget, ctx: PublishContext): Promise<void>;
  getStatus(target: RemoteTarget): Promise<ChannelStatus>;
  listPublicationEvents?(query: EventQuery): Promise<PublicationEvent[]>;
}

interface ChannelStatus {
  label: string;
  description?: string;
  severity?: "neutral" | "info" | "success" | "warning" | "error";
  remoteId?: string;
  remoteUrl?: string;
  publishedAt?: string;
  syncedAt?: string;
  actions?: ConnectorAction[];
}
```

Severity controls presentation only; it is not a global publication-state enum. Draft, reviewing, rejected, transcoding, deployed and published may all be native connector states. Connector owns remote IDs, version association, retry information and status refresh. State is isolated by workspace/account. Actual public PublicationEvents include document identity, channel, timestamp and permitted URL for Recent.

## Publication lifecycle

```mermaid
flowchart TD
  A[Stable local version] --> B{Public?}
  B -->|No| C[Local/private storage only]
  B -->|Yes| D[Enabled compatible channels]
  D --> E[Authorization and snapshot]
  E --> F[Template and resource resolution]
  F --> G[Render, preview and validate]
  G --> H[Publish or update via connector]
  H --> I[Native status]
  I --> J[Recent public events]
```

Public automatically enters the eligible synchronization scope unless excluded. Proposed first-public confirmation lists destinations; subsequent updates are coalesced at stable revision boundaries, not each keystroke. The connector/account determines whether synchronization creates a draft, starts review or publishes directly.

Recheck visibility, authorization and revision before external effects. Cancel pending work when access is revoked. On private/delete, invoke remote withdrawal when supported and warn when removal cannot be confirmed. Core tracks generic job execution separately from connector business state.

Pin content, assets, template, theme and connector versions. Use idempotency keys/remote IDs; reconcile ambiguous timeouts before retry. Preview uses the actual render artifact; disclose platform transformations that cannot be reproduced locally.

## Initial candidates

Cloudflare verifies workspace-level deployment; WeChat verifies long-form inline CSS and asset uploads; Xiaohongshu verifies visual cards and image packages. Wenyan Core, md2, Wechatsync and Postiz are potential dependencies; FFmpeg for media conversions later. Real publication depends on current platform APIs, account eligibility and terms, not merely a manifest declaration.
