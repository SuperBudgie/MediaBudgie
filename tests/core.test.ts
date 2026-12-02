import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  Workspace,
  ContentService,
  AssetService,
  encodeName,
  decodeName,
  documentFilename,
  parseMarkdown,
  editMarkdown,
  resolveReference,
} from "../packages/core/src/index.js";

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-"));
  const workspace = await Workspace.create(root, "Test");
  return {
    root,
    workspace,
    service: new ContentService(workspace),
    cleanup: () => fs.rm(root, { recursive: true, force: true }),
  };
}

await test("reversible multilingual filename codec", () => {
  for (const title of [
    'What is "AI"?',
    "企业估值？",
    "AIとは何ですか？",
    "기업가치 평가란?",
    "Évaluation",
    "ما هو الذكاء الاصطناعي؟",
    "🚀 growth 20%",
    "literal %3F",
    "a/b",
    "CON",
    "NUL.txt",
    ".hidden",
    "trailing. ",
  ]) {
    assert.equal(decodeName(encodeName(title)), title.normalize("NFC"));
  }
  assert.equal(documentFilename("What is AI?"), "What is AI%3F.md");
  assert.equal(encodeName("literal %3F"), "literal %253F");
  assert.throws(() => encodeName(" "));
  assert.throws(() => documentFilename("a".repeat(253)));
});

await test("workspace initializes separate flat libraries and mixed content", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  assert.equal((await f.workspace.libraries()).length, 6);
  await f.service.createFolder("", "Knowledge");
  const doc = await f.service.create({
    title: "What is AI?",
    folder: "Knowledge",
    type: "article",
    body: "Hello\n",
  });
  assert.equal(doc.path, "content/Knowledge/What is AI%3F.md");
  assert.equal(doc.properties.visibility, "private");
  const video = await f.service.create({ title: "教程", folder: "Knowledge", type: "video" });
  assert.notEqual(video.id, doc.id);
  assert.equal((await f.service.validate()).documents, 2);
  await assert.rejects(
    f.service.create({ title: "WHAT IS AI?", folder: "Knowledge", type: "article" }),
    /conflicting/,
  );
  await assert.rejects(
    f.service.create({ title: "Escape", folder: "../policies", type: "article" }),
  );
});

await test("updates preserve identity, unknown metadata and optimistic revision", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const doc = await f.service.create({ title: "Guide", type: "article", body: "Initial" });
  const updated = await f.service.update(doc.id, {
    revision: doc.revision,
    properties: { custom: { value: 1 } },
    body: "Changed",
  });
  assert.equal(updated.id, doc.id);
  assert.deepEqual(updated.properties.custom, { value: 1 });
  await assert.rejects(
    f.service.update(doc.id, { revision: doc.revision, body: "Stale" }),
    /Revision conflict/,
  );
  await assert.rejects(
    f.service.update(doc.id, {
      revision: updated.revision,
      agent: true,
      properties: { visibility: "public" },
    }),
    /body edits only/,
  );
  const published = await f.service.update(doc.id, {
    revision: updated.revision,
    properties: { visibility: "public" },
  });
  assert.ok(published.properties.published_at);
  assert.equal(published.properties.visibility, "public");
});

await test("body-only editing preserves original YAML comments and formatting", () => {
  const raw =
    "---\nid: 019b8c21-7b42-7000-8000-000000000001\n# keep this comment\ntype: article\nvisibility: private\ncreated_at: '2026-11-29T09:00:00Z'\ncustom: yes\n---\nOld";
  const next = editMarkdown(raw, "New");
  assert.equal(parseMarkdown(next).prefix, parseMarkdown(raw).prefix);
  assert.equal(parseMarkdown(next).body, "New");
});

await test("asset import and safe relative references", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const source = path.join(f.root, "cover.svg");
  await fs.writeFile(source, '<svg xmlns="http://www.w3.org/2000/svg"/>');
  const assets = new AssetService(f.workspace);
  assert.equal((await assets.import(source)).path, "assets/images/cover.svg");
  assert.equal((await assets.list()).length, 1);
  await f.service.create({
    title: "Guide",
    type: "article",
    body: "![Cover](../assets/images/cover.svg)",
  });
  const missing = await f.service.create({
    title: "Missing",
    type: "article",
    body: "![Missing](../assets/images/missing.png)",
  });
  assert.equal(missing.body, "![Missing](../assets/images/missing.png)");
  await assert.rejects(f.service.validate(), { code: "ENOENT" });
  await assert.rejects(
    f.service.create({
      title: "External",
      type: "article",
      body: "![External](https://example.com/a.png)",
    }),
  );
  await assert.rejects(
    f.service.create({ title: "Secrets", type: "article", body: "[secret](../.env)" }),
  );
  await assert.rejects(
    f.service.create({
      title: "Agent",
      type: "article",
      agent: true,
      body: "![Cover](../assets/images/cover.svg)",
    }),
  );
  assert.equal(
    resolveReference("content/Guide.md", {
      url: "../assets/images/a%253F.png",
      media: true,
      library: "images",
    }),
    "assets/images/a%3F.png",
  );
  assert.throws(() =>
    resolveReference("content/Guide.md", {
      url: "../assets/images/a%2Fb.png",
      media: true,
      library: "images",
    }),
  );
});

await test("symlink escape is rejected", { skip: process.platform === "win32" }, async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  await fs.symlink(os.tmpdir(), path.join(f.root, "content", "escape"));
  await assert.rejects(f.service.create({ title: "Escape", folder: "escape", type: "article" }));
});

await test("EOF frontmatter delimiter remains valid when a body is added", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const doc = await f.service.create({ title: "EOF delimiter", type: "article" });
  const filename = path.join(f.root, doc.path);
  const source = (await fs.readFile(filename, "utf8")).trimEnd();
  await fs.writeFile(filename, source);
  const current = await f.service.read(doc.id);
  const updated = await f.service.update(doc.id, {
    revision: current.revision,
    body: "New body",
  });
  assert.equal(updated.body, "New body");
  assert.equal(await fs.readFile(filename, "utf8"), source + "\nNew body");
  assert.throws(() => parseMarkdown(source + "New body"), /frontmatter/);
  const crlf = source.replaceAll("\n", "\r\n");
  assert.equal(editMarkdown(crlf, "New body"), crlf + "\r\nNew body");
  assert.equal(editMarkdown(source, ""), source);
});

await test("hidden content folders are rejected before creating files or folders", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const hidden = path.join(f.root, "content", ".drafts");
  await fs.mkdir(hidden);
  await assert.rejects(
    f.service.create({ title: "Draft", type: "article", folder: ".drafts" }),
    /Invalid content path/,
  );
  await assert.rejects(f.service.createFolder(".drafts", "Nested"), /Invalid content path/);
  assert.deepEqual(await fs.readdir(hidden), []);
  assert.deepEqual(await f.service.tree(), []);
  const visible = await f.service.createFolder("", ".drafts");
  assert.equal(visible, "content/%2Edrafts");
  const doc = await f.service.create({ title: "Draft", type: "article", folder: "%2Edrafts" });
  assert.equal(doc.path, "content/%2Edrafts/Draft.md");
});

await test("noncanonical parent directories cannot receive new content", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const folder = path.join(f.root, "content", "literal%3f");
  await fs.mkdir(folder);
  await assert.rejects(f.service.create({ title: "Draft", type: "article", folder: "literal%3f" }));
  await assert.rejects(f.service.createFolder("literal%3f", "Nested"));
  assert.deepEqual(await fs.readdir(folder), []);
});

await test("references cannot target unsupported asset libraries or non-document content", () => {
  assert.throws(() =>
    resolveReference("content/Guide.md", { url: "../assets/unknown/file.txt", media: false }),
  );
  assert.throws(() => resolveReference("content/Guide.md", { url: "secret.txt", media: false }));
});

await test("asset import does not overwrite a conflicting filename or leave a staging file", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const source = path.join(f.root, "cover.svg");
  await fs.writeFile(source, "<svg/>");
  const service = new AssetService(f.workspace);
  await service.import(source);
  await fs.writeFile(source, "<svg>changed</svg>");
  await assert.rejects(service.import(source), /conflicting/);
  assert.equal(await fs.readFile(path.join(f.root, "assets/images/cover.svg"), "utf8"), "<svg/>");
  assert.deepEqual((await fs.readdir(path.join(f.root, "assets/images"))).sort(), [
    ".storage.yaml",
    "cover.svg",
  ]);
});

await test("missing author-managed references do not block independent saves", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const target = await f.service.create({ title: "Target", type: "article" });
  await fs.writeFile(path.join(f.root, "assets/images/cover.png"), "fixture");
  const doc = await f.service.create({
    title: "Guide",
    type: "article",
    body: "[Target](Target.md)\n![Cover](../assets/images/cover.png)",
  });
  await fs.rename(path.join(f.root, target.path), path.join(f.root, "content/Renamed.md"));
  await fs.unlink(path.join(f.root, "assets/images/cover.png"));
  assert.equal((await f.service.read(doc.id)).revision, doc.revision);
  const updated = await f.service.update(doc.id, {
    revision: doc.revision,
    body: doc.body + "\n[Future](Future/Note.md)",
    properties: { cover: "../assets/images/cover.png" },
  });
  assert.equal(updated.body, doc.body + "\n[Future](Future/Note.md)");
  assert.equal(updated.properties.cover, "../assets/images/cover.png");
  await assert.rejects(f.service.validate(), { code: "ENOENT" });
  await assert.rejects(
    f.service.update(doc.id, {
      revision: updated.revision,
      agent: true,
      body: updated.body + "\n[New](New.md)",
    }),
    /New local references/,
  );
  const agentEdit = await f.service.update(doc.id, {
    revision: updated.revision,
    agent: true,
    body: updated.body + "\nMore text",
  });
  assert.ok(agentEdit.body.endsWith("More text"));
  await assert.rejects(
    f.service.update(doc.id, { revision: agentEdit.revision, body: "[Secret](../.env)" }),
    /allowed libraries/,
  );
});

await test("authoring still rejects unsafe existing reference targets", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  await fs.mkdir(path.join(f.root, "assets/images/folder.png"));
  await assert.rejects(
    f.service.create({
      title: "Folder link",
      type: "article",
      body: "![Folder](../assets/images/folder.png)",
    }),
    /not a file/,
  );
  const source = path.join(f.root, "source.png");
  await fs.writeFile(source, "fixture");
  await fs.link(source, path.join(f.root, "assets/images/hard.png"));
  await assert.rejects(
    f.service.create({
      title: "Hard link",
      type: "article",
      body: "![Hard](../assets/images/hard.png)",
    }),
    /Unsupported filesystem entry/,
  );
});

await test("legacy journal blocks writes without modifying recovery data", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const doc = await f.service.create({ title: "Existing", type: "article", body: "Original" });
  const journal = path.join(f.root, ".mediabudgie-transaction.tmp");
  await fs.writeFile(journal, "legacy recovery data");
  await assert.rejects(
    f.service.create({ title: "Blocked", type: "article" }),
    /Legacy transaction journal present/,
  );
  await assert.rejects(
    f.service.update(doc.id, { revision: doc.revision, body: "Blocked" }),
    /Legacy transaction journal present/,
  );
  await assert.rejects(f.service.createFolder("", "Blocked"), /Legacy transaction journal present/);
  const source = path.join(f.root, "asset.png");
  await fs.writeFile(source, "fixture");
  await assert.rejects(
    new AssetService(f.workspace).import(source),
    /Legacy transaction journal present/,
  );
  assert.equal(await fs.readFile(journal, "utf8"), "legacy recovery data");
  assert.equal((await f.service.read(doc.id)).revision, doc.revision);
  await assert.rejects(fs.stat(path.join(f.root, ".mediabudgie-write.lock")), { code: "ENOENT" });
});

await test("strict reference diagnostics identify the source and original destination", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  await f.service.createFolder("", "Guides");
  const link = "../Missing%20page.md?view=full#intro";
  const doc = await f.service.create({
    title: "Guide",
    folder: "Guides",
    type: "article",
    body: `[Missing](${link})`,
  });
  await assert.rejects(f.service.validate(), {
    code: "ENOENT",
    message: `Missing reference "${link}" in "${doc.path}"`,
  });
  const cover = "../../assets/images/missing.png";
  await f.service.update(doc.id, {
    revision: doc.revision,
    body: "Draft",
    properties: { cover },
  });
  await assert.rejects(f.service.validate(), {
    code: "ENOENT",
    message: `Missing reference "${cover}" in "${doc.path}"`,
  });
});
