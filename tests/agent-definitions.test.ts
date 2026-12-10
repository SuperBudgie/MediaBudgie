import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { stringify } from "yaml";
import { Agent } from "@mastra/core/agent";
import { Workspace, ContentService, AgentContentAccess } from "../packages/core/src/index.js";
import {
  agentDefinitionSchema,
  loadAgentDefinition,
  resolveAgentDefinition,
} from "../packages/agent/src/definitions.js";
import { runAgent } from "../packages/agent/src/runtime.js";
import { createProgram } from "../packages/cli/src/program.js";

const base = {
  schema_version: 1,
  name: "Writer",
  model: "openai/gpt-4.1-mini",
  instructions: "Write practical articles.",
};
async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-definition-"));
  const workspace = await Workspace.create(root, "Definitions");
  const content = new ContentService(workspace);
  const readable = await content.create({ title: "Read", type: "article" });
  const writable = await content.create({ title: "Write", type: "article" });
  const hidden = await content.create({ title: "Hidden", type: "article" });
  return {
    root,
    workspace,
    content,
    readable,
    writable,
    hidden,
    file: path.join(root, "agents/writer.yaml"),
    cleanup: () => fs.rm(root, { recursive: true, force: true }),
  };
}

await test("saved definitions select existing runtime profiles without granting access", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  await fs.writeFile(
    f.file,
    stringify({
      ...base,
      filesystem: "live-edit",
      grants: { read: [f.readable.id], write: [f.writable.id], createFolder: "" },
    }),
  );
  const { definition } = await loadAgentDefinition(f.workspace, "writer");
  const denied = resolveAgentDefinition(definition, "Draft", { read: [], write: [] });
  assert.equal(denied.model, base.model);
  assert.equal(denied.instructions, base.instructions);
  assert.equal(denied.name, base.name);
  assert.equal(denied.liveFilesystem, true);
  assert.equal(denied.nativeEdit, true);
  const empty = new AgentContentAccess(f.workspace, denied.grants);
  assert.deepEqual(await empty.list(), []);
  assert.equal(empty.canCreate(), false);
  assert.equal(empty.canWrite(f.writable.id), false);
  const approved = resolveAgentDefinition(definition, "Draft", {
    read: [f.readable.id],
    write: [f.writable.id],
    createFolder: "",
  });
  const access = new AgentContentAccess(f.workspace, approved.grants);
  assert.equal((await access.list()).length, 2);
  await assert.rejects(access.read(f.hidden.id));
  await assert.rejects(access.update(f.readable.id, f.readable.revision, "denied"));
  assert.equal(
    (await access.update(f.writable.id, f.writable.revision, "allowed")).body,
    "allowed",
  );
  assert.equal(
    (await access.create({ title: "Created", type: "article" })).properties.visibility,
    "private",
  );
  const readOnly = resolveAgentDefinition(definition, "Draft", {
    read: [f.writable.id],
    write: [],
  });
  assert.deepEqual(readOnly.grants.write, []);
  for (const grants of [
    { read: [f.hidden.id], write: [] },
    { read: [], write: [f.readable.id] },
    { read: [], write: [], createFolder: "Other" },
  ]) {
    assert.throws(
      () => resolveAgentDefinition(definition, "Draft", grants),
      /exceed Agent definition scope/,
    );
  }
});

await test("definition schema and loader reject unsafe or unsupported configuration", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  await fs.writeFile(f.file, stringify(base));
  const { definition: def } = await loadAgentDefinition(f.workspace, "writer");
  assert.equal(def.filesystem, "snapshot");
  assert.deepEqual(def.grants, { read: [], write: [] });
  for (const id of [
    "../writer",
    "Writer",
    "writer.yaml",
    "CON",
    "con",
    "missing",
    "writer/other",
  ]) {
    await assert.rejects(loadAgentDefinition(f.workspace, id));
  }
  for (const invalid of [
    { ...base, schema_version: 2 },
    { ...base, apiKey: "secret" },
    { ...base, tools: ["shell"] },
    { ...base, skills: ["script"] },
    { ...base, instructions: " " },
    { ...base, model: "invalid" },
    { ...base, filesystem: "shell" },
    { ...base, grants: { read: ["not-a-uuid"] } },
    { ...base, grants: { createFolder: "../assets" } },
    { ...base, grants: { createFolder: ".hidden" } },
  ]) {
    assert.throws(() => agentDefinitionSchema.parse(invalid));
    await fs.writeFile(f.file, stringify(invalid));
    await assert.rejects(loadAgentDefinition(f.workspace, "writer"));
  }
  await fs.writeFile(f.file, stringify(base) + "name: Duplicate\n");
  await assert.rejects(loadAgentDefinition(f.workspace, "writer"), /YAML/);
  await fs.writeFile(
    f.file,
    "schema_version: 1\nname: &name Writer\nmodel: openai/gpt-4.1-mini\ninstructions: *name\n",
  );
  await assert.rejects(loadAgentDefinition(f.workspace, "writer"), /alias/i);
});

await test("definition loader rejects hard links", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const outside = path.join(f.root, "other.yaml");
  await fs.writeFile(outside, stringify(base));
  await fs.link(outside, f.file);
  await assert.rejects(loadAgentDefinition(f.workspace, "writer"), /Unsupported filesystem entry/);
});

await test("definition CLI runs only approved configurations through the existing Mastra runtime", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  await fs.writeFile(f.file, stringify({ ...base, grants: { read: [f.readable.id] } }));
  let shown = "";
  const capture = t.mock.method(process.stdout, "write", (chunk: string) => {
    shown += chunk;
    return true;
  });
  try {
    await createProgram().parseAsync(["--workspace", f.root, "agent", "show", "writer"], {
      from: "user",
    });
  } finally {
    capture.mock.restore();
  }
  const { revision } = JSON.parse(shown) as { revision: string };
  assert.match(revision, /^[a-f0-9]{64}$/);
  const approval = ["--definition", "writer", "--definition-revision", revision];
  const generate = t.mock.method(Agent.prototype, "generate", () => {
    throw new Error("Stop before model execution");
  });
  const cli = (args: string[]) =>
    createProgram().parseAsync(["--workspace", f.root, "agent", "run", "Draft", ...args], {
      from: "user",
    });
  await assert.rejects(cli([]), /Choose exactly one/);
  await assert.rejects(
    cli(["--model", base.model, "--definition", "writer"]),
    /Choose exactly one/,
  );
  await assert.rejects(
    cli(["--definition", "writer", "--live-filesystem"]),
    /selects the filesystem profile/,
  );
  await assert.rejects(
    cli(["--definition", "writer", "--no-live-filesystem"]),
    /selects the filesystem profile/,
  );
  await assert.rejects(
    cli(["--definition", "writer", "--native-edit"]),
    /selects the filesystem profile/,
  );
  await assert.rejects(cli([...approval, "--read", f.hidden.id]), /exceed Agent definition scope/);
  assert.equal(generate.mock.callCount(), 0);
  await assert.rejects(cli([...approval, "--read", f.readable.id]), /Stop before model execution/);
  assert.equal(generate.mock.callCount(), 1);
  await assert.rejects(cli(["--definition", "writer"]), /require --definition-revision/);
  await assert.rejects(
    cli(["--model", base.model, "--definition-revision", revision]),
    /requires --definition/,
  );
  await fs.writeFile(
    f.file,
    stringify({ ...base, model: "other/model", grants: { read: [f.readable.id] } }),
  );
  await assert.rejects(cli([...approval, "--read", f.readable.id]), /Agent definition changed/);
  assert.equal(generate.mock.callCount(), 1);
  await assert.rejects(
    runAgent(
      f.workspace,
      resolveAgentDefinition(agentDefinitionSchema.parse(base), "Draft", { read: [], write: [] }),
    ),
    /Stop before model execution/,
  );
  assert.equal(generate.mock.callCount(), 2);
});
