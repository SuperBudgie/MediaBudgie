import type { ToolAction, ToolExecuteCallContext, ToolExecutionContext } from "@mastra/core/tools";
import { createWorkspaceTools, WORKSPACE_TOOLS, type Workspace } from "@mastra/core/workspace";
import type { MediaBudgieFilesystem } from "./filesystem.js";

type NativeTool = Omit<ToolAction<unknown, unknown>, "execute"> & {
  execute(input: unknown, context: ToolExecuteCallContext<ToolExecutionContext>): Promise<unknown>;
};

/**
 * Binds the supported native Mastra read tools to a fresh view per invocation.
 *
 * @remarks Register these explicitly rather than enabling automatic workspace
 * tool discovery on the Agent. Otherwise unwrapped calls could bypass the
 * operation scope. The explicit allowlist also excludes future mutation tools.
 * @param workspace - Mastra workspace backed by the authorized provider.
 * @param filesystem - The provider installed on that workspace.
 * @returns Native tool definitions with their original schemas and scoped execution.
 * @throws Error if the workspace or required SDK tools are incompatible.
 */
export async function createLiveFilesystemTools(
  workspace: Workspace,
  filesystem: MediaBudgieFilesystem,
): Promise<Record<string, NativeTool>> {
  if (workspace.filesystem !== filesystem) {
    throw new Error("Invalid live workspace provider");
  }
  const native: Record<string, NativeTool> = await createWorkspaceTools(workspace);
  const names = [
    WORKSPACE_TOOLS.FILESYSTEM.READ_FILE,
    WORKSPACE_TOOLS.FILESYSTEM.LIST_FILES,
    WORKSPACE_TOOLS.FILESYSTEM.FILE_STAT,
    WORKSPACE_TOOLS.FILESYSTEM.GREP,
  ];
  const scoped: Record<string, NativeTool> = {};
  for (const name of names) {
    const tool = native[name];
    const execute = tool?.execute;
    if (!execute) {
      throw new Error("Required native filesystem tool unavailable: " + name);
    }
    scoped[name] = {
      ...tool,
      execute: (input, context) =>
        filesystem.withView(() => execute.call(tool, input, { ...context, workspace })),
    };
  }
  return scoped;
}
