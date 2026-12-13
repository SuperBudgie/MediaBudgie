import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import ts from "typescript";
import { TSDocParser } from "@microsoft/tsdoc";

const parser = new TSDocParser();
const errors = [];

/** Recursively collects TypeScript source files. */
async function sourcePaths(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") {
      continue;
    }
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await sourcePaths(filename)));
    } else if (entry.isFile() && filename.endsWith(".ts")) {
      files.push(filename);
    }
  }
  return files;
}

function report(source, position, message) {
  const { line, character } = source.getLineAndCharacterOfPosition(position);
  errors.push(source.fileName + ":" + (line + 1) + ":" + (character + 1) + ": " + message);
}

function hasModifier(node, kind) {
  return node.modifiers?.some((modifier) => modifier.kind === kind) ?? false;
}

function checkFile(filename, text) {
  const source = ts.createSourceFile(filename, text, ts.ScriptTarget.Latest, true);
  const checked = new Set();
  function visit(node) {
    const exported = ts.isSourceFile(node.parent) && hasModifier(node, ts.SyntaxKind.ExportKeyword);
    const declaration =
      ts.isFunctionDeclaration(node) ||
      ts.isClassDeclaration(node) ||
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node) ||
      ts.isVariableStatement(node) ||
      ts.isEnumDeclaration(node);
    const publicMethod =
      ts.isMethodDeclaration(node) &&
      ts.isClassDeclaration(node.parent) &&
      !hasModifier(node, ts.SyntaxKind.PrivateKeyword) &&
      !hasModifier(node, ts.SyntaxKind.ProtectedKeyword);
    const docs = node.jsDoc ?? [];
    if (((exported && declaration) || publicMethod) && docs.length === 0) {
      report(source, node.getStart(source), "Missing TSDoc for public API");
    }
    for (const comment of docs) {
      const position = comment.getStart(source);
      if (checked.has(position)) continue;
      checked.add(position);
      const context = parser.parseString(comment.getText(source));
      for (const diagnostic of context.log.messages) {
        report(source, position, diagnostic.text);
      }
    }
    ts.forEachChild(node, visit);
  }
  ts.forEachChild(source, visit);
}

for (const filename of [...(await sourcePaths("packages")), ...(await sourcePaths("agents"))]) {
  checkFile(filename, await readFile(filename, "utf8"));
}

if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
} else {
  console.log("TSDoc syntax and public API coverage checks passed.");
}
