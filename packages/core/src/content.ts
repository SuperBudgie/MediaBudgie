import * as fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Workspace } from "./workspace.js";
import { encodeName, decodeName, documentFilename, titleFromFilename } from "./filename.js";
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
/** A strictly validated document and its original Markdown source. */
export interface DocumentSource {
  document: Document;
  source: string;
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
   * Reads every navigable document and original source in one strict traversal.
   *
   * @remarks Trusted operator use only; this is not a grant-filtered API.
   * @returns Documents and source bytes decoded as UTF-8, in traversal order.
   * @throws Error on invalid content, duplicate identities or unsafe entries.
   */
  async *readSources(): AsyncGenerator<DocumentSource> {
    const ids = new Set<string>();
    for await (const entry of this.walk()) {
      if (entry.kind !== "document") {
        continue;
      }
      const source = await readText(this.workspace.root, entry.path);
      const parsed = parseMarkdown(source);
      const document = this.toDocument(entry.path, source, parsed.properties, parsed.body);
      if (ids.has(document.id)) {
        throw new Error("Duplicate document ID");
      }
      ids.add(document.id);
      yield { document, source };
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
