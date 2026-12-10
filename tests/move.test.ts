import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { Workspace, ContentService, AgentContentAccess } from "../packages/core/src/index.js";

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-move-"));
  const workspace = await Workspace.create(root, "Moves");
  const content = new ContentService(workspace);
  await content.createFolder("", "Guides");
  await content.createFolder("", "Archive");
  return { root, workspace, content, cleanup: () => fs.rm(root, { recursive: true, force: true }) };
}

await test("native document moves preserve exact bytes, identity, revision and author-managed links", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const doc = await f.content.create({
    title: "Guide",
    folder: "Guides",
    type: "article",
    body: "![Cover](../../assets/images/missing.png)\n[Missing](Missing.md)",
  });
  const originalPath = path.join(f.root, doc.path);
  const source =
    "\uFEFF" +
    (await fs.readFile(originalPath, "utf8"))
      .replace("type: article", "type: article # preserve")
      .replaceAll("\n", "\r\n");
  await fs.writeFile(originalPath, source);
  const before = await f.content.read(doc.id);
  const referring = await f.content.create({
    title: "Index",
    type: "article",
    body: "[Guide](Guides/Guide.md)",
  });
  const referringBytes = await fs.readFile(path.join(f.root, referring.path));
  const moved = await f.content.move(doc.id, {
    expectedPath: doc.path,
    revision: before.revision,
    folder: "Archive",
    title: "中文 20%?",
  });
  assert.equal(moved.path, "content/Archive/中文 20%25%3F.md");
  assert.equal(moved.title, "中文 20%?");
  assert.equal(moved.pathConfirmed, true);
  assert.equal(moved.id, doc.id);
  assert.equal(moved.revision, before.revision);
  assert.deepEqual(moved.properties, before.properties);
  assert.equal(moved.body, before.body);
  assert.deepEqual(await fs.readFile(path.join(f.root, moved.path)), Buffer.from(source));
  assert.deepEqual(await fs.readFile(path.join(f.root, referring.path)), referringBytes);
  await assert.rejects(fs.stat(originalPath), { code: "ENOENT" });
  assert.equal((await f.content.read(doc.id)).path, moved.path);
  await assert.rejects(f.content.validate(), /Missing reference/);
  const agent = new AgentContentAccess(f.workspace, { read: [doc.id], write: [] });
  assert.equal((await agent.read(doc.id)).path, moved.path);
  const renamed = await f.content.move(doc.id, {
    expectedPath: moved.path,
    revision: moved.revision,
    title: "Final",
  });
  assert.equal(renamed.path, "content/Archive/Final.md");
  const root = await f.content.move(doc.id, {
    expectedPath: renamed.path,
    revision: renamed.revision,
    folder: "",
  });
  assert.equal(root.path, "content/Final.md");
  assert.equal(root.revision, before.revision);
  assert.deepEqual(
    await f.content.move(doc.id, { expectedPath: root.path, revision: root.revision }),
    root,
  );
});

await test("document move rejects stale source, unsafe destinations and portable collisions", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const doc = await f.content.create({ title: "Guide", folder: "Guides", type: "article" });
  const occupied = await f.content.create({ title: "Guide", folder: "Archive", type: "article" });
  const original = await fs.readFile(path.join(f.root, doc.path));
  const expected = { expectedPath: doc.path, revision: doc.revision };
  await assert.rejects(
    f.content.move(doc.id, { ...expected, revision: "stale", folder: "Archive" }),
    /Revision or path conflict/,
  );
  await assert.rejects(
    f.content.move(doc.id, { ...expected, expectedPath: "content/Guide.md", title: "Other" }),
    /Revision or path conflict/,
  );
  await assert.rejects(
    f.content.move(doc.id, { ...expected, folder: "Archive" }),
    /conflicting filename/,
  );
  await assert.rejects(
    f.content.move(doc.id, { ...expected, folder: "Archive", title: "GUIDE" }),
    /conflicting filename/,
  );
  await assert.rejects(
    f.content.move(doc.id, { ...expected, title: "guide" }),
    /conflicting filename/,
  );
  for (const folder of ["../assets", ".hidden", "Absent", "archive", "Archive/Guide.md"]) {
    await assert.rejects(f.content.move(doc.id, { ...expected, folder }));
  }
  await assert.rejects(
    f.content.move(doc.id, { ...expected, title: "a".repeat(253) }),
    /component is too long/,
  );
  await fs.mkdir(path.join(f.root, "content/Archive/Directory.md"));
  await assert.rejects(
    f.content.move(doc.id, { ...expected, folder: "Archive", title: "Directory" }),
    /conflicting filename/,
  );
  assert.deepEqual(await fs.readFile(path.join(f.root, doc.path)), original);
  assert.equal((await f.content.read(occupied.id)).revision, occupied.revision);
  const moved = await f.content.move(doc.id, { ...expected, title: "Renamed" });
  await assert.rejects(
    f.content.move(doc.id, { ...expected, title: "Stale path" }),
    /Revision or path conflict/,
  );
  assert.equal((await f.content.read(doc.id)).path, moved.path);
});

await test("native folder moves preserve nested documents and collection metadata without reference edits", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  await f.content.createFolder("Guides", "Nested");
  const doc = await f.content.create({
    title: "Note",
    folder: "Guides/Nested",
    type: "note",
    body: "[Missing](Missing.md)",
  });
  const bytes = await fs.readFile(path.join(f.root, doc.path));
  const config = Buffer.from("# Collection settings\r\ndescription: Guides\r\n");
  await fs.writeFile(path.join(f.root, "content/Guides/.folder.yaml"), config);
  const moved = await f.content.moveFolder("content/Guides", { folder: "Archive", title: "教程" });
  assert.deepEqual(moved, { path: "content/Archive/教程", pathConfirmed: true });
  await assert.rejects(fs.stat(path.join(f.root, "content/Guides")), { code: "ENOENT" });
  assert.deepEqual(await fs.readFile(path.join(f.root, moved.path, ".folder.yaml")), config);
  const current = await f.content.read(doc.id);
  assert.equal(current.path, moved.path + "/Nested/Note.md");
  assert.equal(current.revision, doc.revision);
  assert.deepEqual(await fs.readFile(path.join(f.root, current.path)), bytes);
  assert.deepEqual(await f.content.moveFolder(moved.path, {}), moved);
  const renamed = await f.content.moveFolder(moved.path, { title: "Tutorials" });
  assert.deepEqual(renamed, { path: "content/Archive/Tutorials", pathConfirmed: true });
  assert.deepEqual(await f.content.moveFolder(renamed.path, { folder: "" }), {
    path: "content/Tutorials",
    pathConfirmed: true,
  });
});

await test("folder moves reject root, invalid paths, descendants and occupied destinations", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  await f.content.createFolder("Guides", "Nested");
  const doc = await f.content.create({ title: "Note", folder: "Guides", type: "note" });
  await assert.rejects(f.content.moveFolder("content", { title: "Other" }), /content root/);
  await assert.rejects(f.content.moveFolder("content/Guides", { folder: "Guides" }), /descendant/);
  await assert.rejects(
    f.content.moveFolder("content/Guides", { folder: "Guides/Nested" }),
    /descendant/,
  );
  await assert.rejects(
    f.content.moveFolder("content/Guides", { title: "Archive" }),
    /conflicting filename/,
  );
  await assert.rejects(
    f.content.moveFolder("content/Guides", { title: "guides" }),
    /conflicting filename/,
  );
  await assert.rejects(f.content.moveFolder(doc.path, { folder: "Archive" }), /source directory/);
  for (const source of [
    "content/guides",
    "content/.hidden",
    "content/../assets",
    "assets/images",
  ]) {
    await assert.rejects(f.content.moveFolder(source, { folder: "Archive" }));
  }
  await assert.rejects(f.content.moveFolder("content/Guides", { folder: "Absent" }));
  await assert.rejects(f.content.moveFolder("content/Guides", { folder: "Guides/Note.md" }));
  assert.equal((await f.content.read(doc.id)).path, doc.path);
  assert.ok((await fs.stat(path.join(f.root, "content/Guides/Nested"))).isDirectory());
});

await test(
  "moves reject symlink paths and respect the shared write lock",
  { skip: process.platform === "win32" },
  async (t) => {
    const f = await fixture();
    t.after(f.cleanup);
    const doc = await f.content.create({ title: "Note", folder: "Guides", type: "note" });
    await fs.symlink(path.join(f.root, "content/Archive"), path.join(f.root, "content/Alias"));
    await assert.rejects(
      f.content.moveFolder("content/Alias", { title: "Other" }),
      /Unsupported filesystem entry/,
    );
    await assert.rejects(
      f.content.moveFolder("content/Guides", { folder: "Alias" }),
      /Unsupported filesystem entry/,
    );
    await fs.unlink(path.join(f.root, "content/Alias"));
    const lock = path.join(f.root, ".mediabudgie-write.lock");
    await fs.writeFile(lock, "other writer");
    await assert.rejects(
      f.content.move(doc.id, { expectedPath: doc.path, revision: doc.revision, folder: "Archive" }),
      /locked/,
    );
    await assert.rejects(f.content.moveFolder("content/Guides", { folder: "Archive" }), /locked/);
    assert.equal(await fs.readFile(lock, "utf8"), "other writer");
    assert.equal((await f.content.read(doc.id)).path, doc.path);
  },
);

await test("document move returns stored Unicode paths", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const parent = "Cafe\u0301";
  await fs.mkdir(path.join(f.root, "content", parent));
  const doc = await f.content.create({ title: "Note", type: "note" });
  const moved = await f.content.move(doc.id, {
    expectedPath: doc.path,
    revision: doc.revision,
    folder: "Caf\u00E9",
    title: "R\u00E9sum\u00E9",
  });
  // Derive the expected path from directory entries, not a normalization
  // assumption: filesystems differ in their treatment of Unicode spelling.
  const storedParent = (await fs.readdir(path.join(f.root, "content"))).find(
    (name) => name.normalize("NFC") === parent.normalize("NFC"),
  )!;
  const storedName = (await fs.readdir(path.join(f.root, "content", storedParent))).find(
    (name) => name.normalize("NFC") === "R\u00E9sum\u00E9.md",
  )!;
  assert.equal(moved.path, "content/" + storedParent + "/" + storedName);
  assert.equal(moved.pathConfirmed, true);
  assert.equal((await f.content.read(doc.id)).path, moved.path);
  assert.ok((await f.content.tree()).some((entry) => entry.path === moved.path));
  assert.equal(moved.revision, doc.revision);
  assert.equal(moved.title, "R\u00E9sum\u00E9");
  const unchanged = await f.content.move(doc.id, {
    expectedPath: moved.path.normalize("NFC"),
    revision: moved.revision,
    folder: "Caf\u00E9",
    title: "R\u00E9sum\u00E9",
  });
  assert.equal(unchanged.path, moved.path);
  assert.equal(unchanged.pathConfirmed, true);
});

await test("folder move and no-op return the stored Unicode spelling", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const parent = "Cafe\u0301";
  await fs.mkdir(path.join(f.root, "content", parent));
  const doc = await f.content.create({ title: "Note", folder: "Guides", type: "note" });
  const moved = await f.content.moveFolder("content/Guides", {
    folder: "Caf\u00E9",
    title: "R\u00E9sum\u00E9",
  });
  const storedParent = (await fs.readdir(path.join(f.root, "content"))).find(
    (name) => name.normalize("NFC") === parent.normalize("NFC"),
  )!;
  const storedName = (await fs.readdir(path.join(f.root, "content", storedParent))).find(
    (name) => name.normalize("NFC") === "R\u00E9sum\u00E9",
  )!;
  assert.deepEqual(moved, {
    path: "content/" + storedParent + "/" + storedName,
    pathConfirmed: true,
  });
  assert.ok(
    (await f.content.tree()).some((entry) => entry.kind === "folder" && entry.path === moved.path),
  );
  assert.equal((await f.content.read(doc.id)).path, moved.path + "/Note.md");
  assert.deepEqual(await f.content.moveFolder(moved.path.normalize("NFC"), {}), moved);
});

await test("post-rename path lookup failure reports a completed move for documents and folders", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const doc = await f.content.create({ title: "Note", type: "note", body: "Original" });
  const nested = await f.content.create({ title: "Nested", folder: "Guides", type: "note" });
  const bytes = await fs.readFile(path.join(f.root, doc.path));
  const nestedBytes = await fs.readFile(path.join(f.root, nested.path));
  const module = new URL("../packages/core/src/index.js", import.meta.url).href;
  // Inject a real post-commit filesystem failure in an isolated process,
  // keeping the production rename and preflight code unchanged.
  const script = `
    import fs from "node:fs/promises";
    import { syncBuiltinESMExports } from "node:module";
    import { Workspace, ContentService } from ${JSON.stringify(module)};
    const workspace = await Workspace.open(process.argv[1]);
    const doc = JSON.parse(process.argv[2]);
    const mode = process.argv[3];
    const service = new ContentService(workspace);
    const rename = fs.rename;
    const readdir = fs.readdir;
    const unlink = fs.unlink;
    fs.unlink = async (file) => {
      if (mode === "folder" && file.endsWith(".mediabudgie-write.lock")) {
        throw new Error("Injected lock release failure");
      }
      return unlink(file);
    };
    let renamed = false;
    let injected = false;
    fs.rename = async (...args) => {
      if (mode === "rename-failure") throw Object.assign(new Error("Injected rename failure"), { code: "EIO" });
      await rename(...args);
      renamed = true;
    };
    fs.readdir = async (...args) => {
      if (renamed) {
        injected = true;
        throw Object.assign(new Error("Injected destination lookup failure"), { code: "EIO" });
      }
      return readdir(...args);
    };
    syncBuiltinESMExports();
    const result = mode === "folder"
      ? await service.moveFolder("content/Guides", { folder: "Archive" })
      : await service.move(doc.id, { expectedPath: doc.path, revision: doc.revision, folder: "Archive" });
    console.log(JSON.stringify({ result, renamed, injected }));
  `;
  const run = (mode: string) =>
    spawnSync(
      process.execPath,
      ["--input-type=module", "-e", script, f.root, JSON.stringify(doc), mode],
      {
        encoding: "utf8",
        timeout: 30000,
      },
    );
  const failed = run("rename-failure");
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /Injected rename failure/);
  assert.deepEqual(await fs.readFile(path.join(f.root, doc.path)), bytes);
  for (const mode of ["document", "folder"]) {
    const child = run(mode);
    assert.equal(child.status, 0, child.stderr);
    const output = JSON.parse(child.stdout) as {
      result: {
        path: string;
        pathConfirmed: boolean;
        lockReleaseFailed?: true;
        id?: string;
        revision?: string;
      };
      renamed: boolean;
      injected: boolean;
    };
    assert.equal(output.renamed, true);
    assert.equal(output.injected, true);
    assert.equal(output.result.pathConfirmed, false);
    assert.equal(output.result.lockReleaseFailed, mode === "folder" ? true : undefined);
    if (mode === "document") {
      assert.equal(output.result.path, "content/Archive/Note.md");
      assert.equal(output.result.id, doc.id);
      assert.equal(output.result.revision, doc.revision);
      await assert.rejects(fs.stat(path.join(f.root, doc.path)), { code: "ENOENT" });
      assert.deepEqual(await fs.readFile(path.join(f.root, output.result.path)), bytes);
      assert.equal((await f.content.read(doc.id)).path, output.result.path);
    } else {
      assert.equal(output.result.path, "content/Archive/Guides");
      await assert.rejects(fs.stat(path.join(f.root, "content/Guides")), { code: "ENOENT" });
      const current = await f.content.read(nested.id);
      assert.equal(current.path, output.result.path + "/Nested.md");
      assert.deepEqual(await fs.readFile(path.join(f.root, current.path)), nestedBytes);
    }
    const lock = path.join(f.root, ".mediabudgie-write.lock");
    if (mode === "folder") {
      assert.ok((await fs.stat(lock)).isFile());
    } else {
      await assert.rejects(fs.stat(lock), { code: "ENOENT" });
    }
  }
});
