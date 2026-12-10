import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { Workspace, ContentService, AgentContentAccess } from "../packages/core/src/index.js";

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-copy-"));
  const workspace = await Workspace.create(root, "Copies");
  const content = new ContentService(workspace);
  await content.createFolder("", "Guides");
  await content.createFolder("", "Archive");
  return { root, workspace, content, cleanup: () => fs.rm(root, { recursive: true, force: true }) };
}

await test("document copies get new private identities and preserve author content", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const doc = await f.content.create({
    title: "Guide",
    folder: "Guides",
    type: "article",
    body: "![Cover](../../assets/images/missing.png)\n[Other](Other.md)",
  });
  const published = await f.content.update(doc.id, {
    revision: doc.revision,
    properties: {
      visibility: "public",
      author: "Author",
      custom: { tags: ["one", "two"] },
      channels: { wechat: { template: "custom" } },
      cover: "../../assets/images/missing.png",
    },
  });
  const original = path.join(f.root, published.path);
  const bytes =
    "\uFEFF" +
    (await fs.readFile(original, "utf8"))
      .replace("type: article", "type: article # author comment")
      .replace(/^created_at: .*$/m, "created_at: '2020-01-01T00:00:00Z'")
      .replaceAll("\n", "\r\n");
  await fs.writeFile(original, bytes);
  const before = await f.content.read(doc.id);
  const copy = await f.content.copy(doc.id, {
    expectedPath: before.path,
    revision: before.revision,
    folder: "Archive",
    title: "副本 20%?",
  });
  assert.equal(copy.path, "content/Archive/副本 20%25%3F.md");
  assert.equal(copy.pathConfirmed, true);
  assert.notEqual(copy.id, before.id);
  assert.notEqual(copy.revision, before.revision);
  assert.equal(copy.properties.visibility, "private");
  assert.equal(copy.properties.published_at, undefined);
  assert.ok(Date.parse(copy.properties.created_at) > Date.parse(before.properties.created_at));
  assert.deepEqual(copy.properties.custom, before.properties.custom);
  assert.deepEqual(copy.properties.channels, before.properties.channels);
  assert.equal(copy.properties.author, before.properties.author);
  assert.equal(copy.properties.cover, before.properties.cover);
  assert.equal(copy.body, before.body);
  const copiedSource = await fs.readFile(path.join(f.root, copy.path), "utf8");
  assert.ok(copiedSource.startsWith("\uFEFF---"));
  assert.match(copiedSource, /# author comment/);
  assert.deepEqual(await fs.readFile(original), Buffer.from(bytes));
  const { pathConfirmed, ...document } = copy;
  assert.equal(pathConfirmed, true);
  assert.deepEqual(await f.content.read(copy.id), document);
  const access = new AgentContentAccess(f.workspace, { read: [doc.id], write: [] });
  await assert.rejects(access.read(copy.id));
});

await test("document copy rejects conflicts and stale source without modifying existing files", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const doc = await f.content.create({ title: "Guide", folder: "Guides", type: "article" });
  const occupied = await f.content.create({ title: "Guide", folder: "Archive", type: "article" });
  const input = { expectedPath: doc.path, revision: doc.revision };
  await assert.rejects(f.content.copy(doc.id, input), /conflicting filename/);
  await assert.rejects(
    f.content.copy(doc.id, { ...input, folder: "Archive" }),
    /conflicting filename/,
  );
  await assert.rejects(
    f.content.copy(doc.id, { ...input, folder: "Archive", title: "GUIDE" }),
    /conflicting filename/,
  );
  await assert.rejects(
    f.content.copy(doc.id, { ...input, revision: "stale", title: "New" }),
    /Revision or path conflict/,
  );
  await assert.rejects(
    f.content.copy(doc.id, { ...input, expectedPath: "content/Old.md", title: "New" }),
    /Revision or path conflict/,
  );
  for (const folder of ["../assets", ".hidden", "Absent", "archive"]) {
    await assert.rejects(f.content.copy(doc.id, { ...input, folder, title: "New" }));
  }
  assert.deepEqual(await f.content.read(doc.id), doc);
  assert.deepEqual(await f.content.read(occupied.id), occupied);
});

await test("folder copy publishes a fresh tree of private documents and default collections", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  await f.content.createFolder("Guides", "Nested");
  await f.content.createFolder("Guides", "Empty");
  const first = await f.content.create({
    title: "First",
    folder: "Guides",
    type: "article",
    body: "[Second](Nested/Second.md)",
  });
  const second = await f.content.create({
    title: "Second",
    folder: "Guides/Nested",
    type: "note",
    body: "Body",
  });
  const published = await f.content.update(second.id, {
    revision: second.revision,
    properties: { visibility: "public" },
  });
  await fs.writeFile(path.join(f.root, "content/Guides/.folder.yaml"), "description: Original\n");
  await fs.writeFile(path.join(f.root, "content/Guides/.hidden"), "Do not copy");
  const before = await fs.readFile(path.join(f.root, first.path));
  const copied = await f.content.copyFolder("content/Guides", {
    folder: "Archive",
    title: "Tutorials",
  });
  assert.deepEqual(copied, {
    path: "content/Archive/Tutorials",
    pathConfirmed: true,
    documents: 2,
  });
  const tree = await f.content.tree();
  const docs = tree.filter((entry) => entry.kind === "document");
  assert.equal(docs.length, 4);
  const newDocs = [];
  for await (const doc of f.content.readDocuments()) {
    if (doc.path.startsWith(copied.path + "/")) {
      newDocs.push(doc);
    }
  }
  assert.equal(newDocs.length, 2);
  assert.equal(new Set(docs.map((entry) => entry.id)).size, 4);
  assert.ok(
    newDocs.every(
      (doc) => doc.properties.visibility === "private" && doc.properties.published_at === undefined,
    ),
  );
  assert.equal(newDocs.find((doc) => doc.title === "First")?.body, first.body);
  assert.equal(newDocs.find((doc) => doc.title === "Second")?.body, published.body);
  assert.equal(await fs.readFile(path.join(f.root, copied.path, ".folder.yaml"), "utf8"), "{}\n");
  assert.ok((await fs.stat(path.join(f.root, copied.path, "Empty"))).isDirectory());
  await assert.rejects(fs.stat(path.join(f.root, copied.path, ".hidden")), { code: "ENOENT" });
  assert.deepEqual(await fs.readFile(path.join(f.root, first.path)), before);
  assert.equal((await f.content.read(second.id)).properties.visibility, "public");
  assert.deepEqual(await fs.readdir(path.join(f.root, "content/Archive")), [
    ".folder.yaml",
    "Tutorials",
  ]);
});

await test("failed folder preparation does not publish a partial destination", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  await f.content.createFolder("Guides", "Nested");
  const doc = await f.content.create({ title: "Valid", folder: "Guides", type: "article" });
  await assert.rejects(f.content.copyFolder("content", { title: "Copy" }), /content root/);
  await assert.rejects(
    f.content.copyFolder("content/Guides", { folder: "Guides/Nested" }),
    /descendant/,
  );
  await assert.rejects(
    f.content.copyFolder("content/Guides", { title: "Archive" }),
    /conflicting filename/,
  );
  await assert.rejects(f.content.copyFolder("content/Guides", { folder: "Absent" }));
  const invalid = path.join(f.root, "content/Guides/Nested/Invalid.md");
  await fs.writeFile(invalid, "No frontmatter");
  await assert.rejects(
    f.content.copyFolder("content/Guides", { folder: "Archive" }),
    /frontmatter/,
  );
  assert.deepEqual(await fs.readdir(path.join(f.root, "content/Archive")), [".folder.yaml"]);
  await fs.unlink(invalid);
  await fs.writeFile(path.join(f.root, "content/Guides/Nested/data.txt"), "Unsupported");
  await assert.rejects(
    f.content.copyFolder("content/Guides", { folder: "Archive" }),
    /Unsupported visible entry/,
  );
  assert.deepEqual(await fs.readdir(path.join(f.root, "content/Archive")), [".folder.yaml"]);
  assert.deepEqual(await f.content.read(doc.id), doc);
});

await test(
  "folder copy rejects visible symlinks",
  { skip: process.platform === "win32" },
  async (t) => {
    const f = await fixture();
    t.after(f.cleanup);
    await fs.symlink(
      path.join(f.root, "content/Archive"),
      path.join(f.root, "content/Guides/Alias"),
    );
    await assert.rejects(
      f.content.copyFolder("content/Guides", { folder: "Archive" }),
      /Unsupported filesystem entry/,
    );
    assert.deepEqual(await fs.readdir(path.join(f.root, "content/Archive")), [".folder.yaml"]);
  },
);

await test("document and folder copies report publication when lock release fails", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const doc = await f.content.create({ title: "Guide", folder: "Guides", type: "note" });
  const module = new URL("../packages/core/src/index.js", import.meta.url).href;
  const script = `
    import fs from "node:fs/promises";
    import path from "node:path";
    import { syncBuiltinESMExports } from "node:module";
    import { Workspace, ContentService } from ${JSON.stringify(module)};
    const workspace = await Workspace.open(process.argv[1]);
    const doc = JSON.parse(process.argv[2]);
    const service = new ContentService(workspace);
    const lock = path.join(workspace.root, ".mediabudgie-write.lock");
    const unlink = fs.unlink;
    fs.unlink = async (file) => {
      if (file === lock) throw new Error("Injected lock release failure");
      return unlink(file);
    };
    syncBuiltinESMExports();
    const result = process.argv[3] === "document"
      ? await service.copy(doc.id, { expectedPath: doc.path, revision: doc.revision, title: "Duplicate" })
      : await service.copyFolder("content/Guides", { title: "Duplicate" });
    console.log(JSON.stringify(result));
  `;
  for (const kind of ["document", "folder"]) {
    const child = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", script, f.root, JSON.stringify(doc), kind],
      { encoding: "utf8", timeout: 30000 },
    );
    assert.equal(child.status, 0, child.stderr);
    const result = JSON.parse(child.stdout) as {
      path: string;
      pathConfirmed: boolean;
      lockReleaseFailed?: true;
    };
    assert.equal(result.lockReleaseFailed, true);
    assert.equal(result.pathConfirmed, true);
    const copiedPath = kind === "document" ? result.path : result.path + "/Guide.md";
    assert.ok((await fs.stat(path.join(f.root, copiedPath))).isFile());
    const lock = path.join(f.root, ".mediabudgie-write.lock");
    assert.ok((await fs.stat(lock)).isFile());
    await fs.unlink(lock);
  }
});
