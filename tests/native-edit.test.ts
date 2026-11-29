import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Workspace as MastraWorkspace, WORKSPACE_TOOLS } from "@mastra/core/workspace";
import { RequestContext } from "@mastra/core/request-context";
import {
  Workspace,
  ContentService,
  AgentContentAccess,
  parseMarkdown,
} from "../packages/core/src/index.js";
import { MediaBudgieFilesystem } from "../packages/agent/src/filesystem.js";
import { createLiveFilesystemTools } from "../packages/agent/src/filesystem-tools.js";

await test("native editing requires a fresh read and preserves original frontmatter", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-edit-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = await Workspace.create(root, "Edit");
  const content = new ContentService(workspace);
  const doc = await content.create({ title: "Guide", type: "article", body: "Old introduction" });
  const filename = path.join(root, doc.path);
  const source = (await fs.readFile(filename, "utf8")).replace(
    "type: article",
    "type: article # preserve",
  );
  await fs.writeFile(filename, source);
  const access = new AgentContentAccess(workspace, { read: [], write: [doc.id] });
  const filesystem = new MediaBudgieFilesystem(access, true);
  const mastra = new MastraWorkspace({ filesystem });
  t.after(() => mastra.destroy());
  const tools = await createLiveFilesystemTools(mastra, filesystem);
  const ctx = { requestContext: new RequestContext() };
  const read = tools[WORKSPACE_TOOLS.FILESYSTEM.READ_FILE]!.execute;
  const edit = tools[WORKSPACE_TOOLS.FILESYSTEM.EDIT_FILE]!.execute;
  assert.equal(Object.keys(tools).length, 5);
  assert.ok(!(WORKSPACE_TOOLS.FILESYSTEM.WRITE_FILE in tools));
  const input = { path: doc.path, old_string: "Old introduction", new_string: "New introduction" };
  await assert.rejects(edit(input, ctx), /Read the write-granted/);
  await assert.rejects(filesystem.writeFile(doc.path, "direct"), /read-only/);
  await read({ path: doc.path }, ctx);
  assert.match(String(await edit(input, ctx)), /Replaced 1 occurrence/);
  const updated = await fs.readFile(filename, "utf8");
  assert.equal(parseMarkdown(updated).prefix, parseMarkdown(source).prefix);
  assert.equal(parseMarkdown(updated).body, "New introduction");
  assert.equal((await content.read(doc.id)).id, doc.id);
  await assert.rejects(
    edit({ ...input, old_string: "New introduction" }, ctx),
    /Read the write-granted/,
  );
  await read({ path: doc.path }, ctx);
  await assert.rejects(
    edit(
      { path: doc.path, old_string: "visibility: private", new_string: "visibility: public" },
      ctx,
    ),
    /frontmatter/,
  );
  assert.equal(await fs.readFile(filename, "utf8"), updated);
  await assert.rejects(
    edit(
      {
        path: doc.path,
        old_string: "New introduction",
        new_string: "![private](../assets/images/secret.png)",
      },
      ctx,
    ),
    /Edit denied/,
  );
  assert.equal(await fs.readFile(filename, "utf8"), updated);
});

await test("native edits reject stale revisions, relocated targets and read-only grants", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-edit-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = await Workspace.create(root, "Edit");
  const content = new ContentService(workspace);
  const doc = await content.create({ title: "Guide", type: "article", body: "Old introduction" });
  const readonly = await content.create({
    title: "Read only",
    type: "article",
    body: "Old introduction",
  });
  const hidden = await content.create({
    title: "Hidden",
    type: "article",
    body: "Old introduction",
  });
  const access = new AgentContentAccess(workspace, { read: [readonly.id], write: [doc.id] });
  const filesystem = new MediaBudgieFilesystem(access, true);
  const mastra = new MastraWorkspace({ filesystem });
  t.after(() => mastra.destroy());
  const tools = await createLiveFilesystemTools(mastra, filesystem);
  const ctx = { requestContext: new RequestContext() };
  const read = tools[WORKSPACE_TOOLS.FILESYSTEM.READ_FILE]!.execute;
  const edit = tools[WORKSPACE_TOOLS.FILESYSTEM.EDIT_FILE]!.execute;
  const replacement = { old_string: "Old introduction", new_string: "Changed" };
  await read({ path: readonly.path }, ctx);
  await assert.rejects(
    edit({ path: readonly.path, ...replacement }, ctx),
    /Read the write-granted/,
  );
  await assert.rejects(edit({ path: hidden.path, ...replacement }, ctx), /Read the write-granted/);
  await read({ path: doc.path }, ctx);
  const changed = await access.update(
    doc.id,
    doc.revision,
    "Old introduction plus external change",
  );
  await assert.rejects(edit({ path: doc.path, ...replacement }, ctx), /Revision conflict/);
  assert.equal((await content.read(doc.id)).body, changed.body);

  await read({ path: doc.path }, ctx);
  const newPath = "content/Relocated.md";
  await fs.rename(path.join(root, doc.path), path.join(root, newPath));
  await assert.rejects(edit({ path: doc.path, ...replacement }, ctx));
  await assert.rejects(
    access.update(doc.id, changed.revision, "incorrect", doc.path),
    /Revision conflict/,
  );
  assert.equal((await content.read(doc.id)).body, changed.body);
  await read({ path: newPath }, ctx);
  assert.match(String(await edit({ path: newPath, ...replacement }, ctx)), /Replaced 1 occurrence/);
  assert.equal((await content.read(doc.id)).body, "Changed plus external change");
});

await test("edit scope rejects a write after another edit changes the source", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-edit-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = await Workspace.create(root, "Edit");
  const content = new ContentService(workspace);
  const doc = await content.create({ title: "Guide", type: "article", body: "old" });
  const access = new AgentContentAccess(workspace, { read: [], write: [doc.id] });
  const filesystem = new MediaBudgieFilesystem(access, true);
  await filesystem.withRead(doc.path, () => filesystem.readFile(doc.path, { encoding: "utf8" }));
  await assert.rejects(
    filesystem.withEdit(doc.path, async () => {
      const original = String(await filesystem.readFile(doc.path));
      await access.update(doc.id, doc.revision, "newer");
      await filesystem.writeFile(doc.path, original.replace(/old$/, "stale"));
    }),
    /Edit denied/,
  );
  assert.equal((await content.read(doc.id)).body, "newer");
  await assert.rejects(filesystem.writeFile(doc.path, "outside"), /read-only/);
});
