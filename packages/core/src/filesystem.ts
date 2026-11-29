import * as fs from "node:fs/promises";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { portableKey } from "./filename.js";

export const revisionOf = (text: string): string => createHash("sha256").update(text).digest("hex");

export function relativeParts(relative: string): string[] {
  if (relative === "") return [];
  const parts = relative.split("/");
  if (parts.some(p => !p || p === "." || p === ".." || /[\\:\u0000-\u001f]/.test(p))) {
    throw new Error("Invalid workspace-relative path");
  }
  return parts;
}

// Existing path components must be regular files/directories, never symlinks.
// The workspace root is trusted and canonicalized on open.
export async function safePath(root: string, relative: string, allowMissingLeaf = false): Promise<string> {
  const parts = relativeParts(relative);
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    try {
      const stat = await fs.lstat(current);
      if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory()) ||
          (stat.isFile() && stat.nlink !== 1)) throw new Error("Unsupported filesystem entry");
      if (index < parts.length - 1 && !stat.isDirectory()) throw new Error("Expected directory");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT" && allowMissingLeaf && index === parts.length - 1) return current;
      throw error;
    }
  }
  return current;
}

export async function assertAvailable(directory: string, name: string): Promise<void> {
  if ((await fs.readdir(directory)).some(entry => portableKey(entry) === portableKey(name))) {
    throw new Error("A conflicting filename already exists");
  }
}

export async function readText(root: string, relative: string): Promise<string> {
  const file = await safePath(root, relative);
  const stat = await fs.lstat(file);
  if (!stat.isFile()) throw new Error("Expected file");
  return new TextDecoder("utf-8", { fatal: true }).decode(await fs.readFile(file));
}

// Serialize cooperating writers with a workspace lock. A stale lock is never
// automatically stolen: the operator must verify no writer is active.
export async function withWriteLock<T>(root: string, task: () => Promise<T>): Promise<T> {
  const lock = path.join(root, ".mediabudgie-write.lock");
  const handle = await fs.open(lock, "wx", 0o600).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "EEXIST") throw new Error("Workspace is locked by another writer");
    throw error;
  });
  try {
    await handle.writeFile(String(process.pid));
    return await task();
  } finally {
    await handle.close();
    await fs.unlink(lock);
  }
}

export async function atomicWrite(root: string, relative: string, text: string, expected?: string): Promise<void> {
  const file = await safePath(root, relative, expected === undefined);
  const temporary = path.join(path.dirname(file), ".mediabudgie-" + randomUUID() + ".tmp");
  const handle = await fs.open(temporary, "wx", 0o600);
  try {
    try { await handle.writeFile(text, "utf8"); await handle.sync(); }
    finally { await handle.close(); }
    if (expected === undefined) {
      // link is exclusive and does not overwrite a concurrently created file.
      await fs.link(temporary, file);
    } else {
      if (revisionOf(await readText(root, relative)) !== expected) throw new Error("Revision conflict");
      await fs.rename(temporary, file);
    }
  } finally {
    await fs.unlink(temporary).catch(() => {});
  }
}
