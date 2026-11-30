import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  Workspace,
  ContentService,
  TransactionManager,
  newMarkdown,
  parseMarkdown,
  editMarkdown,
  type DocumentChange,
} from "../packages/core/src/index.js";
import { revisionOf, transactionJournalPath } from "../packages/core/src/filesystem.js";

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-lifecycle-"));
  const workspace = await Workspace.create(root, "Lifecycle");
  const content = new ContentService(workspace);
  const old = await content.create({ title: "Old", type: "article", body: "Original" });
  const original = "\uFEFF" + (await fs.readFile(path.join(root, old.path), "utf8"));
  await fs.writeFile(path.join(root, old.path), original);
  const incoming = await content.create({ title: "Index", type: "article", body: "[Old](Old.md)" });
  const indexSource = await fs.readFile(path.join(root, incoming.path), "utf8");
  const target = "content/New.md";
  const changes: DocumentChange[] = [
    { path: old.path, expectedRevision: revisionOf(original), source: null },
    { path: target, expectedRevision: null, source: original },
    {
      path: incoming.path,
      expectedRevision: incoming.revision,
      source: editMarkdown(indexSource, "[Old](New.md)"),
    },
  ];
  return {
    root,
    workspace,
    content,
    old,
    original,
    incoming,
    indexSource,
    target,
    changes,
    manager: new TransactionManager(workspace),
    cleanup: () => fs.rm(root, { recursive: true, force: true }),
  };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

async function assertOriginals(f: Fixture) {
  assert.equal(await fs.readFile(path.join(f.root, f.old.path), "utf8"), f.original);
  assert.equal(await fs.readFile(path.join(f.root, f.incoming.path), "utf8"), f.indexSource);
  await assert.rejects(fs.stat(path.join(f.root, f.target)), { code: "ENOENT" });
  assert.ok(
    !(await fs.readdir(path.join(f.root, "content"))).some((name) =>
      name.startsWith(".mediabudgie-"),
    ),
  );
  assert.deepEqual(await f.manager.status(), { pending: false, locked: false });
}

function interrupt(f: Fixture, mode: string) {
  const module = new URL("../packages/core/src/index.js", import.meta.url).href;
  const script = `
    import fs from "node:fs/promises";
    import path from "node:path";
    import { syncBuiltinESMExports } from "node:module";
    import { Workspace, TransactionManager } from ${JSON.stringify(module)};
    const workspace = await Workspace.open(process.argv[1]);
    const changes = JSON.parse(process.argv[2]);
    const mode = process.argv[3];
    const manager = new TransactionManager(workspace);
    const link = fs.link;
    const unlink = fs.unlink;
    const old = path.join(workspace.root, changes[0].path);
    const target = path.join(workspace.root, changes[1].path);
    fs.link = async (from, to) => {
      if (mode === "before-link" && to === target) process.exit(73);
      await link(from, to);
      if ((mode === "after-link" && to === target) || (mode === "rollback-link" && to === old)) process.exit(73);
    };
    fs.unlink = async (file) => {
      await unlink(file);
      if (mode === "after-remove" && file === old) process.exit(73);
      if (mode === "after-stage-cleanup" && path.dirname(file) === path.dirname(target) && path.basename(file).startsWith(".mediabudgie-") && path.basename(file).endsWith("-1.tmp")) process.exit(73);
    };
    syncBuiltinESMExports();
    try {
      if (mode === "rollback-link") await manager.recover();
      else await manager.changeDocuments(changes);
    } catch (error) {
      console.error(String(error));
      process.exitCode = 1;
    }
  `;
  const child = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", script, f.root, JSON.stringify(f.changes), mode],
    { encoding: "utf8", timeout: 30000 },
  );
  assert.equal(child.status, 73, child.stderr);
}

async function releaseDeadLock(f: Fixture) {
  await fs.unlink(path.join(f.root, ".mediabudgie-write.lock"));
}

await test("lifecycle transaction validates and commits the final Markdown inventory", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const result = await f.manager.changeDocuments(f.changes);
  assert.equal(result.documents, 3);
  await assert.rejects(fs.stat(path.join(f.root, f.old.path)), { code: "ENOENT" });
  assert.equal(await fs.readFile(path.join(f.root, f.target), "utf8"), f.original);
  assert.equal((await f.content.read(f.old.id)).path, f.target);
  assert.equal((await f.content.read(f.incoming.id)).body, "[Old](New.md)");
  assert.equal((await f.content.validate()).documents, 2);
  assert.deepEqual(await f.manager.status(), { pending: false, locked: false });
});

await test("lifecycle preflight rejects dangling references, duplicate IDs and occupied destinations", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  await assert.rejects(f.manager.changeDocuments([f.changes[0]!]), /Missing document reference/);
  await assert.rejects(f.manager.changeDocuments([f.changes[1]!]), /Duplicate document ID/);
  await assert.rejects(
    f.manager.changeDocuments([
      { ...f.changes[1]!, path: "content/Absent/New.md" },
      f.changes[0]!,
      { ...f.changes[2]!, source: editMarkdown(f.indexSource, "[Old](Absent/New.md)") },
    ]),
  );
  await assert.rejects(
    f.manager.changeDocuments([
      { ...f.changes[1]!, path: "content/old.md" },
      f.changes[0]!,
      f.changes[2]!,
    ]),
    /Duplicate transaction path/,
  );
  await fs.mkdir(path.join(f.root, f.target));
  await assert.rejects(f.manager.changeDocuments(f.changes), /Unsafe transaction file/);
  await fs.rmdir(path.join(f.root, f.target));
  await assertOriginals(f);
  const fresh = newMarkdown({ ...parseMarkdown(f.original).properties, id: randomUUID() }, "Fresh");
  assert.equal(
    (await f.manager.changeDocuments([{ path: f.target, expectedRevision: null, source: fresh }]))
      .documents,
    1,
  );
  await f.manager.changeDocuments([
    { path: f.target, expectedRevision: revisionOf(fresh), source: null },
  ]);
  await assertOriginals(f);
});

await test("lifecycle recovery handles crashes before and after exclusive linking", async () => {
  for (const mode of ["after-remove", "before-link", "after-link", "after-stage-cleanup"]) {
    const f = await fixture();
    try {
      interrupt(f, mode);
      assert.deepEqual(await f.manager.status(), { pending: true, locked: true });
      if (mode === "after-link") {
        assert.equal((await fs.stat(path.join(f.root, f.target))).nlink, 2);
      }
      await releaseDeadLock(f);
      assert.equal((await f.manager.recover())?.documents, 3);
      await assertOriginals(f);
    } finally {
      await f.cleanup();
    }
  }
});

await test("interrupted restoration of a removed file is recoverable", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  interrupt(f, "after-link");
  await releaseDeadLock(f);
  interrupt(f, "rollback-link");
  assert.equal((await fs.stat(path.join(f.root, f.old.path))).nlink, 2);
  await releaseDeadLock(f);
  await f.manager.recover();
  await assertOriginals(f);
});

await test("recovery refuses unrecognized external files before removing staging links", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  interrupt(f, "after-link");
  await releaseDeadLock(f);
  const external = editMarkdown(f.original, "External");
  await fs.writeFile(path.join(f.root, f.old.path), external);
  await assert.rejects(f.manager.recover(), /unexpected document revision/);
  assert.equal(await fs.readFile(path.join(f.root, f.old.path), "utf8"), external);
  assert.equal((await fs.stat(path.join(f.root, f.target))).nlink, 2);
  await fs.unlink(path.join(f.root, f.old.path));
  await f.manager.recover();
  await assertOriginals(f);
});

await test("version-one replacement journals remain recoverable", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const after = editMarkdown(f.original, "Interrupted");
  await fs.writeFile(path.join(f.root, f.old.path), after);
  await fs.writeFile(
    path.join(f.root, transactionJournalPath),
    JSON.stringify({
      version: 1,
      id: randomUUID(),
      entries: [
        {
          path: f.old.path,
          before: f.original,
          after,
          beforeRevision: revisionOf(f.original),
          afterRevision: revisionOf(after),
        },
      ],
    }),
  );
  await f.manager.recover();
  await assertOriginals(f);
});
