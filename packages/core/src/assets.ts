import * as fs from "node:fs/promises";
import path from "node:path";
import { constants } from "node:fs";
import { encodeName, checkComponentLength } from "./filename.js";
import { assertAvailable, safePath, withWriteLock } from "./filesystem.js";
import { Workspace, libraryTypes, type LibraryType } from "./workspace.js";

const extensions: Record<LibraryType, string[]> = {
  images: [".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".avif"],
  videos: [".mp4", ".webm", ".mov", ".m4v"],
  audios: [".mp3", ".wav", ".ogg", ".m4a", ".flac"],
  subtitles: [".srt", ".vtt"],
  attachments: [".pdf", ".zip", ".txt", ".csv"]
};

export class AssetService {
  constructor(private readonly workspace: Workspace) {}
  async list() {
    const result: { path: string; type: LibraryType; size: number }[] = [];
    for (const type of libraryTypes) {
      const folder = "assets/" + type;
      const entries = await fs.readdir(await safePath(this.workspace.root, folder), { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name.startsWith(".")) continue;
        if (!entry.isFile()) throw new Error("Asset libraries must contain regular files only");
        const relative = folder + "/" + entry.name;
        const stat = await fs.lstat(await safePath(this.workspace.root, relative));
        if (!extensions[type].includes(path.extname(entry.name).toLowerCase())) throw new Error("Asset extension does not match library");
        result.push({ path: relative, type, size: stat.size });
      }
    }
    return result;
  }

  async import(source: string) {
    const original = path.resolve(source);
    if (!(await fs.lstat(original)).isFile()) throw new Error("Expected a regular source file");
    const extension = path.extname(original).toLowerCase();
    const type = libraryTypes.find(t => extensions[t].includes(extension));
    if (!type) throw new Error("Unsupported asset extension");
    const name = encodeName(path.basename(original, path.extname(original))) + extension;
    checkComponentLength(name);
    return withWriteLock(this.workspace.root, async () => {
      const folder = "assets/" + type;
      await assertAvailable(await safePath(this.workspace.root, folder), name);
      const relative = folder + "/" + name;
      await fs.copyFile(original, await safePath(this.workspace.root, relative, true), constants.COPYFILE_EXCL);
      return { path: relative, type };
    });
  }
}
