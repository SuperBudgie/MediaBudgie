import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Workspace, ContentService } from "../packages/core/src/index.js";
import { createMcpServer } from "../packages/cli/src/mcp.js";

await test("MCP default deny and explicit read/write grants", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-mcp-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = await Workspace.create(root, "MCP test");
  const service = new ContentService(workspace);
  const readable = await service.create({ title: "Read only", type: "article", body: "readable" });
  const writable = await service.create({ title: "Writable", type: "article", body: "old" });
  const hidden = await service.create({
    title: "Hidden secret",
    type: "article",
    body: "private secret",
  });
  const server = createMcpServer(workspace, { read: [readable.id], write: [writable.id] });
  const client = new Client({ name: "test", version: "1.0.0" });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  t.after(async () => {
    await client.close();
    await server.close();
  });
  await server.connect(st);
  await client.connect(ct);
  const tools = await client.listTools();
  assert.ok(!tools.tools.some((tool) => tool.name === "create_content"));
  const list = await client.callTool({ name: "list_content", arguments: {} });
  assert.ok(JSON.stringify(list).includes(writable.id));
  assert.ok(!JSON.stringify(list).includes(hidden.id));
  assert.ok(!JSON.stringify(list).includes("Hidden secret"));
  const denied = await client.callTool({ name: "read_content", arguments: { id: hidden.id } });
  assert.equal(denied.isError, true);
  const readOnly = await client.callTool({
    name: "update_content",
    arguments: { id: readable.id, revision: readable.revision, body: "denied" },
  });
  assert.equal(readOnly.isError, true);
  const result = await client.callTool({
    name: "update_content",
    arguments: { id: writable.id, revision: writable.revision, body: "new" },
  });
  assert.notEqual(result.isError, true);
  assert.equal((await service.read(writable.id)).body, "new");
});
