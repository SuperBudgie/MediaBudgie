import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { LocalFilesystem, Workspace as MastraWorkspace } from "@mastra/core/workspace";
import { newMarkdown, type AgentContentAccess } from "../../core/src/index.js";

/** A temporary, filtered Mastra filesystem view. */
export interface AgentSnapshot {
  filesystem: LocalFilesystem;
  workspace: MastraWorkspace;
  dispose(): Promise<void>;
}

/**
 * Creates a read-only view containing copies of granted documents only.
 *
 * @remarks No source workspace mount, Git history, assets, configuration, secrets
 * or shell sandbox is exposed. Copies are point-in-time; use domain read tools
 * for current revisions. Host processes with unrestricted access remain trusted.
 * @param access - Shared scoped content session.
 * @returns Snapshot and explicit cleanup function.
 */
export async function createAgentSnapshot(access: AgentContentAccess): Promise<AgentSnapshot> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-agent-"));
  try {
    for (const entry of await access.list()) {
      const doc = await access.read(entry.id);
      const target = path.join(root, ...doc.path.split("/"));
      await fs.mkdir(path.dirname(target), { recursive: true });
      // Reconstruct validated Markdown, not symlinks or unrestricted file copies.
      await fs.writeFile(target, newMarkdown(doc.properties, doc.body), {
        flag: "wx",
        mode: 0o600,
      });
    }
    const filesystem = new LocalFilesystem({ basePath: root, readOnly: true, contained: true });
    const workspace = new MastraWorkspace({ filesystem });
    return {
      filesystem,
      workspace,
      async dispose() {
        try {
          await workspace.destroy();
        } finally {
          await fs.rm(root, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    await fs.rm(root, { recursive: true, force: true });
    throw error;
  }
}
