import path from "node:path";
import { readFile, stat } from "node:fs/promises";
import { z } from "zod";
import {
  AssetService,
  ContentService,
  type Workspace,
  contentTypes,
} from "../../core/src/index.js";
import { safePath } from "../../core/src/filesystem.js";
import { listAgents, manageAgent, packageDefinition } from "../../agent/src/manager.js";
import { openChatSession, invokeContribution } from "../../agent/src/contributions.js";
import { resolveAgentDefinition } from "../../agent/src/definitions.js";
import type { AgentSession } from "../../agent/src/session.js";

const id = z.string().min(1);
const request = z.discriminatedUnion("op", [
  z.object({ op: z.literal("index") }),
  z.object({ op: z.literal("read"), id }),
  z.object({ op: z.literal("create"), title: id, type: z.enum(contentTypes), folder: z.string() }),
  z.object({ op: z.literal("folder"), title: id, folder: z.string() }),
  z.object({
    op: z.literal("save"),
    id,
    revision: id,
    body: z.string(),
    properties: z
      .object({
        visibility: z.enum(["private", "public"]).optional(),
        author: z.string().optional(),
        description: z.string().optional(),
      })
      .strict(),
  }),
  z.object({ op: z.literal("assets") }),
  z.object({ op: z.literal("image"), doc: id, src: id }),
  z.object({ op: z.literal("agents") }),
  z.object({ op: z.literal("install"), name: z.enum(["writer", "wechat", "s3"]) }),
  z.object({
    op: z.literal("manage"),
    action: z.enum(["enable", "disable", "uninstall", "ai-on", "ai-off"]),
    id,
  }),
  z.object({ op: z.literal("preview"), id, key: id, body: z.string() }),
  z.object({ op: z.literal("review"), id }),
  z.object({ op: z.literal("send"), id, revision: id, prompt: id }),
  z.object({ op: z.literal("stop") }),
]);

/** A trusted local author window owns one workspace and one optional chat. */
export class DesktopHost {
  private readonly content: ContentService;
  private readonly assets: AssetService;
  private active?: { key: string; session: AgentSession };
  private generation = 0;
  private failed = false;
  constructor(
    private readonly workspace: Workspace,
    private readonly bundled: string,
    private readonly emit: (delta: string) => void,
  ) {
    this.content = new ContentService(workspace);
    this.assets = new AssetService(workspace);
  }

  /** Imports a path selected by the native picker.
   * @param source - Host-selected file.
   * @returns Immutable asset location.
   * @throws If the file is invalid or already imported.
   */
  async importAsset(source: string) {
    return this.assets.import(source);
  }

  /** Stops chat before disposing or switching the host.
   * @returns Completion of all admitted operations.
   * @throws If session teardown fails.
   */
  async close() {
    this.generation++;
    const active = this.active;
    this.active = undefined;
    await active?.session.close();
  }

  private async send(agent: string, revision: string, prompt: string) {
    const key = agent + "/" + revision;
    if (this.active?.key !== key) {
      await this.close();
      const generation = this.generation;
      const reviewed = await packageDefinition(this.workspace, agent);
      if (reviewed.revision !== revision) {
        throw Error("Agent changed. Review its instructions again.");
      }
      const options = resolveAgentDefinition(reviewed.definition, "", { read: [], write: [] });
      const session = await openChatSession(agent, [
        this.workspace,
        { ...options, model: options.model as `${string}/${string}`, packageRevision: revision },
        (event) => {
          if (generation !== this.generation) {
            return;
          }
          if (event.type === "message_update" && event.event.type === "text-delta") {
            this.emit(event.event.delta);
          }
          if (event.type === "error" || (event.type === "agent_end" && event.reason === "error")) {
            this.failed = true;
          }
        },
      ]);
      if (generation !== this.generation) {
        await session.close();
        return;
      }
      this.active = { key, session };
    }
    this.failed = false;
    try {
      await this.active.session.send(prompt);
      if (this.failed) {
        throw Error("Failed turn");
      }
    } catch {
      await this.close();
      throw Error(
        "Chat stopped. Check the model credentials and Agent approval, then reopen the conversation.",
      );
    }
  }

  /** Dispatches a validated UI request with no arbitrary file or module access.
   * @param raw - Untrusted renderer message.
   * @returns Data for the current window.
   * @throws For invalid requests, conflicts or service failures.
   */
  async handle(raw: unknown): Promise<unknown> {
    const r = request.parse(raw);
    switch (r.op) {
      case "index":
        return {
          name: path.basename(this.workspace.root),
          theme: this.workspace.config.website.theme,
          tree: await this.content.tree(),
        };
      case "read":
        return this.content.read(r.id);
      case "create":
        return this.content.create(r);
      case "folder":
        return this.content.createFolder(r.folder, r.title);
      case "save":
        return this.content.update(r.id, r);
      case "assets":
        return this.assets.list();
      case "image": {
        const doc = await this.content.read(r.doc);
        const file = path.posix.join(path.posix.dirname(doc.path), decodeURIComponent(r.src));
        if (!/^assets\/images\/[^/]+\.(png|jpe?g|gif|webp|avif)$/i.test(file)) {
          return null;
        }
        const target = await safePath(this.workspace.root, file);
        if ((await stat(target)).size > 12000000) {
          return null;
        }
        const type = path.extname(file).slice(1).toLowerCase().replace(/^jpg$/, "jpeg");
        return "data:image/" + type + ";base64," + (await readFile(target)).toString("base64");
      }
      case "agents":
        return listAgents(this.workspace);
      case "install":
        return manageAgent(this.workspace, "install", path.join(this.bundled, r.name));
      case "manage":
        await this.close();
        return manageAgent(this.workspace, r.action, r.id);
      case "preview": {
        const agent = (await listAgents(this.workspace)).find((a) => a.id === r.id);
        if (!agent?.contributes.channels?.some((channel) => channel.id === r.key)) {
          throw Error("Channel unavailable");
        }
        return invokeContribution(this.workspace, r.id, r.key, r.body);
      }
      case "review":
        return packageDefinition(this.workspace, r.id);
      case "send":
        return this.send(r.id, r.revision, r.prompt);
      case "stop":
        return this.close();
    }
  }
}
