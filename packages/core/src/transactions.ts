import * as fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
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
import { assertReferenceTarget, validateReferences } from "./references.js";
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
const journalSchema = z
  .object({
    version: z.literal(1),
    id: z.string().uuid(),
    entries: z.array(entrySchema).min(1),
  })
  .strict();

type Journal = z.infer<typeof journalSchema>;
type JournalEntry = z.infer<typeof entrySchema>;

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
    throw new Error("Transaction requires an existing Markdown document");
  }
}

function assertReplacement(before: string, after: string): void {
  if (Buffer.from(after, "utf8").toString("utf8") !== after) {
    throw new Error("Replacement contains invalid Unicode");
  }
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

function validateJournal(journal: Journal): void {
  const paths = new Set<string>();
  for (const entry of journal.entries) {
    assertDocumentPath(entry.path);
    const key = portableKey(entry.path);
    if (
      paths.has(key) ||
      entry.beforeRevision === entry.afterRevision ||
      revisionOf(entry.before) !== entry.beforeRevision ||
      revisionOf(entry.after) !== entry.afterRevision
    ) {
      throw new Error("Invalid transaction journal");
    }
    paths.add(key);
    assertReplacement(entry.before, entry.after);
  }
}

// Exact path spelling matters for recovery on case-insensitive filesystems.
async function readExact(root: string, relative: string): Promise<string> {
  let parent = "";
  for (const part of relativeParts(relative)) {
    const directory = await safePath(root, parent);
    if (!(await fs.readdir(directory)).includes(part)) {
      throw new Error("Transaction path no longer exists with its original spelling");
    }
    parent = parent ? parent + "/" + part : part;
  }
  return readText(root, relative);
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

async function checkStates(root: string, journal: Journal): Promise<Map<string, string>> {
  const states = new Map<string, string>();
  // Validate every entry before attempting any rollback. Never overwrite an
  // unexpected external revision, even if earlier entries are recoverable.
  for (const entry of journal.entries) {
    const current = revisionOf(await readExact(root, entry.path));
    if (current !== entry.beforeRevision && current !== entry.afterRevision) {
      throw new Error("Transaction recovery conflict; unexpected document revision");
    }
    states.set(entry.path, current);
  }
  return states;
}

async function rollbackJournal(root: string, journal: Journal): Promise<void> {
  const states = await checkStates(root, journal);
  for (const entry of [...journal.entries].reverse()) {
    if (states.get(entry.path) === entry.afterRevision) {
      // Recheck exact spelling immediately before each write as well.
      if (revisionOf(await readExact(root, entry.path)) !== entry.afterRevision) {
        throw new Error("Transaction recovery conflict; unexpected document revision");
      }
      await atomicWrite(root, entry.path, entry.before, entry.afterRevision);
    }
  }
  for (const entry of journal.entries) {
    if (revisionOf(await readExact(root, entry.path)) !== entry.beforeRevision) {
      throw new Error("Transaction recovery conflict; rollback incomplete");
    }
  }
  await fs.unlink(await safePath(root, transactionJournalPath));
}

/**
 * Recoverable batches of replacements of existing local Markdown documents.
 *
 * @remarks Trusted Core callers only. Not an Agent/MCP or arbitrary file API.
 * A complete private journal is published before the first source mutation;
 * an active journal always means rollback, not roll-forward. Cooperative
 * writes are blocked until recovery. Readers and external writers are not
 * isolated, and directory durability on power loss is not guaranteed.
 * Creation, deletion, moves and binary assets require a later transaction API.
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
   * The manager rechecks the entire document inventory, expected revisions,
   * identity, publication metadata and supported local references under the
   * cooperative lock. No-op replacements are omitted from the journal.
   * @param replacements - Unique exact document paths and expected revisions.
   * @returns Transaction identity and number of changed documents.
   * @throws Error on invalid input, revision conflict, commit failure or incomplete recovery.
   */
  async replaceDocuments(replacements: readonly DocumentReplacement[]): Promise<TransactionResult> {
    // Defensive copy before awaiting the lock; caller-owned objects are mutable.
    const requested = replacements.map((replacement) => ({ ...replacement }));
    const root = this.workspace.root;
    return withWriteLock(root, async () => {
      const inventory = new Map<string, { source: string; revision: string }>();
      for await (const { document, source } of new ContentService(this.workspace).readSources()) {
        inventory.set(document.path, { source, revision: document.revision });
      }
      const paths = new Set<string>();
      const entries: JournalEntry[] = [];
      for (const replacement of requested) {
        assertDocumentPath(replacement.path);
        const key = portableKey(replacement.path);
        if (paths.has(key)) {
          throw new Error("Duplicate transaction path");
        }
        paths.add(key);
        const previous = inventory.get(replacement.path);
        if (!previous || previous.revision !== replacement.expectedRevision) {
          throw new Error("Transaction revision conflict");
        }
        assertReplacement(previous.source, replacement.source);
        const parsed = parseMarkdown(replacement.source);
        await validateReferences(root, replacement.path, parsed.body, parsed.properties);
        const afterRevision = revisionOf(replacement.source);
        if (previous.revision !== afterRevision) {
          entries.push({
            path: replacement.path,
            before: previous.source,
            after: replacement.source,
            beforeRevision: previous.revision,
            afterRevision,
          });
        }
      }
      const journal: Journal = { version: 1, id: randomUUID(), entries };
      const result = { id: journal.id, documents: entries.length };
      if (!entries.length) {
        return result;
      }
      validateJournal(journal);
      for (const entry of entries) {
        if (revisionOf(await readExact(root, entry.path)) !== entry.beforeRevision) {
          throw new Error("Transaction revision conflict");
        }
      }
      await publishJournal(root, journal);
      try {
        for (const entry of entries) {
          if (revisionOf(await readExact(root, entry.path)) !== entry.beforeRevision) {
            throw new Error("Transaction revision conflict");
          }
          await atomicWrite(root, entry.path, entry.after, entry.beforeRevision);
        }
        for (const entry of entries) {
          if (revisionOf(await readExact(root, entry.path)) !== entry.afterRevision) {
            throw new Error("Transaction revision conflict");
          }
        }
        // Journal removal is the commit point.
        await fs.unlink(await safePath(root, transactionJournalPath));
      } catch (error) {
        try {
          await rollbackJournal(root, journal);
        } catch (rollbackError) {
          throw new AggregateError(
            [error, rollbackError],
            "Transaction failed; recovery required",
            {
              cause: rollbackError,
            },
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
