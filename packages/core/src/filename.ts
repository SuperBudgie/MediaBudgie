import { Buffer } from "node:buffer";

const reserved = /^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i;
const unsafe = /[\\/:*?"<>|%\u0000-\u001f\u007f]/;
const escapeChar = (c: string) => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0");

export function encodeName(title: string): string {
  const normalized = title.normalize("NFC");
  if (!normalized.trim()) throw new Error("Name cannot be empty");
  // Reject lone surrogates; UTF-8 paths cannot round-trip them.
  if (Buffer.from(normalized, "utf8").toString("utf8") !== normalized) throw new Error("Invalid Unicode");
  const chars = Array.from(normalized);
  let tail = chars.length;
  while (tail > 0 && /[. ]/.test(chars[tail - 1]!)) tail--;
  let result = chars.map((c, i) =>
    unsafe.test(c) || i >= tail || (i === 0 && c === ".") ? escapeChar(c) : c
  ).join("");
  if (reserved.test(normalized)) result = escapeChar(result[0]!) + result.slice(1);
  checkComponentLength(result);
  return result;
}

export function checkComponentLength(name: string): void {
  if (Buffer.byteLength(name, "utf8") > 255 || name.length > 255) throw new Error("Filename component is too long");
}

export function decodeName(name: string): string {
  const normalized = name.normalize("NFC");
  const decoded = decodeURIComponent(normalized);
  if (encodeName(decoded) !== normalized) throw new Error("Noncanonical encoded name");
  return decoded;
}

export function documentFilename(title: string): string {
  const name = encodeName(title) + ".md";
  checkComponentLength(name);
  return name;
}

export function titleFromFilename(filename: string): string {
  if (!filename.endsWith(".md")) throw new Error("Expected a Markdown filename");
  return decodeName(filename.slice(0, -3));
}

// Conservative portable comparison. Full platform-specific case folding still
// requires cross-platform fixture testing.
export const portableKey = (name: string): string => name.normalize("NFC").toUpperCase();
