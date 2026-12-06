import {
  CACHE_SCHEMA_VERSION,
  DB_NAME,
  DB_VERSION,
  executeStorageOp,
  type AppendEntriesOptions,
  type BootSnapshotResult,
  type StorageOp,
  type StorageWorkerMessage,
  type StorageWorkerResponse,
  type StoreName,
  type ThreadMetaRecord,
  type ThreadStreamCursor,
} from "./storage-worker"

export { CACHE_SCHEMA_VERSION, DB_NAME, DB_VERSION }
export type { AppendEntriesOptions, BootSnapshotResult, StoreName, ThreadMetaRecord, ThreadStreamCursor }

interface PendingRequest {
  readonly op: StorageOp
  readonly resolve: (value: unknown) => void
}

let worker: Worker | null = null
let workerUnavailable = false
let nextRequestId = 1
const pending = new Map<number, PendingRequest>()

function fallbackAllPending(): void {
  const inflight = [...pending.values()]
  pending.clear()
  for (const item of inflight) {
    void executeStorageOp(item.op)
      .then(item.resolve)
      .catch(() => item.resolve(undefined))
  }
}

function getWorker(): Worker | null {
  if (worker || workerUnavailable) return worker
  // Keep main-thread fallback in environments without Worker or IndexedDB (e.g., Bun/Vitest, SSR).
  if (typeof Worker !== "function" || typeof indexedDB === "undefined" || typeof window === "undefined") {
    workerUnavailable = true
    return null
  }
  try {
    worker = new Worker(new URL("./storage-worker.ts", import.meta.url), { type: "module" })
  } catch {
    workerUnavailable = true
    return null
  }
  worker.addEventListener("message", (event: MessageEvent<StorageWorkerResponse>) => {
    const response = event.data
    const entry = pending.get(response.id)
    if (!entry) return
    pending.delete(response.id)
    if (response.ok) entry.resolve(response.value)
    else entry.resolve(undefined)
  })
  worker.addEventListener("error", () => {
    workerUnavailable = true
    worker?.terminate()
    worker = null
    fallbackAllPending()
  })
  return worker
}

function dispatch<T>(op: StorageOp, fallbackValue: T): Promise<T> {
  const activeWorker = getWorker()
  if (!activeWorker) {
    return executeStorageOp(op)
      .then((value) => (value === undefined ? fallbackValue : (value as T)))
      .catch(() => fallbackValue)
  }
  const id = nextRequestId++
  return new Promise<T>((resolve) => {
    pending.set(id, {
      op,
      resolve: (value) => resolve(value === undefined ? fallbackValue : (value as T)),
    })
    try {
      activeWorker.postMessage({ id, op } satisfies StorageWorkerMessage)
    } catch {
      pending.delete(id)
      workerUnavailable = true
      worker?.terminate()
      worker = null
      void executeStorageOp(op)
        .then((value) => resolve(value === undefined ? fallbackValue : (value as T)))
        .catch(() => resolve(fallbackValue))
    }
  })
}

export const idb = {
  // Backwards-compatible API (transparently backed by IDB v3 split stores + worker offload)
  get: <T>(store: StoreName, key: string) => dispatch<T | undefined>({ kind: "get", store, key }, undefined),
  put: (store: StoreName, key: string, value: unknown) => dispatch<unknown>({ kind: "put", store, key, value }, undefined),
  del: (store: StoreName, key: string) => dispatch<unknown>({ kind: "del", store, key }, undefined),
  all: <T>(store: StoreName) => dispatch<T[]>({ kind: "all", store }, []),
  entries: <T>(store: StoreName, limit = 64) => dispatch<Array<readonly [string, T]>>({ kind: "entries", store, limit }, []),

  // IDB v3 fast-path APIs
  bootSnapshot: <TSession = unknown, TOutbox = unknown, TEntry = unknown>(activeThreadId?: string, tailLimit?: number) =>
    dispatch<BootSnapshotResult<TSession, TOutbox, TEntry>>(
      {
        kind: "bootSnapshot",
        ...(activeThreadId !== undefined ? { activeThreadId } : {}),
        ...(tailLimit !== undefined ? { tailLimit } : {}),
      },
      {
        schemaVersion: null,
        cacheTrusted: false,
        sessions: [],
        olderSettled: null,
        outbox: [],
        activeThread: activeThreadId ? { sessionId: activeThreadId, meta: null, entries: [] } : null,
      },
    ),

  appendEntries: (sessionId: string, entries: readonly unknown[], options?: AppendEntriesOptions) =>
    dispatch<ThreadMetaRecord | undefined>(
      { kind: "appendEntries", sessionId, entries, ...(options ? { options } : {}) },
      undefined,
    ),

  getThreadTail: <TEntry = unknown>(sessionId: string, limit?: number) =>
    dispatch<{ readonly meta: ThreadMetaRecord | null; readonly entries: readonly TEntry[] }>(
      { kind: "getThreadTail", sessionId, ...(limit !== undefined ? { limit } : {}) },
      { meta: null, entries: [] },
    ),

  putThreadHeights: (sessionId: string, heights: Readonly<Record<string, number>>) =>
    dispatch<void>({ kind: "putThreadHeights", sessionId, heights }, undefined),

  putSessions: (sessions: readonly unknown[], olderSettled?: unknown) =>
    dispatch<void>({ kind: "putSessions", sessions, ...(olderSettled !== undefined ? { olderSettled } : {}) }, undefined),

  putOutbox: (key: string, value: unknown) => dispatch<void>({ kind: "putOutbox", key, value }, undefined),

  getSchemaVersion: () => dispatch<number | null>({ kind: "getSchemaVersion" }, null),

  clearThread: (sessionId: string) => dispatch<void>({ kind: "clearThread", sessionId }, undefined),
}
