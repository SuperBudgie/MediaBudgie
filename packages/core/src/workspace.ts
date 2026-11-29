import * as fs from "node:fs/promises";
import path from "node:path";
import { stringify, parseDocument } from "yaml";
import { z } from "zod";
import { readText, safePath } from "./filesystem.js";

/**
 * Supported media library directory names.
 */
export const libraryTypes = ["images", "videos", "audios", "subtitles", "attachments"] as const;
/**
 * Media library type; the default text library is separate.
 */
export type LibraryType = (typeof libraryTypes)[number];
/**
 * Runtime validator for version-one workspace configuration.
 */
export const configSchema = z
  .object({
    schema_version: z.literal(1),
    name: z.string().min(1),
    website: z.object({ language: z.string().min(1), theme: z.string().min(1) }).passthrough(),
    channels: z.record(z.unknown()),
  })
  .passthrough();

/**
 * Validated workspace configuration.
 */
export type WorkspaceConfig = z.infer<typeof configSchema>;

/** Local resource library and its configured provider. */
export interface ResourceLibrary {
  type: "text" | LibraryType;
  path: string;
  provider: string;
}

/**
 * Represents a validated local workspace and its resource libraries.
 */
export class Workspace {
  private constructor(
    public readonly root: string,
    public readonly config: WorkspaceConfig,
  ) {}

  /**
   * Initializes an empty workspace with default files and directories.
   *
   * @param location - Target directory; must be empty if it exists.
   * @param name - Display name.
   * @returns Opened workspace.
   * @throws Error if the target is invalid or initialization fails.
   */
  static async create(location: string, name: string): Promise<Workspace> {
    const config = configSchema.parse({
      schema_version: 1,
      name,
      website: { language: "en", theme: "default" },
      channels: {},
    });
    const root = path.resolve(location);
    await fs.mkdir(root, { recursive: true });
    if ((await fs.lstat(root)).isSymbolicLink() || (await fs.readdir(root)).length) {
      throw new Error("Initialization requires an empty, non-symlink directory");
    }
    const dirs = [
      "content",
      "theme/layouts",
      "theme/templates",
      "theme/collections",
      "channels",
      "agents",
      "policies",
      ...libraryTypes.map((t) => "assets/" + t),
    ];
    for (const dir of dirs) {
      await fs.mkdir(path.join(root, dir), { recursive: true });
    }
    const files: Record<string, string> = {
      "workspace.yaml": stringify(config),
      ".storage.yaml": "provider: local\n",
      ".gitignore":
        ".env\n.env.*\n.mediabudgie-*.tmp\n.mediabudgie-write.lock\nassets/*/*\n!assets/*/.storage.yaml\n",
      "AGENTS.md":
        "# Workspace guidance\n\nUse authorized MediaBudgie tools. Preserve Markdown and local asset references. New documents are private.\n",
      "content/.folder.yaml": "{}\n",
      "theme/theme.yaml": "name: default\n",
      "theme/tokens.css": ":root { --color-text: #334155; --color-primary: #17365d; }\n",
      ...Object.fromEntries(
        libraryTypes.map((t) => ["assets/" + t + "/.storage.yaml", "provider: local\n"]),
      ),
    };
    // Retain otherwise empty directories when using Git.
    for (const dir of [
      "theme/layouts",
      "theme/templates",
      "theme/collections",
      "channels",
      "agents",
      "policies",
    ]) {
      files[dir + "/.gitkeep"] = "";
    }
    for (const [file, text] of Object.entries(files)) {
      await fs.writeFile(path.join(root, file), text, { flag: "wx", mode: 0o600 });
    }
    return Workspace.open(root);
  }

  /**
   * Opens and validates an existing local workspace.
   *
   * @param location - Workspace directory.
   * @returns Workspace with a canonical root.
   * @throws Error if required configuration or directories are invalid.
   */
  static async open(location: string): Promise<Workspace> {
    const root = await fs.realpath(location);
    if (!(await fs.stat(root)).isDirectory()) {
      throw new Error("Expected workspace directory");
    }
    const yaml = parseDocument(await readText(root, "workspace.yaml"), { uniqueKeys: true });
    if (yaml.errors.length) {
      throw new Error("Invalid workspace configuration");
    }
    const workspace = new Workspace(root, configSchema.parse(yaml.toJS({ maxAliasCount: 0 })));
    for (const dir of [
      "content",
      "theme",
      "channels",
      "agents",
      "policies",
      ...libraryTypes.map((t) => "assets/" + t),
    ]) {
      if (!(await fs.lstat(await safePath(root, dir))).isDirectory()) {
        throw new Error("Missing workspace directory");
      }
    }
    await workspace.libraries();
    return workspace;
  }

  /**
   * Discovers independently configured text and media libraries.
   *
   * @returns Library descriptors and provider identifiers.
   * @throws Error if a descriptor is missing or invalid.
   */
  async libraries(): Promise<ResourceLibrary[]> {
    const descriptors: Omit<ResourceLibrary, "provider">[] = [
      { type: "text", path: "" },
      ...libraryTypes.map((type) => ({ type, path: "assets/" + type })),
    ];
    return Promise.all(
      descriptors.map(async (library) => {
        const filename = library.path ? library.path + "/.storage.yaml" : ".storage.yaml";
        const yaml = parseDocument(await readText(this.root, filename));
        if (yaml.errors.length) {
          throw new Error("Invalid storage configuration");
        }
        const config = z
          .object({ provider: z.string().min(1) })
          .passthrough()
          .parse(yaml.toJS({ maxAliasCount: 0 }));
        return { ...library, provider: config.provider };
      }),
    );
  }
}
