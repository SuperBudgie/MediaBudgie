import { randomUUID } from "node:crypto";
import { isMap, isScalar, parseDocument, stringify } from "yaml";
import { z } from "zod";

const documentIdSchema = z.string().uuid();

/**
 * Supported document types.
 */
export const contentTypes = ["article", "note", "post", "video", "page"] as const;
/**
 * Runtime validator for document types.
 */
export const contentTypeSchema = z.enum(contentTypes);
/**
 * Supported document type, independent of its folder.
 */
export type ContentType = z.infer<typeof contentTypeSchema>;

/**
 * Validates frontmatter while preserving extension properties.
 */
export const propertiesSchema = z
  .object({
    id: documentIdSchema,
    type: contentTypeSchema,
    visibility: z.enum(["private", "public"]),
    created_at: z.string().datetime({ offset: true }),
    published_at: z.string().datetime({ offset: true }).optional(),
    author: z.string().optional(),
    description: z.string().optional(),
    cover: z.string().optional(),
    video: z.string().optional(),
    subtitles: z.string().optional(),
    template: z.string().optional(),
    channels: z
      .record(
        z
          .object({ enabled: z.boolean().optional(), template: z.string().optional() })
          .passthrough(),
      )
      .optional(),
    source_id: z.string().uuid().optional(),
  })
  .passthrough()
  .superRefine((data, ctx) => {
    if (Object.hasOwn(data, "title")) {
      ctx.addIssue({ code: "custom", message: "Title is derived from the filename" });
    }
    if (data.visibility === "public" && !data.published_at) {
      ctx.addIssue({ code: "custom", message: "Public content needs published_at" });
    }
  });

/**
 * Validated persisted document metadata.
 */
export type Properties = z.infer<typeof propertiesSchema>;

/**
 * Parses the YAML envelope without converting it to JavaScript.
 *
 * @remarks Identity discovery must precede alias expansion and schema validation.
 * @param source - Complete file contents.
 * @returns Parsed YAML, exact prefix (including any leading BOM) and body.
 * @throws Error if the frontmatter is missing or syntactically invalid.
 */
export function parseMarkdownEnvelope(source: string) {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|(?![\s\S]))/m.exec(source);
  if (!match || match.index !== 0) {
    throw new Error("Missing YAML frontmatter");
  }
  const yaml = parseDocument(match[1]!, { uniqueKeys: true });
  if (yaml.errors.length) {
    throw new Error("Invalid YAML frontmatter");
  }
  return { yaml, prefix: match[0], body: source.slice(match[0].length) };
}

/**
 * Extracts the literal top-level UUID directly from the YAML syntax tree.
 *
 * @remarks Does not resolve aliases or convert unrelated metadata.
 * @param yaml - Parsed YAML document with no syntax errors.
 * @returns UUID or undefined if there is no valid literal identity.
 */
export function documentIdentity(yaml: ReturnType<typeof parseDocument>): string | undefined {
  if (!isMap(yaml.contents)) {
    return undefined;
  }
  const node = yaml.get("id", true);
  if (!isScalar(node)) {
    return undefined;
  }
  const result = documentIdSchema.safeParse(node.value);
  return result.success ? result.data : undefined;
}

/**
 * Parses Markdown with required YAML frontmatter.
 *
 * @param source - Complete file contents.
 * @returns Validated metadata, mutable YAML, exact prefix and body.
 * @throws Error if the frontmatter is missing or invalid.
 */
export function parseMarkdown(source: string) {
  const envelope = parseMarkdownEnvelope(source);
  const properties = propertiesSchema.parse(envelope.yaml.toJS({ maxAliasCount: 0 }));
  return { ...envelope, properties };
}

/**
 * Serializes a new Markdown document.
 *
 * @param properties - Validated initial metadata.
 * @param body - Markdown body without frontmatter.
 * @returns Complete file contents.
 * @throws Error if metadata fails validation.
 */
export function newMarkdown(properties: Properties, body: string): string {
  propertiesSchema.parse(properties);
  return "---\n" + stringify(properties) + "---\n" + body;
}

/**
 * Updates the body and selected metadata without discarding other properties.
 *
 * @remarks Body-only edits preserve the original prefix, except for a required delimiter newline. Metadata edits retain any leading BOM. Null patch values remove optional properties.
 * @param source - Existing file contents.
 * @param body - Replacement body; undefined preserves it.
 * @param patch - Top-level metadata changes.
 * @returns Updated file contents.
 * @throws Error if a protected property changes or validation fails.
 */
export function editMarkdown(
  source: string,
  body: string | undefined,
  patch: Record<string, unknown> = {},
): string {
  const parsed = parseMarkdown(source);
  if (
    Object.hasOwn(patch, "id") ||
    Object.hasOwn(patch, "created_at") ||
    Object.hasOwn(patch, "title")
  ) {
    throw new Error("Immutable or derived property");
  }
  for (const [key, value] of Object.entries(patch)) {
    if (["__proto__", "constructor", "prototype"].includes(key)) {
      throw new Error("Invalid property");
    }
    if (value === null) {
      parsed.yaml.delete(key);
    } else {
      parsed.yaml.set(key, value);
    }
  }
  propertiesSchema.parse(parsed.yaml.toJS({ maxAliasCount: 0 }));
  const bom = parsed.prefix.startsWith("\uFEFF") ? "\uFEFF" : "";
  const prefix = Object.keys(patch).length
    ? bom + "---\n" + parsed.yaml.toString() + "---\n"
    : parsed.prefix;
  const nextBody = body ?? parsed.body;
  // An EOF delimiter is valid only while no body follows it.
  const separator =
    nextBody && !prefix.endsWith("\n") ? (prefix.includes("\r\n") ? "\r\n" : "\n") : "";
  return prefix + separator + nextBody;
}

/**
 * Duplicates Markdown as a new private document without changing its body.
 *
 * @remarks Preserve author metadata and comments; reset identity and publication
 * fields. No relative reference rewriting or publication state is copied.
 * @param source - Validated source document.
 * @returns Complete new Markdown source.
 * @throws Error if the source or resulting metadata is invalid.
 */
export function copyMarkdown(source: string): string {
  const parsed = parseMarkdown(source);
  parsed.yaml.set("id", randomUUID());
  parsed.yaml.set("created_at", new Date().toISOString());
  parsed.yaml.set("visibility", "private");
  parsed.yaml.delete("published_at");
  propertiesSchema.parse(parsed.yaml.toJS({ maxAliasCount: 0 }));
  const bom = parsed.prefix.startsWith("\uFEFF") ? "\uFEFF" : "";
  return bom + "---\n" + parsed.yaml.toString() + "---\n" + parsed.body;
}
