import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { ContentService, contentTypes, type Workspace } from "../../core/src/index.js";

/**
 * Operator-authorized grants for a single MCP session.
 */
export interface AgentGrants {
  /** Document UUIDs granted read access. */
  read: string[];
  /** Document UUIDs granted read and body-write access. */
  write: string[];
  /** Encoded creation directory relative to content. */
  createFolder?: string;
}

/**
 * Creates an MCP server with scoped content tools.
 *
 * @param workspace - Validated workspace.
 * @param grants - Explicit document and optional creation grants.
 * @returns Unconnected MCP server.
 */
export function createMcpServer(workspace: Workspace, grants: AgentGrants): McpServer {
  const content = new ContentService(workspace);
  const writable = new Set(grants.write);
  const readable = new Set([...grants.read, ...grants.write]);
  const server = new McpServer({ name: "mediabudgie", version: "0.1.0" });
  const result = (data: unknown) => ({
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
  });
  const guarded = async (operation: () => Promise<unknown>) => {
    try {
      return result(await operation());
    } catch {
      return {
        isError: true,
        ...result({
          error:
            "Operation denied, invalid, unavailable, or revision conflict. Refresh granted content and retry.",
        }),
      };
    }
  };
  server.tool(
    "list_content",
    "List only documents granted to this MCP session. No ungranted folders or documents are disclosed.",
    {},
    async () =>
      guarded(async () =>
        (await content.tree()).filter(
          (entry) => entry.kind === "document" && readable.has(entry.id),
        ),
      ),
  );
  server.tool(
    "read_content",
    "Read a granted Markdown document and its revision.",
    { id: z.string().uuid() },
    async ({ id }) =>
      guarded(async () => {
        if (!readable.has(id)) {
          throw new Error("Denied");
        }
        return content.read(id);
      }),
  );
  server.tool(
    "update_content",
    "Replace the Markdown body of a write-granted document using its current revision. Existing local references may be preserved; new local references and property edits are not granted.",
    {
      id: z.string().uuid(),
      revision: z.string().regex(/^[a-f0-9]{64}$/),
      body: z.string(),
    },
    async ({ id, revision, body }) =>
      guarded(async () => {
        if (!writable.has(id)) {
          throw new Error("Denied");
        }
        return content.update(id, { revision, body, agent: true });
      }),
  );
  if (grants.createFolder !== undefined) {
    server.tool(
      "create_content",
      "Create a private document only in the folder granted by the server operator. The new document is writable for this session.",
      {
        title: z.string(),
        type: z.enum(contentTypes),
        body: z.string().optional(),
      },
      async ({ title, type, body }) =>
        guarded(async () => {
          const doc = await content.create({
            title,
            type,
            body,
            folder: grants.createFolder,
            agent: true,
          });
          readable.add(doc.id);
          writable.add(doc.id);
          return doc;
        }),
    );
  }
  return server;
}

/**
 * Connects a scoped MCP server over standard input and output.
 *
 * @param workspace - Validated workspace.
 * @param grants - Operator-authorized session grants.
 * @returns Promise resolving when the transport connects.
 */
export async function runMcp(workspace: Workspace, grants: AgentGrants): Promise<void> {
  const server = createMcpServer(workspace, grants);
  await server.connect(new StdioServerTransport());
}
