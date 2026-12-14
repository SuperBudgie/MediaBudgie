import { lstat } from "node:fs/promises";
import { resolve } from "node:path";
import { parseDocument } from "yaml";
import { z } from "zod";
import { readText, safePath } from "../../core/src/filesystem.js";
import { agentDefinitionSchema } from "./definitions.js";

const key = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/);
const label = z.string().trim().min(1).max(120);
const item = z.object({ id: key, title: label }).strict();
const contributions = z
  .object({
    channels: z.array(item.extend({ contentTypes: z.array(key).min(1) })).optional(),
    storage: z.array(item).optional(),
    commands: z.array(item).optional(),
    views: z.array(item.extend({ location: z.enum(["sidebar", "panel"]) })).optional(),
    configuration: z.array(item.extend({ default: label })).optional(),
  })
  .strict();

const manifestSchema = z
  .object({
    schema_version: z.literal(1),
    id: z.string().regex(/^[a-z][a-z0-9-]{0,47}\.[a-z][a-z0-9-]{0,47}$/),
    version: z.string().regex(/^\d+\.\d+\.\d+$/),
    name: label,
    description: z.string().max(512),
    avatar: z.string().min(1).max(16),
    chat: agentDefinitionSchema
      .omit({ schema_version: true, name: true })
      .extend({
        skills: z.array(key).max(16).default([]),
      })
      .optional(),
    contributes: contributions.default({}),
  })
  .strict()
  .superRefine((manifest, ctx) => {
    const ids = Object.values(manifest.contributes)
      .flat()
      .map((entry) => entry.id);
    const skills = manifest.chat?.skills ?? [];
    if (
      (!manifest.chat && !ids.length) ||
      new Set(ids).size !== ids.length ||
      new Set(skills).size !== skills.length
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Expected capabilities with unique local identifiers",
      });
    }
  });

/** Declarative identity and contribution metadata. No module paths are accepted. */
export type AgentManifest = z.infer<typeof manifestSchema>;

/** Validates a complete, portable snapshot including the exact private skill texts. */
export const packageSchema = z
  .object({
    manifest: manifestSchema,
    skills: z.array(z.string().trim().min(1).max(32000)).max(16),
  })
  .strict()
  .superRefine(({ manifest, skills }, ctx) => {
    if (
      skills.length !== (manifest.chat?.skills.length ?? 0) ||
      [manifest.chat?.instructions ?? "", ...skills].join("\n\n").length > 32000
    ) {
      ctx.addIssue({ code: "custom", message: "Invalid or oversized Agent instructions" });
    }
  });

/** Installed package data, independent of its original directory. */
export type AgentPackage = z.infer<typeof packageSchema>;

async function source(root: string, file: string) {
  const stat = await lstat(await safePath(root, file));
  if (!stat.isFile() || stat.size > 131072) {
    throw new Error("Expected a small Agent text file");
  }
  return readText(root, file);
}

/**
 * Reads only the manifest and explicitly named skill documents.
 * @param directory - Operator-selected package directory.
 * @returns Validated data without executable entries or ambient grants.
 */
export async function readPackage(directory: string): Promise<AgentPackage> {
  const root = resolve(directory);
  if (!(await lstat(root)).isDirectory()) {
    throw new Error("Expected an Agent directory");
  }
  const yaml = parseDocument(await source(root, "agent.yaml"));
  if (yaml.errors.length || yaml.warnings.length) {
    throw new Error("Invalid Agent manifest YAML");
  }
  const manifest = manifestSchema.parse(yaml.toJS({ maxAliasCount: 0 }));
  const skills = await Promise.all(
    (manifest.chat?.skills ?? []).map((id) => source(root, "skills/" + id + "/SKILL.md")),
  );
  return packageSchema.parse({ manifest, skills });
}
