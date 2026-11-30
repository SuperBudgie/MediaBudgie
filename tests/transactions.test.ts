import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  Workspace,
  ContentService,
  TransactionManager,
  editMarkdown,
  parseMarkdown,
  type DocumentReplacement,
} from "../packages/core/src/index.js";
import { transactionJournalPath, revisionOf } from "../packages/core/src/filesystem.js";

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-tx-"));
  const workspace = await Workspace.create(root, "Transactions");
  const content = new ContentService(workspace);
  const replacements: DocumentReplacement[] = [];
  const originals = new Map<string, string>();
  for (const title of ["First", "Second"]) {
    const doc = await content.create({ title, type: "article", body: "Old " + title });
    const file = path.join(root, doc.path);
    let source = await fs.readFile(file, "utf8");
    if (title === "First") {
      source = "\uFEFF" + source.replace("type: article", "type: article # keep");
      await fs.writeFile(file, source);
    }
    originals.set(doc.path, source);
    replacements.push({
      path: doc.path,
      expectedRevision: revisionOf(source),
      source: editMarkdown(source, "New " + title),
    });
  }
  return {
    root,
    workspace,
    content,
    replacements,
    originals,
    manager: new TransactionManager(workspace),
    cleanup: () => fs.rm(root, { recursive: true, force: true }),
  };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

async function assertOriginals(f: Fixture) {
  for (const [relative, source] of f.originals) {
    assert.equal(await fs.readFile(path.join(f.root, relative), "utf8"), source);
  }
}

function interrupted(f: Fixture, mode: "fail" | "crash-first" | "crash-second" | "recover-crash") {
  const module = new URL("../packages/core/src/index.js", import.meta.url).href;
  // Inject failures at the real filesystem rename boundary in a separate
  // process. No production hook or mock transaction algorithm is required.
  const script = `
    import fs from "node:fs/promises";
    import path from "node:path";
    import { syncBuiltinESMExports } from "node:module";
    import { Workspace, TransactionManager } from ${JSON.stringify(module)};
    const root = process.argv[1];
    const replacements = JSON.parse(process.argv[2]);
    const mode = process.argv[3];
    const workspace = await Workspace.open(root);
    const manager = new TransactionManager(workspace);
    const rename = fs.rename;
    let count = 0;
    fs.rename = async (from, to) => {
      const document = replacements.some((item) => path.join(workspace.root, item.path) === to);
      if (document) count++;
      if (document && count === 2 && mode === "fail") throw new Error("Injected rename failure");
      await rename(from, to);
      if (document && ((count === 1 && (mode === "crash-first" || mode === "recover-crash")) ||
          (count === 2 && mode === "crash-second"))) process.exit(73);
    };
    syncBuiltinESMExports();
    try {
      if (mode === "recover-crash") await manager.recover();
      else await manager.replaceDocuments(replacements);
    } catch (error) {
      console.error(String(error));
      process.exitCode = 1;
    }
  `;
  return spawnSync(
    process.execPath,
    ["--input-type=module", "-e", script, f.root, JSON.stringify(f.replacements), mode],
    { encoding: "utf8", timeout: 30000 },
  );
}

async function releaseDeadProcessLock(f: Fixture) {
  // Only called after spawnSync confirms the child process exited.
  await fs.unlink(path.join(f.root, ".mediabudgie-write.lock"));
}

await test("document transactions commit validated replacements and remove the journal", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const result = await f.manager.replaceDocuments(f.replacements);
  assert.equal(result.documents, 2);
  for (const replacement of f.replacements) {
    const source = await fs.readFile(path.join(f.root, replacement.path), "utf8");
    assert.equal(source, replacement.source);
    assert.equal(
      parseMarkdown(source).properties.id,
      parseMarkdown(f.originals.get(replacement.path)!).properties.id,
    );
  }
  assert.deepEqual(await f.manager.status(), { pending: false, locked: false });
  assert.equal(await f.manager.recover(), null);
  const noOp = await f.manager.replaceDocuments(
    f.replacements.map((replacement) => ({
      ...replacement,
      expectedRevision: revisionOf(replacement.source),
    })),
  );
  assert.equal(noOp.documents, 0);
  assert.deepEqual(await f.manager.status(), { pending: false, locked: false });
});

await test("transaction preflight rejects stale revisions and invalid replacements without writing", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const [first, second] = f.replacements;
  await assert.rejects(
    f.manager.replaceDocuments([first!, { ...second!, expectedRevision: "0".repeat(64) }]),
    /revision conflict/,
  );
  await assert.rejects(
    f.manager.replaceDocuments([first!, { ...first! }]),
    /Duplicate transaction path/,
  );
  await assert.rejects(f.manager.replaceDocuments([first!, { ...second!, path: ".env" }]));
  await assert.rejects(
    f.manager.replaceDocuments([
      first!,
      {
        ...second!,
        source: second!.source.replace(
          "visibility: private",
          "visibility: public\npublished_at: 2026-11-29T09:00:00Z",
        ),
      },
    ]),
    /publication metadata/,
  );
  await assert.rejects(
    f.manager.replaceDocuments([
      first!,
      { ...second!, source: editMarkdown(second!.source, "[missing](Missing.md)") },
    ]),
  );
  await assertOriginals(f);
  assert.deepEqual(await f.manager.status(), { pending: false, locked: false });
});

await test("a handled commit failure rolls back earlier writes", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const child = interrupted(f, "fail");
  assert.equal(child.status, 1, child.stderr);
  assert.match(child.stderr, /Injected rename failure/);
  await assertOriginals(f);
  assert.deepEqual(await f.manager.status(), { pending: false, locked: false });
});

await test("process interruption retains a recoverable journal and blocks ordinary writers", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const child = interrupted(f, "crash-first");
  assert.equal(child.status, 73, child.stderr);
  assert.deepEqual(await f.manager.status(), { pending: true, locked: true });
  assert.equal(
    await fs.readFile(path.join(f.root, f.replacements[0]!.path), "utf8"),
    f.replacements[0]!.source,
  );
  assert.equal(
    await fs.readFile(path.join(f.root, f.replacements[1]!.path), "utf8"),
    f.originals.get(f.replacements[1]!.path),
  );
  await assert.rejects(f.manager.recover(), /locked/);
  await releaseDeadProcessLock(f);
  await assert.rejects(
    f.content.create({ title: "Blocked", type: "note" }),
    /requires transaction recovery/,
  );
  await assert.rejects(f.manager.replaceDocuments(f.replacements), /requires transaction recovery/);
  const recovered = await f.manager.recover();
  assert.equal(recovered?.documents, 2);
  await assertOriginals(f);
  assert.equal(await f.manager.recover(), null);
  assert.deepEqual(await f.manager.status(), { pending: false, locked: false });
});

await test("rollback can itself be interrupted and repeated", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const child = interrupted(f, "crash-second");
  assert.equal(child.status, 73, child.stderr);
  await releaseDeadProcessLock(f);
  const rollback = interrupted(f, "recover-crash");
  assert.equal(rollback.status, 73, rollback.stderr);
  assert.deepEqual(await f.manager.status(), { pending: true, locked: true });
  await releaseDeadProcessLock(f);
  assert.equal((await f.manager.recover())?.documents, 2);
  await assertOriginals(f);
  assert.deepEqual(await f.manager.status(), { pending: false, locked: false });
});

await test("recovery rejects changed files and corrupt journals before making any rollback writes", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const child = interrupted(f, "crash-second");
  assert.equal(child.status, 73, child.stderr);
  await releaseDeadProcessLock(f);
  const journal = path.join(f.root, transactionJournalPath);
  const saved = await fs.readFile(journal, "utf8");
  await fs.writeFile(journal, "{}");
  await assert.rejects(f.manager.recover());
  await assert.rejects(
    f.content.create({ title: "Blocked", type: "note" }),
    /requires transaction recovery/,
  );
  assert.equal(
    await fs.readFile(path.join(f.root, f.replacements[0]!.path), "utf8"),
    f.replacements[0]!.source,
  );
  await fs.writeFile(journal, saved);
  const first = f.replacements[0]!;
  const second = f.replacements[1]!;
  const external = editMarkdown(first.source, "External change");
  await fs.writeFile(path.join(f.root, first.path), external);
  await assert.rejects(f.manager.recover(), /unexpected document revision/);
  assert.equal(await fs.readFile(path.join(f.root, first.path), "utf8"), external);
  assert.equal(await fs.readFile(path.join(f.root, second.path), "utf8"), second.source);
  assert.deepEqual(await f.manager.status(), { pending: true, locked: false });
  // Explicit trusted resolution restores a recognized state; recovery can retry.
  await fs.writeFile(path.join(f.root, first.path), first.source);
  await f.manager.recover();
  await assertOriginals(f);
});
