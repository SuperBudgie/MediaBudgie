import path from "node:path";
import * as fs from "node:fs/promises";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import { safePath, relativeParts } from "./filesystem.js";
import { checkComponentLength, decodeName, titleFromFilename } from "./filename.js";
import type { Properties } from "./document.js";
import { libraryTypes, type LibraryType } from "./workspace.js";

interface Node {
  type: string;
  url?: string;
  children?: Node[];
  identifier?: string;
}
/**
 * Reference discovered in Markdown or a known media property.
 */
export type Reference = { url: string; media: boolean; literal?: boolean; library?: string };

/**
 * Collects links, images, definitions and known media fields.
 *
 * @param body - Markdown without frontmatter.
 * @param properties - Optional validated metadata.
 * @returns Discovered references.
 * @throws Error if unsupported raw HTML is present.
 */
export function collectReferences(body: string, properties?: Properties): Reference[] {

  const tree = unified().use(remarkParse).use(remarkGfm).parse(body) as Node;
  const result: Reference[] = [];
  const imageDefinitions = new Set<string>();
  const definitions: Node[] = [];
  function walk(node: Node) {
    if (node.type === "html") {
      throw new Error("Raw HTML is not supported by reference validation");
    }
    if (node.type === "imageReference" && node.identifier) {
      imageDefinitions.add(node.identifier);
    }
    if (node.type === "definition") {
      definitions.push(node);
    }
    if ((node.type === "link" || node.type === "image") && typeof node.url === "string") {
      result.push({
        url: node.url,
        media: node.type === "image",
        library: node.type === "image" ? "images" : undefined,
      });
    }
    node.children?.forEach(walk);
  }
  walk(tree);
  for (const node of definitions) {
    if (node.url) {
      const media = imageDefinitions.has(node.identifier ?? "");
      result.push({ url: node.url, media, library: media ? "images" : undefined });
    }
  }
  for (const [key, library] of [
    ["cover", "images"],
    ["video", "videos"],
    ["subtitles", "subtitles"],
  ] as const) {
    const url = properties?.[key];
    if (url) {
      result.push({ url, media: true, literal: true, library });
    }
  }
  return result;
}

/**
 * Resolves a local content or media reference.
 *
 * @remarks Markdown URI segments are decoded once; literal metadata paths are not URI-decoded.
 * @param documentPath - Relative source document path.
 * @param ref - Reference to resolve.
 * @returns Local target or null for an allowed external link or fragment.
 * @throws Error if the target violates path or protocol rules.
 */
export function resolveReference(documentPath: string, ref: Reference): string | null {
  if (
    !ref.literal &&
    (/^[a-z][a-z0-9+.-]*:/i.test(ref.url) || ref.url.startsWith("//") || ref.url.startsWith("#"))
  ) {
    if (ref.media) {
      throw new Error("Media must be imported into a local resource library");
    }
    if (/^(https?:|mailto:|tel:|#)/i.test(ref.url)) {
      return null;
    }
    throw new Error("Unsupported link protocol");
  }
  const raw = ref.literal ? ref.url : ref.url.split(/[?#]/, 1)[0]!;
  if (!raw) {
    return null;
  }
  // Decode URI segments once, not the filename codec. An escaped slash in a
  // physical filename is represented as %252F in a Markdown URL.
  const parts = raw.split("/").map((p) => (ref.literal ? p : decodeURIComponent(p)));
  if (raw.startsWith("/") || parts.some((p) => /[\\/:\u0000]/.test(p) && p !== "")) {
    throw new Error("Invalid reference path");
  }
  const resolved = path.posix.normalize(
    path.posix.join(path.posix.dirname(documentPath), ...parts),
  );
  if (
    !(resolved.startsWith("content/") || resolved.startsWith("assets/")) ||
    resolved.split("/").some((p) => p.startsWith("."))
  ) {
    throw new Error("Reference leaves allowed libraries");
  }
  if (ref.media && !resolved.startsWith("assets/" + ref.library + "/")) {
    throw new Error("Media reference has incorrect library type");
  }
  if (resolved.startsWith("assets/")) {
    const segments = resolved.split("/");
    if (segments.length !== 3 || !libraryTypes.includes(segments[1] as LibraryType)) {
      throw new Error("Reference must target a supported flat asset library");
    }
  } else if (!resolved.endsWith(".md")) {
    throw new Error("Content references must target Markdown documents");
  }
  return resolved;
}

/**
 * Validates reference safety and, optionally, target existence.
 *
 * @param root - Trusted workspace root.
 * @param documentPath - Relative source document path.
 * @param body - Markdown source.
 * @param properties - Validated metadata.
 * @param allowMissing - Permit absent targets during ordinary authoring; default false for explicit validation.
 * @throws Error for unsupported references, unsafe filesystem entries, I/O failures, or missing targets in strict mode (with the source path and original destination).
 */
export async function validateReferences(
  root: string,
  documentPath: string,
  body: string,
  properties: Properties,
  allowMissing = false,
): Promise<void> {
  const references = collectReferences(body, properties);
  for (const ref of references) {
    const target = resolveReference(documentPath, ref);
    if (!target) {
      continue;
    }
    try {
      if (!(await fs.lstat(await safePath(root, target))).isFile()) {
        throw new Error("Reference is not a file");
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        if (allowMissing) {
          continue;
        }
        throw Object.assign(
          new Error(
            `Missing reference ${JSON.stringify(ref.url)} in ${JSON.stringify(documentPath)}`,
            { cause: error },
          ),
          { code: "ENOENT" },
        );
      }
      throw error;
    }
  }
}

// Agent updates may preserve existing local references but not introduce new
// ones until asset and target-document grants are implemented.
/**
 * Restricts agent edits to existing local references.
 *
 * @remarks New paths are denied without probing the filesystem.
 * @param documentPath - Relative source document path.
 * @param oldBody - Previously authorized body.
 * @param newBody - Proposed body.
 * @throws Error if new local references or unsupported syntax are introduced.
 */
export function assertNoNewLocalReferences(
  documentPath: string,
  oldBody: string,
  newBody: string,
): void {
  const local = (body: string) =>
    collectReferences(body).flatMap((ref) => {
      const target = resolveReference(documentPath, ref);
      return target ? [target + "|" + (ref.media ? "media" : "link")] : [];
    });
  const previous = new Set(local(oldBody));
  if (local(newBody).some((target) => !previous.has(target))) {
    throw new Error("New local references are not granted");
  }
}

/**
 * Validates a canonical document or flat resource path for reference lookup.
 *
 * @param target - Workspace-relative physical path, not a Markdown URI.
 * @throws Error if the path is outside the supported canonical namespace.
 */
export function assertReferenceTarget(target: string): void {
  const parts = relativeParts(target);
  for (const part of parts) {
    checkComponentLength(part);
  }
  if (parts.some((part) => part.startsWith("."))) {
    throw new Error("Hidden reference target");
  }
  if (parts[0] === "content" && parts.length >= 2) {
    for (const part of parts.slice(1, -1)) {
      decodeName(part);
    }
    titleFromFilename(parts[parts.length - 1]!);
    return;
  }
  if (
    parts[0] === "assets" &&
    parts.length === 3 &&
    libraryTypes.includes(parts[1] as LibraryType)
  ) {
    const filename = parts[2]!;
    const extension = path.posix.extname(filename);
    if (extension) {
      decodeName(filename.slice(0, -extension.length));
      return;
    }
  }
  throw new Error("Unsupported reference target");
}
