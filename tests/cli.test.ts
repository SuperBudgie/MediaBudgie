import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { Document } from "../packages/core/src/index.js";

const entry = fileURLToPath(new URL("../packages/cli/src/main.js", import.meta.url));

function cli(...args: string[]) {
  return spawnSync(process.execPath, [entry, ...args], { encoding: "utf8", timeout: 15000 });
}

function json<T>(...args: string[]): T {
  const result = cli(...args);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout) as T;
}

await test("CLI help, validation and JSON command flow", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-cli-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  assert.match(cli("--help").stdout, /content/);
  assert.match(cli("content", "create", "--help").stdout, /--title/);
  assert.notEqual(cli("content", "create", "--type", "bogus").status, 0);
  assert.notEqual(cli("tree", "--unknown").status, 0);
  json("init", root, "--name", "CLI");
  json("--workspace", root, "folder", "create", "--title", "Knowledge");
  const doc = json<Document>(
    "--workspace",
    root,
    "content",
    "create",
    "--title",
    "What is AI?",
    "--type",
    "article",
    "--folder",
    "Knowledge",
    "--body",
    "Draft",
  );
  assert.equal(doc.path, "content/Knowledge/What is AI%3F.md");
  const updated = json<Document>(
    "content",
    "update",
    "--workspace",
    root,
    "--id",
    doc.id,
    "--revision",
    doc.revision,
    "--body",
    "Updated",
  );
  assert.equal(updated.body, "Updated");
  assert.equal(json<{ valid: boolean }>("--workspace", root, "validate").valid, true);
});

await test("compiled MCP server works over stdio and respects repeated grants", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-stdio-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  json("init", root);
  const first = json<Document>(
    "--workspace",
    root,
    "content",
    "create",
    "--title",
    "First",
    "--type",
    "article",
  );
  const second = json<Document>(
    "--workspace",
    root,
    "content",
    "create",
    "--title",
    "Second",
    "--type",
    "article",
  );
  const hidden = json<Document>(
    "--workspace",
    root,
    "content",
    "create",
    "--title",
    "Hidden",
    "--type",
    "article",
  );
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry, "--workspace", root, "mcp", "--read", first.id, "--read", second.id],
    stderr: "pipe",
  });
  const client = new Client({ name: "cli-test", version: "1.0.0" });
  try {
    await client.connect(transport);
    const result = JSON.stringify(await client.callTool({ name: "list_content", arguments: {} }));
    assert.ok(result.includes(first.id));
    assert.ok(result.includes(second.id));
    assert.ok(!result.includes(hidden.id));
  } finally {
    await client.close();
  }
});
