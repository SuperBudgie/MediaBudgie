import { randomUUID } from "node:crypto";
import { Agent } from "@mastra/core/agent";
import {
  AgentController,
  type AgentControllerEvent,
  type Session,
} from "@mastra/core/agent-controller";
import { InMemoryStore } from "@mastra/core/storage";
import type { ToolAction, ToolExecuteCallContext, ToolExecutionContext } from "@mastra/core/tools";
import {
  createWorkspaceTools,
  WORKSPACE_TOOLS,
  Workspace as MastraWorkspace,
} from "@mastra/core/workspace";
import { Memory } from "@mastra/memory";
import { AgentContentAccess, type Workspace } from "../../core/src/index.js";
import { MediaBudgieFilesystem } from "./filesystem.js";
import { createLiveFilesystemTools } from "./filesystem-tools.js";
import { createAgentSnapshot } from "./snapshot.js";
import { createContentTools } from "./tools.js";
import { agentInstructions, type AgentRunOptions } from "./runtime.js";

type ExecutableTool = Omit<ToolAction<unknown, unknown>, "execute"> & {
  execute(input: unknown, context: ToolExecuteCallContext<ToolExecutionContext>): Promise<unknown>;
};

/** Trusted launch options. CLI launches resolve the reviewed definition before constructing these. */
export type AgentSessionOptions = Omit<AgentRunOptions, "prompt" | "model"> & {
  /** Reviewed package hash for installed chat sessions. */
  packageRevision?: string;
  model: ConstructorParameters<typeof Agent>[0]["model"];
};

/** A single approved native conversation; no raw controller, thread or provider escapes. */
export interface AgentSession {
  /**
   * Sends one turn and streams events to the registered listener.
   * @param prompt - Nonempty user message.
   * @returns A promise that settles when the native turn finishes.
   * @throws For empty input, a busy or closed session, or a rejected native send.
   */
  send(prompt: string): Promise<void>;
  /**
   * Stops accepting work and waits for admitted operations before releasing resources.
   * @returns The same cleanup promise on repeated calls.
   * @throws If session teardown fails.
   */
  close(): Promise<void>;
}

/**
 * Starts one process-local Mastra conversation with fixed, explicitly approved grants.
 *
 * @remarks No history resume, model switching, subagents or raw workspace mount.
 * Events are for a trusted host, not a model. Closing rejects new tools and waits
 * for admitted operations before disposing the workspace; completed edits remain.
 * @param workspace - Validated workspace.
 * @param options - Trusted model, instructions, profile and approved grants.
 * @param onEvent - Native events for the trusted presentation layer.
 * @returns A bounded send/close interface over the native Session.
 */
export async function createAgentSession(
  workspace: Workspace,
  options: AgentSessionOptions,
  onEvent: (event: AgentControllerEvent) => void,
): Promise<AgentSession> {
  if (typeof options.model === "string" && !/^[^/\s]+\/[^\s]+$/.test(options.model)) {
    throw new Error("Provide a provider/model identifier");
  }
  if (options.nativeEdit && !options.liveFilesystem) {
    throw new Error("Native editing requires the live filesystem");
  }
  const access = new AgentContentAccess(workspace, options.grants);
  const filesystem = options.liveFilesystem
    ? new MediaBudgieFilesystem(access, options.nativeEdit)
    : undefined;
  const snapshot = filesystem ? undefined : await createAgentSnapshot(access);
  const view = snapshot?.workspace ?? new MastraWorkspace({ filesystem });
  let accepting = true;
  const admitted = new Set<Promise<unknown>>();
  let controller: AgentController | undefined;
  let session: Session | undefined;
  let unsubscribe: (() => void) | undefined;
  let pending: Promise<void> | undefined;
  let closing: Promise<void> | undefined;
  const id = randomUUID();

  async function dispose(): Promise<void> {
    accepting = false;
    try {
      if (session) {
        await session.abort();
        await controller?.deleteSession({ sessionId: id });
      }
    } finally {
      unsubscribe?.();
      // A late tool invocation cannot enter the gate. Previously admitted
      // domain operations are allowed to finish; cancellation is not rollback.
      await Promise.allSettled([...admitted]);
      await pending?.catch(() => {});
      try {
        await controller?.destroy();
      } finally {
        if (snapshot) {
          await snapshot.dispose();
        } else {
          await view.destroy();
        }
      }
    }
  }

  try {
    const native = filesystem
      ? await createLiveFilesystemTools(view, filesystem)
      : await createWorkspaceTools(view);
    const nativeNames: string[] = [
      WORKSPACE_TOOLS.FILESYSTEM.READ_FILE,
      WORKSPACE_TOOLS.FILESYSTEM.LIST_FILES,
      WORKSPACE_TOOLS.FILESYSTEM.FILE_STAT,
      WORKSPACE_TOOLS.FILESYSTEM.GREP,
    ];
    if (options.nativeEdit) {
      nativeNames.push(WORKSPACE_TOOLS.FILESYSTEM.EDIT_FILE);
    }
    const tools: Record<string, ExecutableTool> = {};
    const add = (name: string, value: unknown, isNative: boolean) => {
      const tool = value as ExecutableTool | undefined;
      if (!tool?.execute) {
        throw new Error("Required Agent tool unavailable: " + name);
      }
      tools[name] = {
        ...tool,
        execute(input, context) {
          if (!accepting) {
            return Promise.reject(new Error("Agent session closed"));
          }
          const operation = Promise.resolve().then(() =>
            tool.execute.call(tool, input, isNative ? { ...context, workspace: view } : context),
          );
          admitted.add(operation);
          return operation.finally(() => {
            admitted.delete(operation);
          });
        },
      };
    };
    for (const [name, tool] of Object.entries(createContentTools(access))) {
      add(name, tool, false);
    }
    for (const name of nativeNames) {
      add(name, native[name], true);
    }
    const names = Object.keys(tools);
    const storage = new InMemoryStore({ id });
    const memory = new Memory({
      storage,
      options: {
        lastMessages: 40,
        semanticRecall: false,
        workingMemory: { enabled: false },
        observationalMemory: false,
        generateTitle: false,
      },
    });
    const agent = new Agent({
      id: "mediabudgie-" + id,
      name: options.name ?? "MediaBudgie",
      model: options.model,
      instructions: agentInstructions(options),
      tools,
    });
    controller = new AgentController({
      id,
      storage,
      memory,
      agent,
      modes: [{ id: "author", name: "Author", availableTools: names }],
      defaultModeId: "author",
      initialState: {
        permissionRules: {
          categories: {},
          tools: Object.fromEntries(names.map((name) => [name, "allow"])),
        },
      },
      maxSteps: 12,
      registerAgents: false,
      modelFallbacks: false,
      disableBuiltinTools: [
        "ask_user",
        "submit_plan",
        "task_write",
        "task_update",
        "task_complete",
        "task_check",
        "subagent",
      ],
    });
    await controller.init();
    session = await controller.createSession({
      id,
      resourceId: id,
      ownerId: id,
      resumeLatestThread: false,
    });
    const active = session;
    unsubscribe = active.subscribe(onEvent);
    return {
      async send(prompt) {
        if (!accepting || pending || !prompt.trim()) {
          throw new Error("Agent session closed, busy or empty prompt");
        }
        pending = active.sendMessage({ content: prompt });
        try {
          await pending;
        } finally {
          pending = undefined;
        }
      },
      close() {
        return (closing ??= dispose());
      },
    };
  } catch (error) {
    await dispose();
    throw error;
  }
}
