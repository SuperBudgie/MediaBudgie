import { test } from "node:test";
import { Agent } from "@mastra/core/agent";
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

// The startup path must not regress to one full traversal per document.
await test("snapshot uses one scoped scan for multiple grants", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-scan-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = await Workspace.create(root, "Test");
  const content = new ContentService(workspace);
  const documents = [];
  for (let i = 0; i < 8; i++) {
    documents.push(await content.create({ title: "Document " + i, type: "article" }));
  }
  const grants = documents.slice(0, 5).map((doc) => doc.id);
  const access = new AgentContentAccess(workspace, { read: grants, write: [] });
  const scan = t.mock.method(ContentService.prototype, "readScoped");
  const tree = t.mock.method(ContentService.prototype, "tree");
  const read = t.mock.method(ContentService.prototype, "read");
  const snapshot = await createAgentSnapshot(access);
  try {
    assert.equal(scan.mock.callCount(), 1);
    assert.equal(tree.mock.callCount(), 0);
    assert.equal(read.mock.callCount(), 0);
    for (const doc of documents.slice(0, 5)) {
      await snapshot.filesystem.readFile(doc.path);
    }
    await assert.rejects(snapshot.filesystem.readFile(documents[5]!.path));
  } finally {
    await snapshot.dispose();
  }
});

await test("unrelated malformed Markdown does not block scoped reads or updates", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-invalid-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = await Workspace.create(root, "Test");
  const content = new ContentService(workspace);
  const doc = await content.create({ title: "Allowed", type: "article", body: "old" });
  const unrelated = await content.create({ title: "Unrelated", type: "article" });
  await fs.writeFile(path.join(root, unrelated.path), "---\ninvalid: [\n---\n");
  await assert.rejects(content.tree());
  const access = new AgentContentAccess(workspace, { read: [], write: [doc.id] });
  const snapshot = await createAgentSnapshot(access);
  try {
    assert.equal((await access.list()).length, 1);
    assert.equal((await access.read(doc.id)).body, "old");
    assert.equal((await access.update(doc.id, doc.revision, "new")).body, "new");
    await assert.rejects(snapshot.filesystem.readFile(unrelated.path));
  } finally {
    await snapshot.dispose();
  }
  const missing = new AgentContentAccess(workspace, { read: [unrelated.id], write: [] });
  await assert.rejects(createAgentSnapshot(missing), /Granted document unavailable/);
});

await test("scoped identity checks reject duplicates even with invalid metadata", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-duplicate-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = await Workspace.create(root, "Test");
  const content = new ContentService(workspace);
  const doc = await content.create({ title: "Allowed", type: "article" });
  const source = await fs.readFile(path.join(root, doc.path), "utf8");
  const duplicate = path.join(root, "content", "ZZ Duplicate.md");
  const access = new AgentContentAccess(workspace, { read: [], write: [doc.id] });
  await fs.writeFile(duplicate, source);
  await assert.rejects(createAgentSnapshot(access), /Duplicate granted document ID/);
  await fs.writeFile(duplicate, source.replace("type: article", "type: invalid"));
  await assert.rejects(createAgentSnapshot(access), /Duplicate granted document ID/);
  await assert.rejects(access.update(doc.id, doc.revision, "denied"));
  await fs.unlink(duplicate);
  await fs.writeFile(path.join(root, doc.path), source.replace("type: article", "type: invalid"));
  await assert.rejects(createAgentSnapshot(access));
});

await test("YAML aliases cannot hide a duplicate granted identity", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-alias-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = await Workspace.create(root, "Test");
  const content = new ContentService(workspace);
  const doc = await content.create({ title: "Allowed", type: "article" });
  const original = path.join(root, doc.path);
  const source = await fs.readFile(original, "utf8");
  const invalid = source.replace(
    "type: article",
    "type: article\nanchor: &value text\nother: *value",
  );
  const duplicate = path.join(root, "content", "ZZ Duplicate.md");
  const access = new AgentContentAccess(workspace, { read: [], write: [doc.id] });

  await fs.writeFile(duplicate, invalid);
  await assert.rejects(createAgentSnapshot(access), /Duplicate granted document ID/);
  await assert.rejects(access.read(doc.id), /Duplicate granted document ID/);
  await assert.rejects(
    access.update(doc.id, doc.revision, "denied"),
    /Duplicate granted document ID/,
  );
  assert.equal(await fs.readFile(original, "utf8"), source);

  // The result must be independent of which duplicate sorts first.
  await fs.writeFile(original, invalid);
  await fs.writeFile(duplicate, source);
  await assert.rejects(createAgentSnapshot(access), /Duplicate granted document ID/);
  await fs.unlink(duplicate);

  // Full validation continues to reject aliases in the sole granted document.
  await assert.rejects(access.read(doc.id), /alias/i);
  await assert.rejects(content.validate(), /alias/i);
});

await test("invalid UTF-8 is excluded only from scoped discovery", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-utf8-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = await Workspace.create(root, "Test");
  const content = new ContentService(workspace);
  const allowed = await content.create({ title: "Allowed", type: "article", body: "old" });
  const unrelated = await content.create({ title: "Unrelated", type: "article" });
  const invalidPath = path.join(root, unrelated.path);
  await fs.appendFile(invalidPath, Buffer.from([0xff, 0xfe]));
  const access = new AgentContentAccess(workspace, { read: [], write: [allowed.id] });

  const snapshot = await createAgentSnapshot(access);
  try {
    assert.equal((await access.list()).length, 1);
    assert.equal((await access.read(allowed.id)).body, "old");
    assert.equal((await access.update(allowed.id, allowed.revision, "new")).body, "new");
    await assert.rejects(snapshot.filesystem.readFile(unrelated.path));
  } finally {
    await snapshot.dispose();
  }
  await assert.rejects(content.tree(), /Invalid UTF-8/);
  await assert.rejects(content.validate(), /Invalid UTF-8/);
  const invalidGrant = new AgentContentAccess(workspace, { read: [unrelated.id], write: [] });
  await assert.rejects(createAgentSnapshot(invalidGrant), /Granted document unavailable/);
});

await test("scoped discovery still fails closed on unsafe filesystem entries", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-unsafe-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = await Workspace.create(root, "Test");
  const content = new ContentService(workspace);
  const allowed = await content.create({ title: "Allowed", type: "article" });
  const unrelated = await content.create({ title: "Unrelated", type: "article" });
  await fs.link(path.join(root, unrelated.path), path.join(root, "copy.md"));
  const access = new AgentContentAccess(workspace, { read: [allowed.id], write: [] });
  await assert.rejects(createAgentSnapshot(access), /Unsupported filesystem entry/);
});

await test("agent runtime defaults to a snapshot and requires explicit live editing", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-mode-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = await Workspace.create(root, "Mode");
  const content = new ContentService(workspace);
  const doc = await content.create({ title: "Granted", type: "article" });
  const options = {
    model: "openai/gpt-4.1-mini",
    prompt: "Read",
    grants: { read: [], write: [doc.id] },
  };
  const scan = t.mock.method(ContentService.prototype, "readScoped");
  const generate = t.mock.method(Agent.prototype, "generate", () => {
    throw new Error("Stop before model execution");
  });

  for (const flags of [
    { liveFilesystem: undefined },
    { liveFilesystem: false },
    { liveFilesystem: true },
    { liveFilesystem: true, nativeEdit: true },
  ]) {
    scan.mock.resetCalls();
    await assert.rejects(
      runAgent(workspace, { ...options, ...flags }),
      /Stop before model execution/,
    );
    assert.equal(scan.mock.callCount(), flags.liveFilesystem ? 0 : 1);
  }
  assert.equal(generate.mock.callCount(), 4);
  for (const flags of [{ nativeEdit: true }, { nativeEdit: true, liveFilesystem: false }]) {
    await assert.rejects(runAgent(workspace, { ...options, ...flags }), /Native editing requires/);
  }
  assert.equal(generate.mock.callCount(), 4);
});
