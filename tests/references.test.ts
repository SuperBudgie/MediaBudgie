import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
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
