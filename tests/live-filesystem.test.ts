import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  Workspace as MastraWorkspace,
  WORKSPACE_TOOLS,
  type WorkspaceFilesystem,
} from "@mastra/core/workspace";
import { RequestContext } from "@mastra/core/request-context";
import { Workspace, ContentService, AgentContentAccess } from "../packages/core/src/index.js";
import { MediaBudgieFilesystem } from "../packages/agent/src/filesystem.js";
import { createLiveFilesystemTools } from "../packages/agent/src/filesystem-tools.js";

await test("live Mastra tools discover authorized updates and creations", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-live-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = await Workspace.create(root, "Live");
  const content = new ContentService(workspace);
  await content.createFolder("", "Private");
  const allowed = await content.create({ title: "Allowed", type: "article", body: "needle old" });
  const hidden = await content.create({
    title: "Hidden",
    type: "article",
    folder: "Private",
    body: "needle secret",
  });
  const access = new AgentContentAccess(workspace, {
    read: [],
    write: [allowed.id],
    createFolder: "",
  });
  const filesystem = new MediaBudgieFilesystem(access);
  const mastra = new MastraWorkspace({ filesystem });
  t.after(() => mastra.destroy());
  const context = { workspace: mastra, requestContext: new RequestContext() };
  const tools = await createLiveFilesystemTools(mastra, filesystem);
  const grep = tools[WORKSPACE_TOOLS.FILESYSTEM.GREP] as {
    execute(
      input: { pattern: string; path: string },
      executionContext: typeof context,
    ): Promise<unknown>;
  };
  assert.ok(grep);
  assert.match(String(await tools[WORKSPACE_TOOLS.FILESYSTEM.READ_FILE]!.execute!({ path: allowed.path }, context)), /needle old/);
  const listed = String(await tools[WORKSPACE_TOOLS.FILESYSTEM.LIST_FILES]!.execute!({ path: ".", maxDepth: 4 }, context));
  assert.match(listed, /Allowed.md/);
  assert.doesNotMatch(listed, /Hidden|Private/);
  const search = String(await grep.execute!({ pattern: "needle", path: "." }, context));
  assert.match(search, /needle old/);
  assert.doesNotMatch(search, /needle secret|Hidden/);
  await access.update(allowed.id, allowed.revision, "needle updated");
  const created = await access.create({ title: "New?", type: "note", body: "needle new" });
  assert.match(String(await filesystem.readFile(allowed.path)), /needle updated/);
  assert.ok(await filesystem.exists(created.path));
  assert.equal(await filesystem.exists(hidden.path), false);
  assert.equal(await filesystem.exists("content/Private"), false);
  assert.match(
    String(await grep.execute!({ pattern: "needle", path: "." }, context)),
    /needle new/,
  );
  assert.equal(
    (await filesystem.stat(created.path)).size,
    Buffer.byteLength(String(await filesystem.readFile(created.path))),
  );
  assert.equal((await filesystem.walk("/")).length, 3);
});

await test("live adapter denies host paths, hidden paths and native mutations", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-live-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = await Workspace.create(root, "Live");
  const content = new ContentService(workspace);
  const doc = await content.create({ title: "Allowed", type: "article", body: "original" });
  const access = new AgentContentAccess(workspace, { read: [], write: [doc.id] });
  const filesystem = new MediaBudgieFilesystem(access);
  await fs.writeFile(path.join(root, ".env"), "SECRET");
  for (const target of [
    ".env",
    ".git/config",
    "../content/Allowed.md",
    path.join(root, doc.path),
    "C:\\secret",
    "//.git/config",
  ]) {
    assert.equal(await filesystem.exists(target), false);
    await assert.rejects(filesystem.readFile(target));
    await assert.rejects(filesystem.stat(target));
  }
  const provider: WorkspaceFilesystem = filesystem;
  await assert.rejects(provider.writeFile(doc.path, "bad"), /read-only/);
  await assert.rejects(provider.appendFile(doc.path, "bad"), /read-only/);
  await assert.rejects(provider.deleteFile(doc.path), /read-only/);
  await assert.rejects(provider.copyFile(doc.path, "copy.md"), /read-only/);
  await assert.rejects(provider.moveFile(doc.path, "move.md"), /read-only/);
  await assert.rejects(provider.mkdir("new"), /read-only/);
  await assert.rejects(provider.rmdir("content"), /read-only/);
  assert.equal((await content.read(doc.id)).body, "original");
  const source = await fs.readFile(path.join(root, doc.path), "utf8");
  await fs.writeFile(path.join(root, "content", "Duplicate.md"), source);
  await assert.rejects(filesystem.readFile(doc.path), /Authorized workspace unavailable/);
  await assert.rejects(filesystem.readdir("."), /Authorized workspace unavailable/);
});

await test("native grep uses exactly one scoped scan and refreshes between calls", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-grep-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = await Workspace.create(root, "Live");
  const content = new ContentService(workspace);
  const documents = [];
  for (let i = 0; i < 12; i++) {
    documents.push(await content.create({
      title: "Granted " + i, type: "article", body: "needle old",
    }));
  }
  await content.create({ title: "Hidden", type: "article", body: "needle secret" });
  const access = new AgentContentAccess(workspace, {
    read: [], write: documents.map((doc) => doc.id), createFolder: "",
  });
  const filesystem = new MediaBudgieFilesystem(access);
  const mastra = new MastraWorkspace({ filesystem });
  t.after(() => mastra.destroy());
  const tools = await createLiveFilesystemTools(mastra, filesystem);
  const grep = tools[WORKSPACE_TOOLS.FILESYSTEM.GREP]!.execute!;
  const context = { requestContext: new RequestContext(), workspace: mastra };
  const scan = t.mock.method(ContentService.prototype, "readScoped");
  const first = String(await grep({ pattern: "needle", path: "." }, context));
  assert.match(first, /12 matches across 12 files/);
  assert.doesNotMatch(first, /secret|Hidden/);
  assert.equal(scan.mock.callCount(), 1);

  await access.update(documents[0]!.id, documents[0]!.revision, "needle updated");
  await access.create({ title: "Fresh", type: "article", body: "needle new" });
  scan.mock.resetCalls();
  const second = String(await grep({ pattern: "needle", path: "." }, context));
  assert.match(second, /13 matches across 13 files/);
  assert.match(second, /needle updated/);
  assert.match(second, /needle new/);
  assert.equal(scan.mock.callCount(), 1);

  scan.mock.resetCalls();
  await Promise.all([
    grep({ pattern: "needle", path: "." }, context),
    grep({ pattern: "needle", path: "." }, context),
  ]);
  assert.equal(scan.mock.callCount(), 2);

  for (const extension of ["md", ".md", ["txt", "md"], [".txt", ".md"]]) {
    const entries = await filesystem.readdir("content", { extension });
    assert.equal(entries.filter((entry) => entry.type === "file").length, 13);
  }
  assert.deepEqual(await filesystem.readdir("content", { extension: "txt" }), []);
});

await test("operation views are stable within one call and discarded after failure", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-view-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = await Workspace.create(root, "Live");
  const content = new ContentService(workspace);
  const doc = await content.create({ title: "Granted", type: "article", body: "old" });
  const access = new AgentContentAccess(workspace, { read: [], write: [doc.id] });
  const filesystem = new MediaBudgieFilesystem(access);
  await assert.rejects(
    filesystem.withView(async () => {
      assert.match(String(await filesystem.readFile(doc.path)), /old/);
      await access.update(doc.id, doc.revision, "updated");
      assert.match(String(await filesystem.readFile(doc.path)), /old/);
      throw new Error("test failure");
    }),
    /test failure/,
  );
  assert.match(String(await filesystem.readFile(doc.path)), /updated/);
  const source = await fs.readFile(path.join(root, doc.path), "utf8");
  await fs.writeFile(path.join(root, "content", "Duplicate.md"), source);
  await assert.rejects(
    filesystem.withView(() => filesystem.readFile(doc.path)),
    /Authorized workspace unavailable/,
  );
  await fs.unlink(path.join(root, "content", "Duplicate.md"));
  assert.match(String(await filesystem.readFile(doc.path)), /updated/);
});
