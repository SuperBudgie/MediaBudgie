import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createProgram } from "../packages/cli/src/program.js";
import type { Document, MoveResult } from "../packages/core/src/index.js";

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
  assert.doesNotMatch(cli("--help").stdout, /\btransaction\b/);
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
  const incoming = json<Document>(
    "--workspace",
    root,
    "content",
    "create",
    "--title",
    "Index",
    "--type",
    "article",
    "--body",
    "[Guide](Knowledge/What%20is%20AI%253F.md)",
  );
  const backlinks = json<{ documentId: string; documentPath: string }[]>(
    "--workspace",
    root,
    "reference",
    "backlinks",
    "--target",
    doc.path,
  );
  assert.equal(backlinks.length, 1);
  assert.equal(backlinks[0]!.documentId, incoming.id);
  assert.equal(backlinks[0]!.documentPath, incoming.path);
  assert.doesNotMatch(cli("reference", "--help").stdout, /plan-move/);
  assert.equal(
    json<Document>("--workspace", root, "content", "read", "--id", doc.id).path,
    doc.path,
  );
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

await test("agent CLI flags preserve snapshot default and explicit mode selection", async () => {
  const cases: { flags: string[]; live: boolean; edit: boolean }[] = [
    { flags: [], live: false, edit: false },
    { flags: ["--live-filesystem"], live: true, edit: false },
    { flags: ["--no-live-filesystem"], live: false, edit: false },
    { flags: ["--live-filesystem", "--native-edit"], live: true, edit: true },
    { flags: ["--native-edit"], live: false, edit: true },
  ];
  for (const { flags, live, edit } of cases) {
    const program = createProgram();
    const run = program.commands
      .find((command) => command.name() === "agent")!
      .commands.find((command) => command.name() === "run")!;
    let invoked = false;
    run.action(() => {
      invoked = true;
      const options = run.opts<{ liveFilesystem: boolean; nativeEdit?: boolean }>();
      assert.equal(options.liveFilesystem, live);
      assert.equal(options.nativeEdit ?? false, edit);
    });
    await program.parseAsync(["agent", "run", "task", "--model", "openai/gpt-4.1-mini", ...flags], {
      from: "user",
    });
    assert.ok(invoked);
  }
});

await test("CLI validate reports the referring document and missing link", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-cli-links-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  json("init", root);
  const link = "Missing%20page.md#intro";
  const doc = json<Document>(
    "--workspace",
    root,
    "content",
    "create",
    "--title",
    "Guide",
    "--type",
    "article",
    "--body",
    `[Missing](${link})`,
  );
  const result = cli("--workspace", root, "validate");
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr.trim(), `Missing reference "${link}" in "${doc.path}"`);
});

await test("CLI native document and folder relocation", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-cli-move-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  json("init", root);
  json("--workspace", root, "folder", "create", "--title", "Guides");
  const doc = json<Document>(
    "--workspace",
    root,
    "content",
    "create",
    "--title",
    "Guide",
    "--type",
    "article",
    "--body",
    "[Missing](Missing.md)",
  );
  const moved = json<Document & MoveResult>(
    "--workspace",
    root,
    "content",
    "move",
    "--id",
    doc.id,
    "--expected-path",
    doc.path,
    "--revision",
    doc.revision,
    "--folder",
    "Guides",
    "--title",
    "New guide",
  );
  assert.equal(moved.path, "content/Guides/New guide.md");
  assert.equal(moved.pathConfirmed, true);
  assert.equal(moved.revision, doc.revision);
  assert.equal(moved.body, doc.body);
  assert.notEqual(
    cli(
      "--workspace",
      root,
      "content",
      "move",
      "--id",
      doc.id,
      "--expected-path",
      doc.path,
      "--revision",
      doc.revision,
      "--title",
      "Stale",
    ).status,
    0,
  );
  assert.deepEqual(
    json<MoveResult>(
      "--workspace",
      root,
      "folder",
      "move",
      "--path",
      "content/Guides",
      "--title",
      "Archive",
    ),
    { path: "content/Archive", pathConfirmed: true },
  );
  assert.equal(
    json<Document>("--workspace", root, "content", "read", "--id", doc.id).path,
    "content/Archive/New guide.md",
  );
});

await test("CLI copies documents and folders without sharing identities", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-cli-copy-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  json("init", root);
  json("--workspace", root, "folder", "create", "--title", "Guides");
  const doc = json<Document>(
    "--workspace",
    root,
    "content",
    "create",
    "--title",
    "Guide",
    "--type",
    "article",
    "--folder",
    "Guides",
  );
  const copied = json<Document & { pathConfirmed: boolean }>(
    "--workspace",
    root,
    "content",
    "copy",
    "--id",
    doc.id,
    "--expected-path",
    doc.path,
    "--revision",
    doc.revision,
    "--title",
    "Copy",
  );
  assert.equal(copied.path, "content/Guides/Copy.md");
  assert.equal(copied.pathConfirmed, true);
  assert.notEqual(copied.id, doc.id);
  assert.deepEqual(
    json<{ path: string; pathConfirmed: boolean; documents: number }>(
      "--workspace",
      root,
      "folder",
      "copy",
      "--path",
      "content/Guides",
      "--title",
      "Archive",
    ),
    { path: "content/Archive", pathConfirmed: true, documents: 2 },
  );
  assert.equal(
    json<Document>("--workspace", root, "content", "read", "--id", doc.id).path,
    doc.path,
  );
});
