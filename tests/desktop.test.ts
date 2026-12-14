import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ContentService, Workspace } from "../packages/core/src/index.js";
import { DesktopHost } from "../packages/desktop/src/host.js";

async function fixture(t: TestContext) {
  const root = await mkdtemp(path.join(os.tmpdir(), "desktop-test-"));
  const workspace = await Workspace.create(root, "Field Notes");
  const host = new DesktopHost(workspace, path.resolve("agents"), () => {});
  t.after(async () => {
    await host.close();
    await rm(root, { recursive: true, force: true });
  });
  return { root, host, content: new ContentService(workspace) };
}

await test("desktop preserves external changes and validates property edits without Agents", async (t) => {
  const { host, content } = await fixture(t);
  assert.deepEqual(await host.handle({ op: "agents" }), []);
  await host.handle({ op: "folder", title: "随笔", folder: "" });
  await host.handle({ op: "create", title: "街景", type: "article", folder: "随笔" });
  const tree = await content.tree();
  const item = tree.find((entry) => entry.kind === "document");
  assert.ok(item && item.kind === "document");
  const doc = await content.read(item.id);
  const save = {
    op: "save",
    id: doc.id,
    revision: doc.revision,
    properties: { author: "Writer" },
    body: "Local draft",
  };
  await assert.rejects(host.handle({ ...save, properties: { id: "bad" } }));
  await host.handle(save);
  const updated = await content.read(doc.id);
  assert.equal(updated.properties.author, "Writer");
  await content.update(doc.id, { revision: updated.revision, body: "External" });
  await assert.rejects(host.handle({ ...save, revision: updated.revision }), /Revision conflict/);
  assert.equal((await content.read(doc.id)).body, "External");
});

await test("desktop preview accepts only declared channels and scoped local images", async (t) => {
  const { host, content, root } = await fixture(t);
  const doc = await content.create({ title: "First", type: "article" });
  await writeFile(path.join(root, "assets/images/cover.png"), "image bytes");
  const image = { op: "image", doc: doc.id, src: "../assets/images/cover.png" };
  assert.match(String(await host.handle(image)), /^data:image\/png;base64,/);
  assert.equal(await host.handle({ ...image, src: "../workspace.yaml" }), null);
  await assert.rejects(host.handle({ op: "install", name: "../other" }));
  await host.handle({ op: "install", name: "wechat" });
  const id = "superbudgie.wechat";
  await host.handle({ op: "manage", action: "ai-off", id });
  await assert.rejects(host.handle({ op: "review", id }));
  const preview = { op: "preview", id, key: "preview", body: "A & B" };
  assert.deepEqual(await host.handle(preview), { html: "<p>A &amp; B</p>" });
  await assert.rejects(host.handle({ ...preview, key: "format" }), /unavailable/);
});
