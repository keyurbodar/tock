/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import { CACHE_SCHEMA_VERSION, idb, resetIdbWorkerForTests } from "./idb"
import { resetIdbConnectionForTests, type StorageWorkerMessage } from "./storage-worker"

interface FakeKeyRange {
  readonly lower: unknown
  readonly upper: unknown
}

function compareKeys(a: unknown, b: unknown): number {
  if (Array.isArray(a) && Array.isArray(b)) {
    const len = Math.min(a.length, b.length)
    for (let i = 0; i < len; i++) {
      const cmp = compareKeys(a[i], b[i])
      if (cmp !== 0) return cmp
    }
    return a.length - b.length
  }
  if (typeof a === "number" && typeof b === "number") return a - b
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0
}

function keyInRange(key: unknown, range?: FakeKeyRange): boolean {
  if (!range) return true
  return compareKeys(key, range.lower) >= 0 && compareKeys(key, range.upper) <= 0
}

interface FakeStoreData {
  keyPath?: string
  rows: Array<{ key: unknown; value: unknown }>
}

interface FakeIdbBehavior {
  readonly onOpen?: (attempt: number, req: Record<string, unknown>, finishSuccess: () => void) => void
  readonly validateStructuredClone?: boolean
}

function installFakeIndexedDb(behavior: FakeIdbBehavior = {}) {
  const stores = new Map<string, FakeStoreData>()
  let version = 0
  let openAttempts = 0
  let closeCount = 0
  let closed = false

  const makeRequest = <T,>(run: () => T): IDBRequest<T> => {
    const req: Record<string, unknown> = { result: undefined, error: null, onsuccess: null, onerror: null }
    queueMicrotask(() => {
      try {
        req.result = run()
        if (typeof req.onsuccess === "function") (req.onsuccess as () => void)()
      } catch (err) {
        req.error = err
        if (typeof req.onerror === "function") (req.onerror as () => void)()
      }
    })
    return req as unknown as IDBRequest<T>
  }

  const wrapStore = (name: string): IDBObjectStore => {
    const data = stores.get(name)!
    const findIndex = (key: unknown) => data.rows.findIndex((row) => compareKeys(row.key, key) === 0)
    const sortRows = () => data.rows.sort((a, b) => compareKeys(a.key, b.key))
    return {
      put(value: unknown, explicitKey?: unknown) {
        const cloned = behavior.validateStructuredClone ? structuredClone(value) : value
        return makeRequest(() => {
          const key = data.keyPath ? (cloned as Record<string, unknown>)[data.keyPath] : explicitKey
          const idx = findIndex(key)
          if (idx >= 0) data.rows[idx] = { key, value: cloned }
          else data.rows.push({ key, value: cloned })
          sortRows()
          return key
        })
      },
      get(key: unknown) {
        return makeRequest(() => {
          const idx = findIndex(key)
          return idx >= 0 ? data.rows[idx]!.value : undefined
        })
      },
      getAll(range?: FakeKeyRange) {
        return makeRequest(() => data.rows.filter((row) => keyInRange(row.key, range)).map((row) => row.value))
      },
      delete(keyOrRange: unknown) {
        return makeRequest(() => {
          if (keyOrRange && typeof keyOrRange === "object" && "lower" in keyOrRange && "upper" in keyOrRange) {
            data.rows = data.rows.filter((row) => !keyInRange(row.key, keyOrRange as FakeKeyRange))
          } else {
            data.rows = data.rows.filter((row) => compareKeys(row.key, keyOrRange) !== 0)
          }
          return undefined
        })
      },
      clear() {
        return makeRequest(() => {
          data.rows = []
          return undefined
        })
      },
      openCursor(range?: FakeKeyRange, direction: IDBCursorDirection = "next") {
        const req: Record<string, unknown> = { result: null, error: null, onsuccess: null, onerror: null }
        const matched = data.rows.filter((row) => keyInRange(row.key, range))
        if (direction === "prev") matched.reverse()
        let index = 0
        const emit = () => {
          queueMicrotask(() => {
            if (index >= matched.length) {
              req.result = null
            } else {
              const row = matched[index++]!
              req.result = {
                key: row.key,
                value: row.value,
                continue: () => emit(),
              }
            }
            if (typeof req.onsuccess === "function") (req.onsuccess as () => void)()
          })
        }
        emit()
        return req as unknown as IDBRequest<IDBCursorWithValue | null>
      },
    } as unknown as IDBObjectStore
  }

  const createDbHandle = () => {
    let handleClosed = false
    const handle = {
      onversionchange: null as (() => void) | null,
      onclose: null as (() => void) | null,
      objectStoreNames: {
        contains: (name: string) => stores.has(name),
      },
      createObjectStore(name: string, options?: IDBObjectStoreParameters) {
        stores.set(name, { keyPath: typeof options?.keyPath === "string" ? options.keyPath : undefined, rows: [] })
        return wrapStore(name)
      },
      deleteObjectStore(name: string) {
        stores.delete(name)
      },
      transaction(_storeNames: string | string[], _mode: IDBTransactionMode) {
        if (handleClosed || closed) {
          const err = new Error("Database connection is closing")
          err.name = "InvalidStateError"
          throw err
        }
        const tx: Record<string, unknown> = {
          oncomplete: null,
          onerror: null,
          onabort: null,
          objectStore: (name: string) => wrapStore(name),
        }
        setTimeout(() => {
          if (typeof tx.oncomplete === "function") (tx.oncomplete as () => void)()
        }, 0)
        return tx as unknown as IDBTransaction
      },
      close() {
        handleClosed = true
        closeCount += 1
      },
    }
    return handle
  }

  const createdHandles: Array<ReturnType<typeof createDbHandle>> = []

  const fakeIdb = {
    open(_name: string, requestedVersion = 1) {
      openAttempts += 1
      const attempt = openAttempts
      const handle = createDbHandle()
      createdHandles.push(handle)
      const req: Record<string, unknown> = {
        result: handle,
        transaction: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      }
      const finishSuccess = () => {
        if (requestedVersion > version) {
          const oldVersion = version
          version = requestedVersion
          req.transaction = { objectStore: (name: string) => wrapStore(name) }
          if (typeof req.onupgradeneeded === "function") {
            ;(req.onupgradeneeded as (e: { oldVersion: number }) => void)({ oldVersion })
          }
        }
        if (typeof req.onsuccess === "function") (req.onsuccess as () => void)()
      }
      if (behavior.onOpen) {
        behavior.onOpen(attempt, req, finishSuccess)
      } else {
        queueMicrotask(finishSuccess)
      }
      return req as unknown as IDBOpenDBRequest
    },
  } as unknown as IDBFactory

  const fakeKeyRange = {
    bound: (lower: unknown, upper: unknown): FakeKeyRange => ({ lower, upper }),
  }

  return {
    fakeIdb,
    fakeKeyRange,
    get openAttempts() {
      return openAttempts
    },
    get closeCount() {
      return closeCount
    },
    setClosed(next: boolean) {
      closed = next
    },
    createdHandles,
  }
}

class FakeWorker {
  static instances: FakeWorker[] = []
  readonly posted: StorageWorkerMessage[] = []
  readonly listeners = new Map<string, Array<(event: unknown) => void>>()
  terminated = 0

  constructor(_url: URL | string, _options?: WorkerOptions) {
    FakeWorker.instances.push(this)
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const list = this.listeners.get(type) ?? []
    list.push(listener)
    this.listeners.set(type, list)
  }

  emit(type: string, event: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event)
    }
  }

  postMessage(message: StorageWorkerMessage): void {
    // Mirror browser structured-clone semantics: non-cloneable payloads throw DataCloneError.
    structuredClone(message)
    this.posted.push(message)
  }

  terminate(): void {
    this.terminated += 1
  }
}

describe("idb worker dispatch and fallback", () => {
  const prevIndexedDB = globalThis.indexedDB
  const prevKeyRange = globalThis.IDBKeyRange
  const prevWorker = globalThis.Worker
  const prevWindow = globalThis.window

  beforeEach(() => {
    FakeWorker.instances = []
    resetIdbWorkerForTests()
    resetIdbConnectionForTests()
  })

  afterEach(() => {
    resetIdbWorkerForTests()
    resetIdbConnectionForTests()
    Object.defineProperty(globalThis, "indexedDB", { value: prevIndexedDB, configurable: true, writable: true })
    Object.defineProperty(globalThis, "IDBKeyRange", { value: prevKeyRange, configurable: true, writable: true })
    Object.defineProperty(globalThis, "Worker", { value: prevWorker, configurable: true, writable: true })
    Object.defineProperty(globalThis, "window", { value: prevWindow, configurable: true, writable: true })
  })

  it("falls back ALL concurrent in-flight promises when postMessage throws DataCloneError", async () => {
    const harness = installFakeIndexedDb({ validateStructuredClone: true })
    Object.defineProperty(globalThis, "indexedDB", { value: harness.fakeIdb, configurable: true, writable: true })
    Object.defineProperty(globalThis, "IDBKeyRange", { value: harness.fakeKeyRange, configurable: true, writable: true })

    // Seed initial records on main thread before enabling the Worker path.
    await idb.put("drafts", "d-1", { text: "saved draft" })
    await idb.putSessions([{ id: "s-1", title: "Session 1", updatedAt: 100 }])
    await idb.appendEntries("s-1", [{ id: "e-0" }, { id: "e-1" }], { stream: { streamId: "st-1", seq: 2 } })

    // Enable Worker path cleanly.
    resetIdbWorkerForTests()
    Object.defineProperty(globalThis, "Worker", { value: FakeWorker, configurable: true, writable: true })
    Object.defineProperty(globalThis, "window", { value: {}, configurable: true, writable: true })

    // Launch multiple concurrent requests that stay pending in the worker.
    const pBoot = idb.bootSnapshot<{ id: string }, { id: string }, { id: string }>("s-1")
    const pOutboxWrite = idb.putOutbox("op-1", { id: "op-1", text: "queued send" })
    const pGetDraft = idb.get<{ text: string }>("drafts", "d-1")
    const pAllOutbox = idb.all<{ id: string; text: string }>("outbox")

    expect(FakeWorker.instances.length).toBe(1)
    const worker = FakeWorker.instances[0]!
    expect(worker.posted.length).toBe(4)

    // Trigger postMessage DataCloneError with a non-cloneable function payload while the 4 requests above are still pending.
    const pBad = idb.put("drafts", "bad", { fn: () => "cannot clone" })

    const [boot, _outboxWrite, draft, outboxList, badResult] = await Promise.all([
      pBoot,
      pOutboxWrite,
      pGetDraft,
      pAllOutbox,
      pBad,
    ])

    expect(worker.terminated).toBe(1)
    expect(boot.cacheTrusted).toBe(true)
    expect(boot.schemaVersion).toBe(CACHE_SCHEMA_VERSION)
    expect(boot.sessions.map((s) => s.id)).toEqual(["s-1"])
    expect(boot.activeThread?.entries.map((e) => e.id)).toEqual(["e-0", "e-1"])
    expect(draft).toEqual({ text: "saved draft" })
    expect(outboxList).toEqual([{ id: "op-1", text: "queued send" }])
    expect(badResult).toBeUndefined()

    // Subsequent operations stay on the main-thread fallback without constructing a new worker.
    expect(await idb.get<{ id: string; text: string }>("outbox", "op-1")).toEqual({ id: "op-1", text: "queued send" })
    expect(FakeWorker.instances.length).toBe(1)
  })

  it("falls back all in-flight promises on worker error and messageerror events", async () => {
    const harness = installFakeIndexedDb()
    Object.defineProperty(globalThis, "indexedDB", { value: harness.fakeIdb, configurable: true, writable: true })
    Object.defineProperty(globalThis, "IDBKeyRange", { value: harness.fakeKeyRange, configurable: true, writable: true })
    await idb.put("drafts", "d-err", { text: "recover me" })

    resetIdbWorkerForTests()
    Object.defineProperty(globalThis, "Worker", { value: FakeWorker, configurable: true, writable: true })
    Object.defineProperty(globalThis, "window", { value: {}, configurable: true, writable: true })

    const p1 = idb.get<{ text: string }>("drafts", "d-err")
    const p2 = idb.getSchemaVersion()
    const worker = FakeWorker.instances[0]!
    worker.emit("messageerror", new Event("messageerror"))

    expect(await Promise.all([p1, p2])).toEqual([{ text: "recover me" }, CACHE_SCHEMA_VERSION])
    expect(worker.terminated).toBe(1)
  })
})

describe("storage-worker openDb onblocked and connection recovery", () => {
  const prevIndexedDB = globalThis.indexedDB
  const prevKeyRange = globalThis.IDBKeyRange

  beforeEach(() => {
    resetIdbWorkerForTests()
    resetIdbConnectionForTests()
  })

  afterEach(() => {
    resetIdbWorkerForTests()
    resetIdbConnectionForTests()
    Object.defineProperty(globalThis, "indexedDB", { value: prevIndexedDB, configurable: true, writable: true })
    Object.defineProperty(globalThis, "IDBKeyRange", { value: prevKeyRange, configurable: true, writable: true })
  })

  it("resets opening on req.onblocked so subsequent operations retry and succeed", async () => {
    let fireLateSuccessForFirst: (() => void) | null = null
    const harness = installFakeIndexedDb({
      onOpen(attempt, req, finishSuccess) {
        queueMicrotask(() => {
          if (attempt === 1) {
            fireLateSuccessForFirst = finishSuccess
            if (typeof req.onblocked === "function") (req.onblocked as () => void)()
            return
          }
          finishSuccess()
        })
      },
    })
    Object.defineProperty(globalThis, "indexedDB", { value: harness.fakeIdb, configurable: true, writable: true })
    Object.defineProperty(globalThis, "IDBKeyRange", { value: harness.fakeKeyRange, configurable: true, writable: true })

    // First call hits onblocked -> resolves gracefully to null without poisoning future opens.
    expect(await idb.getSchemaVersion()).toBeNull()
    expect(harness.openAttempts).toBe(1)

    // Subsequent call retries indexedDB.open and succeeds once the other tab releases the lock.
    expect(await idb.getSchemaVersion()).toBe(CACHE_SCHEMA_VERSION)
    expect(harness.openAttempts).toBe(2)

    await idb.putOutbox("op-retry", { id: "op-retry", text: "persisted after unblock" })
    expect(await idb.all<{ id: string; text: string }>("outbox")).toEqual([
      { id: "op-retry", text: "persisted after unblock" },
    ])

    // If the earlier blocked open request later fires onsuccess, its late DB handle is closed immediately.
    expect(harness.closeCount).toBe(0)
    fireLateSuccessForFirst!()
    expect(harness.closeCount).toBe(1)

    // Active connection remains healthy after closing the stale handle.
    expect(await idb.get<{ id: string; text: string }>("outbox", "op-retry")).toEqual({
      id: "op-retry",
      text: "persisted after unblock",
    })
    expect(harness.openAttempts).toBe(2)
  })

  it("does not cache a failed open when indexedDB.open throws synchronously", async () => {
    let shouldThrow = true
    const harness = installFakeIndexedDb()
    const flakyIdb = {
      open(name: string, version?: number) {
        if (shouldThrow) {
          shouldThrow = false
          throw new Error("Transient SecurityError")
        }
        return harness.fakeIdb.open(name, version)
      },
    } as unknown as IDBFactory
    Object.defineProperty(globalThis, "indexedDB", { value: flakyIdb, configurable: true, writable: true })
    Object.defineProperty(globalThis, "IDBKeyRange", { value: harness.fakeKeyRange, configurable: true, writable: true })

    expect(await idb.getSchemaVersion()).toBeNull()
    expect(await idb.getSchemaVersion()).toBe(CACHE_SCHEMA_VERSION)
  })

  it("reopens IDB after db.onclose or InvalidStateError", async () => {
    const harness = installFakeIndexedDb()
    Object.defineProperty(globalThis, "indexedDB", { value: harness.fakeIdb, configurable: true, writable: true })
    Object.defineProperty(globalThis, "IDBKeyRange", { value: harness.fakeKeyRange, configurable: true, writable: true })

    expect(await idb.getSchemaVersion()).toBe(CACHE_SCHEMA_VERSION)
    expect(harness.openAttempts).toBe(1)

    // Simulate browser-initiated unexpected close.
    harness.createdHandles[0]!.onclose?.()
    expect(await idb.getSchemaVersion()).toBe(CACHE_SCHEMA_VERSION)
    expect(harness.openAttempts).toBe(2)

    // Simulate InvalidStateError from a closed handle without an onclose event.
    harness.setClosed(true)
    expect(await idb.getSchemaVersion()).toBeNull()
    harness.setClosed(false)
    expect(await idb.getSchemaVersion()).toBe(CACHE_SCHEMA_VERSION)
    expect(harness.openAttempts).toBe(3)
  })
})

describe("execAppendEntries short-slice shrink guard", () => {
  const prevIndexedDB = globalThis.indexedDB
  const prevKeyRange = globalThis.IDBKeyRange

  beforeEach(() => {
    resetIdbWorkerForTests()
    resetIdbConnectionForTests()
  })

  afterEach(() => {
    resetIdbWorkerForTests()
    resetIdbConnectionForTests()
    Object.defineProperty(globalThis, "indexedDB", { value: prevIndexedDB, configurable: true, writable: true })
    Object.defineProperty(globalThis, "IDBKeyRange", { value: prevKeyRange, configurable: true, writable: true })
  })

  it("preserves existing.stream and never pairs old entries with a newer seq on short unanchored slices", async () => {
    const harness = installFakeIndexedDb()
    Object.defineProperty(globalThis, "indexedDB", { value: harness.fakeIdb, configurable: true, writable: true })
    Object.defineProperty(globalThis, "IDBKeyRange", { value: harness.fakeKeyRange, configurable: true, writable: true })

    const initialEntries = Array.from({ length: 5 }, (_, i) => ({ id: `e-${i}` }))
    await idb.appendEntries("t-1", initialEntries, { stream: { streamId: "st-1", seq: 50 } })

    // Short unanchored slice on the same stream with a newer seq must keep both old entries AND old seq=50.
    const guardMeta = await idb.appendEntries("t-1", [{ id: "e-5" }, { id: "e-6" }], {
      stream: { streamId: "st-1", seq: 52 },
    })
    expect(guardMeta?.count).toBe(5)
    expect(guardMeta?.stream).toEqual({ streamId: "st-1", seq: 50 })

    const tail = await idb.getThreadTail<{ id: string }>("t-1")
    expect(tail.meta?.count).toBe(5)
    expect(tail.meta?.stream).toEqual({ streamId: "st-1", seq: 50 })
    expect(tail.entries.map((e) => e.id)).toEqual(["e-0", "e-1", "e-2", "e-3", "e-4"])

    const boot = await idb.bootSnapshot<unknown, unknown, { id: string }>("t-1")
    expect(boot.activeThread?.meta?.stream).toEqual({ streamId: "st-1", seq: 50 })
    expect(boot.activeThread?.entries.map((e) => e.id)).toEqual(["e-0", "e-1", "e-2", "e-3", "e-4"])
  })

  it("atomically updates entries and stream when replace is true, streamId changes, or entries grow", async () => {
    const harness = installFakeIndexedDb()
    Object.defineProperty(globalThis, "indexedDB", { value: harness.fakeIdb, configurable: true, writable: true })
    Object.defineProperty(globalThis, "IDBKeyRange", { value: harness.fakeKeyRange, configurable: true, writable: true })

    const initialEntries = Array.from({ length: 5 }, (_, i) => ({ id: `e-${i}` }))
    await idb.appendEntries("t-1", initialEntries, { stream: { streamId: "st-1", seq: 50 } })

    // 1) Monotonic growth on same stream updates both tail and stream cursor.
    const grownMeta = await idb.appendEntries("t-1", [...initialEntries, { id: "e-5" }], {
      stream: { streamId: "st-1", seq: 51 },
    })
    expect(grownMeta?.count).toBe(6)
    expect(grownMeta?.stream).toEqual({ streamId: "st-1", seq: 51 })

    // 2) Same length with newer seq updates the last entry in place and advances stream cursor.
    const updatedLastMeta = await idb.appendEntries("t-1", [...initialEntries, { id: "e-5-done" }], {
      stream: { streamId: "st-1", seq: 52 },
    })
    expect(updatedLastMeta?.count).toBe(6)
    expect(updatedLastMeta?.stream).toEqual({ streamId: "st-1", seq: 52 })
    expect((await idb.getThreadTail<{ id: string }>("t-1")).entries.at(-1)).toEqual({ id: "e-5-done" })

    // 3) Explicit replace: true shrinks entries AND updates stream cursor atomically.
    const replacedMeta = await idb.appendEntries("t-1", [{ id: "c-0" }, { id: "c-1" }], {
      stream: { streamId: "st-1", seq: 60 },
      replace: true,
    })
    expect(replacedMeta?.count).toBe(2)
    expect(replacedMeta?.stream).toEqual({ streamId: "st-1", seq: 60 })
    const afterReplace = await idb.getThreadTail<{ id: string }>("t-1")
    expect(afterReplace.meta?.stream).toEqual({ streamId: "st-1", seq: 60 })
    expect(afterReplace.entries.map((e) => e.id)).toEqual(["c-0", "c-1"])

    // 4) Changed streamId with shorter entries replaces entries AND updates stream cursor atomically.
    const resetStreamMeta = await idb.appendEntries("t-1", [{ id: "fresh-0" }], {
      stream: { streamId: "st-2", seq: 1 },
    })
    expect(resetStreamMeta?.count).toBe(1)
    expect(resetStreamMeta?.stream).toEqual({ streamId: "st-2", seq: 1 })
    const afterStreamChange = await idb.getThreadTail<{ id: string }>("t-1")
    expect(afterStreamChange.meta?.stream).toEqual({ streamId: "st-2", seq: 1 })
    expect(afterStreamChange.entries.map((e) => e.id)).toEqual(["fresh-0"])

    // 5) Explicit startSeq appends at the anchor and advances stream cursor.
    const anchoredMeta = await idb.appendEntries("t-1", [{ id: "fresh-1" }, { id: "fresh-2" }], {
      startSeq: 1,
      stream: { streamId: "st-2", seq: 3 },
    })
    expect(anchoredMeta?.count).toBe(3)
    expect(anchoredMeta?.stream).toEqual({ streamId: "st-2", seq: 3 })
    const afterAnchored = await idb.getThreadTail<{ id: string }>("t-1")
    expect(afterAnchored.entries.map((e) => e.id)).toEqual(["fresh-0", "fresh-1", "fresh-2"])
  })
})
