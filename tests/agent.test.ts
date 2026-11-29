import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Workspace, ContentService, AgentContentAccess } from "../packages/core/src/index.js";
import { createAgentSnapshot } from "../packages/agent/src/snapshot.js";
import { createContentTools } from "../packages/agent/src/tools.js";
import { runAgent } from "../packages/agent/src/runtime.js";

await test("Mastra read-only snapshot exposes only granted documents", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-agent-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = await Workspace.create(root, "Test");
  const content = new ContentService(workspace);
  const allowed = await content.create({ title: "Allowed", type: "article", body: "allowed text" });
  const hidden = await content.create({ title: "Hidden", type: "article", body: "secret text" });
  await fs.writeFile(path.join(root, ".env"), "SECRET=test");
  const access = new AgentContentAccess(workspace, { read: [allowed.id], write: [] });
  const snapshot = await createAgentSnapshot(access);
  try {
    assert.match(
      String(await snapshot.filesystem.readFile(allowed.path, { encoding: "utf-8" })),
      /allowed text/,
    );
    await assert.rejects(snapshot.filesystem.readFile(hidden.path));
    await assert.rejects(snapshot.filesystem.readFile(path.join(root, ".env")));
    await assert.rejects(snapshot.filesystem.writeFile(allowed.path, "tampered"));
    await assert.rejects(access.update(allowed.id, allowed.revision, "tampered"));
    await assert.rejects(access.read(hidden.id));
    await assert.rejects(access.create({ title: "Denied", type: "article" }));
    assert.ok(!("create_content" in createContentTools(access)));
    assert.equal((await content.read(allowed.id)).body, "allowed text");
  } finally {
    await snapshot.dispose();
  }
});

await test("embedded domain access enforces write grants and private creation", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-agent-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = await Workspace.create(root, "Test");
  const content = new ContentService(workspace);
  const existing = await content.create({ title: "Draft", type: "article", body: "old" });
  const access = new AgentContentAccess(workspace, {
    read: [],
    write: [existing.id],
    createFolder: "",
  });
  assert.equal((await access.update(existing.id, existing.revision, "new")).body, "new");
  await assert.rejects(access.update(existing.id, existing.revision, "stale"));
  const created = await access.create({ title: "New?", type: "article" });
  assert.equal(created.properties.visibility, "private");
  assert.equal((await access.read(created.id)).id, created.id);
  assert.ok("create_content" in createContentTools(access));
  await assert.rejects(
    runAgent(workspace, { model: "invalid", prompt: "task", grants: { read: [], write: [] } }),
    /provider\/model/,
  );
});
