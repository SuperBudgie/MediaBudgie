import { Command, Option } from "commander";
import * as fs from "node:fs/promises";
import {
  AssetService,
  ContentService,
  ReferenceManager,
  Workspace,
  contentTypes,
  type ContentType,
} from "../../core/src/index.js";
import { runMcp } from "./mcp.js";

interface BodyOptions {
  body?: string;
  bodyFile?: string;
}

interface CreateOptions extends BodyOptions {
  title: string;
  type: ContentType;
  folder?: string;
}

interface UpdateOptions extends BodyOptions {
  id: string;
  revision: string;
  properties?: string;
}

interface McpOptions {
  read?: string[];
  write?: string[];
  createFolder?: string;
}

function printJson(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

async function readBody(options: BodyOptions): Promise<string | undefined> {
  if (options.body !== undefined && options.bodyFile !== undefined) {
    throw new Error("Choose --body or --body-file");
  }
  return options.bodyFile === undefined ? options.body : fs.readFile(options.bodyFile, "utf8");
}

function parseProperties(source: string | undefined): Record<string, unknown> | undefined {
  if (source === undefined) {
    return undefined;
  }
  const parsed: unknown = JSON.parse(source);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Properties must be an object");
  }
  return parsed as Record<string, unknown>;
}

function appendGrant(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

function addBodyOptions(command: Command): Command {
  return command
    .option("--body <markdown>", "Markdown body")
    .option("--body-file <file>", "Read Markdown body from a local file");
}

function openWorkspace(program: Command): Promise<Workspace> {
  const options = program.opts<{ workspace?: string }>();
  return Workspace.open(options.workspace ?? process.cwd());
}

function registerWorkspaceCommands(program: Command): void {
  program
    .command("init <directory>")
    .description("Initialize an empty workspace")
    .option("--name <name>", "Workspace display name", "My Workspace")
    .action(async (directory: string, options: { name: string }) => {
      const workspace = await Workspace.create(directory, options.name);
      printJson({ root: workspace.root, config: workspace.config });
    });

  program
    .command("tree")
    .description("List folders and documents")
    .action(async () => {
      printJson(await new ContentService(await openWorkspace(program)).tree());
    });

  program
    .command("libraries")
    .description("List configured resource libraries")
    .action(async () => {
      printJson(await (await openWorkspace(program)).libraries());
    });

  program
    .command("validate")
    .description("Explicitly check workspace, documents and reference targets")
    .action(async () => {
      const workspace = await openWorkspace(program);
      const assets = await new AssetService(workspace).list();
      printJson({
        valid: true,
        ...(await new ContentService(workspace).validate()),
        assets: assets.length,
      });
    });

  program
    .command("folder")
    .description("Manage content folders")
    .command("create")
    .description("Create a folder")
    .requiredOption("--title <title>", "Display title")
    .option("--folder <path>", "Encoded parent path relative to content", "")
    .action(async (options: { title: string; folder: string }) => {
      const content = new ContentService(await openWorkspace(program));
      printJson({ path: await content.createFolder(options.folder, options.title) });
    });
}

function registerContentCommands(program: Command): void {
  const content = program.command("content").description("Manage Markdown documents");

  addBodyOptions(
    content
      .command("create")
      .description("Create a private document")
      .requiredOption("--title <title>", "Display title")
      .addOption(
        new Option("--type <type>", "Document type")
          .choices([...contentTypes])
          .makeOptionMandatory(),
      )
      .option("--folder <path>", "Encoded directory relative to content"),
  ).action(async (options: CreateOptions) => {
    const service = new ContentService(await openWorkspace(program));
    printJson(
      await service.create({
        title: options.title,
        type: options.type,
        folder: options.folder,
        body: await readBody(options),
      }),
    );
  });

  content
    .command("read")
    .description("Read a document by UUID")
    .requiredOption("--id <uuid>", "Document UUID")
    .action(async (options: { id: string }) => {
      printJson(await new ContentService(await openWorkspace(program)).read(options.id));
    });

  addBodyOptions(
    content
      .command("update")
      .description("Update a document at its expected revision")
      .requiredOption("--id <uuid>", "Document UUID")
      .requiredOption("--revision <hash>", "Expected revision from read")
      .option("--properties <json>", "Top-level frontmatter patch"),
  ).action(async (options: UpdateOptions) => {
    const service = new ContentService(await openWorkspace(program));
    printJson(
      await service.update(options.id, {
        revision: options.revision,
        body: await readBody(options),
        properties: parseProperties(options.properties),
      }),
    );
  });
}

function registerReferenceCommands(program: Command): void {
  const reference = program.command("reference").description("Inspect local references");
  reference
    .command("backlinks")
    .description("Find reference occurrences in Markdown and known media fields")
    .requiredOption("--target <path>", "Canonical workspace-relative physical path")
    .action(async (options: { target: string }) => {
      printJson(await new ReferenceManager(await openWorkspace(program)).backlinks(options.target));
    });
}

function registerAssetCommands(program: Command): void {
  const asset = program.command("asset").description("Manage local media resources");
  asset
    .command("list")
    .description("List assets")
    .action(async () => {
      printJson(await new AssetService(await openWorkspace(program)).list());
    });
  asset
    .command("import <file>")
    .description("Import a local media file")
    .action(async (file: string) => {
      printJson(await new AssetService(await openWorkspace(program)).import(file));
    });
}

function registerMcpCommand(program: Command): void {
  program
    .command("mcp")
    .description("Start the scoped MCP server over stdio")
    .option("--read <uuid>", "Grant document read access; repeatable", appendGrant)
    .option("--write <uuid>", "Grant document body-write access; repeatable", appendGrant)
    .option(
      "--create-folder <path>",
      "Grant private creation in one encoded content folder; empty for root",
    )
    .action(async (options: McpOptions) => {
      await runMcp(await openWorkspace(program), {
        read: options.read ?? [],
        write: options.write ?? [],
        createFolder: options.createFolder,
      });
    });
}

interface AgentOptions extends McpOptions {
  model?: string;
  definition?: string;
  definitionRevision?: string;
  liveFilesystem?: boolean;
  nativeEdit?: boolean;
}

function registerAgentCommand(program: Command): void {
  const agent = program
    .command("agent")
    .description("Manage Agents, invoke contributions and run scoped tasks");
  agent
    .command("list")
    .description("List installed Agents and their enabled contributions")
    .action(async () => {
      const { listAgents } = await import("../../agent/src/manager.js");
      printJson(await listAgents(await openWorkspace(program)));
    });
  for (const [action, description] of [
    ["install", "Install an Agent from a local directory"],
    ["enable", "Enable an installed Agent and its contributions"],
    ["disable", "Disable an Agent and its contributions"],
    ["uninstall", "Remove an Agent from this workspace"],
    ["ai-on", "Allow AI chat and runs for this Agent"],
    ["ai-off", "Block AI chat and runs while keeping manual actions available"],
  ] as const) {
    agent
      .command(action + (action === "install" ? " <directory>" : " <id>"))
      .description(description)
      .action(async (target: string) => {
        const { manageAgent } = await import("../../agent/src/manager.js");
        printJson(await manageAgent(await openWorkspace(program), action, target));
      });
  }
  agent
    .command("invoke <id> <key> [input]")
    .description("Run a manual contribution with explicit text input")
    .action(async (id: string, key: string, input?: string) => {
      const { invokeContribution } = await import("../../agent/src/contributions.js");
      printJson(await invokeContribution(await openWorkspace(program), id, key, input ?? ""));
    });
  agent
    .command("show <id>")
    .description("Inspect a saved Agent definition without granting access or running a model")
    .action(async (id: string) => {
      const { loadAgentDefinition } = await import("../../agent/src/definitions.js");
      printJson(await loadAgentDefinition(await openWorkspace(program), id));
    });

  agent
    .command("chat")
    .description(
      "Start a fresh scoped Agent conversation; authorized content may be sent to the model provider",
    )
    .requiredOption("--definition <id>", "Saved Agent definition")
    .requiredOption(
      "--definition-revision <hash>",
      "Approve the saved definition revision from agent show",
    )
    .option("--read <uuid>", "Grant document read access; repeatable", appendGrant)
    .option("--write <uuid>", "Grant document body-write access; repeatable", appendGrant)
    .option(
      "--create-folder <path>",
      "Grant private creation in one encoded content folder; empty for root",
    )
    .action(async (options: AgentOptions) => {
      const workspace = await openWorkspace(program);
      const { loadAgentDefinition, resolveAgentDefinition } =
        await import("../../agent/src/definitions.js");
      const { definition, revision } = await loadAgentDefinition(workspace, options.definition!);
      if (revision !== options.definitionRevision) {
        throw new Error("Agent definition changed; inspect it again with agent show");
      }
      const approved = resolveAgentDefinition(definition, "", {
        read: options.read ?? [],
        write: options.write ?? [],
        createFolder: options.createFolder,
      });
      const { chat } = await import("./chat.js");
      await chat(options.definition!, workspace, {
        ...approved,
        packageRevision: revision,
        model: approved.model as `${string}/${string}`,
      });
    });

  agent
    .command("run <prompt>")
    .description(
      "Execute one Mastra agent task; authorized content may be sent to the model provider",
    )
    .option("--model <provider/model>", "Explicit model router identifier")
    .option("--definition <id>", "Use a saved Agent definition and its filesystem profile")
    .option("--definition-revision <hash>", "Approve the saved definition revision from agent show")
    .option("--live-filesystem", "Opt in to the live filesystem adapter", false)
    .option("--no-live-filesystem", "Use the read-only snapshot (default)")
    .option("--native-edit", "Enable native body editing (requires --live-filesystem)")
    .option("--read <uuid>", "Grant document read access; repeatable", appendGrant)
    .option("--write <uuid>", "Grant document body-write access; repeatable", appendGrant)
    .option(
      "--create-folder <path>",
      "Grant private creation in one encoded content folder; empty for root",
    )
    .action(async (prompt: string, options: AgentOptions, command: Command) => {
      if (Boolean(options.model) === Boolean(options.definition)) {
        throw new Error("Choose exactly one of --model or --definition");
      }
      if (
        options.definition &&
        (command.getOptionValueSource("liveFilesystem") === "cli" ||
          command.getOptionValueSource("nativeEdit") === "cli")
      ) {
        throw new Error("The saved Agent definition selects the filesystem profile");
      }
      if (options.definition && !options.definitionRevision) {
        throw new Error("Saved Agent runs require --definition-revision from agent show");
      }
      if (!options.definition && options.definitionRevision !== undefined) {
        throw new Error("--definition-revision requires --definition");
      }
      const workspace = await openWorkspace(program);
      const grants = {
        read: options.read ?? [],
        write: options.write ?? [],
        createFolder: options.createFolder,
      };
      if (options.definition) {
        const { loadAgentDefinition, resolveAgentDefinition } =
          await import("../../agent/src/definitions.js");
        const { definition, revision } = await loadAgentDefinition(workspace, options.definition);
        if (revision !== options.definitionRevision) {
          throw new Error("Agent definition changed; inspect it again with agent show");
        }
        const { runAgent } = await import("../../agent/src/runtime.js");
        printJson(await runAgent(workspace, resolveAgentDefinition(definition, prompt, grants)));
      } else {
        const { runAgent } = await import("../../agent/src/runtime.js");
        printJson(
          await runAgent(workspace, {
            model: options.model!,
            liveFilesystem: options.liveFilesystem,
            nativeEdit: options.nativeEdit,
            prompt,
            grants,
          }),
        );
      }
    });
}

/**
 * Defines the MediaBudgie CLI command tree.
 *
 * @remarks Command handlers delegate to Core. JSON output is emitted only for
 * normal CLI operations; the MCP command reserves stdout for its transport.
 * @returns Configured, unparsed Commander program.
 */
export function createProgram(): Command {
  const program = new Command()
    .name("mediabudgie")
    .description("Local-first content workspace and MCP server")
    .version("0.1.0")
    .option("-w, --workspace <directory>", "Workspace directory (defaults to current directory)")
    .exitOverride();
  registerWorkspaceCommands(program);
  registerContentCommands(program);
  registerAssetCommands(program);
  registerReferenceCommands(program);
  registerMcpCommand(program);
  registerAgentCommand(program);
  return program;
}
