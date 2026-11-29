import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  Workspace as MastraWorkspace,
  readFileTool,
  listFilesTool,
  createWorkspaceTools,
  WORKSPACE_TOOLS,
  type WorkspaceFilesystem,
} from "@mastra/core/workspace";
import { RequestContext } from "@mastra/core/request-context";
import { Workspace, ContentService, AgentContentAccess } from "../packages/core/src/index.js";
import { MediaBudgieFilesystem } from "../packages/agent/src/filesystem.js";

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
  const tools = await createWorkspaceTools(mastra);
  const grep = tools[WORKSPACE_TOOLS.FILESYSTEM.GREP] as {
    execute(
      input: { pattern: string; path: string },
      executionContext: typeof context,
    ): Promise<unknown>;
  };
  assert.ok(grep);
  assert.match(String(await readFileTool.execute!({ path: allowed.path }, context)), /needle old/);
  const listed = String(await listFilesTool.execute!({ path: ".", maxDepth: 4 }, context));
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
