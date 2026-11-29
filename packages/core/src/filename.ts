import { Buffer } from "node:buffer";

const reserved = /^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i;
const unsafe = /[\\/:*?"<>|%\u0000-\u001f\u007f]/;
const escapeChar = (c: string) => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0");

/**
 * Encodes a display name as a portable filesystem component.
 *
 * @remarks NFC normalization precedes selective escaping; this is not URI encoding.
 * @param title - Original display name.
 * @returns Canonical encoded component.
 * @throws Error if the name is invalid or too long.
 */
export function encodeName(title: string): string {
  const normalized = title.normalize("NFC");
  if (!normalized.trim()) {
    throw new Error("Name cannot be empty");
  }
  // Reject lone surrogates; UTF-8 paths cannot round-trip them.
  if (Buffer.from(normalized, "utf8").toString("utf8") !== normalized) {
    throw new Error("Invalid Unicode");
  }
  const chars = Array.from(normalized);
  let tail = chars.length;
  while (tail > 0 && /[. ]/.test(chars[tail - 1]!)) {
    tail--;
  }
  let result = chars
    .map((c, i) => (unsafe.test(c) || i >= tail || (i === 0 && c === ".") ? escapeChar(c) : c))
    .join("");
  if (reserved.test(normalized)) {
    result = escapeChar(result[0]!) + result.slice(1);
  }
  checkComponentLength(result);
  return result;
}

/**
 * Checks the portable size limit of a filesystem component.
 *
 * @param name - Encoded component, including any extension.
 * @throws Error if the UTF-8 or UTF-16 length exceeds 255.
 */
export function checkComponentLength(name: string): void {
  if (Buffer.byteLength(name, "utf8") > 255 || name.length > 255) {
    throw new Error("Filename component is too long");
  }
}

/**
 * Decodes a canonical filename component.
 *
 * @param name - Encoded component.
 * @returns NFC-normalized display name.
 * @throws Error if the encoding is malformed or noncanonical.
 */
export function decodeName(name: string): string {
  const normalized = name.normalize("NFC");
  const decoded = decodeURIComponent(normalized);
  if (encodeName(decoded) !== normalized) {
    throw new Error("Noncanonical encoded name");
  }
  return decoded;
}

/**
 * Builds a canonical Markdown filename.
 *
 * @param title - Display title.
 * @returns Encoded title with the .md extension.
 * @throws Error if the filename is invalid.
 */
export function documentFilename(title: string): string {
  const name = encodeName(title) + ".md";
  checkComponentLength(name);
  return name;
}

/**
 * Derives the title from a Markdown filename.
 *
 * @param filename - Canonical filename including extension.
 * @returns Decoded title.
 * @throws Error if the filename is not canonical Markdown.
 */
export function titleFromFilename(filename: string): string {
  if (!filename.endsWith(".md")) {
    throw new Error("Expected a Markdown filename");
  }
  return decodeName(filename.slice(0, -3));
}

// Conservative portable comparison. Full platform-specific case folding still
// requires cross-platform fixture testing.
/**
 * Produces a conservative, case-insensitive collision key.
 *
 * @remarks This is not complete platform-specific Unicode case folding.
 * @param name - Filesystem component.
 * @returns Normalized comparison key.
 */
export const portableKey = (name: string): string => name.normalize("NFC").toUpperCase();
