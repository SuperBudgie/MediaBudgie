import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  Workspace,
  ContentService,
  ReferenceManager,
  collectReferences,
  resolveReference,
  assertReferenceTarget,
  editMarkdown,
  newMarkdown,
  parseMarkdown,
  type Properties,
} from "../packages/core/src/index.js";

const properties: Properties = {
  id: "019b8c21-7b42-7000-8000-000000000001",
  type: "article",
  visibility: "private",
  created_at: "2026-11-29T09:00:00Z",
};

await test("collect references from Markdown syntax without interpreting code", () => {
  const body = [
    "# Guide",
    '[![Preview](../assets/images/cover.png "image title")](Target.md "link title")',
    "[One](<Target.md?x=1&y=2#part> 'title')",
    "[Two][target]",
    "![Picture][cover]",
    "",
    '[target]: Target.md#part "definition title"',
    "[cover]: ../assets/images/cover.png",
    "[unused]: Target.md",
    "",
    "`[code](Target.md)`",
    "",
    "```md",
    "[example](Target.md)",
    "```",
    "",
    "Plain Target.md and https://example.com/Target.md",
    "[Same page](#part) and [Query](?view=full)",
    "",
    "| Label | Link |",
    "| --- | --- |",
    "| Target | [See](Target.md) |",
    "",
  ].join("\n");
  const refs = collectReferences(body);
  assert.equal(
    refs.filter((ref) => resolveReference("content/Guide.md", ref) === "content/Target.md").length,
    5,
  );
  assert.equal(
    refs.filter((ref) => resolveReference("content/Guide.md", ref) === "assets/images/cover.png")
      .length,
    2,
  );
  assert.ok(refs.some((ref) => ref.url === "Target.md?x=1&y=2#part"));
  assert.ok(refs.some((ref) => ref.url === "#part"));
  assert.throws(() => collectReferences('<img src="a.png">'), /Raw HTML/);
});

await test("resolve URI-encoded Markdown and literal frontmatter paths separately", () => {
  const metadata = {
    ...properties,
    cover: "../../assets/images/a%3F #.png",
    video: "../../assets/videos/demo.mp4",
    subtitles: "../../assets/subtitles/demo.vtt",
  };
  const refs = collectReferences(
    "\uFEFF![Cover](../../assets/images/a%253F%20%23.png)\r\n[Parent](../Target.md#intro)",
    metadata,
  );
  const targets = refs.map((ref) => resolveReference("content/Folder/Guide.md", ref));
  assert.deepEqual(targets, [
    "assets/images/a%3F #.png",
    "content/Target.md",
    "assets/images/a%3F #.png",
    "assets/videos/demo.mp4",
    "assets/subtitles/demo.vtt",
  ]);
  assert.equal(
    resolveReference("content/Guide.md", {
      url: "%E4%B8%AD%E6%96%87/What%20is%20AI%253F.md",
      media: false,
    }),
    "content/中文/What is AI%3F.md",
  );
});

await test("backlink lookup is read-only and works after the target has been removed", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-references-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = await Workspace.create(root, "References");
  const content = new ContentService(workspace);
  const target = await content.create({ title: "Target", type: "article" });
  const incoming = await content.create({
    title: "Incoming",
    type: "article",
    body: "[Target](Target.md#part)\n[Again](Target.md)\n![Cover](../assets/images/cover.png)",
  });
  const updated = await content.update(incoming.id, {
    revision: incoming.revision,
    properties: { cover: "../assets/images/cover.png" },
  });
  const unrelated = await content.create({ title: "Other", type: "note", body: "Target.md" });
  await fs.unlink(path.join(root, target.path));
  const manager = new ReferenceManager(workspace);
  const backlinks = await manager.backlinks(target.path);
  assert.equal(backlinks.length, 2);
  assert.ok(
    backlinks.every(
      (link) => link.documentId === incoming.id && link.documentPath === incoming.path,
    ),
  );
  assert.deepEqual(
    backlinks.map((link) => link.reference.url),
    ["Target.md#part", "Target.md"],
  );
  assert.equal((await manager.backlinks("assets/images/cover.png")).length, 2);
  assert.deepEqual(await manager.backlinks("content/Unreferenced.md"), []);
  assert.equal((await content.read(incoming.id)).revision, updated.revision);
  await assert.rejects(manager.backlinks("content/target.md"), /Ambiguous/);
  await assert.rejects(manager.backlinks("../.env"));
  await fs.writeFile(path.join(root, unrelated.path), "invalid");
  await assert.rejects(manager.backlinks(target.path), /frontmatter/);
});

await test("leading file BOM is preserved in byte revisions and native rename", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-bom-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = await Workspace.create(root, "References");
  const content = new ContentService(workspace);
  const doc = await content.create({ title: "Guide", type: "article", body: "Hello" });
  const file = path.join(root, doc.path);
  const original = await fs.readFile(file);
  const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), original]);
  await fs.writeFile(file, bytes);
  const revision = createHash("sha256").update(bytes).digest("hex");
  const renamed = path.join(root, "content/Renamed.md");
  await fs.rename(file, renamed);
  assert.deepEqual(await fs.readFile(renamed), bytes);
  assert.equal((await content.read(doc.id)).path, "content/Renamed.md");
  assert.notEqual(revision, doc.revision);
  assert.equal((await content.read(doc.id)).revision, revision);
  assert.equal((await content.readScoped(new Set([doc.id])))[0]!.revision, revision);
  await assert.rejects(
    content.update(doc.id, { revision: doc.revision, body: "stale" }),
    /Revision conflict/,
  );
  assert.deepEqual(await fs.readFile(renamed), bytes);
  const updated = await content.update(doc.id, { revision, body: "Changed" });
  const updatedBytes = await fs.readFile(renamed);
  assert.ok(updatedBytes.subarray(0, 3).equals(bytes.subarray(0, 3)));
  assert.equal(updated.revision, createHash("sha256").update(updatedBytes).digest("hex"));
  assert.equal(parseMarkdown(updatedBytes.toString("utf8")).body, "Changed");
});

await test("metadata edits preserve file BOM separately from body BOM", () => {
  const original =
    "\uFEFF" +
    newMarkdown(
      { ...properties, cover: "../assets/images/cover.png" },
      "\uFEFF![Cover](../assets/images/cover.png)\n",
    );
  const updated = editMarkdown(original, undefined, { cover: "../assets/images/new.png" });
  assert.ok(updated.startsWith("\uFEFF---\n"));
  assert.equal(parseMarkdown(updated).properties.cover, "../assets/images/new.png");
  assert.equal(parseMarkdown(updated).body, "\uFEFF![Cover](../assets/images/cover.png)\n");
});

await test("reference targets enforce complete component lengths including extensions", () => {
  for (const [prefix, ext, limit] of [
    ["content/", ".md", 252],
    ["assets/images/", ".png", 251],
  ] as const) {
    assert.doesNotThrow(() => assertReferenceTarget(prefix + "a".repeat(limit) + ext));
    assert.throws(
      () => assertReferenceTarget(prefix + "a".repeat(limit + 1) + ext),
      /component is too long/,
    );
  }
  assert.doesNotThrow(() => assertReferenceTarget("content/" + "中".repeat(84) + ".md"));
  assert.throws(
    () => assertReferenceTarget("content/" + "中".repeat(84) + "a.md"),
    /component is too long/,
  );
});
