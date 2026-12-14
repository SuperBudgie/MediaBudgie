import type { createAgentSession } from "./session.js";
import type { Workspace } from "../../core/src/index.js";
import type { AgentManifest } from "./manifest.js";
import { enabledPackage, packageDefinition } from "./manager.js";

/** Trusted host implementations receive only the input of an explicit manual action. */
export interface Agent {
  createSession?: typeof createAgentSession;
  activate?(): Promise<void>;
  handlers?: Partial<
    Record<keyof AgentManifest["contributes"], ReadonlyMap<string, (input: string) => unknown>>
  >;
  deactivate?(): Promise<void>;
}

/** Runs the reviewed private instructions through the existing scoped Mastra session. */
export class SkillsAgent implements Agent {
  /**
   * Starts a conversation only when the host explicitly requests chat.
   * @param args - Workspace, approved launch settings and event listener.
   * @returns A scoped Mastra session owned by the caller.
   * @throws If launch settings are invalid or session startup fails.
   */
  async createSession(...args: Parameters<typeof createAgentSession>) {
    const runtime = await import("./session.js");
    return runtime.createAgentSession(...args);
  }
}

/** Host-owned factories. Workspace packages cannot supply executable modules. */
export type AgentFactories = ReadonlyMap<string, () => Promise<Agent>>;

const examples: AgentFactories = new Map([
  [
    "superbudgie.wechat",
    async () => (await import("../../../agents/wechat/index.js")).createAgent(),
  ],
  ["superbudgie.s3", async () => (await import("../../../agents/s3/index.js")).createAgent()],
]);

/**
 * Activates one trusted provider for one CLI operation and releases it on failure or success.
 * @param workspace - Current workspace.
 * @param id - Qualified Agent identifier.
 * @param key - Package-local contribution ID.
 * @param input - Explicit user input only.
 * @param factories - Trusted host bindings, independent of package data.
 * @returns Serializable output of the selected handler.
 * @throws If the contribution is unavailable or its implementation fails.
 */
export async function invokeContribution(
  workspace: Workspace,
  id: string,
  key: string,
  input: string,
  factories = examples,
): Promise<unknown> {
  const { manifest } = await enabledPackage(workspace, id);
  const entries = manifest.contributes;
  if (Object.values(entries).every((items) => !items.some((item) => item.id === key))) {
    throw new Error("Unknown contribution");
  }
  const setting = entries.configuration?.find((item) => item.id === key);
  if (setting) {
    return setting.default;
  }
  const factory = factories.get(id);
  if (!factory) {
    throw new Error("No trusted implementation installed");
  }
  const agent = await factory();
  try {
    await agent.activate?.();
    for (const kind of ["channels", "commands", "views", "storage"] as const) {
      if (entries[kind]?.some((entry) => entry.id === key)) {
        const handler = agent.handlers?.[kind]?.get(key);
        if (handler) {
          return await handler(input);
        }
      }
    }
    throw new Error("No handler for declared contribution");
  } finally {
    await agent.deactivate?.();
  }
}

/**
 * Starts a trusted chat implementation with already reviewed options.
 * The caller owns session closure. Activation cleanup runs once even if startup fails.
 * @param id - Local definition name or qualified installed Agent ID.
 * @param args - Workspace, reviewed launch settings and trusted event listener.
 * @param factories - Host-supplied implementations keyed by Agent ID.
 * @returns A session that rechecks installed package approval before each turn.
 * @throws If approval, activation or session creation fails.
 */
export async function openChatSession(
  id: string,
  args: Parameters<typeof createAgentSession>,
  factories = examples,
) {
  async function checkApproval() {
    if (id.includes(".")) {
      const { revision } = await packageDefinition(args[0], id);
      if (revision !== args[1].packageRevision) {
        throw new Error("Agent package changed; review it again");
      }
    }
  }
  await checkApproval();
  const factory = factories.get(id);
  const agent: Agent = factory ? await factory() : new SkillsAgent();
  try {
    await agent.activate?.();
    const session = await (agent.createSession
      ? agent.createSession(...args)
      : new SkillsAgent().createSession(...args));
    let closing: Promise<void> | undefined;
    async function dispose() {
      try {
        await session.close();
      } finally {
        await agent.deactivate?.();
      }
    }
    const close = () => (closing ??= dispose());
    return {
      async send(prompt: string) {
        if (closing) {
          throw new Error("Agent session closed");
        }
        try {
          await checkApproval();
        } catch (error) {
          // Keep the approval failure primary. Explicit close still reports cleanup errors.
          await close().catch(() => {});
          throw error;
        }
        if (closing) {
          throw new Error("Agent session closed");
        }
        return session.send(prompt);
      },
      close,
    };
  } catch (error) {
    await agent.deactivate?.();
    throw error;
  }
}
