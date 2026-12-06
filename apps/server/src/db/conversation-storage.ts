import type { Context } from "@earendil-works/chord/context";
import { applyImmutableBatches, type Op } from "@earendil-works/chord/delta";
import type { JsonValue } from "@earendil-works/chord/json";
import {
  type CommitResult,
  type ConversationId,
  type ConversationQuery,
  type ConversationRecord,
  type Cursor,
  type DocumentAddress,
  type DocumentContent,
  type DocumentCreate,
  type DocumentId,
  type DocumentPoint,
  type DocumentQuery,
  type DocumentRecord,
  type EntryId,
  type EntryQuery,
  type EntryRecord,
  type Id,
  type JsonObject,
  type Page,
  type ScanOrder,
  type Seq,
  type Storage,
  StorageRequestError,
  type StorageWrite,
  type StoredDocument,
  type SubmissionId,
  type SubmissionQuery,
  type SubmissionRecord,
  type TaskId,
  type TaskQuery,
  type TaskRecord,
} from "@earendil-works/pi-durable";

const DEFAULT_MAX_CACHED_CONVERSATIONS = 8;
const MAX_CACHED_CONV_RECORDS = 32;
const META_BLOCK = 256;
const SESSION_STATE_ID = 0;
const EPHEMERAL_DOC_KIND = "pi.live";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });

type RecordTable = "conversation" | "entry" | "task" | "submission" | "document";

type StoredRevision =
  | { readonly seq: Seq; readonly version: number; readonly kind: "base"; readonly value: JsonObject }
  | { readonly seq: Seq; readonly version: number; readonly kind: "delta"; readonly ops: readonly Op[] };

type StoredDocumentState = {
  record: DocumentRecord;
  revisions: StoredRevision[];
};

type AddressIndexEntry = {
  ids: number[];
  currentId?: number;
};

type SerializedConvState = {
  tasks: TaskRecord<JsonValue, JsonValue, JsonValue>[];
  submissions: SubmissionRecord[];
  documents: StoredDocumentState[];
};

type CachedConvState = {
  readonly conversationId: number;
  readonly tasks: Map<number, TaskRecord<JsonValue, JsonValue, JsonValue>>;
  readonly submissions: Map<number, SubmissionRecord>;
  readonly submissionsByRequest: Map<string, number>;
  readonly documents: Map<number, StoredDocumentState>;
  readonly documentAddresses: Map<string, AddressIndexEntry>;
  dirty: boolean;
  persistedActive: boolean;
};

type DocumentAction = {
  create?: DocumentCreate;
  content?: DocumentContent;
  retire: boolean;
};

type PreparedBatch = {
  readonly writes: readonly StorageWrite[];
  readonly documentActions: Map<number, DocumentAction>;
};

export type TranscriptHit = {
  readonly conversationId: ConversationId;
  readonly channelId: string;
  readonly entryId: EntryId;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly timestamp?: number;
};

export type ConversationSqliteStorageOptions = {
  readonly maxCachedConversations?: number;
  readonly resolveChannelId?: (conversationId: ConversationId) => string;
  readonly resolveConversationId?: (channelId: string) => ConversationId | undefined;
};

function toId<I extends Id<string>>(value: number): I {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new StorageRequestError(`Invalid record ID: ${String(value)}`);
  }
  return value as I;
}

function toSeq(value: number): Seq {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new StorageRequestError(`Invalid commit sequence: ${String(value)}`);
  }
  return value as Seq;
}

function clone<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => clone(item)) as unknown as T;
  const source = value as Record<string, unknown>;
  const nullPrototype = Object.getPrototypeOf(value) === null;
  const result = (nullPrototype ? Object.create(null) : {}) as Record<string, unknown>;
  for (const key of Object.keys(source)) {
    const copied = clone(source[key]);
    if (!nullPrototype && key in result) {
      Object.defineProperty(result, key, {
        value: copied,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    } else {
      result[key] = copied;
    }
  }
  return result as T;
}

function freeze<T>(value: T): T {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const child of Object.values(value as Record<string, unknown>)) freeze(child);
  return Object.freeze(value);
}

function encodeBlob(value: unknown): ArrayBuffer {
  const bytes = encoder.encode(JSON.stringify(value));
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

function decodeBlob<T>(buffer: ArrayBuffer): T {
  return JSON.parse(decoder.decode(new Uint8Array(buffer))) as T;
}

function lowerBound(ids: readonly number[], target: number): number {
  let low = 0;
  let high = ids.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (ids[middle]! < target) low = middle + 1;
    else high = middle;
  }
  return low;
}

function insertSorted(ids: number[], id: number): void {
  if (ids.length === 0 || ids[ids.length - 1]! < id) ids.push(id);
  else {
    const index = lowerBound(ids, id);
    if (ids[index] !== id) ids.splice(index, 0, id);
  }
}

function scopeKey(scope: DocumentRecord["scope"]): string {
  switch (scope.kind) {
    case "session":
      return JSON.stringify(["session"]);
    case "conversation":
      return JSON.stringify(["conversation", scope.conversationId]);
    case "task":
      return JSON.stringify(["task", scope.taskId]);
  }
}

function addressKey(address: DocumentAddress): string {
  return JSON.stringify([
    address.kind,
    scopeKey(address.scope),
    address.key === undefined ? ["singleton"] : ["family", address.key],
  ]);
}

function recordAddressKey(record: Pick<DocumentRecord, "kind" | "scope" | "key">): string {
  return addressKey({ kind: record.kind, scope: record.scope, key: record.key });
}

function isAliveAt(record: DocumentRecord, at: DocumentPoint): boolean {
  if (at === "current") return record.retiredAt === undefined;
  return record.createdAt <= at && (record.retiredAt === undefined || at < record.retiredAt);
}

function isCurrentOnly(record: DocumentRecord): boolean {
  return record.scope.kind !== "conversation" || record.history === "latest";
}

function scanStart(
  requested: ScanOrder | undefined,
  cursor: Cursor | undefined,
  fallback: ScanOrder,
): { readonly order: ScanOrder; readonly after: number | undefined } {
  if (requested !== undefined && requested !== "ascending" && requested !== "descending") {
    throw new StorageRequestError(`Invalid scan order: ${String(requested)}`);
  }
  if (cursor === undefined) return { order: requested ?? fallback, after: undefined };
  const after = cursor.after;
  const stored = cursor.order;
  if (typeof after !== "number" || !Number.isSafeInteger(after)) {
    throw new StorageRequestError("Invalid storage cursor");
  }
  if (stored !== undefined && stored !== "ascending" && stored !== "descending") {
    throw new StorageRequestError("Invalid storage cursor");
  }
  const order = stored ?? fallback;
  if (requested !== undefined && requested !== order) {
    throw new StorageRequestError(`The cursor continues a ${order} scan; the query asks for ${requested}`);
  }
  return { order, after };
}

function cursorAfter(cursor: Cursor | undefined): number | undefined {
  const after = cursor?.after;
  if (after === undefined) return undefined;
  if (typeof after !== "number" || !Number.isSafeInteger(after)) {
    throw new StorageRequestError("Invalid storage cursor");
  }
  return after;
}

function buildPage<T extends { readonly id: number }>(
  values: readonly T[],
  limit: number,
  order: ScanOrder = "ascending",
): Page<T, Cursor> {
  const items = values.slice(0, limit);
  if (values.length <= limit) return { items: clone(items) };
  const last = items[items.length - 1];
  return {
    items: clone(items),
    ...(last !== undefined ? { next: { after: last.id, order } } : {}),
  };
}

function* documentDeltaBatches(
  id: number,
  version: number,
  revisions: readonly StoredRevision[],
  start: number,
): Generator<readonly Op[]> {
  for (let index = start; index < revisions.length; index++) {
    const revision = revisions[index]!;
    if (revision.kind !== "delta" || revision.version !== version) {
      throw new Error(`Document ${id} crosses a stored version boundary without a base`);
    }
    yield revision.ops;
  }
}

function materializeStored(stored: StoredDocumentState, at: DocumentPoint): StoredDocument | undefined {
  if (at !== "current" && isCurrentOnly(stored.record)) {
    throw new StorageRequestError(`Document ${stored.record.id} does not retain historical content`);
  }
  if (!isAliveAt(stored.record, at)) return undefined;
  const revisions =
    at === "current" ? stored.revisions : stored.revisions.filter((revision) => revision.seq <= at);
  let baseIndex = revisions.length - 1;
  while (baseIndex >= 0 && revisions[baseIndex]!.kind !== "base") baseIndex--;
  const base = revisions[baseIndex];
  if (base?.kind !== "base") {
    throw new Error(`Document ${stored.record.id} is missing a required base`);
  }
  const value = applyImmutableBatches(
    base.value,
    documentDeltaBatches(stored.record.id, base.version, revisions, baseIndex + 1),
  );
  return {
    record: stored.record,
    version: base.version,
    value,
    deltasSinceBase: revisions.length - baseIndex - 1,
  };
}

function createEmptyConvState(conversationId: number, persistedActive = false): CachedConvState {
  return {
    conversationId,
    tasks: new Map(),
    submissions: new Map(),
    submissionsByRequest: new Map(),
    documents: new Map(),
    documentAddresses: new Map(),
    dirty: false,
    persistedActive,
  };
}

function hydrateConvState(
  conversationId: number,
  blob: ArrayBuffer,
  persistedActive: boolean,
): CachedConvState {
  const parsed = decodeBlob<SerializedConvState>(blob);
  const state = createEmptyConvState(conversationId, persistedActive);
  for (const task of parsed.tasks) {
    state.tasks.set(task.id, task);
  }
  for (const submission of parsed.submissions) {
    state.submissions.set(submission.id, submission);
    if (submission.requestId !== undefined) {
      state.submissionsByRequest.set(submission.requestId, submission.id);
    }
  }
  for (const doc of parsed.documents) {
    state.documents.set(doc.record.id, doc);
    const key = recordAddressKey(doc.record);
    let entry = state.documentAddresses.get(key);
    if (entry === undefined) {
      entry = { ids: [] };
      state.documentAddresses.set(key, entry);
    }
    insertSorted(entry.ids, doc.record.id);
    if (doc.record.retiredAt === undefined) entry.currentId = doc.record.id;
  }
  return state;
}

function serializeConvState(state: CachedConvState): ArrayBuffer {
  const payload: SerializedConvState = {
    tasks: Array.from(state.tasks.values()),
    submissions: Array.from(state.submissions.values()),
    documents: Array.from(state.documents.values()),
  };
  return encodeBlob(payload);
}

function hasActiveWork(state: CachedConvState, scope: "all" | "parked"): boolean {
  for (const task of state.tasks.values()) {
    const status = task.state.status;
    if (scope === "all" ? status !== "terminal" : status === "waiting" || status === "sleeping") {
      return true;
    }
  }
  for (const submission of state.submissions.values()) {
    if (scope === "all" ? submission.status === "queued" || submission.status === "placed" : submission.status === "queued") {
      return true;
    }
  }
  return false;
}

function extractMessageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    if (
      block !== null &&
      typeof block === "object" &&
      (block as { type?: unknown }).type === "text" &&
      typeof (block as { text?: unknown }).text === "string"
    ) {
      parts.push((block as { text: string }).text);
    }
  }
  return parts.join("\n");
}

function extractTranscriptRows(
  entry: EntryRecord,
): Array<{ readonly role: "user" | "assistant"; readonly text: string; readonly timestamp: number | null }> {
  const rows: Array<{ readonly role: "user" | "assistant"; readonly text: string; readonly timestamp: number | null }> =
    [];
  if (entry.model !== undefined && entry.model.length > 0) {
    for (const message of entry.model) {
      const role = message.role;
      if (role !== "user" && role !== "assistant") continue;
      const text = extractMessageText(message.content).trim();
      if (!text) continue;
      const ts =
        typeof (message as { timestamp?: unknown }).timestamp === "number"
          ? (message as { timestamp: number }).timestamp
          : null;
      rows.push({ role, text, timestamp: ts });
    }
    return rows;
  }
  if (entry.data !== null && typeof entry.data === "object" && !Array.isArray(entry.data)) {
    const data = entry.data as Record<string, unknown>;
    const role = data.role;
    if (role === "user" || role === "assistant") {
      const text = extractMessageText(data.content ?? data.text).trim();
      if (text) {
        const ts = typeof data.timestamp === "number" ? data.timestamp : null;
        rows.push({ role, text, timestamp: ts });
      }
    }
  }
  return rows;
}

function sanitizeFtsQuery(query: string): string {
  const tokens = query
    .replace(/["'`*()^:+-]/g, " ")
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
  if (tokens.length === 0) return "";
  return tokens.map((token) => `"${token}"`).join(" ");
}

export class ConversationSqliteStorage implements Storage {
  readonly #store: DurableObjectStorage;
  readonly #maxCachedConversations: number;
  readonly #options: ConversationSqliteStorageOptions;
  readonly #convRecords = new Map<number, ConversationRecord>();
  readonly #convCache = new Map<number, CachedConvState>();
  readonly #liveDocs = new Map<number, StoredDocumentState>();
  readonly #liveAddresses = new Map<string, AddressIndexEntry>();
  readonly #mintedUnused = new Set<number>();
  readonly #taskConvIndex = new Map<number, number>();
  readonly #docConvIndex = new Map<number, number>();
  #sessionState: CachedConvState;
  #nextId = 2;
  #nextSeq = 1;
  #reservedId = 2;
  #reservedSeq = 1;
  #persistedInitialNextId = 2;
  #closed = false;

  private constructor(store: DurableObjectStorage, options: ConversationSqliteStorageOptions = {}) {
    this.#store = store;
    this.#options = options;
    this.#maxCachedConversations = Math.max(
      1,
      options.maxCachedConversations ?? DEFAULT_MAX_CACHED_CONVERSATIONS,
    );
    this.#sessionState = createEmptyConvState(SESSION_STATE_ID, false);
    this.#migrate();
    this.#loadMeta();
    this.#sessionState = this.#readConvStateRow(SESSION_STATE_ID, false);
  }

  static open(
    store: DurableObjectStorage,
    options?: ConversationSqliteStorageOptions,
  ): ConversationSqliteStorage {
    return new ConversationSqliteStorage(store, options);
  }

  get cachedConversationCount(): number {
    return this.#convCache.size;
  }

  async commit(
    batches: readonly (readonly StorageWrite[])[],
    receive: (index: number, seq: Seq) => void,
    _context: Context,
  ): Promise<CommitResult> {
    this.#assertOpen();
    const seqs: Seq[] = [];
    let refused: { readonly error: unknown } | undefined;
    try {
      for (const writes of batches) {
        let prepared: PreparedBatch;
        try {
          prepared = this.#prepareBatch(writes);
        } catch (error) {
          refused = { error };
          break;
        }
        const seq = toSeq(this.#nextSeq);
        this.#applyBatch(prepared, seq);
        seqs.push(seq);
      }
    } finally {
      for (const [index, seq] of seqs.entries()) receive(index, seq);
    }
    return refused === undefined
      ? { kind: "stored", stored: seqs.length }
      : { kind: "refused", stored: seqs.length, refused: refused.error };
  }

  async mintId<I extends Id<string>>(): Promise<I> {
    this.#assertOpen();
    if (!Number.isSafeInteger(this.#nextId)) {
      throw new Error("ID space is exhausted");
    }
    const id = this.#nextId++;
    this.#mintedUnused.add(id);
    return toId<I>(id);
  }

  async conversation(id: ConversationId, _context: Context): Promise<ConversationRecord | undefined> {
    this.#assertOpen();
    const record = this.#loadConversationRecord(id);
    return record === undefined ? undefined : clone(record);
  }

  async scanConversations(
    query: ConversationQuery,
    limit: number,
    cursor: Cursor | undefined,
    _context: Context,
  ): Promise<Page<ConversationRecord, Cursor>> {
    this.#assertOpen();
    const { order, after } = scanStart(query.order, cursor, "ascending");
    const clauses: string[] = [];
    const params: SqlStorageValue[] = [];
    if (query.ownerTaskId !== undefined) {
      clauses.push("owner_task = ?");
      params.push(query.ownerTaskId);
    }
    if (after !== undefined) {
      clauses.push(order === "ascending" ? "id > ?" : "id < ?");
      params.push(after);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const dir = order === "ascending" ? "ASC" : "DESC";
    const sqlLimit = query.ownerConversationId === undefined ? `LIMIT ${limit + 1}` : "";
    const rows = this.#read<{ record: ArrayBuffer }>(
      `SELECT record FROM pi_conversations ${where} ORDER BY id ${dir} ${sqlLimit}`,
      params,
    );
    const values: ConversationRecord[] = [];
    for (const row of rows) {
      const record = decodeBlob<ConversationRecord>(row.record);
      if (
        query.ownerConversationId !== undefined &&
        record.owner?.conversationId !== query.ownerConversationId
      ) {
        continue;
      }
      values.push(record);
      if (values.length > limit) break;
    }
    return buildPage(values, limit, order);
  }

  async entry(
    idOrConversationId: EntryId | ConversationId,
    idOrContext: EntryId | Context,
    context?: Context,
  ): Promise<{ readonly entry: EntryRecord; readonly commitSeq: Seq } | undefined> {
    this.#assertOpen();
    if (context === undefined) {
      const id = idOrConversationId;
      const row = this.#read<{ commit_seq: number; record: ArrayBuffer }>(
        "SELECT commit_seq, record FROM pi_entries WHERE id = ? LIMIT 1",
        [id],
      )[0];
      if (row === undefined) return undefined;
      return { entry: decodeBlob<EntryRecord>(row.record), commitSeq: toSeq(row.commit_seq) };
    }
    if (typeof idOrContext !== "number") {
      throw new StorageRequestError("Storage.entry() requires an entry ID");
    }
    const conversationId = idOrConversationId as ConversationId;
    const entryId = idOrContext;
    const segments = this.#ancestrySegments(conversationId, entryId, entryId);
    for (const segment of segments) {
      const row = this.#read<{ commit_seq: number; record: ArrayBuffer }>(
        "SELECT commit_seq, record FROM pi_entries WHERE conversation_id = ? AND id = ?",
        [segment.conversationId, entryId],
      )[0];
      if (row !== undefined) {
        return { entry: decodeBlob<EntryRecord>(row.record), commitSeq: toSeq(row.commit_seq) };
      }
    }
    return undefined;
  }

  async findLatestHeadMarker(
    conversationId: ConversationId,
    atOrBeforeEntryId: EntryId | undefined,
    _context: Context,
  ): Promise<(EntryRecord & { readonly head: EntryId }) | undefined> {
    this.#assertOpen();
    const segments = this.#ancestrySegments(conversationId, undefined, atOrBeforeEntryId);
    for (const segment of segments) {
      const row =
        segment.maxId === undefined
          ? this.#read<{ record: ArrayBuffer }>(
              "SELECT record FROM pi_entries WHERE conversation_id = ? AND head IS NOT NULL ORDER BY id DESC LIMIT 1",
              [segment.conversationId],
            )[0]
          : this.#read<{ record: ArrayBuffer }>(
              "SELECT record FROM pi_entries WHERE conversation_id = ? AND id <= ? AND head IS NOT NULL ORDER BY id DESC LIMIT 1",
              [segment.conversationId, segment.maxId],
            )[0];
      if (row !== undefined) {
        const entry = decodeBlob<EntryRecord>(row.record);
        if (entry.head !== undefined) {
          return { ...entry, head: entry.head };
        }
      }
    }
    return undefined;
  }

  async scanEntries(
    query: EntryQuery,
    limit: number,
    cursor: Cursor | undefined,
    _context: Context,
  ): Promise<Page<EntryRecord, Cursor>> {
    this.#assertOpen();
    const { order, after } = scanStart(query.order, cursor, "descending");
    let minEntryId: number | undefined = query.minEntryId;
    let maxEntryId: number | undefined = query.maxEntryId;
    if (after !== undefined && order === "descending") {
      maxEntryId = Math.min(maxEntryId ?? after, after - 1);
    }
    if (after !== undefined && order === "ascending") {
      minEntryId = Math.max(minEntryId ?? after, after + 1);
    }
    const segments = this.#ancestrySegments(query.conversationId, minEntryId, maxEntryId);
    const ordered = order === "descending" ? segments : segments.reverse();
    const values: EntryRecord[] = [];
    for (const segment of ordered) {
      const remaining = limit + 1 - values.length;
      if (remaining <= 0) break;
      const clauses = ["conversation_id = ?"];
      const params: SqlStorageValue[] = [segment.conversationId];
      if (segment.minId !== undefined) {
        clauses.push("id >= ?");
        params.push(segment.minId);
      }
      if (segment.maxId !== undefined) {
        clauses.push("id <= ?");
        params.push(segment.maxId);
      }
      const dir = order === "descending" ? "DESC" : "ASC";
      const rows = this.#read<{ record: ArrayBuffer }>(
        `SELECT record FROM pi_entries WHERE ${clauses.join(" AND ")} ORDER BY id ${dir} LIMIT ?`,
        [...params, remaining],
      );
      for (const row of rows) {
        values.push(decodeBlob<EntryRecord>(row.record));
      }
    }
    return buildPage(values, limit, order);
  }

  async task(
    id: TaskId,
    _context: Context,
  ): Promise<TaskRecord<JsonValue, JsonValue, JsonValue> | undefined> {
    this.#assertOpen();
    const found = this.#findTask(id);
    return found === undefined ? undefined : clone(found);
  }

  async scanTasks(
    query: TaskQuery,
    limit: number,
    cursor: Cursor | undefined,
    _context: Context,
  ): Promise<Page<TaskRecord<JsonValue, JsonValue, JsonValue>, Cursor>> {
    this.#assertOpen();
    const { order, after } = scanStart(query.order, cursor, "ascending");
    const states = this.#statesForTaskQuery(query);
    const matched: TaskRecord<JsonValue, JsonValue, JsonValue>[] = [];
    for (const state of states) {
      for (const task of state.tasks.values()) {
        if (query.conversationId !== undefined && task.conversationId !== query.conversationId) continue;
        if (query.kind !== undefined && task.kind !== query.kind) continue;
        if (query.status !== undefined && task.state.status !== query.status) continue;
        if (query.abortRequested !== undefined && task.abortRequested !== query.abortRequested) continue;
        if (query.background !== undefined && task.background !== query.background) continue;
        if (after !== undefined && (order === "ascending" ? task.id <= after : task.id >= after)) continue;
        matched.push(task);
      }
    }
    matched.sort((left, right) => (order === "ascending" ? left.id - right.id : right.id - left.id));
    return buildPage(matched, limit, order);
  }

  async submission(id: SubmissionId, _context: Context): Promise<SubmissionRecord | undefined> {
    this.#assertOpen();
    const found = this.#findSubmission(id);
    return found === undefined ? undefined : clone(found);
  }

  async scanSubmissions(
    query: SubmissionQuery,
    limit: number,
    cursor: Cursor | undefined,
    _context: Context,
  ): Promise<Page<SubmissionRecord, Cursor>> {
    this.#assertOpen();
    const { order, after } = scanStart(query.order, cursor, "ascending");
    const states = this.#statesForSubmissionQuery(query);
    const matched: SubmissionRecord[] = [];
    for (const state of states) {
      for (const submission of state.submissions.values()) {
        if (query.conversationId !== undefined && submission.conversationId !== query.conversationId) continue;
        if (query.status !== undefined && submission.status !== query.status) continue;
        if (after !== undefined && (order === "ascending" ? submission.id <= after : submission.id >= after)) {
          continue;
        }
        matched.push(submission);
      }
    }
    matched.sort((left, right) => (order === "ascending" ? left.id - right.id : right.id - left.id));
    return buildPage(matched, limit, order);
  }

  async submissionByRequest(
    conversationId: ConversationId,
    requestId: string,
    _context: Context,
  ): Promise<SubmissionRecord | undefined> {
    this.#assertOpen();
    const state = this.#getConvState(conversationId);
    const id = state.submissionsByRequest.get(requestId);
    if (id === undefined) return undefined;
    const submission = state.submissions.get(id);
    return submission === undefined ? undefined : clone(submission);
  }

  async findDocument(
    address: DocumentAddress,
    at: DocumentPoint,
    _context: Context,
  ): Promise<DocumentRecord | undefined> {
    this.#assertOpen();
    const key = addressKey(address);
    if (address.kind === EPHEMERAL_DOC_KIND) {
      return this.#findDocumentInMap(this.#liveDocs, this.#liveAddresses, key, at);
    }
    const state = this.#stateForScope(address.scope);
    if (state === undefined) return undefined;
    return this.#findDocumentInMap(state.documents, state.documentAddresses, key, at);
  }

  async document(
    id: DocumentId,
    at: DocumentPoint,
    _context: Context,
  ): Promise<StoredDocument | undefined> {
    this.#assertOpen();
    const stored = this.#findStoredDocument(id);
    if (stored === undefined) return undefined;
    const materialized = materializeStored(stored, at);
    if (materialized === undefined) return undefined;
    return {
      record: clone(materialized.record),
      version: materialized.version,
      value: clone(materialized.value),
      deltasSinceBase: materialized.deltasSinceBase,
    };
  }

  async scanDocuments(
    query: DocumentQuery,
    limit: number,
    cursor: Cursor | undefined,
    _context: Context,
  ): Promise<Page<DocumentRecord, Cursor>> {
    this.#assertOpen();
    const after = cursorAfter(cursor);
    const targetScopeKey = scopeKey(query.scope);
    const matched: DocumentRecord[] = [];
    const state = this.#stateForScope(query.scope);
    if (state !== undefined) {
      for (const stored of state.documents.values()) {
        const record = stored.record;
        if (scopeKey(record.scope) !== targetScopeKey) continue;
        if (query.kind !== undefined && record.kind !== query.kind) continue;
        if (after !== undefined && record.id <= after) continue;
        if (isAliveAt(record, query.at)) matched.push(record);
      }
    }
    if (query.scope.kind === "conversation") {
      for (const stored of this.#liveDocs.values()) {
        const record = stored.record;
        if (scopeKey(record.scope) !== targetScopeKey) continue;
        if (query.kind !== undefined && record.kind !== query.kind) continue;
        if (after !== undefined && record.id <= after) continue;
        if (isAliveAt(record, query.at)) matched.push(record);
      }
    }
    matched.sort((left, right) => left.id - right.id);
    return buildPage(matched, limit, "ascending");
  }

  searchTranscript(query: string, channelId?: string, limit = 10): TranscriptHit[] {
    this.#assertOpen();
    const fts = sanitizeFtsQuery(query);
    if (!fts) return [];
    const cappedLimit = Math.max(1, Math.min(100, limit));
    let filterConvId: ConversationId | undefined;
    if (channelId !== undefined && channelId.length > 0) {
      if (this.#options.resolveConversationId !== undefined) {
        filterConvId = this.#options.resolveConversationId(channelId);
      } else {
        const parsed = Number(channelId);
        if (Number.isSafeInteger(parsed) && parsed >= 1) filterConvId = toId<ConversationId>(parsed);
      }
      if (filterConvId === undefined) return [];
    }
    const whereClause =
      filterConvId !== undefined
        ? "WHERE tock_transcript_fts MATCH ? AND conversation_id = ?"
        : "WHERE tock_transcript_fts MATCH ?";
    const params: SqlStorageValue[] =
      filterConvId !== undefined ? [fts, filterConvId, cappedLimit] : [fts, cappedLimit];
    const rows = this.#read<{
      conversation_id: number;
      entry_id: number;
      role: string;
      text: string;
      timestamp: number | null;
    }>(
      `SELECT conversation_id, entry_id, role, text, timestamp
       FROM tock_transcript_fts
       ${whereClause}
       ORDER BY bm25(tock_transcript_fts) ASC, CAST(entry_id AS INTEGER) DESC
       LIMIT ?`,
      params,
    );
    return rows.map((row) => {
      if (row.role !== "user" && row.role !== "assistant") {
        throw new Error(`Unexpected transcript role: ${row.role}`);
      }
      const conversationId = toId<ConversationId>(Number(row.conversation_id));
      const resolvedChannelId =
        this.#options.resolveChannelId !== undefined
          ? this.#options.resolveChannelId(conversationId)
          : String(conversationId);
      return {
        conversationId,
        channelId: resolvedChannelId,
        entryId: toId<EntryId>(Number(row.entry_id)),
        role: row.role,
        text: row.text,
        ...(row.timestamp !== null ? { timestamp: Number(row.timestamp) } : {}),
      };
    });
  }

  async close(_context: Context): Promise<void> {
    if (this.#closed) return;
    this.#flushAllDirty();
    this.#closed = true;
  }

  #migrate(): void {
    this.#write(
      `CREATE TABLE IF NOT EXISTS pi_meta (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        next_id   INTEGER NOT NULL,
        next_seq  INTEGER NOT NULL
      ) STRICT`,
      [],
    );
    this.#write(
      `CREATE TABLE IF NOT EXISTS pi_conversations (
        id         INTEGER PRIMARY KEY,
        owner_task INTEGER,
        active     INTEGER NOT NULL DEFAULT 0,
        record     BLOB NOT NULL
      ) STRICT`,
      [],
    );
    this.#write(
      `CREATE INDEX IF NOT EXISTS idx_pi_conversations_active ON pi_conversations(id) WHERE active = 1`,
      [],
    );
    this.#write(
      `CREATE TABLE IF NOT EXISTS pi_entries (
        conversation_id INTEGER NOT NULL,
        id              INTEGER NOT NULL,
        commit_seq      INTEGER NOT NULL,
        head            INTEGER,
        record          BLOB NOT NULL,
        PRIMARY KEY (conversation_id, id)
      ) WITHOUT ROWID, STRICT`,
      [],
    );
    this.#write(
      `CREATE TABLE IF NOT EXISTS pi_conv_state (
        conversation_id INTEGER PRIMARY KEY,
        state           BLOB NOT NULL
      ) WITHOUT ROWID, STRICT`,
      [],
    );
    this.#write(
      `CREATE VIRTUAL TABLE IF NOT EXISTS tock_transcript_fts USING fts5(
        conversation_id UNINDEXED,
        entry_id UNINDEXED,
        role UNINDEXED,
        text,
        timestamp UNINDEXED,
        tokenize='porter unicode61'
      )`,
      [],
    );
  }

  #loadMeta(): void {
    const row = this.#read<{ next_id: number; next_seq: number }>(
      "SELECT next_id, next_seq FROM pi_meta WHERE singleton = 1",
      [],
    )[0];
    if (row !== undefined) {
      this.#nextId = row.next_id;
      this.#nextSeq = row.next_seq;
      this.#reservedId = row.next_id;
      this.#reservedSeq = row.next_seq;
      this.#persistedInitialNextId = row.next_id;
    }
  }

  #prepareBatch(writes: readonly StorageWrite[]): PreparedBatch {
    const cloned = writes.map((write) => clone(write));
    const resolved = freeze(this.#resolveDocumentCopies(cloned));
    this.#checkGlobalIds(resolved);
    const documentActions = this.#prepareDocumentActions(resolved);
    this.#checkDocumentActions(documentActions);
    return { writes: resolved, documentActions };
  }

  #resolveDocumentCopies(writes: StorageWrite[]): StorageWrite[] {
    if (!writes.some((write) => write.type === "document.copy")) return writes;
    const changedDocumentIds = new Set<number>();
    for (const write of writes) {
      if (write.type === "document.create" || write.type === "document.copy") {
        changedDocumentIds.add(write.record.id);
      } else if (write.type === "document.change" || write.type === "document.retire") {
        changedDocumentIds.add(write.id);
      }
    }
    return writes.map((write) => {
      if (write.type !== "document.copy") return write;
      try {
        if (changedDocumentIds.has(write.source.id)) {
          throw new Error(`Fork source document ${write.source.id} is changed in the copy batch`);
        }
        const storedState = this.#findStoredDocument(write.source.id);
        const stored =
          storedState === undefined ? undefined : materializeStored(storedState, write.source.at);
        if (stored === undefined) {
          throw new Error(`Fork source document ${write.source.id} cannot be read`);
        }
        if (
          stored.record.scope.kind !== "conversation" ||
          write.record.scope.kind !== "conversation" ||
          stored.record.kind !== write.record.kind ||
          stored.record.key !== write.record.key ||
          stored.record.history !== write.record.history ||
          stored.record.fork !== write.record.fork
        ) {
          throw new Error(`Fork source document ${write.source.id} does not match the copied record`);
        }
        return {
          type: "document.create",
          record: write.record,
          content: { kind: "base", version: stored.version, value: stored.value },
        };
      } catch (error) {
        throw new Error(`Document copy ${write.record.id} was rejected`, { cause: error });
      }
    });
  }

  #checkGlobalIds(writes: readonly StorageWrite[]): void {
    const claimed = new Map<number, RecordTable>();
    for (const write of writes) {
      if (write.type === "document.change" || write.type === "document.retire") continue;
      const isDoc = write.type === "document.create" || write.type === "document.copy";
      const table: RecordTable = isDoc ? "document" : write.type;
      const id = isDoc ? write.record.id : write.value.id;
      const hintConvId =
        write.type === "entry" || write.type === "task" || write.type === "submission"
          ? write.value.conversationId
          : write.type === "document.create" && write.record.scope.kind === "conversation"
            ? write.record.scope.conversationId
            : undefined;
      const existing = this.#existingTableForId(id, hintConvId);
      const earlier = claimed.get(id);
      if (table === "conversation" || table === "entry" || table === "document") {
        if (existing !== undefined) throw new Error(`ID ${id} already belongs to ${existing}`);
        if (earlier !== undefined) throw new Error(`ID ${id} is written more than once`);
      } else {
        if (existing !== undefined && existing !== table) {
          throw new Error(`ID ${id} already belongs to ${existing}`);
        }
        if (earlier !== undefined && earlier !== table) {
          throw new Error(`ID ${id} is written as two record types`);
        }
      }
      claimed.set(id, table);
    }
  }

  #existingTableForId(id: number, hintConvId?: number): RecordTable | undefined {
    if (this.#mintedUnused.has(id)) return undefined;
    if (this.#liveDocs.has(id)) return "document";
    if (this.#convRecords.has(id)) return "conversation";
    if (this.#sessionState.documents.has(id)) return "document";
    if (hintConvId !== undefined) {
      const state = this.#getConvState(hintConvId);
      if (state.tasks.has(id)) return "task";
      if (state.submissions.has(id)) return "submission";
      if (state.documents.has(id)) return "document";
    }
    for (const cached of this.#convCache.values()) {
      if (cached.tasks.has(id)) return "task";
      if (cached.submissions.has(id)) return "submission";
      if (cached.documents.has(id)) return "document";
    }
    if (id >= this.#persistedInitialNextId) {
      const entryRow = this.#read<{ id: number }>("SELECT id FROM pi_entries WHERE id = ? LIMIT 1", [id])[0];
      if (entryRow !== undefined) return "entry";
      const convRow = this.#read<{ id: number }>("SELECT id FROM pi_conversations WHERE id = ?", [id])[0];
      if (convRow !== undefined) return "conversation";
      const stateHit = this.#scanUnloadedConvStatesForId(id);
      if (stateHit !== undefined) return stateHit;
      return undefined;
    }
    const convRow = this.#read<{ id: number }>("SELECT id FROM pi_conversations WHERE id = ?", [id])[0];
    if (convRow !== undefined) return "conversation";
    const entryRow = this.#read<{ id: number }>("SELECT id FROM pi_entries WHERE id = ? LIMIT 1", [id])[0];
    if (entryRow !== undefined) return "entry";
    return this.#scanUnloadedConvStatesForId(id);
  }

  #scanUnloadedConvStates<T>(
    match: (conversationId: number, state: SerializedConvState) => T | undefined,
  ): T | undefined {
    const rows = this.#read<{ conversation_id: number; state: ArrayBuffer }>(
      "SELECT conversation_id, state FROM pi_conv_state WHERE conversation_id != 0",
      [],
    );
    for (const row of rows) {
      if (this.#convCache.has(row.conversation_id)) continue;
      const found = match(row.conversation_id, decodeBlob<SerializedConvState>(row.state));
      if (found !== undefined) return found;
    }
    return undefined;
  }

  #scanUnloadedConvStatesForId(id: number): RecordTable | undefined {
    return this.#scanUnloadedConvStates((_convId, parsed) => {
      if (parsed.tasks.some((task) => task.id === id)) return "task";
      if (parsed.submissions.some((sub) => sub.id === id)) return "submission";
      if (parsed.documents.some((doc) => doc.record.id === id)) return "document";
      return undefined;
    });
  }

  #prepareDocumentActions(writes: readonly StorageWrite[]): Map<number, DocumentAction> {
    const actions = new Map<number, DocumentAction>();
    for (const write of writes) {
      if (
        write.type !== "document.create" &&
        write.type !== "document.change" &&
        write.type !== "document.retire"
      ) {
        continue;
      }
      const id = write.type === "document.create" ? write.record.id : write.id;
      let action = actions.get(id);
      if (action === undefined) {
        action = { retire: false };
        actions.set(id, action);
      }
      switch (write.type) {
        case "document.create":
          if (action.create !== undefined || action.content !== undefined) {
            throw new Error(`Document ${id} has more than one content command`);
          }
          action.create = write.record;
          action.content = write.content;
          break;
        case "document.change":
          if (action.content !== undefined) {
            throw new Error(`Document ${id} has more than one content command`);
          }
          action.content = write.content;
          break;
        case "document.retire":
          if (action.retire) {
            throw new Error(`Document ${id} is retired more than once`);
          }
          action.retire = true;
          break;
      }
    }
    return actions;
  }

  #checkDocumentActions(actions: Map<number, DocumentAction>): void {
    const liveCounts = new Map<string, number>();
    for (const [id, action] of actions) {
      const existing = this.#findStoredDocument(id);
      if (action.create === undefined && existing === undefined) {
        throw new Error(`Unknown document: ${id}`);
      }
      if (action.create !== undefined && existing !== undefined) {
        throw new Error(`Document ${id} already exists`);
      }
      if (existing?.record.retiredAt !== undefined) {
        throw new Error(`Document ${id} is retired`);
      }
      const previous = existing?.revisions[existing.revisions.length - 1];
      if (action.content?.kind === "delta") {
        if (previous === undefined) throw new Error(`Document ${id} delta has no base`);
        if (previous.version !== action.content.version) {
          throw new Error(`Document ${id} version transition requires a base`);
        }
      }
      const targetRecord = action.create ?? existing!.record;
      const key = recordAddressKey(targetRecord);
      let currentId: number | undefined;
      if (targetRecord.kind === EPHEMERAL_DOC_KIND) {
        currentId = this.#liveAddresses.get(key)?.currentId;
      } else {
        const state = this.#stateForScope(targetRecord.scope);
        currentId = state?.documentAddresses.get(key)?.currentId;
      }
      let live = liveCounts.get(key);
      if (live === undefined) live = currentId === undefined ? 0 : 1;
      if (action.retire && currentId === id) live--;
      if (action.create !== undefined && !action.retire) live++;
      liveCounts.set(key, live);
    }
    for (const live of liveCounts.values()) {
      if (live > 1) throw new Error("Document address already has a current incarnation");
    }
  }

  #applyBatch(prepared: PreparedBatch, seq: Seq): void {
    const conversationsToWrite: ConversationRecord[] = [];
    const entriesToWrite: EntryRecord[] = [];
    const dirtyStates = new Set<CachedConvState>();
    let flushBoundary = false;

    for (const write of prepared.writes) {
      switch (write.type) {
        case "conversation": {
          this.#mintedUnused.delete(write.value.id);
          this.#convRecords.set(write.value.id, write.value);
          conversationsToWrite.push(write.value);
          this.#advanceNextId(write.value.id);
          break;
        }
        case "entry": {
          this.#mintedUnused.delete(write.value.id);
          entriesToWrite.push(write.value);
          this.#advanceNextId(write.value.id);
          break;
        }
        case "task": {
          this.#mintedUnused.delete(write.value.id);
          const state = this.#getConvState(write.value.conversationId);
          state.tasks.set(write.value.id, write.value);
          state.dirty = true;
          dirtyStates.add(state);
          this.#taskConvIndex.set(write.value.id, write.value.conversationId);
          this.#advanceNextId(write.value.id);
          if (write.value.state.status === "waiting" || write.value.state.status === "sleeping") {
            flushBoundary = true;
          }
          break;
        }
        case "submission": {
          this.#mintedUnused.delete(write.value.id);
          const state = this.#getConvState(write.value.conversationId);
          const previous = state.submissions.get(write.value.id);
          if (previous?.requestId !== undefined) {
            if (state.submissionsByRequest.get(previous.requestId) === write.value.id) {
              state.submissionsByRequest.delete(previous.requestId);
            }
          }
          state.submissions.set(write.value.id, write.value);
          if (write.value.requestId !== undefined) {
            state.submissionsByRequest.set(write.value.requestId, write.value.id);
          }
          state.dirty = true;
          dirtyStates.add(state);
          flushBoundary = true;
          this.#advanceNextId(write.value.id);
          break;
        }
        case "document.copy":
          throw new Error("Prepared document copy was not resolved");
        case "document.create":
        case "document.change":
        case "document.retire":
          break;
      }
    }

    for (const [id, action] of prepared.documentActions) {
      const isLive =
        action.create !== undefined
          ? action.create.kind === EPHEMERAL_DOC_KIND
          : this.#liveDocs.has(id);
      if (isLive) {
        this.#applyDocumentActionToStore(id, action, seq, this.#liveDocs, this.#liveAddresses);
        if (action.create !== undefined) {
          this.#mintedUnused.delete(id);
          this.#advanceNextId(id);
        }
      } else {
        const state = this.#resolveWritableStateForDocument(id, action);
        this.#applyDocumentActionToStore(id, action, seq, state.documents, state.documentAddresses);
        state.dirty = true;
        dirtyStates.add(state);
        flushBoundary = true;
        if (action.create !== undefined) {
          this.#mintedUnused.delete(id);
          this.#docConvIndex.set(id, state.conversationId);
          this.#advanceNextId(id);
        }
      }
    }

    this.#nextSeq = seq + 1;

    const statesToFlush = flushBoundary
      ? Array.from(dirtyStates)
      : [];
    const needsSqlite =
      conversationsToWrite.length > 0 ||
      entriesToWrite.length > 0 ||
      statesToFlush.length > 0;

    if (!needsSqlite) return;

    const needsMeta = this.#nextId > this.#reservedId || this.#nextSeq > this.#reservedSeq;
    this.#store.transactionSync(() => {
      if (needsMeta) this.#persistMetaReservation();
      for (const conv of conversationsToWrite) {
        const cached = this.#convCache.get(conv.id);
        const active = cached !== undefined && hasActiveWork(cached, "parked") ? 1 : 0;
        if (cached !== undefined) cached.persistedActive = active === 1;
        this.#write(
          "INSERT INTO pi_conversations (id, owner_task, active, record) VALUES (?, ?, ?, ?)",
          [conv.id, conv.owner?.taskId ?? null, active, encodeBlob(conv)],
        );
      }
      for (const entry of entriesToWrite) {
        this.#write(
          "INSERT INTO pi_entries (conversation_id, id, commit_seq, head, record) VALUES (?, ?, ?, ?, ?)",
          [entry.conversationId, entry.id, seq, entry.head ?? null, encodeBlob(entry)],
        );
        for (const row of extractTranscriptRows(entry)) {
          this.#write(
            "INSERT INTO tock_transcript_fts (conversation_id, entry_id, role, text, timestamp) VALUES (?, ?, ?, ?, ?)",
            [entry.conversationId, entry.id, row.role, row.text, row.timestamp],
          );
        }
      }
      for (const state of statesToFlush) {
        this.#persistConvState(state);
      }
    });
  }

  #applyDocumentActionToStore(
    id: number,
    action: DocumentAction,
    seq: Seq,
    docs: Map<number, StoredDocumentState>,
    addresses: Map<string, AddressIndexEntry>,
  ): void {
    let stored = docs.get(id);
    if (action.create !== undefined) {
      const record: DocumentRecord = {
        ...action.create,
        createdAt: seq,
        ...(action.retire ? { retiredAt: seq } : {}),
      };
      stored = { record, revisions: [{ ...action.content!, seq }] };
      docs.set(id, stored);
      const key = recordAddressKey(record);
      let entry = addresses.get(key);
      if (entry === undefined) {
        entry = { ids: [] };
        addresses.set(key, entry);
      }
      insertSorted(entry.ids, id);
      if (!action.retire) entry.currentId = id;
      return;
    }
    if (stored === undefined) throw new Error(`Unknown document: ${id}`);
    if (action.content !== undefined) {
      const revision: StoredRevision = { ...action.content, seq };
      if (revision.kind === "base" && isCurrentOnly(stored.record)) {
        stored.revisions = [revision];
      } else {
        stored.revisions.push(revision);
      }
    }
    if (action.retire) {
      stored.record = { ...stored.record, retiredAt: seq };
      if (isCurrentOnly(stored.record)) stored.revisions = [];
      const entry = addresses.get(recordAddressKey(stored.record));
      if (entry !== undefined && entry.currentId === id) {
        delete entry.currentId;
      }
    }
  }

  #resolveWritableStateForDocument(id: number, action: DocumentAction): CachedConvState {
    if (action.create !== undefined) {
      const scope = action.create.scope;
      if (scope.kind === "session") return this.#sessionState;
      if (scope.kind === "conversation") return this.#getConvState(scope.conversationId);
      const convId = this.#conversationIdForTask(scope.taskId);
      return convId !== undefined ? this.#getConvState(convId) : this.#sessionState;
    }
    if (this.#sessionState.documents.has(id)) return this.#sessionState;
    const hinted = this.#docConvIndex.get(id);
    if (hinted !== undefined) {
      return hinted === SESSION_STATE_ID ? this.#sessionState : this.#getConvState(hinted);
    }
    for (const state of this.#convCache.values()) {
      if (state.documents.has(id)) return state;
    }
    const foundConvId = this.#scanUnloadedConvStates((convId, parsed) =>
      parsed.documents.some((doc) => doc.record.id === id) ? convId : undefined,
    );
    if (foundConvId !== undefined) return this.#getConvState(foundConvId);
    throw new Error(`Unknown document: ${id}`);
  }

  #advanceNextId(id: number): void {
    const candidate = id + 1;
    if (candidate > this.#nextId) this.#nextId = candidate;
  }

  #persistMetaReservation(): void {
    const nextReservedId = Number.isSafeInteger(this.#nextId)
      ? Math.max(this.#reservedId, this.#nextId + META_BLOCK)
      : this.#nextId;
    const nextReservedSeq = Math.max(this.#reservedSeq, this.#nextSeq + META_BLOCK);
    this.#reservedId = nextReservedId;
    this.#reservedSeq = nextReservedSeq;
    this.#write(
      `INSERT INTO pi_meta (singleton, next_id, next_seq) VALUES (1, ?, ?)
       ON CONFLICT (singleton) DO UPDATE SET next_id = excluded.next_id, next_seq = excluded.next_seq`,
      [this.#reservedId, this.#reservedSeq],
    );
  }

  #persistConvState(state: CachedConvState, forceActive = false): void {
    this.#write(
      `INSERT INTO pi_conv_state (conversation_id, state) VALUES (?, ?)
       ON CONFLICT (conversation_id) DO UPDATE SET state = excluded.state`,
      [state.conversationId, serializeConvState(state)],
    );
    state.dirty = false;
    if (state.conversationId !== SESSION_STATE_ID) {
      const wantActive = hasActiveWork(state, forceActive ? "all" : "parked");
      if (wantActive !== state.persistedActive) {
        this.#write("UPDATE pi_conversations SET active = ? WHERE id = ?", [
          wantActive ? 1 : 0,
          state.conversationId,
        ]);
        state.persistedActive = wantActive;
      }
    }
  }

  #flushAllDirty(): void {
    const dirty: CachedConvState[] = [];
    if (this.#sessionState.dirty) dirty.push(this.#sessionState);
    for (const state of this.#convCache.values()) {
      if (state.dirty || hasActiveWork(state, "all") !== state.persistedActive) dirty.push(state);
    }
    const needsMeta = this.#nextId > this.#reservedId || this.#nextSeq > this.#reservedSeq;
    if (dirty.length === 0 && !needsMeta) return;
    this.#store.transactionSync(() => {
      if (needsMeta) this.#persistMetaReservation();
      for (const state of dirty) this.#persistConvState(state, true);
    });
  }

  #getConvState(conversationId: number): CachedConvState {
    if (conversationId === SESSION_STATE_ID) return this.#sessionState;
    const existing = this.#convCache.get(conversationId);
    if (existing !== undefined) {
      this.#convCache.delete(conversationId);
      this.#convCache.set(conversationId, existing);
      return existing;
    }
    const activeRow = this.#read<{ active: number }>(
      "SELECT active FROM pi_conversations WHERE id = ?",
      [conversationId],
    )[0];
    const state = this.#readConvStateRow(conversationId, activeRow?.active === 1);
    this.#insertConvCache(conversationId, state);
    return state;
  }

  #insertConvCache(conversationId: number, state: CachedConvState): void {
    if (this.#convCache.size >= this.#maxCachedConversations) {
      this.#evictOneConversation();
    }
    this.#convCache.set(conversationId, state);
    for (const taskId of state.tasks.keys()) this.#taskConvIndex.set(taskId, conversationId);
    for (const docId of state.documents.keys()) this.#docConvIndex.set(docId, conversationId);
  }

  #evictOneConversation(): void {
    let victimKey: number | undefined;
    for (const [key, state] of this.#convCache) {
      if (!hasActiveWork(state, "all")) {
        victimKey = key;
        break;
      }
    }
    if (victimKey === undefined) {
      victimKey = this.#convCache.keys().next().value;
    }
    if (victimKey === undefined) return;
    const victim = this.#convCache.get(victimKey)!;
    if (victim.dirty || hasActiveWork(victim, "all") !== victim.persistedActive) {
      const needsMeta = this.#nextId > this.#reservedId || this.#nextSeq > this.#reservedSeq;
      this.#store.transactionSync(() => {
        if (needsMeta) this.#persistMetaReservation();
        this.#persistConvState(victim, true);
      });
    }
    this.#convCache.delete(victimKey);
  }

  #readConvStateRow(conversationId: number, persistedActive: boolean): CachedConvState {
    const row = this.#read<{ state: ArrayBuffer }>(
      "SELECT state FROM pi_conv_state WHERE conversation_id = ?",
      [conversationId],
    )[0];
    if (row === undefined) return createEmptyConvState(conversationId, persistedActive);
    return hydrateConvState(conversationId, row.state, persistedActive);
  }

  #loadConversationRecord(id: number): ConversationRecord | undefined {
    const cached = this.#convRecords.get(id);
    if (cached !== undefined) return cached;
    const row = this.#read<{ record: ArrayBuffer }>(
      "SELECT record FROM pi_conversations WHERE id = ?",
      [id],
    )[0];
    if (row === undefined) return undefined;
    const record = decodeBlob<ConversationRecord>(row.record);
    if (this.#convRecords.size >= MAX_CACHED_CONV_RECORDS) {
      const oldest = this.#convRecords.keys().next().value;
      if (oldest !== undefined) this.#convRecords.delete(oldest);
    }
    this.#convRecords.set(id, record);
    return record;
  }

  #ancestrySegments(
    conversationId: ConversationId,
    minEntryId: number | undefined,
    maxEntryId: number | undefined,
  ): Array<{ readonly conversationId: number; readonly minId?: number; readonly maxId?: number }> {
    const root = this.#loadConversationRecord(conversationId);
    if (root === undefined) {
      throw new StorageRequestError(`Unknown conversation: ${conversationId}`);
    }
    const segments: Array<{
      readonly conversationId: number;
      readonly minId?: number;
      readonly maxId?: number;
    }> = [];
    let current: ConversationRecord | undefined = root;
    let upper = maxEntryId;
    while (current !== undefined) {
      if (minEntryId !== undefined && upper !== undefined && upper < minEntryId) break;
      segments.push({
        conversationId: current.id,
        ...(minEntryId !== undefined ? { minId: minEntryId } : {}),
        ...(upper !== undefined ? { maxId: upper } : {}),
      });
      if (current.parent === undefined) break;
      upper = upper === undefined ? current.parent.at : Math.min(upper, current.parent.at);
      current = this.#loadConversationRecord(current.parent.conversationId);
    }
    return segments;
  }

  #activeStatesForScan(): CachedConvState[] {
    const states = new Map<number, CachedConvState>();
    for (const [id, cached] of this.#convCache) {
      if (hasActiveWork(cached, "all")) states.set(id, cached);
    }
    const activeRows = this.#read<{ id: number }>(
      "SELECT id FROM pi_conversations WHERE active = 1",
      [],
    );
    for (const row of activeRows) {
      if (states.has(row.id) || this.#convCache.has(row.id)) continue;
      states.set(row.id, this.#readConvStateRow(row.id, true));
    }
    return Array.from(states.values());
  }

  #allConvStatesForScan(): CachedConvState[] {
    const states = new Map<number, CachedConvState>();
    for (const [id, cached] of this.#convCache) {
      states.set(id, cached);
    }
    const rows = this.#read<{ conversation_id: number; state: ArrayBuffer }>(
      "SELECT conversation_id, state FROM pi_conv_state WHERE conversation_id != 0",
      [],
    );
    for (const row of rows) {
      if (states.has(row.conversation_id)) continue;
      states.set(row.conversation_id, hydrateConvState(row.conversation_id, row.state, false));
    }
    return Array.from(states.values());
  }

  #statesForTaskQuery(query: TaskQuery): CachedConvState[] {
    if (query.conversationId !== undefined) {
      return [this.#getConvState(query.conversationId)];
    }
    if (query.status !== undefined && query.status !== "terminal") {
      return this.#activeStatesForScan();
    }
    return this.#allConvStatesForScan();
  }

  #statesForSubmissionQuery(query: SubmissionQuery): CachedConvState[] {
    if (query.conversationId !== undefined) {
      return [this.#getConvState(query.conversationId)];
    }
    if (query.status === "queued" || query.status === "placed") {
      return this.#activeStatesForScan();
    }
    return this.#allConvStatesForScan();
  }

  #conversationIdForTask(taskId: number): number | undefined {
    const indexed = this.#taskConvIndex.get(taskId);
    if (indexed !== undefined) return indexed;
    for (const state of this.#convCache.values()) {
      if (state.tasks.has(taskId)) {
        this.#taskConvIndex.set(taskId, state.conversationId);
        return state.conversationId;
      }
    }
    for (const state of this.#activeStatesForScan()) {
      if (state.tasks.has(taskId)) {
        this.#taskConvIndex.set(taskId, state.conversationId);
        return state.conversationId;
      }
    }
    return this.#scanUnloadedConvStates((convId, parsed) => {
      if (!parsed.tasks.some((task) => task.id === taskId)) return undefined;
      this.#taskConvIndex.set(taskId, convId);
      return convId;
    });
  }

  #findTask(id: number): TaskRecord<JsonValue, JsonValue, JsonValue> | undefined {
    const indexed = this.#taskConvIndex.get(id);
    if (indexed !== undefined) {
      const hit = this.#getConvState(indexed).tasks.get(id);
      if (hit !== undefined) return hit;
    }
    for (const state of this.#convCache.values()) {
      const hit = state.tasks.get(id);
      if (hit !== undefined) return hit;
    }
    for (const state of this.#activeStatesForScan()) {
      const hit = state.tasks.get(id);
      if (hit !== undefined) {
        this.#taskConvIndex.set(id, state.conversationId);
        return hit;
      }
    }
    return this.#scanUnloadedConvStates((convId, parsed) => {
      const hit = parsed.tasks.find((task) => task.id === id);
      if (hit === undefined) return undefined;
      this.#taskConvIndex.set(id, convId);
      return hit;
    });
  }

  #findSubmission(id: number): SubmissionRecord | undefined {
    for (const state of this.#convCache.values()) {
      const hit = state.submissions.get(id);
      if (hit !== undefined) return hit;
    }
    for (const state of this.#activeStatesForScan()) {
      const hit = state.submissions.get(id);
      if (hit !== undefined) return hit;
    }
    return this.#scanUnloadedConvStates((_convId, parsed) =>
      parsed.submissions.find((sub) => sub.id === id),
    );
  }

  #findStoredDocument(id: number): StoredDocumentState | undefined {
    const live = this.#liveDocs.get(id);
    if (live !== undefined) return live;
    const sessionDoc = this.#sessionState.documents.get(id);
    if (sessionDoc !== undefined) return sessionDoc;
    const indexed = this.#docConvIndex.get(id);
    if (indexed !== undefined && indexed !== SESSION_STATE_ID) {
      const hit = this.#getConvState(indexed).documents.get(id);
      if (hit !== undefined) return hit;
    }
    for (const state of this.#convCache.values()) {
      const hit = state.documents.get(id);
      if (hit !== undefined) return hit;
    }
    return this.#scanUnloadedConvStates((convId, parsed) => {
      const hit = parsed.documents.find((doc) => doc.record.id === id);
      if (hit === undefined) return undefined;
      this.#docConvIndex.set(id, convId);
      return hit;
    });
  }

  #stateForScope(scope: DocumentRecord["scope"]): CachedConvState | undefined {
    if (scope.kind === "session") return this.#sessionState;
    if (scope.kind === "conversation") return this.#getConvState(scope.conversationId);
    const convId = this.#conversationIdForTask(scope.taskId);
    return convId !== undefined ? this.#getConvState(convId) : this.#sessionState;
  }

  #findDocumentInMap(
    docs: Map<number, StoredDocumentState>,
    addresses: Map<string, AddressIndexEntry>,
    key: string,
    at: DocumentPoint,
  ): DocumentRecord | undefined {
    const entry = addresses.get(key);
    if (entry === undefined) return undefined;
    if (at === "current") {
      if (entry.currentId === undefined) return undefined;
      const doc = docs.get(entry.currentId);
      return doc === undefined ? undefined : clone(doc.record);
    }
    for (const id of entry.ids) {
      const doc = docs.get(id);
      if (doc !== undefined && isAliveAt(doc.record, at)) {
        return clone(doc.record);
      }
    }
    return undefined;
  }

  #assertOpen(): void {
    if (this.#closed) throw new Error("ConversationSqliteStorage is closed");
  }

  #read<T extends Record<string, SqlStorageValue>>(sql: string, params: SqlStorageValue[]): T[] {
    return this.#store.sql.exec<T>(sql, ...params).toArray();
  }

  #write(sql: string, params: SqlStorageValue[]): void {
    this.#store.sql.exec(sql, ...params);
  }
}
