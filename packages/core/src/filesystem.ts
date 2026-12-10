import * as fs from "node:fs/promises";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { portableKey } from "./filename.js";

/**
 * Calculates a content revision for optimistic concurrency.
 *
 * @param text - Losslessly decoded UTF-8 text, including any leading BOM.
 * @returns SHA-256 hexadecimal digest.
 */
export const revisionOf = (text: string): string => createHash("sha256").update(text).digest("hex");

/**
 * Validates and splits a workspace-relative path without decoding it.
 *
 * @param relative - Slash-separated path; empty denotes the root.
 * @returns Validated path components.
 * @throws Error if a component is unsafe.
 */
export function relativeParts(relative: string): string[] {
  if (relative === "") {
    return [];
  }
  const parts = relative.split("/");
  if (parts.some((p) => !p || p === "." || p === ".." || /[\\:\u0000-\u001f]/.test(p))) {
    throw new Error("Invalid workspace-relative path");
  }
  return parts;
}

// Existing path components must be regular files/directories, never symlinks.
// The workspace root is trusted and canonicalized on open.
/**
 * Resolves a path under a trusted workspace root.
 *
 * @remarks Rejects symlinks and hard-linked files; not a race-free hostile-process sandbox.
 * @param root - Canonical absolute workspace root.
 * @param relative - Workspace-relative path.
 * @param allowMissingLeaf - Whether only the final component may be absent.
 * @returns Resolved absolute path.
 * @throws Error if a path component is invalid.
 */
export async function safePath(
  root: string,
  relative: string,
  allowMissingLeaf = false,
): Promise<string> {
  const parts = relativeParts(relative);
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    try {
      const stat = await fs.lstat(current);
      if (
        stat.isSymbolicLink() ||
        (!stat.isFile() && !stat.isDirectory()) ||
        (stat.isFile() && stat.nlink !== 1)
      ) {
        throw new Error("Unsupported filesystem entry");
      }
      if (index < parts.length - 1 && !stat.isDirectory()) {
        throw new Error("Expected directory");
      }
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code === "ENOENT" &&
        allowMissingLeaf &&
        index === parts.length - 1
      ) {
        return current;
      }
      throw error;
    }
  }
  return current;
}

/**
 * Checks for portable filename collisions.
 *
 * @param directory - Trusted existing parent directory.
 * @param name - Proposed child name.
 * @throws Error if a conflicting entry exists.
 */
export async function assertAvailable(directory: string, name: string): Promise<void> {
  if ((await fs.readdir(directory)).some((entry) => portableKey(entry) === portableKey(name))) {
    throw new Error("A conflicting filename already exists");
  }
}

/** Indicates malformed UTF-8, separately from path validation and I/O failures. */
export class InvalidUtf8Error extends Error {
  constructor(cause: unknown) {
    super("Invalid UTF-8 file contents", { cause });
    this.name = "InvalidUtf8Error";
  }
}

/**
 * Reads a regular UTF-8 workspace file.
 *
 * @param root - Trusted workspace root.
 * @param relative - Relative file path.
 * @returns Losslessly decoded text, including any leading UTF-8 BOM.
 * @throws InvalidUtf8Error if decoding fails.
 * @throws Error if path validation or I/O fails.
 */
export async function readText(root: string, relative: string): Promise<string> {
  const file = await safePath(root, relative);
  const stat = await fs.lstat(file);
  if (!stat.isFile()) {
    throw new Error("Expected file");
  }
  const bytes = await fs.readFile(file);
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch (error) {
    throw new InvalidUtf8Error(error);
  }
}

// Compatibility guard for workspaces opened by the retired transaction engine.
// Never discard a pending journal or bypass this check. The old version can
// recover it without requiring the current Core to retain the journal engine.
async function assertNoLegacyJournal(root: string): Promise<void> {
  try {
    await fs.lstat(path.join(root, ".mediabudgie-transaction.tmp"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return;
    }
    throw error;
  }
  throw new Error(
    "Legacy transaction journal present; recover with the previous version before writing (see docs/19-transactions.md)",
  );
}

// Serialize cooperating writers with a workspace lock. A stale lock is never
// automatically stolen: the operator must verify no writer is active.
/**
 * Serializes cooperating workspace writers.
 *
 * @remarks A stale lock is not stolen automatically. External writers are not isolated.
 * @typeParam T - Protected operation result type.
 * @param root - Trusted workspace root.
 * @param task - Operation to run while holding the lock.
 * @param onReleaseFailure - Optionally annotate a completed result if the lock could not be released.
 * @returns The operation result, with the release failure annotation when supplied.
 * @throws Error if locking or the task fails, or release fails without a handler.
 */
export async function withWriteLock<T>(
  root: string,
  task: () => Promise<T>,
  onReleaseFailure?: (result: T) => T,
): Promise<T> {
  const lock = path.join(root, ".mediabudgie-write.lock");
  const handle = await fs.open(lock, "wx", 0o600).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "EEXIST") {
      throw new Error("Workspace is locked by another writer");
    }
    throw error;
  });
  const release = async (): Promise<void> => {
    await handle.close();
    await fs.unlink(lock);
  };
  let result: T;
  let releaseFailed = false;
  try {
    await handle.writeFile(String(process.pid));
    await assertNoLegacyJournal(root);
    result = await task();
  } finally {
    if (onReleaseFailure) {
      await release().catch(() => {
        releaseFailed = true;
      });
    } else {
      await release();
    }
  }
  return releaseFailed && onReleaseFailure ? onReleaseFailure(result) : result;
}

/**
 * Creates a file exclusively or replaces an expected revision.
 *
 * @remarks Caller holds the write lock. This is a single-file operation.
 * @param root - Trusted workspace root.
 * @param relative - Relative destination.
 * @param text - Complete new contents.
 * @param expected - Existing revision; omit for exclusive creation.
 * @throws Error on conflicts or write failure.
 */
export async function atomicWrite(
  root: string,
  relative: string,
  text: string,
  expected?: string,
): Promise<void> {
  const file = await safePath(root, relative, expected === undefined);
  const temporary = path.join(path.dirname(file), ".mediabudgie-" + randomUUID() + ".tmp");
  const handle = await fs.open(temporary, "wx", 0o600);
  try {
    try {
      await handle.writeFile(text, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (expected === undefined) {
      // link is exclusive and does not overwrite a concurrently created file.
      await fs.link(temporary, file);
    } else {
      if (revisionOf(await readText(root, relative)) !== expected) {
        throw new Error("Revision conflict");
      }
      await fs.rename(temporary, file);
    }
  } finally {
    await fs.unlink(temporary).catch(() => {});
  }
}
