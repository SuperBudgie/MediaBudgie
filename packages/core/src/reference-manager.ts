import { ContentService } from "./content.js";
import { portableKey } from "./filename.js";
import {
  assertReferenceTarget,
  collectReferences,
  resolveReference,
  type Reference,
} from "./references.js";
import type { Workspace } from "./workspace.js";

/** A reference occurrence in a trusted workspace scan. */
export interface Backlink {
  documentId: string;
  documentPath: string;
  target: string;
  reference: Reference;
}

/**
 * Trusted, read-only backlink lookup.
 *
 * @remarks Only navigable Markdown and known media frontmatter are analyzed.
 * No agent-facing tool is exposed, no files are changed and no index is stored.
 * Optional authoring assistance only: no move, rename or save depends on a lookup.
 * Theme/configuration dependencies are not inspected.
 */
export class ReferenceManager {
  constructor(private readonly workspace: Workspace) {}

  /**
   * Finds local reference occurrences, even when the target no longer exists.
   *
   * @param target - Canonical physical document or asset path.
   * @returns Reference occurrences; duplicate links are retained.
   * @throws Error if a document or reference cannot be safely analyzed.
   */
  async backlinks(target: string): Promise<Backlink[]> {
    assertReferenceTarget(target);
    const result: Backlink[] = [];
    for await (const document of new ContentService(this.workspace).readDocuments()) {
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

}
