import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { stringify } from "yaml";
import type { AgentControllerEvent } from "@mastra/core/agent-controller";
import { ContentService, Workspace } from "../packages/core/src/index.js";
import { createAgentSession, type AgentSessionOptions } from "../packages/agent/src/session.js";
import { createProgram } from "../packages/cli/src/program.js";

type Reply = { text: string } | { toolName: string; input: unknown };

function model(replies: Reply[], requests: string[]): AgentSessionOptions["model"] {
  return {
    specificationVersion: "v2",
    provider: "test",
    modelId: "test",
    supportedUrls: {},
    async doGenerate() {
      throw new Error("Unexpected non-streaming model call");
    },
    async doStream(input: unknown) {
      requests.push(JSON.stringify(input));
      const reply = replies.shift();
      if (!reply) {
        throw new Error("Unexpected model call");
      }
      const chunks = [
        { type: "stream-start", warnings: [] },
        { type: "response-metadata", id: "mock", modelId: "test", timestamp: new Date(0) },
        ...("text" in reply
          ? [
              { type: "text-start", id: "text" },
              { type: "text-delta", id: "text", delta: reply.text },
              { type: "text-end", id: "text" },
            ]
          : [
              {
                type: "tool-call",
                toolCallId: "call-" + requests.length,
                toolName: reply.toolName,
                input: JSON.stringify(reply.input),
              },
            ]),
        {
          type: "finish",
          finishReason: "text" in reply ? "stop" : "tool-calls",
          usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        },
      ];
      return {
        warnings: [],
        rawCall: { rawPrompt: null, rawSettings: {} },
        stream: new ReadableStream({
          start(controller) {
            for (const chunk of chunks) {
              controller.enqueue(chunk);
            }
            controller.close();
          },
        }),
      };
    },
  } as unknown as AgentSessionOptions["model"];
}

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mediabudgie-session-"));
  const workspace = await Workspace.create(root, "Sessions");
  const content = new ContentService(workspace);
  return { root, workspace, content, cleanup: () => fs.rm(root, { recursive: true, force: true }) };
}

for (const liveFilesystem of [false, true]) {
  await test(
    "native session recalls prior turns and isolates grants (" +
      (liveFilesystem ? "live" : "snapshot") +
      ")",
    { timeout: 30000 },
    async (t) => {
      const f = await fixture();
      t.after(f.cleanup);
      const hidden = await f.content.create({
        title: "Hidden",
        type: "article",
        body: "ungranted-secret",
      });
      const requests: string[] = [];
      const events: AgentControllerEvent[] = [];
      const replies: Reply[] = [
        {
          toolName: "create_content",
          input: { title: "Draft", type: "article", body: "draft-secret" },
        },
        { text: "Created" },
        { text: "Recalled" },
      ];
      const first = await createAgentSession(
        f.workspace,
        {
          model: model(replies, requests),
          grants: { read: [], write: [], createFolder: "" },
          liveFilesystem,
        },
        (event) => events.push(event),
      );
      try {
        await first.send("Remember marker-previous-turn and create a draft.");
        const draft = (await f.content.tree()).find(
          (entry) => entry.kind === "document" && entry.title === "Draft",
        );
        assert.ok(draft && draft.kind === "document");
        const doc = await f.content.read(draft.id);
        assert.equal(doc.body, "draft-secret");
        assert.equal(doc.properties.visibility, "private");
        await first.send("What did I ask?");
        assert.equal(replies.length, 0);
        assert.match(requests.at(-1)!, /marker-previous-turn/);
        assert.match(requests[0]!, /create_content/);
        assert.doesNotMatch(
          requests[0]!,
          /ungranted-secret|ask_user|submit_plan|task_write|mastra_workspace_write_file|mastra_workspace_delete/,
        );
        assert.ok(
          events.some(
            (event) => event.type === "tool_start" && event.toolName === "create_content",
          ),
        );
        assert.ok(
          events.some(
            (event) => event.type === "message_update" && event.event.type === "text-delta",
          ),
        );
        const otherRequests: string[] = [];
        const other = await createAgentSession(
          f.workspace,
          {
            model: model(
              [{ toolName: "read_content", input: { id: doc.id } }, { text: "Denied" }],
              otherRequests,
            ),
            grants: { read: [], write: [] },
            liveFilesystem,
          },
          () => {},
        );
        try {
          await other.send("Read the document.");
          assert.doesNotMatch(
            otherRequests.join("\n"),
            /marker-previous-turn|draft-secret|ungranted-secret/,
          );
          assert.match(otherRequests.at(-1)!, /Operation denied/);
          assert.doesNotMatch(otherRequests[0]!, /create_content/);
        } finally {
          await other.close();
        }
        assert.equal((await f.content.read(hidden.id)).body, "ungranted-secret");
      } finally {
        await first.close();
      }
      await first.close();
      await assert.rejects(first.send("after close"), /closed/);
    },
  );
}

await test("chat rejects stale definition revisions and excess grants before runtime startup", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const doc = await f.content.create({ title: "Hidden", type: "article" });
  await fs.writeFile(
    path.join(f.root, "agents/writer.yaml"),
    stringify({
      schema_version: 1,
      name: "Writer",
      model: "openai/gpt-4.1-mini",
      instructions: "Write.",
    }),
  );
  const { loadAgentDefinition } = await import("../packages/agent/src/definitions.js");
  const { revision } = await loadAgentDefinition(f.workspace, "writer");
  const cli = (hash: string, args: string[] = []) =>
    createProgram().parseAsync(
      [
        "--workspace",
        f.root,
        "agent",
        "chat",
        "--definition",
        "writer",
        "--definition-revision",
        hash,
        ...args,
      ],
      { from: "user" },
    );
  await assert.rejects(cli("stale"), /definition changed/);
  await assert.rejects(cli(revision, ["--read", doc.id]), /exceed Agent definition scope/);
});

await test("installed Writer supplies its private skill to a scoped Mastra session", async (t) => {
  const f = await fixture();
  t.after(f.cleanup);
  const { manageAgent } = await import("../packages/agent/src/manager.js");
  const { openChatSession } = await import("../packages/agent/src/contributions.js");
  const { loadAgentDefinition, resolveAgentDefinition } =
    await import("../packages/agent/src/definitions.js");
  const id = "superbudgie.writer";
  await manageAgent(f.workspace, "install", "agents/writer");
  const { definition } = await loadAgentDefinition(f.workspace, id);
  const approved = resolveAgentDefinition(definition, "", { read: [], write: [] });
  const requests: string[] = [];
  const session = await openChatSession(id, [
    f.workspace,
    { ...approved, model: model([{ text: "OK" }], requests) },
    () => {},
  ]);
  try {
    await session.send("Review this sentence.");
    assert.match(requests[0]!, /contradictory dates/);
    assert.doesNotMatch(requests[0]!, /WeChat/);
  } finally {
    await Promise.all([session.close(), session.close()]);
  }
});
