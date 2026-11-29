import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { contentTypes, type AgentContentAccess } from "../../core/src/index.js";

async function guarded<T>(
  operation: () => Promise<T>,
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    return { ok: true, data: await operation() };
  } catch {
    // An agent must not receive host paths or details of ungranted files.
    return {
      ok: false,
      error:
        "Operation denied, invalid, unavailable, or revision conflict. Refresh granted content and retry.",
    };
  }
}

/**
 * Exposes domain operations without duplicating low-level filesystem tools.
 *
 * @param access - Scoped session shared with the native workspace view.
 * @returns Mastra tool definitions.
 */
export function createContentTools(access: AgentContentAccess) {
  const list = createTool({
    id: "list_content",
    description:
      "List granted documents with UUIDs and paths. Use native workspace tools for snapshot research.",
    inputSchema: z.object({}),
    execute: () => guarded(() => access.list()),
  });
  const read = createTool({
    id: "read_content",
    description:
      "Read a granted document and current revision. Use before updating; the native filesystem is a point-in-time snapshot.",
    inputSchema: z.object({ id: z.string().uuid() }),
    execute: ({ id }) => guarded(() => access.read(id)),
  });
  const update = createTool({
    id: "update_content",
    description:
      "Replace the Markdown body of a write-granted document at its current revision. No metadata or new local references.",
    inputSchema: z.object({
      id: z.string().uuid(),
      revision: z.string().regex(/^[a-f0-9]{64}$/),
      body: z.string(),
    }),
    execute: ({ id, revision, body }) => guarded(() => access.update(id, revision, body)),
  });
  const create = createTool({
    id: "create_content",
    description:
      "Create private content in the operator-granted folder. Do not include YAML frontmatter in the body.",
    inputSchema: z.object({
      title: z.string(),
      type: z.enum(contentTypes),
      body: z.string().optional(),
    }),
    execute: (input) => guarded(() => access.create(input)),
  });
  return {
    list_content: list,
    read_content: read,
    update_content: update,
    ...(access.canCreate() ? { create_content: create } : {}),
  };
}
