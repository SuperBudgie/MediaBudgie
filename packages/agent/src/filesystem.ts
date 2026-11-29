import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { FileNotFoundError } from "@mastra/core/workspace";
import type {
  FileEntry,
  FileStat,
  ListOptions,
  ReadOptions,
  WalkEntry,
  WalkOptions,
  WorkspaceFilesystem,
} from "@mastra/core/workspace";
import { newMarkdown, type AgentContentAccess } from "../../core/src/index.js";

interface VirtualEntry {
  type: "file" | "directory";
  content?: Buffer;
  createdAt: Date;
}

interface OperationView {
  active: boolean;
  entries?: Promise<Map<string, VirtualEntry>>;
}

const unavailable = () => new FileNotFoundError("Workspace path unavailable");
const readOnly = () => new Error("Workspace filesystem is read-only");

/** Normalizes virtual POSIX paths without interpreting URI escapes. */
function virtualPath(input: string): string {
  if (input.includes("\\") || input.includes(":") || input.includes("\0")) {
    throw unavailable();
  }
  const parts = input.split("/").filter((part) => part !== "" && part !== ".");
  if (parts.some((part) => part.startsWith("."))) {
    throw unavailable();
  }
  return parts.join("/");
}

function describe(name: string, entry: VirtualEntry): FileEntry {
  return { name, type: entry.type, size: entry.content?.length ?? 0 };
}

function requireEntry(entries: Map<string, VirtualEntry>, key: string): VirtualEntry {
  const entry = entries.get(key);
  if (!entry) {
    throw unavailable();
  }
  return entry;
}

function descendants(entries: Map<string, VirtualEntry>, key: string): WalkEntry[] {
  if (requireEntry(entries, key).type !== "directory") {
    throw unavailable();
  }
  const prefix = key ? key + "/" : "";
  return Array.from(entries)
    .filter(([name]) => name !== key && name.startsWith(prefix))
    .map(([name, entry]) => {
      const relative = name.slice(prefix.length);
      return { ...describe(path.posix.basename(relative), entry), path: relative };
    });
}

/**
 * Read-only live virtual filesystem for the Mastra Workspace interface.
 *
 * @remarks Each tool invocation resolves granted identities once through Core.
 * Direct filesystem calls outside a tool invocation resolve independently. No disk
 * root, host path resolver, persistent index or shell capability is exposed.
 * The serialized Markdown is a validated view, not a byte-for-byte file copy.
 */
export class MediaBudgieFilesystem implements WorkspaceFilesystem {
  readonly id = randomUUID();
  readonly name = "MediaBudgie authorized content";
  readonly provider = "mediabudgie";
  readonly readOnly = true;
  status: WorkspaceFilesystem["status"] = "running";
  private readonly operation = new AsyncLocalStorage<OperationView>();

  /**
   * Creates an isolated filesystem view for one operator-authorized session.
   *
   * @param access - Scoped content access service.
   */
  constructor(private readonly access: AgentContentAccess) {}

  /**
   * Runs one native tool against an isolated, lazily loaded authorized view.
   *
   * @remarks Concurrent calls have separate views. Discard the view on success
   * or failure, including for asynchronous work inherited from this invocation.
   * @typeParam T - Tool result type.
   * @param execute - Native tool invocation.
   * @returns Native tool result.
   */
  async withView<T>(execute: () => Promise<T>): Promise<T> {
    const view: OperationView = { active: true };
    return this.operation.run(view, async () => {
      try {
        return await execute();
      } finally {
        view.active = false;
        delete view.entries;
      }
    });
  }

  private entries(): Promise<Map<string, VirtualEntry>> {
    const view = this.operation.getStore();
    if (!view) {
      return this.loadEntries();
    }
    if (!view.active) {
      throw new Error("Workspace operation ended");
    }
    return (view.entries ??= this.loadEntries());
  }

  private async loadEntries(): Promise<Map<string, VirtualEntry>> {
    const directory = (): VirtualEntry => ({ type: "directory", createdAt: new Date(0) });
    const entries = new Map<string, VirtualEntry>([["", directory()]]);
    try {
      for (const doc of await this.access.documents()) {
        const key = virtualPath(doc.path);
        entries.set(key, {
          type: "file",
          content: Buffer.from(newMarkdown(doc.properties, doc.body), "utf8"),
          createdAt: new Date(doc.properties.created_at),
        });
        let parent = path.posix.dirname(key);
        while (parent !== ".") {
          if (!entries.has(parent)) {
            entries.set(parent, directory());
          }
          parent = path.posix.dirname(parent);
        }
      }
    } catch {
      // Never expose filenames, validation details or OS paths from a failed scan.
      throw new Error("Authorized workspace unavailable");
    }
    return entries;
  }

  /**
   * Describes the virtual filesystem to the model.
   *
   * @returns Instructions for authorized read-only access.
   */
  getInstructions(): string {
    return "Read-only live view of granted Markdown under /content. Paths are virtual, not host paths. Use MediaBudgie domain tools for creation and revision-checked edits.";
  }

  /**
   * Reads validated Markdown from the authorized view.
   *
   * @param input - Virtual path.
   * @param options - Optional output encoding; omit for a Buffer.
   * @returns Authorized Markdown contents.
   * @throws Error if the path is unavailable or is a directory.
   */
  async readFile(input: string, options?: ReadOptions): Promise<string | Buffer> {
    const key = virtualPath(input);
    const entry = requireEntry(await this.entries(), key);
    if (!entry.content) {
      throw unavailable();
    }
    return options?.encoding
      ? entry.content.toString(options.encoding)
      : Buffer.from(entry.content);
  }

  /**
   * Tests existence in the authorized namespace only.
   *
   * @param input - Virtual path.
   * @returns Whether the path is visible.
   */
  async exists(input: string): Promise<boolean> {
    let key: string;
    try {
      key = virtualPath(input);
    } catch {
      return false;
    }
    return (await this.entries()).has(key);
  }

  /**
   * Returns virtual metadata, never host filesystem metadata.
   *
   * @remarks Timestamps are synthetic (creation time for files, epoch for
   * directories); they must not be used for optimistic writes.
   * @param input - Virtual path.
   * @returns Authorized virtual file or directory metadata.
   */
  async stat(input: string): Promise<FileStat> {
    const key = virtualPath(input);
    const entry = requireEntry(await this.entries(), key);
    return {
      name: key ? path.posix.basename(key) : "/",
      path: key,
      type: entry.type,
      size: entry.content?.length ?? 0,
      createdAt: new Date(entry.createdAt),
      modifiedAt: new Date(entry.createdAt),
      ...(entry.type === "file" ? { mimeType: "text/markdown" } : {}),
    };
  }

  /**
   * Lists only descendants visible to the session.
   *
   * @param input - Virtual directory path.
   * @param options - Recursion, depth and extension filters.
   * @returns Authorized directory entries.
   */
  async readdir(input: string, options?: ListOptions): Promise<FileEntry[]> {
    const key = virtualPath(input);
    const entries = descendants(await this.entries(), key);
    const maxDepth = options?.recursive ? (options.maxDepth ?? Infinity) : 1;
    const extensions = options?.extension
      ? [options.extension].flat().map((extension) => {
          return extension.startsWith(".") ? extension : "." + extension;
        })
      : undefined;
    return entries
      .filter((entry) => entry.path.split("/").length <= maxDepth)
      .filter(
        (entry) =>
          entry.type === "directory" ||
          !extensions ||
          extensions.includes(path.posix.extname(entry.name)),
      )
      .map((entry) => ({
        name: options?.recursive ? entry.path : entry.name,
        type: entry.type,
        size: entry.size,
      }));
  }

  /**
   * Enumerates a subtree in one scoped scan for Mastra's native list tool.
   *
   * @param input - Virtual directory path.
   * @param options - Maximum depth and excluded directory names.
   * @returns Entries with POSIX paths relative to the requested directory.
   */
  async walk(input: string, options?: WalkOptions): Promise<WalkEntry[]> {
    const key = virtualPath(input);
    const entries = descendants(await this.entries(), key);
    return entries.filter((entry) => {
      const parts = entry.path.split("/");
      const directories = entry.type === "directory" ? parts : parts.slice(0, -1);
      return (
        parts.length <= (options?.maxDepth ?? Infinity) &&
        !directories.some((part) => options?.skipDirectoryNames?.includes(part))
      );
    });
  }

  /** Rejects every native write; use revision-checked domain tools instead. */
  async writeFile(): Promise<void> {
    throw readOnly();
  }

  /** Rejects native append operations. */
  async appendFile(): Promise<void> {
    throw readOnly();
  }

  /** Rejects native file deletion. */
  async deleteFile(): Promise<void> {
    throw readOnly();
  }

  /** Rejects native file copying. */
  async copyFile(): Promise<void> {
    throw readOnly();
  }

  /** Rejects native file moves. */
  async moveFile(): Promise<void> {
    throw readOnly();
  }

  /** Rejects native directory creation. */
  async mkdir(): Promise<void> {
    throw readOnly();
  }

  /** Rejects native directory removal. */
  async rmdir(): Promise<void> {
    throw readOnly();
  }
}
