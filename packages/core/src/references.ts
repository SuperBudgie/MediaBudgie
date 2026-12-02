import path from "node:path";
import * as fs from "node:fs/promises";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import { safePath, relativeParts } from "./filesystem.js";
import { checkComponentLength, decodeName, portableKey, titleFromFilename } from "./filename.js";
import { parse as parseTokens, postprocess, preprocess } from "micromark";
import { gfm } from "micromark-extension-gfm";
import { editMarkdown, parseMarkdown, type Properties } from "./document.js";
import { libraryTypes, type LibraryType } from "./workspace.js";

interface Node {
  type: string;
  url?: string;
  children?: Node[];
  identifier?: string;
  position?: { start: { offset?: number }; end: { offset?: number } };
}
type MediaField = "cover" | "video" | "subtitles";
interface LocatedReference {
  ref: Reference;
  node?: Node;
  field?: MediaField;
}
interface Destination {
  start: number;
  end: number;
  definition: boolean;
}
interface TextEdit {
  start: number;
  end: number;
  value: string;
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
  return locateReferences(body, properties).map(({ ref }) => ref);
}

function locateReferences(body: string, properties?: Properties): LocatedReference[] {
  const tree = unified().use(remarkParse).use(remarkGfm).parse(body) as Node;
  const result: LocatedReference[] = [];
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
        node,
        ref: {
          url: node.url,
          media: node.type === "image",
          library: node.type === "image" ? "images" : undefined,
        },
      });
    }
    node.children?.forEach(walk);
  }
  walk(tree);
  for (const node of definitions) {
    if (node.url) {
      const media = imageDefinitions.has(node.identifier ?? "");
      result.push({ node, ref: { url: node.url, media, library: media ? "images" : undefined } });
    }
  }
  for (const [key, library] of [
    ["cover", "images"],
    ["video", "videos"],
    ["subtitles", "subtitles"],
  ] as const) {
    const url = properties?.[key];
    if (url) {
      result.push({ field: key, ref: { url, media: true, literal: true, library } });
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
 * Validates a canonical document or flat resource path for reference planning.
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

/** A proposed relocation of an existing physical file. */
export interface ReferenceMove {
  from: string;
  to: string;
}

/** Result of rewriting one document against a simultaneous relocation map. */
export interface ReferenceRewrite {
  /** Destination document path, including unchanged paths. */
  path: string;
  /** Complete proposed Markdown source. */
  source: string;
  /** Number of rewritten Markdown destinations and known media fields. */
  rewritten: number;
}

function uriPath(relative: string): string {
  return relative
    .split("/")
    .map((part) =>
      encodeURIComponent(part).replace(
        /[!'()*]/g,
        (char) => "%" + char.charCodeAt(0).toString(16).toUpperCase(),
      ),
    )
    .join("/");
}

function markdownDestination(value: string): string {
  // Entity escapes preserve the semantic URL without introducing Markdown
  // syntax, whitespace, a GFM table delimiter or an accidental character entity.
  return value.replace(/[\\()<>&|\s]/gu, (char) => "&#" + char.codePointAt(0)! + ";");
}

function destinationTokens(body: string): Destination[] {
  const events = postprocess(
    parseTokens({ extensions: [gfm()] })
      .document()
      .write(preprocess()(body, undefined, true)),
  );
  const destinations: Destination[] = [];
  for (const [event, token] of events) {
    if (
      event === "enter" &&
      (token.type === "resourceDestinationString" || token.type === "definitionDestinationString")
    ) {
      const start = token.start.offset;
      const end = token.end.offset;
      if (start === undefined || end === undefined || end <= start) {
        throw new Error("Missing Markdown destination offsets");
      }
      destinations.push({ start, end, definition: token.type === "definitionDestinationString" });
    }
  }
  return destinations.sort((a, b) => a.start - b.start);
}

function destinationFor(node: Node, destinations: Destination[]): Destination {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start === undefined || end === undefined) {
    throw new Error("Missing Markdown reference offsets");
  }
  // The destination of an enclosing link follows any nested image destination.
  let low = 0;
  let high = destinations.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (destinations[mid]!.start < end) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  const match = destinations[low - 1];
  if (
    !match ||
    match.start < start ||
    match.end > end ||
    match.definition !== (node.type === "definition")
  ) {
    throw new Error("Cannot safely locate Markdown destination");
  }
  return match;
}

function relativeReference(documentPath: string, target: string, ref: Reference): string {
  const relative = path.posix.relative(path.posix.dirname(documentPath), target);
  if (ref.literal) {
    return relative;
  }
  const suffixStart = ref.url.search(/[?#]/);
  return uriPath(relative) + (suffixStart === -1 ? "" : ref.url.slice(suffixStart));
}

/**
 * Calculates reference edits for a document and a simultaneous file relocation.
 *
 * @remarks This is a pure transformation, not a filesystem transaction.
 * Mapping keys and values are physical workspace-relative paths. The caller
 * must preflight collisions, permissions and revisions before applying changes.
 * Unchanged Markdown destinations, labels, titles, code and external links
 * remain untouched; known media fields are updated using the YAML AST.
 * @param documentPath - Current canonical source path.
 * @param source - Complete Markdown source.
 * @param moves - Exact source-to-destination relocation map.
 * @returns Proposed path, source and count of rewritten references.
 * @throws Error for unsupported or ambiguous references or unsafe rewrites.
 */
export function rewriteDocumentReferences(
  documentPath: string,
  source: string,
  moves: ReadonlyMap<string, string>,
): ReferenceRewrite {
  assertReferenceTarget(documentPath);
  const nextPath = moves.get(documentPath) ?? documentPath;
  assertReferenceTarget(nextPath);
  if (!documentPath.startsWith("content/") || !nextPath.startsWith("content/")) {
    throw new Error("Expected document paths");
  }
  const parsed = parseMarkdown(source);
  const bom = parsed.body.startsWith("\uFEFF") ? "\uFEFF" : "";
  const body = parsed.body.slice(bom.length);
  const located = locateReferences(body, parsed.properties);
  const portableSources = new Set(Array.from(moves.keys(), portableKey));
  const edits: TextEdit[] = [];
  const patch: Record<string, unknown> = {};
  const expected: Reference[] = [];
  let destinations: Destination[] | undefined;
  let rewritten = 0;
  for (const { ref, node, field } of located) {
    const target = resolveReference(documentPath, ref);
    if (!target) {
      expected.push(ref);
      continue;
    }
    const relocated = moves.get(target);
    if (relocated === undefined && portableSources.has(portableKey(target))) {
      throw new Error("Ambiguous noncanonical reference to relocated target");
    }
    const nextTarget = relocated ?? target;
    let unchanged = false;
    try {
      unchanged = resolveReference(nextPath, ref) === nextTarget;
    } catch {
      // The old relative URL can escape the library at its new depth.
    }
    if (unchanged) {
      expected.push(ref);
      continue;
    }
    const url = relativeReference(nextPath, nextTarget, ref);
    const replacement = { ...ref, url };
    if (resolveReference(nextPath, replacement) !== nextTarget) {
      throw new Error("Relocated reference is invalid");
    }
    expected.push(replacement);
    if (field) {
      patch[field] = url;
    } else if (node) {
      const destination = destinationFor(node, (destinations ??= destinationTokens(body)));
      edits.push({
        start: destination.start,
        end: destination.end,
        value: markdownDestination(url),
      });
    } else {
      throw new Error("Reference has no editable location");
    }
    rewritten++;
  }

  if (rewritten === 0) {
    return { path: nextPath, source, rewritten };
  }
  let updatedBody = body;
  let previousStart = body.length;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    if (edit.end > previousStart) {
      throw new Error("Overlapping Markdown reference edits");
    }
    updatedBody = updatedBody.slice(0, edit.start) + edit.value + updatedBody.slice(edit.end);
    previousStart = edit.start;
  }
  const updated = editMarkdown(source, bom + updatedBody, patch);
  const checked = parseMarkdown(updated);
  const actual = collectReferences(checked.body, checked.properties);
  // A failed source-range assumption or changed Markdown parse must never
  // silently produce a different set of references.
  if (
    actual.length !== expected.length ||
    actual.some((ref, i) => {
      const want = expected[i]!;
      return (
        ref.url !== want.url ||
        ref.media !== want.media ||
        ref.literal !== want.literal ||
        ref.library !== want.library
      );
    })
  ) {
    throw new Error("Reference rewrite did not round-trip");
  }
  return { path: nextPath, source: updated, rewritten };
}
