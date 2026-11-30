import * as fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { ContentService } from "./content.js";
import { parseMarkdown } from "./document.js";
import { portableKey } from "./filename.js";
import {
  atomicWrite,
  hasPendingTransaction,
  readText,
  relativeParts,
  revisionOf,
  safePath,
  transactionJournalPath,
  withWriteLock,
} from "./filesystem.js";
import { assertReferenceTarget, collectReferences, resolveReference } from "./references.js";
import type { Workspace } from "./workspace.js";

const revisionSchema = z.string().regex(/^[a-f0-9]{64}$/);
const entrySchema = z
  .object({
    path: z.string(),
    before: z.string(),
    after: z.string(),
    beforeRevision: revisionSchema,
    afterRevision: revisionSchema,
  })
  .strict();
const lifecycleEntrySchema = entrySchema.extend({
  before: z.string().nullable(),
  after: z.string().nullable(),
  beforeRevision: revisionSchema.nullable(),
  afterRevision: revisionSchema.nullable(),
});
const journalSchema = z.discriminatedUnion("version", [
  z
    .object({ version: z.literal(1), id: z.string().uuid(), entries: z.array(entrySchema).min(1) })
    .strict(),
  z
    .object({
      version: z.literal(2),
      id: z.string().uuid(),
      entries: z.array(lifecycleEntrySchema).min(1),
    })
    .strict(),
]);

type Journal = z.infer<typeof journalSchema>;
type JournalEntry = z.infer<typeof lifecycleEntrySchema>;

/**
 * Trusted file lifecycle change. Null expected revision means absence;
 * null source means removal. Both cannot be null.
 */
export interface DocumentChange {
  path: string;
  expectedRevision: string | null;
  source: string | null;
}

/** Replacement of an existing Markdown file at an expected byte revision. */
export interface DocumentReplacement {
  path: string;
  expectedRevision: string;
  source: string;
}

/** A completed batch; an empty batch of effective changes has zero documents. */
export interface TransactionResult {
  id: string;
  documents: number;
}

/** Advisory recovery status, without document names or source contents. */
export interface TransactionStatus {
  pending: boolean;
  locked: boolean;
}

function assertDocumentPath(relative: string): void {
  assertReferenceTarget(relative);
  if (!relative.startsWith("content/")) {
    throw new Error("Transaction requires a Markdown document path");
  }
}

function assertSource(source: string): void {
  if (Buffer.from(source, "utf8").toString("utf8") !== source) {
    throw new Error("Replacement contains invalid Unicode");
  }
  parseMarkdown(source);
}

function assertReplacement(before: string, after: string): void {
  assertSource(after);
  const original = parseMarkdown(before).properties;
  const proposed = parseMarkdown(after).properties;
  if (
    original.id !== proposed.id ||
    original.created_at !== proposed.created_at ||
    original.visibility !== proposed.visibility ||
    original.published_at !== proposed.published_at
  ) {
    throw new Error("Transaction cannot change identity or publication metadata");
  }
}

function sourceRevision(source: string | null): string | null {
  return source === null ? null : revisionOf(source);
}

function validateJournal(journal: Journal): void {
  const paths = new Set<string>();
  for (const entry of journal.entries) {
    assertDocumentPath(entry.path);
    const key = portableKey(entry.path);
    if (
      paths.has(key) ||
      entry.beforeRevision === entry.afterRevision ||
      sourceRevision(entry.before) !== entry.beforeRevision ||
      sourceRevision(entry.after) !== entry.afterRevision
    ) {
      throw new Error("Invalid transaction journal");
    }
    paths.add(key);
    if (entry.before !== null) {
      assertSource(entry.before);
    }
    if (entry.after !== null) {
      assertSource(entry.after);
    }
    if (entry.before !== null && entry.after !== null) {
      assertReplacement(entry.before, entry.after);
    }
  }
}

interface FileState {
  revision: string | null;
  stage: string | null;
}

// Exact parent spelling and portable leaf collisions matter even for absence.
async function exactLeaf(
  root: string,
  relative: string,
): Promise<{ file: string; exists: boolean }> {
  const parts = relativeParts(relative);
  let parent = "";
  for (const part of parts.slice(0, -1)) {
    const names = await fs.readdir(await safePath(root, parent));
    if (
      !names.includes(part) ||
      names.filter((name) => portableKey(name) === portableKey(part)).length !== 1
    ) {
      throw new Error("Transaction parent unavailable or ambiguous");
    }
    parent = parent ? parent + "/" + part : part;
  }
  const leaf = parts[parts.length - 1]!;
  const directory = await safePath(root, parent);
  const matches = (await fs.readdir(directory)).filter(
    (name) => portableKey(name) === portableKey(leaf),
  );
  if (matches.length && (matches.length !== 1 || matches[0] !== leaf)) {
    throw new Error("Transaction path has a portable filename conflict");
  }
  return { file: path.join(directory, leaf), exists: matches.length === 1 };
}

function stagePath(journal: Journal, entry: JournalEntry, index: number): string {
  return path.posix.dirname(entry.path) + "/.mediabudgie-" + journal.id + "-" + index + ".tmp";
}

async function inspectState(
  root: string,
  journal: Journal,
  entry: JournalEntry,
  index: number,
): Promise<FileState> {
  const leaf = await exactLeaf(root, entry.path);
  const mayCreate = journal.version === 2 && (entry.before === null || entry.after === null);
  const stage = mayCreate ? await exactLeaf(root, stagePath(journal, entry, index)) : undefined;
  const staged = stage?.exists ? await fs.lstat(stage.file, { bigint: true }) : undefined;
  if (staged && (!staged.isFile() || staged.nlink > 2n || staged.nlink < 1n)) {
    throw new Error("Unsafe transaction staging entry");
  }
  if (!leaf.exists) {
    if (staged && staged.nlink !== 1n) {
      throw new Error("Unsafe transaction staging link");
    }
    return { revision: null, stage: staged ? stage!.file : null };
  }
  const stat = await fs.lstat(leaf.file, { bigint: true });
  if (!stat.isFile()) {
    throw new Error("Unsafe transaction file entry");
  }
  if (stat.nlink !== 1n) {
    // Only the journal's own exclusive-create staging link is recoverable.
    if (
      stat.nlink !== 2n ||
      !staged ||
      staged.nlink !== 2n ||
      staged.dev !== stat.dev ||
      staged.ino !== stat.ino
    ) {
      throw new Error("Unsafe transaction file link");
    }
  } else if (staged && staged.nlink !== 1n) {
    throw new Error("Unsafe transaction staging link");
  }
  const revision = createHash("sha256")
    .update(await fs.readFile(leaf.file))
    .digest("hex");
  return { revision, stage: staged ? stage!.file : null };
}

async function expectState(
  root: string,
  journal: Journal,
  entry: JournalEntry,
  index: number,
  expected: string | null,
): Promise<FileState> {
  const state = await inspectState(root, journal, entry, index);
  if (state.revision !== expected) {
    throw new Error("Transaction revision conflict");
  }
  return state;
}

async function applyState(
  root: string,
  journal: Journal,
  entry: JournalEntry,
  index: number,
  reverse: boolean,
): Promise<void> {
  const expected = reverse ? entry.afterRevision : entry.beforeRevision;
  const source = reverse ? entry.before : entry.after;
  const state = await expectState(root, journal, entry, index, expected);
  if (state.stage !== null) {
    throw new Error("Unexpected transaction staging file");
  }
  if (source === null) {
    await fs.unlink(await safePath(root, entry.path));
  } else if (expected !== null) {
    await atomicWrite(root, entry.path, source, expected);
  } else {
    // Stage under a deterministic journal-owned name, then link exclusively.
    // If the process stops after link but before unlink, recovery recognizes
    // the two names of the same inode without relaxing the normal path guard.
    const temporary = await safePath(root, stagePath(journal, entry, index), true);
    const handle = await fs.open(temporary, "wx", 0o600);
    try {
      await handle.writeFile(source, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    const leaf = await exactLeaf(root, entry.path);
    if (leaf.exists) {
      throw new Error("Transaction destination already exists");
    }
    await fs.link(temporary, leaf.file);
    await fs.unlink(temporary);
  }
}

async function publishJournal(root: string, journal: Journal): Promise<void> {
  // Publish a complete, flushed journal by rename before any authoritative edit.
  // Unlike exclusive hard-link creation, a crash cannot leave the active journal
  // with two links that the normal safePath checks would reject.
  const temporary = path.join(root, ".mediabudgie-" + randomUUID() + ".tmp");
  const handle = await fs.open(temporary, "wx", 0o600);
  try {
    try {
      await handle.writeFile(JSON.stringify(journal), "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (await hasPendingTransaction(root)) {
      throw new Error("Workspace requires transaction recovery");
    }
    await fs.rename(temporary, path.join(root, transactionJournalPath));
  } finally {
    await fs.unlink(temporary).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") {
        throw error;
      }
    });
  }
}

async function readJournal(root: string): Promise<Journal> {
  const raw: unknown = JSON.parse(await readText(root, transactionJournalPath));
  const journal = journalSchema.parse(raw);
  validateJournal(journal);
  return journal;
}

async function rollbackJournal(root: string, journal: Journal): Promise<void> {
  const states: FileState[] = [];
  // Check the entire batch before touching any files or staging links.
  for (const [index, entry] of journal.entries.entries()) {
    const state = await inspectState(root, journal, entry, index);
    if (state.revision !== entry.beforeRevision && state.revision !== entry.afterRevision) {
      throw new Error("Transaction recovery conflict; unexpected document revision");
    }
    states.push(state);
  }
  for (const [index, entry] of journal.entries.entries()) {
    const state = await expectState(root, journal, entry, index, states[index]!.revision);
    if (state.stage !== null) {
      await fs.unlink(state.stage);
    }
  }
  for (let index = journal.entries.length - 1; index >= 0; index--) {
    const entry = journal.entries[index]!;
    if (states[index]!.revision === entry.afterRevision) {
      await applyState(root, journal, entry, index, true);
    }
  }
  for (const [index, entry] of journal.entries.entries()) {
    const state = await expectState(root, journal, entry, index, entry.beforeRevision);
    if (state.stage !== null) {
      throw new Error("Transaction rollback incomplete");
    }
  }
  await fs.unlink(await safePath(root, transactionJournalPath));
}

/**
 * Recoverable batches of local Markdown file changes.
 *
 * @remarks Trusted Core callers only. Not an Agent/MCP or arbitrary file API.
 * A complete private journal is published before the first source mutation;
 * an active journal always means rollback, not roll-forward. Cooperative
 * writes are blocked until recovery. Readers and external writers are not
 * isolated, and directory durability on power loss is not guaranteed.
 * Lifecycle changes are a trusted primitive, not a complete domain move or delete service.
 */
export class TransactionManager {
  constructor(private readonly workspace: Workspace) {}

  /**
   * Reports whether the workspace has a journal or write lock.
   *
   * @returns Advisory status; lock presence does not prove a writer is alive.
   * @throws Error if the workspace cannot be inspected.
   */
  async status(): Promise<TransactionStatus> {
    const pending = await hasPendingTransaction(this.workspace.root);
    let locked = true;
    try {
      await fs.lstat(path.join(this.workspace.root, ".mediabudgie-write.lock"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
      locked = false;
    }
    return { pending, locked };
  }

  /**
   * Applies a batch of existing-document replacements or rolls it back.
   *
   * @remarks The trusted caller supplies complete validated source proposals.
   * The manager rechecks the entire final document inventory, expected revisions,
   * identity, publication metadata and supported local references under the
   * cooperative lock. No-op replacements are omitted from the journal.
   * @param replacements - Unique exact document paths and expected revisions.
   * @returns Transaction identity and number of changed documents.
   * @throws Error on invalid input, revision conflict, commit failure or incomplete recovery.
   */
  async replaceDocuments(replacements: readonly DocumentReplacement[]): Promise<TransactionResult> {
    return this.changeDocuments(replacements.map((replacement) => ({ ...replacement })));
  }

  /**
   * Applies existing-file replacements, exclusive creations and removals.
   *
   * @remarks Trusted internal primitive only. Checks the final Markdown
   * inventory and reference closure, but not theme or configuration dependencies.
   * New identities must be private; retained identities preserve protected
   * metadata. Parent directories must already exist. No case-only relocations.
   * @param changes - Unique canonical paths with expected and desired states.
   * @returns Transaction identity and number of changed paths.
   * @throws Error on invalid input, conflicts, failed commit or incomplete recovery.
   */
  async changeDocuments(changes: readonly DocumentChange[]): Promise<TransactionResult> {
    const requested = changes.map((change) => ({ ...change }));
    const root = this.workspace.root;
    return withWriteLock(root, async () => {
      const inventory = new Map<string, { source: string; revision: string }>();
      for await (const { document, source } of new ContentService(this.workspace).readSources()) {
        inventory.set(document.path, { source, revision: document.revision });
      }
      const final = new Map(inventory);
      const paths = new Set<string>();
      const entries: JournalEntry[] = [];
      for (const change of requested) {
        assertDocumentPath(change.path);
        const key = portableKey(change.path);
        if (paths.has(key)) {
          throw new Error("Duplicate transaction path");
        }
        paths.add(key);
        const previous = inventory.get(change.path);
        if ((previous?.revision ?? null) !== change.expectedRevision) {
          throw new Error("Transaction revision conflict");
        }
        if (change.source === null && !previous) {
          throw new Error("Cannot remove an absent document");
        }
        if (change.source !== null) {
          assertSource(change.source);
          if (previous) {
            assertReplacement(previous.source, change.source);
          }
          final.set(change.path, { source: change.source, revision: revisionOf(change.source) });
        } else {
          final.delete(change.path);
        }
        const before = previous?.source ?? null;
        const after = change.source;
        if (sourceRevision(before) !== sourceRevision(after)) {
          entries.push({
            path: change.path,
            before,
            after,
            beforeRevision: sourceRevision(before),
            afterRevision: sourceRevision(after),
          });
        }
      }
      const initialById = new Map(
        Array.from(inventory.values(), ({ source }) => [
          parseMarkdown(source).properties.id,
          source,
        ]),
      );
      const finalIds = new Set<string>();
      const finalPaths = new Set<string>();
      for (const [relative, { source }] of final) {
        const key = portableKey(relative);
        if (finalPaths.has(key)) {
          throw new Error("Portable filename conflict");
        }
        finalPaths.add(key);
        const { properties, body } = parseMarkdown(source);
        if (finalIds.has(properties.id)) {
          throw new Error("Duplicate document ID in final transaction");
        }
        finalIds.add(properties.id);
        const prior = initialById.get(properties.id);
        if (prior !== undefined) {
          assertReplacement(prior, source);
        } else if (properties.visibility !== "private" || properties.published_at !== undefined) {
          throw new Error("New transaction documents must be private and unpublished");
        }
        for (const reference of collectReferences(body, properties)) {
          const target = resolveReference(relative, reference);
          if (target?.startsWith("content/") && !final.has(target)) {
            throw new Error("Missing document reference in final transaction");
          }
          if (
            target?.startsWith("assets/") &&
            !(await fs.lstat(await safePath(root, target))).isFile()
          ) {
            throw new Error("Reference is not a file");
          }
        }
      }
      const journal: Journal = { version: 2, id: randomUUID(), entries };
      const result = { id: journal.id, documents: entries.length };
      if (!entries.length) {
        return result;
      }
      validateJournal(journal);
      for (const [index, entry] of entries.entries()) {
        const state = await expectState(root, journal, entry, index, entry.beforeRevision);
        if (state.stage !== null) {
          throw new Error("Unexpected transaction staging file");
        }
      }
      await publishJournal(root, journal);
      try {
        for (const [index, entry] of entries.entries()) {
          await applyState(root, journal, entry, index, false);
        }
        for (const [index, entry] of entries.entries()) {
          const state = await expectState(root, journal, entry, index, entry.afterRevision);
          if (state.stage !== null) {
            throw new Error("Transaction staging cleanup incomplete");
          }
        }
        await fs.unlink(await safePath(root, transactionJournalPath));
      } catch (error) {
        try {
          await rollbackJournal(root, journal);
        } catch (rollbackError) {
          throw new AggregateError(
            [error, rollbackError],
            "Transaction failed; recovery required",
            { cause: rollbackError },
          );
        }
        throw error;
      }
      return result;
    });
  }

  /**
   * Rolls back an interrupted batch using its validated on-disk journal.
   *
   * @remarks Idempotent after successful recovery. Never steals a stale lock.
   * The trusted operator must verify no writer is active before removing a
   * stale lock. Conflicting external revisions leave the journal in place.
   * @returns Recovered transaction identity and document count, or null if idle.
   * @throws Error on unsafe journal, active lock or unrecoverable conflict.
   */
  async recover(): Promise<TransactionResult | null> {
    const root = this.workspace.root;
    return withWriteLock(
      root,
      async () => {
        if (!(await hasPendingTransaction(root))) {
          return null;
        }
        const journal = await readJournal(root);
        await rollbackJournal(root, journal);
        return { id: journal.id, documents: journal.entries.length };
      },
      true,
    );
  }
}
