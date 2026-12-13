import * as fs from "node:fs/promises";
import { parseDocument } from "yaml";
import { z } from "zod";
import {
  decodeName,
  encodeName,
  portableKey,
  type AgentGrants,
  type Workspace,
} from "../../core/src/index.js";
import { readText, relativeParts, revisionOf, safePath } from "../../core/src/filesystem.js";
import type { AgentRunOptions } from "./runtime.js";

const folderSchema = z.string().refine((folder) => {
  try {
    for (const part of relativeParts(folder)) {
      if (part.startsWith(".")) {
        return false;
      }
      decodeName(part);
    }
    return true;
  } catch {
    return false;
  }
}, "Expected a canonical encoded folder relative to content");

const grantsSchema = z
  .object({
    read: z.array(z.string().uuid()).default([]),
    write: z.array(z.string().uuid()).default([]),
    createFolder: folderSchema.optional(),
  })
  .strict();

/** Version-one persistent Agent configuration; requested grants are a ceiling, not authority. */
export const agentDefinitionSchema = z
  .object({
    schema_version: z.literal(1),
    name: z.string().trim().min(1).max(120),
    model: z.string().regex(/^[^/\s]+\/[^\s]+$/),
    instructions: z
      .string()
      .max(32000)
      .refine((value) => Boolean(value.trim()), "Instructions cannot be empty"),
    filesystem: z.enum(["snapshot", "live", "live-edit"]).default("snapshot"),
    grants: grantsSchema.default({}),
  })
  .strict();

/** Validated definition selected by the trusted operator. */
export type AgentDefinition = z.infer<typeof agentDefinitionSchema>;

/** A validated definition and the revision of the source used to load it. */
export interface LoadedAgentDefinition {
  definition: AgentDefinition;
  revision: string;
}

/**
 * Loads a named workspace Agent definition without evaluating code or expanding aliases.
 *
 * @remarks Definitions can be synchronized as text. They never establish session
 * authority. Only an explicitly selected, canonical ASCII identifier is accepted.
 * @param workspace - Open local workspace.
 * @param id - Local definition name or qualified installed Agent ID.
 * @returns Validated Agent definition and its source revision.
 * @throws Error if the identifier, filesystem entry or schema is invalid.
 */
export async function loadAgentDefinition(
  workspace: Workspace,
  id: string,
): Promise<LoadedAgentDefinition> {
  if (id.includes(".")) {
    const { packageDefinition } = await import("./manager.js");
    return packageDefinition(workspace, id);
  }
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(id) || encodeName(id) !== id) {
    throw new Error("Invalid Agent definition identifier");
  }
  const name = id + ".yaml";
  const directory = await safePath(workspace.root, "agents");
  const matches = (await fs.readdir(directory)).filter(
    (entry) => portableKey(entry) === portableKey(name),
  );
  if (matches.length !== 1 || matches[0] !== name) {
    throw new Error("Agent definition unavailable or ambiguous");
  }
  const source = await readText(workspace.root, "agents/" + name);
  const yaml = parseDocument(source, {
    uniqueKeys: true,
  });
  if (yaml.errors.length) {
    throw new Error("Invalid Agent definition YAML");
  }
  return {
    definition: agentDefinitionSchema.parse(yaml.toJS({ maxAliasCount: 0 })),
    revision: revisionOf(source),
  };
}

/**
 * Resolves a saved definition against the operator's explicit session grants.
 *
 * @remarks No data access is granted by the definition itself. Requested
 * permissions outside its ceiling are rejected rather than silently widened.
 * A write grant implies read; the creation folder must match exactly. The
 * selected definition controls the existing supported filesystem profile.
 * @param definition - Saved Agent configuration.
 * @param prompt - Current user task.
 * @param approved - Explicit session grants supplied by a trusted caller.
 * @returns Options for the existing scoped Agent runtime.
 * @throws Error if configuration or approved grants exceed the requested scope.
 */
export function resolveAgentDefinition(
  definition: AgentDefinition,
  prompt: string,
  approved: AgentGrants,
): AgentRunOptions {
  const config = agentDefinitionSchema.parse(definition);
  const grants = grantsSchema.parse(approved);
  const readable = new Set([...config.grants.read, ...config.grants.write]);
  const writable = new Set(config.grants.write);
  if (
    grants.read.some((id) => !readable.has(id)) ||
    grants.write.some((id) => !writable.has(id)) ||
    (grants.createFolder !== undefined && grants.createFolder !== config.grants.createFolder)
  ) {
    throw new Error("Session grants exceed Agent definition scope");
  }
  return {
    name: config.name,
    instructions: config.instructions,
    model: config.model,
    prompt,
    grants,
    liveFilesystem: config.filesystem !== "snapshot",
    nativeEdit: config.filesystem === "live-edit",
  };
}
