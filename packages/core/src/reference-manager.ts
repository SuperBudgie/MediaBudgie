import path from "node:path";
import { AssetService } from "./assets.js";
import { ContentService, type DocumentSource } from "./content.js";
import { portableKey } from "./filename.js";
import {
  assertReferenceTarget,
  collectReferences,
  resolveReference,
  rewriteDocumentReferences,
  type Reference,
  type ReferenceMove,
} from "./references.js";
import type { Workspace } from "./workspace.js";

/** A reference occurrence in a trusted workspace scan. */
export interface Backlink {
  documentId: string;
  documentPath: string;
  target: string;
  reference: Reference;
}

/** A planned document change, guarded by the source revision. */
export interface PlannedReferenceChange {
  id: string;
  from: string;
  to: string;
  revision: string;
  source: string;
  rewritten: number;
}

/** Read-only proposal for relocation and dependent document edits. */
export interface ReferencePlan {
  moves: ReferenceMove[];
  documents: PlannedReferenceChange[];
}

function validateMoves(moves: readonly ReferenceMove[]): Map<string, string> {
  if (moves.length === 0) {
    throw new Error("At least one file relocation is required");
  }
  const mapping = new Map<string, string>();
  const sources = new Set<string>();
  const destinations = new Set<string>();
  for (const { from, to } of moves) {
    assertReferenceTarget(from);
    assertReferenceTarget(to);
    const source = portableKey(from);
    const destination = portableKey(to);
    if (from === to || sources.has(source) || destinations.has(destination)) {
      throw new Error("Duplicate or empty relocation");
    }
    if (from.startsWith("content/") !== to.startsWith("content/")) {
      throw new Error("Cannot relocate between content and asset libraries");
    }
    if (
      from.startsWith("assets/") &&
      (path.posix.dirname(from) !== path.posix.dirname(to) ||
        path.posix.extname(from).toLowerCase() !== path.posix.extname(to).toLowerCase())
    ) {
      throw new Error("Asset rename must preserve library and extension");
    }
    sources.add(source);
    destinations.add(destination);
    mapping.set(from, to);
  }
  return mapping;
}

function assertInventory(moves: ReadonlyMap<string, string>, existing: readonly string[]): void {
  const exact = new Set(existing);
  const portable = new Map(existing.map((file) => [portableKey(file), file]));
  if (portable.size !== exact.size) {
    throw new Error("Ambiguous portable filename in workspace");
  }
  for (const [from, to] of moves) {
    if (!exact.has(from)) {
      throw new Error("Relocation source unavailable");
    }
    const occupied = portable.get(portableKey(to));
    if (occupied !== undefined && occupied !== from) {
      throw new Error("Relocation destination already exists");
    }
  }
}

/**
 * Trusted, read-only reference discovery and relocation planning.
 *
 * @remarks Only navigable Markdown and known media frontmatter are analyzed.
 * No agent-facing tool is exposed, no files are changed and no index is stored.
 * Optional authoring assistance only: no move, rename or save depends on a plan.
 * Theme/configuration dependencies are not inspected.
 */
export class ReferenceManager {
  constructor(private readonly workspace: Workspace) {}

  /**
   * Finds each local reference occurrence to a physical path.
   *
   * @param target - Canonical physical document or asset path.
   * @returns Reference occurrences; duplicate links are retained.
   * @throws Error if a document or reference cannot be safely analyzed.
   */
  async backlinks(target: string): Promise<Backlink[]> {
    assertReferenceTarget(target);
    const result: Backlink[] = [];
    for await (const { document } of new ContentService(this.workspace).readSources()) {
      for (const reference of collectReferences(document.body, document.properties)) {
        const resolved = resolveReference(document.path, reference);
        if (resolved === target) {
          result.push({ documentId: document.id, documentPath: document.path, target, reference });
        } else if (resolved && portableKey(resolved) === portableKey(target)) {
          throw new Error("Ambiguous noncanonical reference to target");
        }
      }
    }
    return result;
  }

  /**
   * Plans simultaneous file relocations and all affected Markdown edits.
   *
   * @remarks This advisory preview may become stale immediately. Authors may
   * independently apply selected changes through revision-checked document saves.
   * Destination parent creation, filesystem collisions with non-content files,
   * and unsupported theme/configuration references are not preflighted here.
   * @param moves - Existing physical paths and intended destinations.
   * @returns Relocations and proposed complete document sources.
   * @throws Error for invalid documents, ambiguous paths or invalid rewrites.
   */
  async planMoves(moves: readonly ReferenceMove[]): Promise<ReferencePlan> {
    const mapping = validateMoves(moves);
    const sources: DocumentSource[] = [];
    for await (const entry of new ContentService(this.workspace).readSources()) {
      sources.push(entry);
    }
    const existing = sources.map(({ document }) => document.path);
    if (moves.some(({ from }) => from.startsWith("assets/"))) {
      existing.push(...(await new AssetService(this.workspace).list()).map((asset) => asset.path));
    }
    assertInventory(mapping, existing);
    const documents: PlannedReferenceChange[] = [];
    for (const { document, source } of sources) {
      const next = rewriteDocumentReferences(document.path, source, mapping);
      if (next.path !== document.path || next.rewritten > 0) {
        documents.push({
          id: document.id,
          from: document.path,
          to: next.path,
          revision: document.revision,
          source: next.source,
          rewritten: next.rewritten,
        });
      }
    }
    return { moves: moves.map((move) => ({ ...move })), documents };
  }
}
