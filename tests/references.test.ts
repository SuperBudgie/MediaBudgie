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
  rewriteDocumentReferences,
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

await test("reference rewrites preserve Markdown syntax and unrelated bytes", () => {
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
  const source = newMarkdown(properties, body).replace("type: article", "type: article # keep");
  const moves = new Map([
    ["content/Target.md", "content/中文/What is AI%3F.md"],
    ["assets/images/cover.png", "assets/images/new%25 cover.png"],
  ]);
  const result = rewriteDocumentReferences("content/Guide.md", source, moves);
  assert.equal(result.rewritten, 7);
  assert.equal(result.path, "content/Guide.md");
  const parsed = parseMarkdown(result.source);
  assert.equal(parsed.prefix, parseMarkdown(source).prefix);
  assert.match(
    parsed.body,
    /\[!\[Preview\]\(\.\.\/assets\/images\/new%2525%20cover\.png "image title"\)\]\(%E4%B8%AD%E6%96%87\/What%20is%20AI%253F\.md "link title"\)/,
  );
  assert.ok(parsed.body.includes(" 'title')"));
  assert.ok(parsed.body.includes("`[code](Target.md)`"));
  assert.ok(parsed.body.includes("```md\n[example](Target.md)\n```"));
  assert.ok(parsed.body.includes("Plain Target.md and https://example.com/Target.md"));
  assert.ok(parsed.body.includes("[Same page](#part) and [Query](?view=full)"));
  const refs = collectReferences(parsed.body, parsed.properties);
  assert.equal(
    refs.filter((ref) => resolveReference(result.path, ref) === moves.get("content/Target.md"))
      .length,
    5,
  );
  assert.equal(
    refs.filter(
      (ref) => resolveReference(result.path, ref) === moves.get("assets/images/cover.png"),
    ).length,
    2,
  );
  assert.ok(refs.some((ref) => ref.url.endsWith("?x=1&y=2#part")));
});

await test("moving a document rebases outgoing references and literal media fields", () => {
  const original = "content/Folder/Guide.md";
  const destination = "content/Deep/Nested/Guide.md";
  const metadata = {
    ...properties,
    cover: "../../assets/images/a%3F #.png",
    video: "../../assets/videos/demo.mp4",
    subtitles: "../../assets/subtitles/demo.vtt",
    custom: { value: "keep" },
  };
  const source = newMarkdown(
    metadata,
    "[Parent](../Target.md#intro)\r\n![Cover](../../assets/images/a%253F%20%23.png)\r\n[Self](Guide.md#top)\r\n",
  ).replace("type: article", "type: article # preserve");
  const result = rewriteDocumentReferences(
    original,
    source,
    new Map([
      [original, destination],
      ["assets/images/a%3F #.png", "assets/images/new%25.png"],
    ]),
  );
  const parsed = parseMarkdown(result.source);
  assert.equal(result.path, destination);
  assert.equal(parsed.properties.id, properties.id);
  assert.deepEqual(parsed.properties.custom, metadata.custom);
  assert.equal(parsed.properties.cover, "../../../assets/images/new%25.png");
  assert.equal(parsed.properties.video, "../../../assets/videos/demo.mp4");
  assert.equal(parsed.properties.subtitles, "../../../assets/subtitles/demo.vtt");
  assert.ok(parsed.prefix.includes("# preserve"));
  assert.equal(
    parsed.body,
    "[Parent](../../Target.md#intro)\r\n![Cover](../../../assets/images/new%2525.png)\r\n[Self](Guide.md#top)\r\n",
  );
  assert.equal(result.rewritten, 5);
});

await test("unaffected sources remain unchanged and unsafe references block planning", () => {
  const original = newMarkdown(properties, "\uFEFF[Target](Other.md)\n");
  assert.equal(rewriteDocumentReferences("content/Guide.md", original, new Map()).source, original);
  const result = rewriteDocumentReferences(
    "content/Guide.md",
    original,
    new Map([["content/Other.md", "content/New.md"]]),
  );
  assert.equal(parseMarkdown(result.source).body, "\uFEFF[Target](New.md)\n");
  assert.throws(
    () =>
      rewriteDocumentReferences(
        "content/Guide.md",
        newMarkdown(properties, "[Target](other.md)"),
        new Map([["content/Other.md", "content/New.md"]]),
      ),
    /Ambiguous/,
  );
  assert.throws(
    () =>
      rewriteDocumentReferences(
        "content/Guide.md",
        newMarkdown(properties, '<img src="a.png">'),
        new Map(),
      ),
    /Raw HTML/,
  );
});

await test("trusted reference plans include incoming and outgoing edits without mutation", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-references-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = await Workspace.create(root, "References");
  const content = new ContentService(workspace);
  await fs.writeFile(path.join(root, "assets/images/cover.png"), "fixture");
  const target = await content.create({
    title: "Target",
    type: "article",
    body: "![Cover](../assets/images/cover.png)",
  });
  const incoming = await content.create({
    title: "Incoming",
    type: "article",
    body: "[Target](Target.md#part)",
  });
  const unrelated = await content.create({ title: "Other", type: "note", body: "Target.md" });
  const manager = new ReferenceManager(workspace);
  const backlinks = await manager.backlinks(target.path);
  assert.equal(backlinks.length, 1);
  assert.equal(backlinks[0]!.documentId, incoming.id);
  const plan = await manager.planMoves([
    { from: target.path, to: "content/Nested/Target.md" },
    { from: "assets/images/cover.png", to: "assets/images/new.png" },
  ]);
  assert.equal(plan.documents.length, 2);
  const moved = plan.documents.find((doc) => doc.id === target.id)!;
  const edited = plan.documents.find((doc) => doc.id === incoming.id)!;
  assert.equal(moved.revision, target.revision);
  assert.equal(moved.to, "content/Nested/Target.md");
  assert.equal(parseMarkdown(moved.source).body, "![Cover](../../assets/images/new.png)");
  assert.equal(parseMarkdown(edited.source).body, "[Target](Nested/Target.md#part)");
  assert.ok(!plan.documents.some((doc) => doc.id === unrelated.id));
  assert.equal((await content.read(target.id)).revision, target.revision);
  assert.equal((await content.read(incoming.id)).revision, incoming.revision);
  await assert.rejects(fs.stat(path.join(root, "content/Nested/Target.md")));
  assert.equal(await fs.readFile(path.join(root, "assets/images/cover.png"), "utf8"), "fixture");
  await assert.rejects(
    manager.planMoves([{ from: target.path, to: incoming.path }]),
    /already exists/,
  );
  await assert.rejects(
    manager.planMoves([{ from: "content/Missing.md", to: "content/New.md" }]),
    /source unavailable/,
  );
  await assert.rejects(
    manager.planMoves([{ from: "assets/images/cover.png", to: "assets/videos/cover.mp4" }]),
    /preserve library/,
  );
  await fs.writeFile(path.join(root, unrelated.path), "invalid");
  await assert.rejects(
    manager.planMoves([{ from: target.path, to: "content/New.md" }]),
    /frontmatter/,
  );
});

await test("leading file BOM is preserved in rename plans and byte revisions", async (t) => {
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
  const plan = await new ReferenceManager(workspace).planMoves([
    { from: doc.path, to: "content/Renamed.md" },
  ]);
  assert.equal(plan.documents[0]!.rewritten, 0);
  assert.deepEqual(Buffer.from(plan.documents[0]!.source, "utf8"), bytes);
  assert.equal(plan.documents[0]!.revision, revision);
  assert.notEqual(revision, doc.revision);
  assert.equal((await content.read(doc.id)).revision, revision);
  assert.equal((await content.readScoped(new Set([doc.id])))[0]!.revision, revision);
  await assert.rejects(
    content.update(doc.id, { revision: doc.revision, body: "stale" }),
    /Revision conflict/,
  );
  assert.deepEqual(await fs.readFile(file), bytes);
  const updated = await content.update(doc.id, { revision, body: "Changed" });
  const updatedBytes = await fs.readFile(file);
  assert.ok(updatedBytes.subarray(0, 3).equals(bytes.subarray(0, 3)));
  assert.equal(updated.revision, createHash("sha256").update(updatedBytes).digest("hex"));
  assert.equal(parseMarkdown(updatedBytes.toString("utf8")).body, "Changed");
});

await test("reference and metadata rewrites preserve the file BOM separately from the body BOM", () => {
  const original =
    "\uFEFF" +
    newMarkdown(
      { ...properties, cover: "../assets/images/cover.png" },
      "\uFEFF![Cover](../assets/images/cover.png)\n",
    );
  const result = rewriteDocumentReferences(
    "content/Guide.md",
    original,
    new Map([["assets/images/cover.png", "assets/images/new.png"]]),
  );
  assert.ok(result.source.startsWith("\uFEFF---\n"));
  assert.equal(parseMarkdown(result.source).properties.cover, "../assets/images/new.png");
  assert.equal(parseMarkdown(result.source).body, "\uFEFF![Cover](../assets/images/new.png)\n");
  assert.equal(result.rewritten, 2);
});

await test("planner checks complete filename component lengths including extensions", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-length-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = await Workspace.create(root, "References");
  const doc = await new ContentService(workspace).create({ title: "Guide", type: "article" });
  const asset = "assets/images/cover.png";
  await fs.writeFile(path.join(root, asset), "fixture");
  const manager = new ReferenceManager(workspace);
  for (const [from, prefix, ext, limit] of [
    [doc.path, "content/", ".md", 252],
    [asset, "assets/images/", ".png", 251],
  ] as const) {
    const valid = prefix + "a".repeat(limit) + ext;
    const invalid = prefix + "a".repeat(limit + 1) + ext;
    assert.equal((await manager.planMoves([{ from, to: valid }])).moves[0]!.to, valid);
    await assert.rejects(manager.planMoves([{ from, to: invalid }]), /component is too long/);
  }
  const unicodeValid = "content/" + "中".repeat(84) + ".md";
  const unicodeInvalid = "content/" + "中".repeat(84) + "a.md";
  assert.equal(
    (await manager.planMoves([{ from: doc.path, to: unicodeValid }])).moves[0]!.to,
    unicodeValid,
  );
  await assert.rejects(
    manager.planMoves([{ from: doc.path, to: unicodeInvalid }]),
    /component is too long/,
  );
});
