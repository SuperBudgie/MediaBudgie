import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Workspace, ContentService } from "../packages/core/src/index.js";
import { manageAgent, listAgents } from "../packages/agent/src/manager.js";
import { loadAgentDefinition, resolveAgentDefinition } from "../packages/agent/src/definitions.js";
import { invokeContribution, type AgentFactories } from "../packages/agent/src/contributions.js";
import { createProgram } from "../packages/cli/src/program.js";

async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mb-packages-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return Workspace.create(root, "文章");
}

await test("zero Agents, manual actions with AI off, independent removal", async (t) => {
  const w = await fixture(t);
  assert.deepEqual(await listAgents(w), []);
  const content = new ContentService(w);
  const doc = await content.create({ type: "article", title: "独立", body: "preserved" });
  const id = "superbudgie.wechat";
  await manageAgent(w, "install", "agents/wechat");
  await manageAgent(w, "install", "agents/s3");
  await assert.rejects(manageAgent(w, "install", "agents/wechat"), /already installed/);
  await manageAgent(w, "ai-off", id);
  await assert.rejects(loadAgentDefinition(w, id), /unavailable/);
  assert.deepEqual(await invokeContribution(w, id, "preview", " <img> & 你好 "), {
    html: "<p>&lt;img&gt; &amp; 你好</p>",
  });
  assert.equal(await invokeContribution(w, id, "format", " A \n B "), "A\n\nB");
  assert.deepEqual(await invokeContribution(w, id, "templates", ""), {
    type: "list",
    items: ["standard", "compact"],
  });
  assert.equal(await invokeContribution(w, id, "style", ""), "standard");
  await manageAgent(w, "disable", id);
  assert.deepEqual((await listAgents(w))[0]?.contributes, {});
  await assert.rejects(invokeContribution(w, id, "preview", ""), /disabled/);
  await manageAgent(w, "enable", id);
  assert.equal((await listAgents(w))[0]?.chat, false);
  await manageAgent(w, "ai-on", id);
  assert.equal((await listAgents(w))[0]?.chat, true);
  await manageAgent(w, "uninstall", id);
  assert.deepEqual(await invokeContribution(w, "superbudgie.s3", "objects", "img/a b.jpg"), {
    key: "img/a b.jpg",
    path: "img/a%20b.jpg",
  });
  assert.equal((await content.read(doc.id)).body, "preserved");
});

await test("active media library blocks storage removal", async (t) => {
  const w = await fixture(t);
  await manageAgent(w, "install", "agents/s3");
  await fs.writeFile(
    path.join(w.root, "assets/images/.storage.yaml"),
    "provider: superbudgie.s3.objects\n",
  );
  for (const action of ["disable", "uninstall"] as const) {
    await assert.rejects(manageAgent(w, action, "superbudgie.s3"), /active storage/);
  }
  assert.equal((await listAgents(w))[0]?.enabled, true);
});

await test("skills stay private, snapshotted, reviewed and grant limited", async (t) => {
  const w = await fixture(t);
  const source = path.join(w.root, "source");
  await fs.cp("agents/writer", source, { recursive: true });
  await manageAgent(w, "install", source);
  await manageAgent(w, "install", "agents/wechat");
  const id = "superbudgie.writer";
  const reviewed = await loadAgentDefinition(w, id);
  assert.match(reviewed.definition.instructions, /contradictory dates/);
  assert.doesNotMatch(
    (await loadAgentDefinition(w, "superbudgie.wechat")).definition.instructions,
    /contradictory dates/,
  );
  assert.throws(
    () =>
      resolveAgentDefinition(reviewed.definition, "", {
        read: ["bbd4aa33-fcec-4292-a04a-4570b3371991"],
        write: [],
      }),
    /exceed/,
  );
  await fs.writeFile(path.join(source, "skills/proofread/SKILL.md"), "Changed");
  assert.deepEqual(await loadAgentDefinition(w, id), reviewed);
  await manageAgent(w, "uninstall", id);
  await manageAgent(w, "install", source);
  await assert.rejects(
    createProgram().parseAsync(
      [
        "--workspace",
        w.root,
        "agent",
        "chat",
        "--definition",
        id,
        "--definition-revision",
        reviewed.revision,
      ],
      { from: "user" },
    ),
    /definition changed/,
  );
});

await test("rejects executable manifest, duplicate keys, traversal and linked skills", async (t) => {
  const w = await fixture(t);
  const source = path.join(w.root, "source");
  await fs.cp("agents/writer", source, { recursive: true });
  const file = path.join(source, "agent.yaml");
  const valid = await fs.readFile(file, "utf8");
  for (const text of [
    valid + "main: ./agent.js\n",
    valid + "name: duplicate\n",
    valid.replace("proofread", "../escape"),
  ]) {
    await fs.writeFile(file, text);
    await assert.rejects(manageAgent(w, "install", source));
  }
  await fs.writeFile(file, valid);
  await fs.link(path.join(source, "skills/proofread/SKILL.md"), path.join(source, "alias"));
  await assert.rejects(manageAgent(w, "install", source), /Unsupported filesystem/);
  assert.deepEqual(await listAgents(w), []);
});

await test("activation is lazy and teardown runs after handler failure", async (t) => {
  const w = await fixture(t);
  const id = "superbudgie.wechat";
  const events: string[] = [];
  const factories: AgentFactories = new Map([
    [
      id,
      async () => ({
        async activate() {
          events.push("activate");
        },
        handlers: {
          commands: new Map([
            [
              "format",
              () => {
                throw new Error("failed");
              },
            ],
          ]),
        },
        async deactivate() {
          events.push("dispose");
        },
      }),
    ],
  ]);
  await manageAgent(w, "install", "agents/wechat");
  await assert.rejects(invokeContribution(w, id, "unknown", "", factories), /Unknown/);
  assert.deepEqual(events, []);
  await assert.rejects(invokeContribution(w, id, "format", "", factories), /failed/);
  assert.deepEqual(events, ["activate", "dispose"]);
});
