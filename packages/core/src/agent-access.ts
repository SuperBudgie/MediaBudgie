import { ContentService, type Document, type TreeEntry } from "./content.js";
import type { ContentType } from "./document.js";
import type { Workspace } from "./workspace.js";

/** Explicit grants supplied by a trusted local operator for one session. */
export interface AgentGrants {
  /** UUIDs granted read access. */
  read: string[];
  /** UUIDs granted read and body-write access. */
  write: string[];
  /** Encoded directory relative to content; empty denotes the root. */
  createFolder?: string;
}

/** An authorized document entry, without unrelated folder information. */
export type GrantedDocument = Extract<TreeEntry, { kind: "document" }>;

/** Parameters for creating private content through a scoped session. */
export interface AgentCreateInput {
  title: string;
  type: ContentType;
  body?: string;
}

/**
 * Shared authorization boundary for MCP and embedded agents.
 *
 * @remarks Grants are session-local and are not a persistent ACL or OS sandbox.
 * The trusted operator must not give a restricted agent unrestricted host access.
 */
export class AgentContentAccess {
  private readonly content: ContentService;
  private readonly readable: Set<string>;
  private readonly writable: Set<string>;
  private readonly creationFolder: string | undefined;

  /**
   * Creates an access session with a defensive copy of the grants.
   *
   * @param workspace - Validated local workspace.
   * @param grants - Operator-authorized grants.
   */
  constructor(workspace: Workspace, grants: AgentGrants) {
    this.content = new ContentService(workspace);
    this.readable = new Set([...grants.read, ...grants.write]);
    this.writable = new Set(grants.write);
    this.creationFolder = grants.createFolder;
  }

  /**
   * Reports whether private creation is permitted in this session.
   *
   * @returns True if the operator supplied a creation directory.
   */
  canCreate(): boolean {
    return this.creationFolder !== undefined;
  }

  /**
   * Checks the session's explicit body-write grant for a document.
   *
   * @param id - Document UUID.
   * @returns Whether the session may edit the document body.
   */
  canWrite(id: string): boolean {
    return this.writable.has(id);
  }

  /**
   * Lists only explicitly readable documents.
   *
   * @returns Granted document entries.
   */
  async list(): Promise<GrantedDocument[]> {
    return (await this.documents()).map((doc) => ({
      kind: "document",
      id: doc.id,
      path: doc.path,
      title: doc.title,
      type: doc.properties.type,
      visibility: doc.properties.visibility,
    }));
  }

  /**
   * Loads granted documents in one scoped scan for snapshot creation.
   *
   * @returns Validated documents and revisions, without ungranted content.
   * @throws Error if a granted identity cannot be resolved uniquely.
   */
  async documents(): Promise<Document[]> {
    return this.content.readScoped(this.readable);
  }

  /**
   * Reads the latest revision of a granted document.
   *
   * @param id - Document UUID.
   * @returns Current document.
   * @throws Error if access is denied or the document is unavailable.
   */
  async read(id: string): Promise<Document> {
    if (!this.readable.has(id)) {
      throw new Error("Document unavailable");
    }
    return (await this.content.readScoped(new Set([id])))[0]!;
  }

  /**
   * Replaces the body of a write-granted document.
   *
   * @param id - Document UUID.
   * @param revision - Expected current revision.
   * @param body - Replacement Markdown.
   * @param expectedPath - Optional canonical path from a prior path-based read.
   * @returns Updated document.
   * @throws Error on denied access, invalid references or revision conflict.
   */
  async update(
    id: string,
    revision: string,
    body: string,
    expectedPath?: string,
  ): Promise<Document> {
    if (!this.writable.has(id)) {
      throw new Error("Document unavailable");
    }
    return this.content.update(id, { revision, body, expectedPath, agent: true });
  }

  /**
   * Creates a private document in the single granted creation folder.
   *
   * @param input - Title, type and optional Markdown body.
   * @returns New document, granted read/write access for this session.
   * @throws Error if creation is denied or content fails validation.
   */
  async create(input: AgentCreateInput): Promise<Document> {
    if (this.creationFolder === undefined) {
      throw new Error("Creation unavailable");
    }
    const doc = await this.content.create({
      title: input.title,
      type: input.type,
      body: input.body,
      folder: this.creationFolder,
      agent: true,
    });
    this.readable.add(doc.id);
    this.writable.add(doc.id);
    return doc;
  }
}
