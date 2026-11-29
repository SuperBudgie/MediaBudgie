import * as fs from "node:fs/promises";
import path from "node:path";
import { constants } from "node:fs";
import { randomUUID } from "node:crypto";
import { encodeName, checkComponentLength } from "./filename.js";
import { assertAvailable, safePath, withWriteLock } from "./filesystem.js";
import type { Workspace } from "./workspace.js";
import { libraryTypes, type LibraryType } from "./workspace.js";

const extensions: Record<LibraryType, string[]> = {
  images: [".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".avif"],
  videos: [".mp4", ".webm", ".mov", ".m4v"],
  audios: [".mp3", ".wav", ".ogg", ".m4a", ".flac"],
  subtitles: [".srt", ".vtt"],
  attachments: [".pdf", ".zip", ".txt", ".csv"],
};

/** Identity of a local media resource. */
export interface AssetLocation {
  path: string;
  type: LibraryType;
}

/** Filesystem-derived asset metadata. */
export interface AssetEntry extends AssetLocation {
  size: number;
}

/**
 * Manages flat, type-specific local media libraries.
 *
 * @remarks Classification is extension-based; content sniffing is not yet implemented.
 */
export class AssetService {
  constructor(private readonly workspace: Workspace) {}
  /**
   * Lists regular files in the supported media libraries.
   *
   * @returns Relative asset paths, types and byte sizes.
   * @throws Error if a library contains an invalid entry.
   */
  async list(): Promise<AssetEntry[]> {
    const result: AssetEntry[] = [];
    for (const type of libraryTypes) {
      const folder = "assets/" + type;
      const entries = await fs.readdir(await safePath(this.workspace.root, folder), {
        withFileTypes: true,
      });
      for (const entry of entries) {
        if (entry.name.startsWith(".")) {
          continue;
        }
        if (!entry.isFile()) {
          throw new Error("Asset libraries must contain regular files only");
        }
        const relative = folder + "/" + entry.name;
        const stat = await fs.lstat(await safePath(this.workspace.root, relative));
        if (!extensions[type].includes(path.extname(entry.name).toLowerCase())) {
          throw new Error("Asset extension does not match library");
        }
        result.push({ path: relative, type, size: stat.size });
      }
    }
    return result;
  }

  /**
   * Copies a local file to the corresponding library without overwriting.
   *
   * @param source - Local file path supplied by a trusted operator.
   * @returns Imported asset path and library type.
   * @throws Error if the source is unsupported or conflicts.
   */
  async import(source: string): Promise<AssetLocation> {
    const original = path.resolve(source);
    if (!(await fs.lstat(original)).isFile()) {
      throw new Error("Expected a regular source file");
    }
    const extension = path.extname(original).toLowerCase();
    const type = libraryTypes.find((t) => extensions[t].includes(extension));
    if (!type) {
      throw new Error("Unsupported asset extension");
    }
    const name = encodeName(path.basename(original, path.extname(original))) + extension;
    checkComponentLength(name);
    return withWriteLock(this.workspace.root, async () => {
      const folder = "assets/" + type;
      await assertAvailable(await safePath(this.workspace.root, folder), name);
      const relative = folder + "/" + name;
      const destination = await safePath(this.workspace.root, relative, true);
      const temporary = path.join(
        path.dirname(destination),
        ".mediabudgie-" + randomUUID() + ".tmp",
      );
      try {
        // Copy to a hidden sibling so a reader never sees a partial import.
        await fs.copyFile(original, temporary, constants.COPYFILE_EXCL);
        await fs.link(temporary, destination);
      } finally {
        await fs.unlink(temporary).catch((error) => {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
            throw error;
          }
        });
      }
      return { path: relative, type };
    });
  }
}
