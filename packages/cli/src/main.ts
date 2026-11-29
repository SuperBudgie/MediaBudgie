#!/usr/bin/env node
import { parseArgs } from "node:util";
import * as fs from "node:fs/promises";
import { AssetService, ContentService, Workspace, contentTypeSchema } from "../../core/src/index.js";
import { runMcp } from "./mcp.js";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    workspace: { type: "string", short: "w" }, name: { type: "string" },
    title: { type: "string" }, type: { type: "string" }, folder: { type: "string" },
    body: { type: "string" }, "body-file": { type: "string" },
    id: { type: "string" }, revision: { type: "string" }, properties: { type: "string" },
    read: { type: "string", multiple: true }, write: { type: "string", multiple: true },
    "create-folder": { type: "string" }, help: { type: "boolean", short: "h" }
  }
});
const [command, action, ...rest] = positionals;
const requireArg = (value: string | undefined, name: string) => {
  if (value === undefined) throw new Error("Missing " + name);
  return value;
};
const output = (data: unknown) => console.log(JSON.stringify(data, null, 2));
const body = async () => {
  if (values.body !== undefined && values["body-file"] !== undefined) throw new Error("Choose --body or --body-file");
  return values["body-file"] !== undefined ? fs.readFile(values["body-file"], "utf8") : values.body;
};

/** Dispatches trusted CLI commands or starts the scoped MCP transport. */
async function main(): Promise<void> {
  if (values.help || !command) {
    console.log("MediaBudgie CLI\n" +
      "  init <directory> --name <name>\n" +
      "  [--workspace <directory>] tree | validate | libraries\n" +
      "  folder create --title <title> [--folder <encoded parent path>]\n" +
      "  content create --title <title> --type <type> [--folder <path>] [--body <markdown>]\n" +
      "  content read --id <uuid>\n" +
      "  content update --id <uuid> --revision <hash> [--body-file <file>] [--properties <JSON>]\n" +
      "  asset import <file> | asset list\n" +
      "  mcp [--read <uuid>] [--write <uuid>] [--create-folder <encoded path; empty for root>]\n");
    return;
  }
  if (command === "init") {
    const workspace = await Workspace.create(requireArg(action, "directory"), values.name ?? "My Workspace");
    output({ root: workspace.root, config: workspace.config });
    return;
  }
  const workspace = await Workspace.open(values.workspace ?? process.cwd());
  const service = new ContentService(workspace);
  if (command === "tree") return output(await service.tree());
  if (command === "libraries") return output(await workspace.libraries());
  if (command === "validate") {
    const assets = await new AssetService(workspace).list();
    return output({ valid: true, ...await service.validate(), assets: assets.length });
  }
  if (command === "folder" && action === "create") return output({ path: await service.createFolder(values.folder ?? "", requireArg(values.title, "--title")) });
  if (command === "content" && action === "create") return output(await service.create({
    title: requireArg(values.title, "--title"), type: contentTypeSchema.parse(values.type), folder: values.folder, body: await body()
  }));
  if (command === "content" && action === "read") return output(await service.read(requireArg(values.id, "--id")));
  if (command === "content" && action === "update") {
    const properties: unknown = values.properties === undefined ? undefined : JSON.parse(values.properties);
    if (properties !== undefined && (!properties || typeof properties !== "object" || Array.isArray(properties))) throw new Error("Properties must be an object");
    return output(await service.update(requireArg(values.id, "--id"), {
      revision: requireArg(values.revision, "--revision"), body: await body(), properties: properties as Record<string, unknown> | undefined
    }));
  }
  if (command === "asset" && action === "list") return output(await new AssetService(workspace).list());
  if (command === "asset" && action === "import") return output(await new AssetService(workspace).import(requireArg(rest[0], "file")));
  if (command === "mcp") return runMcp(workspace, { read: values.read ?? [], write: values.write ?? [], createFolder: values["create-folder"] });
  throw new Error("Unknown command; use --help");
}

main().catch(error => {
  // Never write errors to stdout: MCP stdio reserves it for protocol messages.
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
