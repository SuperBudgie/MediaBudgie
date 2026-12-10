import * as fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Workspace } from "./workspace.js";
import {
  encodeName,
  decodeName,
  documentFilename,
  titleFromFilename,
  portableKey,
  checkComponentLength,
} from "./filename.js";
import {
  atomicWrite,
  assertAvailable,
  InvalidUtf8Error,
  readText,
  relativeParts,
  revisionOf,
  safePath,
  withWriteLock,
} from "./filesystem.js";
import {
  contentTypeSchema,
  copyMarkdown,
  documentIdentity,
  editMarkdown,
  newMarkdown,
  parseMarkdown,
  parseMarkdownEnvelope,
  propertiesSchema,
  type ContentType,
  type Properties,
} from "./document.js";
import { assertNoNewLocalReferences, validateReferences } from "./references.js";

/**
 * In-memory document; the source file remains authoritative.
 */
export interface Document {
  /** Stable UUID persisted in frontmatter. */
  id: string;
  /** Canonical workspace-relative path. */
  path: string;
  /** Display title decoded from the filename. */
  title: string;
  /** Validated YAML metadata. */
  properties: Properties;
  /** Markdown body without frontmatter. */
  body: string;
  /** Source hash used for optimistic concurrency. */
  revision: string;
}
/**
 * Folder or document entry derived from the content tree.
 */
export type TreeEntry =
  | { kind: "folder"; path: string; title: string }
  | {
      kind: "document";
      path: string;
      title: string;
      id: string;
      type: ContentType;
      visibility: "private" | "public";
    };

/** Input for creating a private document. */
export interface CreateDocumentInput {
  title: string;
  type: ContentType;
  /** Encoded directory path relative to content. */
  folder?: string;
  body?: string;
  /** Applies the initial MCP restrictions. */
  agent?: boolean;
}

/** Destination for a native content move or rename. Omitted fields retain their current values. */
export interface MoveDestination {
  /** Encoded parent path relative to content; empty denotes the root. */
  folder?: string;
  /** New display title, not an encoded filename. */
  title?: string;
}

/** Optimistic document relocation bound to both its revision and current path. */
export interface MoveDocumentInput extends MoveDestination {
  expectedPath: string;
  revision: string;
}

/** Completed file operation, with explicit path confirmation status. */
export interface PathResult {
  /** Stored path if confirmed; otherwise the attempted destination path. */
  path: string;
  /** False means publication succeeded but the stored spelling could not be checked. */
  pathConfirmed: boolean;
  /** Present when the workspace lock could not be released after completion. */
  lockReleaseFailed?: true;
}

/** Completed native move or no-op. */
export type MoveResult = PathResult;

/** Expected source identity location and destination for a document copy. */
export type CopyDocumentInput = MoveDocumentInput;

/** Completed folder copy with the count of newly created documents. */
export interface FolderCopyResult extends PathResult {
  documents: number;
}

/** Input for an optimistic document update. */
export interface UpdateDocumentInput {
  /** Revision returned by the previous read. */
  revision: string;
  /** Optional canonical path bound to a path-based edit. */
  expectedPath?: string;
  body?: string;
  /** Top-level property changes; null removes an optional property. */
  properties?: Record<string, unknown>;
  /** Applies the initial MCP restrictions. */
  agent?: boolean;
}

/**
 * Validates a content path before any filesystem mutation.
 *
 * Hidden metadata directories are not part of the navigable content tree.
 */
function assertContentPath(relative: string): void {
  const parts = relativeParts(relative);
  if (parts[0] !== "content" || parts.some((part) => part.startsWith("."))) {
    throw new Error("Invalid content path");
  }
}

/** Validates that a destination is navigable under the canonical filename codec. */
function assertCanonicalFolder(relative: string): void {
  assertContentPath(relative);
  for (const component of relativeParts(relative).slice(1)) {
    decodeName(component);
  }
}

function withContentPathLock<T extends MoveResult>(
  root: string,
  task: () => Promise<T>,
): Promise<T> {
  return withWriteLock(root, task, (result) => ({ ...result, lockReleaseFailed: true }));
}

// Check actual directory entries, not only lstat, so a case-insensitive host
// cannot silently accept a misspelled source or destination parent. NFC and
// NFD spellings are equivalent; multiple portable aliases are ambiguous.
async function exactContentPath(root: string, relative: string): Promise<string> {
  assertContentPath(relative);
  let parent = "";
  for (const part of relativeParts(relative)) {
    const names = await fs.readdir(await safePath(root, parent));
    const matches = names.filter((name) => portableKey(name) === portableKey(part));
    if (matches.length !== 1 || matches[0]!.normalize("NFC") !== part.normalize("NFC")) {
      throw new Error("Content path unavailable or ambiguous");
    }
    parent = parent ? parent + "/" + matches[0]! : matches[0]!;
  }
  return safePath(root, parent);
}

// Convert a resolved absolute path to the stored workspace-relative spelling.
function storedRelativePath(root: string, absolute: string): string {
  return path.relative(root, absolute).split(path.sep).join("/");
}

// Rename is the commit point. Failure to look up the stored spelling is
// not a failed move. The fallback includes the already resolved parent.
async function renameContent(
  root: string,
  source: string,
  destination: string,
): Promise<MoveResult> {
  await fs.rename(source, destination);
  return confirmPublishedPath(root, storedRelativePath(root, destination));
}

// Publication is already complete. Lookup is advisory, not a second commit.
async function confirmPublishedPath(root: string, attempted: string): Promise<PathResult> {
  try {
    return {
      path: storedRelativePath(root, await exactContentPath(root, attempted)),
      pathConfirmed: true,
    };
  } catch {
    return { path: attempted, pathConfirmed: false };
  }
}

function moveParent(source: string, folder: string | undefined): string {
  const parent =
    folder === undefined
      ? path.posix.dirname(source)
      : folder === ""
        ? "content"
        : "content/" + folder;
  assertCanonicalFolder(parent);
  return parent;
}

/**
 * Manages local content for an opened workspace.
 *
 * @remarks Intended for trusted callers; the MCP adapter applies scoped grants.
 */
export class ContentService {
  constructor(public readonly workspace: Workspace) {}

  private async readPath(relative: string): Promise<Document> {
    assertContentPath(relative);
    assertCanonicalFolder(path.posix.dirname(relative));
    if (!relative.startsWith("content/") || !relative.endsWith(".md")) {
      throw new Error("Invalid document path");
    }
    const source = await readText(this.workspace.root, relative);
    const parsed = parseMarkdown(source);
    return this.toDocument(relative, source, parsed.properties, parsed.body);
  }

  private toDocument(
    relative: string,
    source: string,
    properties: Properties,
    body: string,
  ): Document {
    return {
      id: properties.id,
      path: relative,
      title: titleFromFilename(path.posix.basename(relative)),
      properties,
      body,
      revision: revisionOf(source),
    };
  }

  private async *walk(directory = "content"): AsyncGenerator<{
    kind: "folder" | "document";
    path: string;
  }> {
    const entries = await fs.readdir(await safePath(this.workspace.root, directory), {
      withFileTypes: true,
    });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith(".")) {
        continue;
      }
      const relative = directory + "/" + entry.name;
      if (entry.isSymbolicLink()) {
        throw new Error("Symlinks are not supported in content");
      }
      if (entry.isDirectory()) {
        assertCanonicalFolder(relative);
        yield { kind: "folder", path: relative };
        yield* this.walk(relative);
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        yield { kind: "document", path: relative };
      }
    }
  }

  /**
   * Scans the filesystem for navigable content.
   *
   * @returns Flat entries in traversal order.
   * @throws Error if a document is invalid or an identity is duplicated.
   */
  async tree(): Promise<TreeEntry[]> {
    const result: TreeEntry[] = [];
    const ids = new Set<string>();
    for await (const entry of this.walk()) {
      if (entry.kind === "folder") {
        result.push({
          kind: "folder",
          path: entry.path,
          title: decodeName(path.posix.basename(entry.path)),
        });
        continue;
      }
      const doc = await this.readPath(entry.path);
      if (ids.has(doc.id)) {
        throw new Error("Duplicate document ID");
      }
      ids.add(doc.id);
      result.push({
        kind: "document",
        id: doc.id,
        path: doc.path,
        title: doc.title,
        type: doc.properties.type,
        visibility: doc.properties.visibility,
      });
    }
    return result;
  }

  /**
   * Reads every navigable document in one strict traversal.
   *
   * @remarks Trusted operator use only; this is not a grant-filtered API.
   * @returns Validated documents in traversal order.
   * @throws Error on invalid content, duplicate identities or unsafe entries.
   */
  async *readDocuments(): AsyncGenerator<Document> {
    const ids = new Set<string>();
    for await (const entry of this.walk()) {
      if (entry.kind !== "document") {
        continue;
      }
      const document = await this.readPath(entry.path);
      if (ids.has(document.id)) {
        throw new Error("Duplicate document ID");
      }
      ids.add(document.id);
      yield document;
    }
  }

  /**
   * Resolves explicitly granted identities in one filesystem traversal.
   *
   * @remarks Each navigable Markdown file is read at most once. Undecodable
   * text, invalid YAML and missing identities are excluded. Literal UUIDs are
   * checked for duplication before YAML conversion or schema validation of any
   * granted document. Structural and I/O errors remain fatal. No index is used.
   * @param ids - Exact document UUIDs granted by the operator.
   * @returns Validated documents in traversal order.
   * @throws Error if any requested identity is missing, invalid or ambiguous.
   */
  async readScoped(ids: ReadonlySet<string>): Promise<Document[]> {
    if (ids.size === 0) {
      return [];
    }
    const candidates = new Map<
      string,
      { path: string; source: string; envelope: ReturnType<typeof parseMarkdownEnvelope> }
    >();
    for await (const entry of this.walk()) {
      if (entry.kind !== "document") {
        continue;
      }
      let source: string;
      try {
        source = await readText(this.workspace.root, entry.path);
      } catch (error) {
        if (error instanceof InvalidUtf8Error) {
          continue;
        }
        throw error;
      }
      let envelope: ReturnType<typeof parseMarkdownEnvelope>;
      try {
        envelope = parseMarkdownEnvelope(source);
      } catch {
        // A syntactically invalid envelope cannot establish a trusted identity.
        continue;
      }
      const id = documentIdentity(envelope.yaml);
      if (id === undefined || !ids.has(id)) {
        continue;
      }
      if (candidates.has(id)) {
        throw new Error("Duplicate granted document ID");
      }
      candidates.set(id, { path: entry.path, source, envelope });
    }
    if (candidates.size !== ids.size) {
      throw new Error("Granted document unavailable");
    }
    // Only convert metadata after establishing uniqueness for every grant.
    return Array.from(candidates.values(), ({ path, source, envelope }) => {
      const properties = propertiesSchema.parse(envelope.yaml.toJS({ maxAliasCount: 0 }));
      return this.toDocument(path, source, properties, envelope.body);
    });
  }

  /**
   * Reads a document using its stable identity.
   *
   * @param id - Document UUID.
   * @returns Current document and revision.
   * @throws Error if the document is unavailable.
   */
  async read(id: string): Promise<Document> {
    const entry = (await this.tree()).find((e) => e.kind === "document" && e.id === id);
    if (!entry) {
      throw new Error("Document not found");
    }
    return this.readPath(entry.path);
  }

  /**
   * Creates a visible content folder and its collection configuration.
   *
   * @param parent - Encoded path relative to content; empty denotes the root.
   * @param title - Display name.
   * @returns Workspace-relative folder path.
   * @throws Error if the destination is invalid or conflicts.
   */
  async createFolder(parent: string, title: string): Promise<string> {
    return withWriteLock(this.workspace.root, async () => {
      const directory = parent ? "content/" + parent : "content";
      assertCanonicalFolder(directory);
      const name = encodeName(title);
      const parentPath = await safePath(this.workspace.root, directory);
      await assertAvailable(parentPath, name);
      const relative = directory + "/" + name;
      await fs.mkdir(await safePath(this.workspace.root, relative, true));
      await atomicWrite(this.workspace.root, relative + "/.folder.yaml", "{}\n");
      return relative;
    });
  }

  /**
   * Moves or renames a document using one native filesystem rename.
   *
   * @remarks Trusted callers only. No reference analysis or rewriting. The
   * source UUID, bytes and revision remain unchanged. No cross-device copy
   * fallback, overwrite, or case-only rename. The cooperative lock does not
   * isolate external filesystem writers.
   * @param id - Stable document UUID.
   * @param input - Expected source path/revision and optional destination.
   * @returns Completed document move with destination path confirmation status.
   * @throws Error on stale source, invalid destination, collision or failed rename.
   */
  async move(id: string, input: MoveDocumentInput): Promise<Document & MoveResult> {
    const requested = { ...input };
    const root = this.workspace.root;
    return withContentPathLock(root, async () => {
      const doc = await this.read(id);
      if (
        doc.revision !== requested.revision ||
        doc.path.normalize("NFC") !== requested.expectedPath.normalize("NFC")
      ) {
        throw new Error("Revision or path conflict");
      }
      const parent = moveParent(doc.path, requested.folder);
      const name =
        requested.title === undefined
          ? path.posix.basename(doc.path)
          : documentFilename(requested.title);
      checkComponentLength(name);
      const destination = parent + "/" + name;
      const source = await exactContentPath(root, doc.path);
      const directory = await exactContentPath(root, parent);
      if (!(await fs.lstat(directory)).isDirectory()) {
        throw new Error("Expected destination directory");
      }
      if (destination.normalize("NFC") === doc.path.normalize("NFC")) {
        return { ...doc, pathConfirmed: true };
      }
      await assertAvailable(directory, name);
      // Check the source again after destination preflight, before rename.
      const current = await this.readPath(doc.path);
      if (current.id !== id || current.revision !== requested.revision) {
        throw new Error("Revision or path conflict");
      }
      const title = titleFromFilename(name);
      const result = await renameContent(root, source, path.join(directory, name));
      return { ...current, ...result, title };
    });
  }

  /**
   * Moves or renames a content directory as one opaque filesystem entry.
   *
   * @remarks Trusted callers only. All descendants, including collection
   * metadata, move with the directory without rewriting their contents.
   * Folder paths are not stable identities; no recursive revision snapshot
   * or reference scan is required. No case-only or cross-device fallback.
   * @param source - Existing encoded workspace-relative folder path.
   * @param input - Optional destination parent and display title.
   * @returns Completed folder move with destination path confirmation status.
   * @throws Error on invalid paths, self/descendant moves, collisions or failed rename.
   */
  async moveFolder(source: string, input: MoveDestination): Promise<MoveResult> {
    const requested = { ...input };
    const root = this.workspace.root;
    return withContentPathLock(root, async () => {
      assertCanonicalFolder(source);
      if (source === "content") {
        throw new Error("Cannot move the content root");
      }
      const parent = moveParent(source, requested.folder);
      const name =
        requested.title === undefined ? path.posix.basename(source) : encodeName(requested.title);
      const destination = parent + "/" + name;
      const original = await exactContentPath(root, source);
      if (!(await fs.lstat(original)).isDirectory()) {
        throw new Error("Expected source directory");
      }
      if (destination.normalize("NFC") === source.normalize("NFC")) {
        return { path: storedRelativePath(root, original), pathConfirmed: true };
      }
      const key = portableKey(source);
      const parentKey = portableKey(parent);
      if (parentKey === key || parentKey.startsWith(key + "/")) {
        throw new Error("Cannot move a folder into itself or its descendant");
      }
      const directory = await exactContentPath(root, parent);
      if (!(await fs.lstat(directory)).isDirectory()) {
        throw new Error("Expected destination directory");
      }
      await assertAvailable(directory, name);
      return renameContent(root, original, path.join(directory, name));
    });
  }

  /**
   * Copies a document into a new private, unpublished document.
   *
   * @remarks Trusted callers only. The body and author metadata are preserved,
   * but the copy receives a new identity and creation time. Links are not
   * rewritten. Destination publication is exclusive; no existing file changes.
   * @param id - Original document UUID.
   * @param input - Expected source path/revision and optional destination.
   * @returns New document and destination path confirmation status.
   * @throws Error on stale source, collision, invalid destination or failed publication.
   */
  async copy(id: string, input: CopyDocumentInput): Promise<Document & PathResult> {
    const requested = { ...input };
    const root = this.workspace.root;
    return withContentPathLock(root, async () => {
      const doc = await this.read(id);
      if (
        doc.revision !== requested.revision ||
        doc.path.normalize("NFC") !== requested.expectedPath.normalize("NFC")
      ) {
        throw new Error("Revision or path conflict");
      }
      const parent = moveParent(doc.path, requested.folder);
      const name = documentFilename(requested.title ?? doc.title);
      const directory = await exactContentPath(root, parent);
      if (!(await fs.lstat(directory)).isDirectory()) {
        throw new Error("Expected destination directory");
      }
      await assertAvailable(directory, name);
      const source = await readText(root, doc.path);
      if (revisionOf(source) !== requested.revision) {
        throw new Error("Revision or path conflict");
      }
      const copied = copyMarkdown(source);
      const parsed = parseMarkdown(copied);
      const attempted = storedRelativePath(root, path.join(directory, name));
      const result = this.toDocument(attempted, copied, parsed.properties, parsed.body);
      await atomicWrite(root, attempted, copied);
      return { ...result, ...(await confirmPublishedPath(root, attempted)) };
    });
  }

  /**
   * Copies a content folder and its navigable Markdown descendants.
   *
   * @remarks Trusted callers only. Build the copy in a hidden sibling and
   * publish it with one native rename. No existing files change, no journal
   * is needed. Hidden files are not copied; collection configurations start
   * with defaults so public landing-page approval is not inherited.
   * @param source - Existing encoded workspace-relative folder path.
   * @param input - Optional destination parent and display title.
   * @returns Published destination and number of new documents.
   * @throws Error before publication on invalid paths, collisions or copy failure.
   */
  async copyFolder(source: string, input: MoveDestination): Promise<FolderCopyResult> {
    const requested = { ...input };
    const root = this.workspace.root;
    return withContentPathLock(root, async () => {
      assertCanonicalFolder(source);
      if (source === "content") {
        throw new Error("Cannot copy the content root");
      }
      const original = await exactContentPath(root, source);
      if (!(await fs.lstat(original)).isDirectory()) {
        throw new Error("Expected source directory");
      }
      const parent = moveParent(source, requested.folder);
      const name = encodeName(requested.title ?? decodeName(path.posix.basename(source)));
      const key = portableKey(source);
      const parentKey = portableKey(parent);
      if (parentKey === key || parentKey.startsWith(key + "/")) {
        throw new Error("Cannot copy a folder into itself or its descendant");
      }
      const directory = await exactContentPath(root, parent);
      if (!(await fs.lstat(directory)).isDirectory()) {
        throw new Error("Expected destination directory");
      }
      await assertAvailable(directory, name);
      const staging = path.join(directory, ".mediabudgie-" + randomUUID() + ".tmp");
      await fs.mkdir(staging, { mode: 0o700 });
      let documents: number;
      try {
        documents = await this.copyFolderContents(
          storedRelativePath(root, original),
          storedRelativePath(root, staging),
        );
        await assertAvailable(directory, name);
        await fs.rename(staging, path.join(directory, name));
      } catch (error) {
        try {
          await fs.rm(staging, { recursive: true, force: true });
        } catch (cleanupError) {
          throw new AggregateError(
            [error, cleanupError],
            "Folder copy failed; staging cleanup failed",
            { cause: cleanupError },
          );
        }
        throw error;
      }
      const result = await confirmPublishedPath(
        root,
        storedRelativePath(root, path.join(directory, name)),
      );
      return { ...result, documents };
    });
  }

  private async copyFolderContents(source: string, destination: string): Promise<number> {
    const root = this.workspace.root;
    const entries = await fs.readdir(await safePath(root, source), { withFileTypes: true });
    const names = new Set<string>();
    let count = 0;
    await atomicWrite(root, destination + "/.folder.yaml", "{}\n");
    for (const entry of entries) {
      if (entry.name.startsWith(".")) {
        continue;
      }
      const key = portableKey(entry.name);
      if (names.has(key)) {
        throw new Error("Ambiguous portable filename in source folder");
      }
      names.add(key);
      const from = source + "/" + entry.name;
      const to = destination + "/" + entry.name;
      const stat = await fs.lstat(await safePath(root, from));
      checkComponentLength(entry.name);
      if (stat.isDirectory()) {
        decodeName(entry.name);
        await fs.mkdir(await safePath(root, to, true));
        count += await this.copyFolderContents(from, to);
      } else if (stat.isFile() && entry.name.endsWith(".md")) {
        titleFromFilename(entry.name);
        const copied = copyMarkdown(await readText(root, from));
        await atomicWrite(root, to, copied);
        count++;
      } else {
        throw new Error("Unsupported visible entry in source folder: " + JSON.stringify(from));
      }
    }
    return count;
  }

  /**
   * Creates a private Markdown document with a stable identity.
   *
   * @param input - Document creation parameters.
   * @returns Persisted document and revision.
   * @remarks Missing reference targets do not prevent saving a draft.
   * @throws Error if the destination, content or reference safety checks fail.
   */
  async create(input: CreateDocumentInput): Promise<Document> {
    return withWriteLock(this.workspace.root, async () => {
      const directory = input.folder ? "content/" + input.folder : "content";
      assertCanonicalFolder(directory);
      const name = documentFilename(input.title);
      const parent = await safePath(this.workspace.root, directory);
      await assertAvailable(parent, name);
      const relative = directory + "/" + name;
      const properties: Properties = {
        id: randomUUID(),
        type: contentTypeSchema.parse(input.type),
        visibility: "private",
        created_at: new Date().toISOString(),
      };
      const body = input.body ?? "";
      if (input.agent) {
        assertNoNewLocalReferences(relative, "", body);
      }
      await validateReferences(this.workspace.root, relative, body, properties, true);
      await atomicWrite(this.workspace.root, relative, newMarkdown(properties, body));
      return this.readPath(relative);
    });
  }

  /**
   * Updates a document at its expected revision.
   *
   * @param id - Stable document UUID.
   * @param input - Revision, body, property patch and caller restrictions.
   * @returns Updated document and revision.
   * @throws Error if authorization, revision or validation checks fail.
   */
  async update(id: string, input: UpdateDocumentInput): Promise<Document> {
    return withWriteLock(this.workspace.root, async () => {
      const doc = input.agent ? (await this.readScoped(new Set([id])))[0]! : await this.read(id);
      if (
        doc.revision !== input.revision ||
        (input.expectedPath !== undefined && doc.path !== input.expectedPath)
      ) {
        throw new Error("Revision conflict");
      }
      const patch = { ...input.properties };
      if (input.agent && Object.keys(patch).length) {
        throw new Error("Agent grant permits body edits only");
      }
      if (patch.visibility === "public" && !doc.properties.published_at && !patch.published_at) {
        patch.published_at = new Date().toISOString();
      }
      const source = await readText(this.workspace.root, doc.path);
      if (revisionOf(source) !== input.revision) {
        throw new Error("Revision conflict");
      }
      const updated = editMarkdown(source, input.body, patch);
      const parsed = parseMarkdown(updated);
      if (input.agent) {
        // Never resolve an ungranted newly supplied local path as an existence oracle.
        assertNoNewLocalReferences(doc.path, doc.body, parsed.body);
      } else {
        await validateReferences(
          this.workspace.root,
          doc.path,
          parsed.body,
          parsed.properties,
          true,
        );
      }
      await atomicWrite(this.workspace.root, doc.path, updated, input.revision);
      return this.readPath(doc.path);
    });
  }

  /**
   * Explicitly checks documents, reference targets and storage descriptors.
   *
   * @returns Counts of validated documents and libraries.
   * @remarks This strict diagnostic is not required for ordinary saves.
   * @throws Error if validation fails.
   */
  async validate(): Promise<{ documents: number; libraries: number }> {
    const tree = await this.tree();
    const documents = tree.filter(
      (e): e is Extract<TreeEntry, { kind: "document" }> => e.kind === "document",
    );
    for (const entry of documents) {
      const doc = await this.readPath(entry.path);
      await validateReferences(this.workspace.root, doc.path, doc.body, doc.properties);
    }
    return { documents: documents.length, libraries: (await this.workspace.libraries()).length };
  }
}
