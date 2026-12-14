import { createInterface } from "node:readline";
import type { Workspace } from "../../core/src/index.js";
import { openChatSession } from "../../agent/src/contributions.js";
import type { AgentSessionOptions } from "../../agent/src/session.js";

/**
 * Presents a single native Agent session in the terminal.
 *
 * @param id - Reviewed definition or Agent ID.
 * @param workspace - Validated workspace.
 * @param options - Reviewed launch settings and explicit grants.
 */
export async function chat(
  id: string,
  workspace: Workspace,
  options: AgentSessionOptions,
): Promise<void> {
  let failed = false;
  const session = await openChatSession(id, [
    workspace,
    options,
    (event) => {
      switch (event.type) {
        case "message_update":
          if (event.event.type === "text-delta") {
            process.stdout.write(event.event.delta);
          }
          break;
        case "tool_start":
          process.stderr.write("\n[Tool: " + event.toolName + "]\n");
          break;
        case "tool_end":
          if (event.isError) {
            process.stderr.write("\n[Tool failed]\n");
          }
          break;
        case "error":
          failed = true;
          break;
        case "agent_end":
          process.stdout.write("\n");
          if (event.reason === "error") {
            failed = true;
          } else if (event.reason && event.reason !== "complete") {
            process.stderr.write("[Agent " + event.reason + "]\n");
          }
          break;
      }
    },
  ]);
  const terminal = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const lines = createInterface({ input: process.stdin, output: process.stdout, terminal });
  let interrupted = false;
  const interrupt = () => {
    interrupted = true;
    lines.close();
    void session.close().catch(() => {});
  };
  process.on("SIGINT", interrupt);
  lines.on("SIGINT", interrupt);
  let completed = false;
  try {
    if (terminal) {
      lines.setPrompt("You: ");
      lines.prompt();
    }
    for await (const line of lines) {
      if (interrupted || line.trim() === "/exit") {
        break;
      }
      if (line.trim()) {
        await session.send(line);
        if (failed && !interrupted) {
          process.stderr.write("[Agent error]\n");
          process.exitCode = 1;
          break;
        }
      }
      if (terminal && !interrupted) {
        lines.prompt();
      }
    }
    completed = true;
  } finally {
    process.off("SIGINT", interrupt);
    lines.close();
    // A previously rejected close must not replace the original turn failure.
    if (completed) {
      await session.close();
    } else {
      await session.close().catch(() => {});
    }
    if (interrupted) {
      process.exitCode = 130;
    }
  }
}
