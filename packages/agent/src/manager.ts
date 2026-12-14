import { z } from "zod";
import type { Workspace } from "../../core/src/index.js";
import { atomicWrite, readText, revisionOf, withWriteLock } from "../../core/src/filesystem.js";
import { packageSchema, readPackage, type AgentPackage } from "./manifest.js";
import { agentDefinitionSchema, type LoadedAgentDefinition } from "./definitions.js";

const file = "agents/.installed.json";
const catalogSchema = z
  .object({
    schema_version: z.literal(1),
    agents: z.array(
      z.object({ enabled: z.boolean(), ai: z.boolean(), data: packageSchema }).strict(),
    ),
  })
  .strict()
  .refine(
    ({ agents }) => new Set(agents.map((entry) => entry.data.manifest.id)).size === agents.length,
    "Duplicate installed Agent",
  );
type Catalog = z.infer<typeof catalogSchema>;

async function load(workspace: Workspace): Promise<{ catalog: Catalog; revision?: string }> {
  let text: string;
  try {
    text = await readText(workspace.root, file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { catalog: { schema_version: 1, agents: [] } };
    }
    throw error;
  }
  return { catalog: catalogSchema.parse(JSON.parse(text)), revision: revisionOf(text) };
}

function find(catalog: Catalog, id: string) {
  const entry = catalog.agents.find((agent) => agent.data.manifest.id === id);
  if (!entry) {
    throw new Error("Agent is not installed");
  }
  return entry;
}

/** Supported explicit package operations. AI settings leave manual contributions intact. */
export type AgentAction = "install" | "enable" | "disable" | "uninstall" | "ai-on" | "ai-off";

/**
 * Applies one change under the workspace lock. Never executes installed content.
 * @param workspace - Workspace owning the package snapshot.
 * @param action - Lifecycle change.
 * @param target - Source directory for installation, otherwise a qualified Agent ID.
 * @returns The completed operation and qualified Agent ID.
 * @throws If validation, dependency checks, locking or persistence fails.
 */
export async function manageAgent(workspace: Workspace, action: AgentAction, target: string) {
  const data = action === "install" ? await readPackage(target) : undefined;
  const id = data?.manifest.id ?? target;
  await withWriteLock(workspace.root, async () => {
    const { catalog, revision } = await load(workspace);
    if (data) {
      if (catalog.agents.some((entry) => entry.data.manifest.id === id)) {
        throw new Error("Agent already installed");
      }
      catalog.agents.push({ enabled: true, ai: Boolean(data.manifest.chat), data });
    } else {
      const entry = find(catalog, id);
      if (action === "disable" || action === "uninstall") {
        const providers = new Set(
          entry.data.manifest.contributes.storage?.map((item) => id + "." + item.id),
        );
        if (
          providers.size &&
          (await workspace.libraries()).some((lib) => providers.has(lib.provider))
        ) {
          throw new Error("Disconnect active storage before removing its Agent");
        }
        if (action === "uninstall") {
          catalog.agents = catalog.agents.filter((item) => item !== entry);
        } else {
          entry.enabled = false;
        }
      } else if (action === "enable") {
        entry.enabled = true;
      } else {
        if (!entry.data.manifest.chat) {
          throw new Error("Agent has no chat");
        }
        entry.ai = action === "ai-on";
      }
    }
    await atomicWrite(workspace.root, file, JSON.stringify(catalog, null, 2) + "\n", revision);
  });
  return { action, id };
}

/**
 * Lists identities and enabled contribution descriptors without loading Mastra.
 * @param workspace - Workspace whose catalog to inspect.
 * @returns Installed identities, chat availability and enabled contributions.
 * @throws If the catalog cannot be read or validated.
 */
export async function listAgents(workspace: Workspace) {
  const { catalog } = await load(workspace);
  return catalog.agents.map(({ enabled, ai, data: { manifest } }) => {
    const { chat, contributes, ...identity } = manifest;
    return {
      ...identity,
      enabled,
      supportsChat: Boolean(chat),
      chat: Boolean(enabled && ai && chat),
      contributes: enabled ? contributes : {},
    };
  });
}

/**
 * Resolves an enabled package from the current snapshot on each operation.
 * @param workspace - Workspace owning the installation.
 * @param id - Qualified Agent ID.
 * @returns Validated manifest and private skill texts.
 * @throws If the catalog is invalid or the Agent is absent or disabled.
 */
export async function enabledPackage(workspace: Workspace, id: string): Promise<AgentPackage> {
  const entry = find((await load(workspace)).catalog, id);
  if (!entry.enabled) {
    throw new Error("Agent disabled");
  }
  return entry.data;
}

/**
 * Binds approval to all installed data, including private skill contents.
 * @param workspace - Workspace owning the installation.
 * @param id - Qualified Agent ID.
 * @returns The resolved chat definition and the revision of the installed package.
 * @throws If the package is unavailable, chat is disabled or validation fails.
 */
export async function packageDefinition(
  workspace: Workspace,
  id: string,
): Promise<LoadedAgentDefinition> {
  const { data, enabled, ai } = find((await load(workspace)).catalog, id);
  const { manifest, skills } = data;
  if (!enabled || !ai || !manifest.chat) {
    throw new Error("Agent chat unavailable");
  }
  const { instructions, model, filesystem, grants } = manifest.chat;
  return {
    definition: agentDefinitionSchema.parse({
      schema_version: 1,
      name: manifest.name,
      model,
      filesystem,
      grants,
      instructions: [instructions, ...skills].join("\n\n"),
    }),
    revision: revisionOf(JSON.stringify(data)),
  };
}
