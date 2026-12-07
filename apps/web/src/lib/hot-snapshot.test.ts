import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import {
  clearHotSnapshot,
  HOT_SNAPSHOT_KEY,
  HOT_SNAPSHOT_MAX_BYTES,
  HOT_SNAPSHOT_MAX_ENTRIES,
  HOT_SNAPSHOT_MAX_SESSIONS,
  HOT_SNAPSHOT_VERSION,
  readHotSnapshot,
  serializeHotSnapshot,
  toHotEntryPreview,
  toHotSessionSummary,
  writeHotSnapshot,
} from "./hot-snapshot"
import { CACHE_SCHEMA_VERSION, DB_VERSION, idb } from "./idb"
import { resetIdbConnectionForTests } from "./storage-worker"

class MemoryStorage implements Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  private readonly map = new Map<string, string>()
  getItem(key: string): string | null {
    return this.map.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value)
  }
  removeItem(key: string): void {
    this.map.delete(key)
  }
}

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

interface RecordedTx {
  readonly stores: readonly string[]
  readonly mode: IDBTransactionMode
  readonly durability?: IDBTransactionDurability
}

interface FakeStoreData {
  keyPath?: string
  rows: Array<{ key: unknown; value: unknown }>
}

function installFakeIndexedDb(initialVersion = 0, seedStores?: Record<string, FakeStoreData>) {
  const stores = new Map<string, FakeStoreData>(Object.entries(seedStores ?? {}))
  let version = initialVersion
  const recordedTxs: RecordedTx[] = []
  const putCounts = new Map<string, number>()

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
        return makeRequest(() => {
          const key = data.keyPath ? (value as Record<string, unknown>)[data.keyPath] : explicitKey
          putCounts.set(name, (putCounts.get(name) ?? 0) + 1)
          const idx = findIndex(key)
          if (idx >= 0) data.rows[idx] = { key, value }
          else data.rows.push({ key, value })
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

  const db = {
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
    transaction(storeNames: string | string[], mode: IDBTransactionMode, options?: IDBTransactionOptions) {
      const list = Array.isArray(storeNames) ? storeNames : [storeNames]
      recordedTxs.push({ stores: list, mode, durability: options?.durability })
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
    close() {},
  } as unknown as IDBDatabase

  const fakeIdb = {
    open(_name: string, requestedVersion = 1) {
      const req: Record<string, unknown> = {
        result: db,
        transaction: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      }
      queueMicrotask(() => {
        if (requestedVersion > version) {
          const oldVersion = version
          version = requestedVersion
          req.transaction = { objectStore: (name: string) => wrapStore(name) }
          if (typeof req.onupgradeneeded === "function") {
            ;(req.onupgradeneeded as (e: { oldVersion: number }) => void)({ oldVersion })
          }
        }
        if (typeof req.onsuccess === "function") (req.onsuccess as () => void)()
      })
      return req as unknown as IDBOpenDBRequest
    },
  } as unknown as IDBFactory

  const fakeKeyRange = {
    bound: (lower: unknown, upper: unknown): FakeKeyRange => ({ lower, upper }),
  }

  return { fakeIdb, fakeKeyRange, recordedTxs, putCounts, stores }
}

describe("L0 hot-snapshot", () => {
  it("writes and reads top 25 sessions, last 12 entries, and row heights synchronously", () => {
    const storage = new MemoryStorage()
    const sessions = Array.from({ length: 40 }, (_, i) => ({
      id: `s-${i}`,
      title: `Channel ${i}`,
      updatedAt: 1000 - i,
      unread: i === 0,
    }))
    const entries = Array.from({ length: 20 }, (_, i) => ({
      id: `e-${i}`,
      role: i % 2 === 0 ? ("user" as const) : ("assistant" as const),
      text: `Message body ${i}`,
      timestamp: 2000 + i,
    }))

    expect(
      writeHotSnapshot(
        {
          sessions,
          active: { id: "s-0", entries, heights: { "e-19": 124.6, "e-18": 88.2 } },
        },
        storage,
      ),
    ).toBe(true)

    const t0 = performance.now()
    const snap = readHotSnapshot(storage)
    const elapsedMs = performance.now() - t0
    expect(elapsedMs).toBeLessThan(20)
    expect(snap).not.toBeNull()
    expect(snap!.v).toBe(HOT_SNAPSHOT_VERSION)
    expect(snap!.schemaVersion).toBe(CACHE_SCHEMA_VERSION)
    expect(snap!.sessions.length).toBe(HOT_SNAPSHOT_MAX_SESSIONS)
    expect(snap!.active?.id).toBe("s-0")
    expect(snap!.active?.entries.length).toBe(HOT_SNAPSHOT_MAX_ENTRIES)
    expect(snap!.active?.entries[0]?.id).toBe("e-8")
    expect(snap!.active?.heights).toEqual({ "e-19": 125, "e-18": 88 })

    clearHotSnapshot(storage)
    expect(readHotSnapshot(storage)).toBeNull()
  })

  it("enforces the strict <= 32 KB byte cap even under adversarial payload sizes", () => {
    const huge = "🚀".repeat(500)
    const sessions = Array.from({ length: 50 }, (_, i) => ({
      id: `session-${i}`,
      title: `${huge}-${i}`,
      preview: huge,
      updatedAt: i,
    }))
    const entries = Array.from({ length: 30 }, (_, i) => ({
      id: `entry-${i}`,
      role: "assistant" as const,
      text: huge,
    }))
    const heights: Record<string, number> = {}
    for (let i = 0; i < 200; i++) heights[`row-${i}`] = 100 + i

    const serialized = serializeHotSnapshot({ sessions, active: { id: "session-0", entries, heights } })
    const bytes = new TextEncoder().encode(serialized).byteLength
    expect(bytes).toBeLessThanOrEqual(HOT_SNAPSHOT_MAX_BYTES)
  })

  it("rejects corrupt or wrong-version snapshots cleanly", () => {
    const storage = new MemoryStorage()
    storage.setItem(HOT_SNAPSHOT_KEY, "{not json")
    expect(readHotSnapshot(storage)).toBeNull()

    storage.setItem(HOT_SNAPSHOT_KEY, JSON.stringify({ v: 99, schemaVersion: CACHE_SCHEMA_VERSION, savedAt: 1, sessions: [] }))
    expect(readHotSnapshot(storage)).toBeNull()

    storage.setItem(HOT_SNAPSHOT_KEY, JSON.stringify({ v: HOT_SNAPSHOT_VERSION, schemaVersion: 3, savedAt: 1, sessions: [] }))
    expect(readHotSnapshot(storage)).toBeNull()
  })

  it("extracts compact previews from protocol-shaped entries and sessions", () => {
    const entry = toHotEntryPreview({
      id: "ent-1",
      model: [
        { role: "user", content: [{ type: "text", text: "Hello world" }], timestamp: 42 },
      ],
    })
    expect(entry).toEqual({ id: "ent-1", role: "user", text: "Hello world", timestamp: 42 })

    const summary = toHotSessionSummary({
      id: "chan-1",
      title: "Fallback title",
      updatedAt: 999,
      busy: true,
      meta: { title: "Custom title", unread: true, icon: "sparkle", tone: "clay" },
    })
    expect(summary).toEqual({
      id: "chan-1",
      title: "Custom title",
      updatedAt: 999,
      unread: true,
      busy: true,
      icon: "sparkle",
      tone: "clay",
    })
  })
})

describe("IDB v3 local-first storage", () => {
  const prevIndexedDB = globalThis.indexedDB
  const prevKeyRange = globalThis.IDBKeyRange

  beforeEach(() => {
    resetIdbConnectionForTests()
  })

  afterEach(() => {
    resetIdbConnectionForTests()
    Object.defineProperty(globalThis, "indexedDB", { value: prevIndexedDB, configurable: true, writable: true })
    Object.defineProperty(globalThis, "IDBKeyRange", { value: prevKeyRange, configurable: true, writable: true })
  })

  it("upgrades v4 -> v5 wiping stale cached stores, stamps schemaVersion, and reads bootSnapshot in ONE readonly TX", async () => {
    const harness = installFakeIndexedDb(4, {
      sessions: { rows: [{ key: "old", value: { id: "old" } }] },
      thread_meta: { rows: [{ key: "t1", value: { sessionId: "t1", count: 1 } }] },
      thread_entries: { rows: [{ key: "t1:0", value: { id: "e-old" } }] },
      drafts: { rows: [{ key: "main", value: { type: "doc" } }] },
      outbox: { rows: [{ key: "op-1", value: { id: "op-1", text: "pending", sessionId: "main", at: 1 } }] },
    })
    Object.defineProperty(globalThis, "indexedDB", { value: harness.fakeIdb, configurable: true, writable: true })
    Object.defineProperty(globalThis, "IDBKeyRange", { value: harness.fakeKeyRange, configurable: true, writable: true })

    expect(DB_VERSION).toBe(5)
    expect(await idb.getSchemaVersion()).toBe(CACHE_SCHEMA_VERSION)
    // Stale pre-v5 stores were cleared on v4 -> v5 reset.
    expect(await idb.all("outbox")).toEqual([])
    expect(await idb.get("drafts", "main")).toBeUndefined()

    // Write fresh outbox, sessions & append entries to active thread.
    await idb.putOutbox("op-2", { id: "op-2", text: "fresh", sessionId: "main", at: 2 })
    await idb.putSessions(
      [
        { id: "a", title: "Older", updatedAt: 10 },
        { id: "b", title: "Newer", updatedAt: 20 },
      ],
      { before: 5, count: 3 },
    )
    const entries = Array.from({ length: 15 }, (_, i) => ({ id: `e-${i}`, seq: i }))
    await idb.appendEntries("b", entries, { stream: { streamId: "st-1", seq: 15 }, heights: { "e-14": 96 } })

    harness.recordedTxs.length = 0
    const boot = await idb.bootSnapshot<{ id: string }, { id: string }, { id: string }>("b", 5)

    // Strictly ONE single readonly transaction for bootSnapshot!
    expect(harness.recordedTxs.length).toBe(1)
    expect(harness.recordedTxs[0]!.mode).toBe("readonly")
    expect(boot.cacheTrusted).toBe(true)
    expect(boot.schemaVersion).toBe(CACHE_SCHEMA_VERSION)
    expect(boot.sessions.map((s) => s.id)).toEqual(["b", "a"])
    expect(boot.olderSettled).toEqual({ before: 5, count: 3 })
    expect(boot.outbox.length).toBe(1)
    expect(boot.activeThread?.meta?.count).toBe(15)
    expect(boot.activeThread?.meta?.heights).toEqual({ "e-14": 96 })
    expect(boot.activeThread?.entries.map((e) => e.id)).toEqual(["e-10", "e-11", "e-12", "e-13", "e-14"])
  })

  it("uses relaxed durability for append-only O(delta) thread writes and strict durability for outbox", async () => {
    const harness = installFakeIndexedDb(0)
    Object.defineProperty(globalThis, "indexedDB", { value: harness.fakeIdb, configurable: true, writable: true })
    Object.defineProperty(globalThis, "IDBKeyRange", { value: harness.fakeKeyRange, configurable: true, writable: true })

    const initial50 = Array.from({ length: 50 }, (_, i) => ({ id: `m-${i}` }))
    await idb.put("threads", "t-1", { entries: initial50, stream: { streamId: "s1", seq: 50 } })
    expect(harness.putCounts.get("thread_entries")).toBe(50)
    expect(harness.recordedTxs.at(-1)?.durability).toBe("relaxed")

    // Appending 1 new message via backwards-compatible idb.put("threads", ...) writes O(delta), NOT all 51!
    harness.putCounts.set("thread_entries", 0)
    const next51 = [...initial50, { id: "m-50" }]
    await idb.put("threads", "t-1", { entries: next51, stream: { streamId: "s1", seq: 51 } })
    expect(harness.putCounts.get("thread_entries")).toBeLessThanOrEqual(2)
    expect(harness.recordedTxs.at(-1)?.durability).toBe("relaxed")

    // Backwards-compatible idb.get("threads", "t-1") reads back all 51 entries + stream.
    const cached = await idb.get<{ entries: Array<{ id: string }>; stream: { streamId: string; seq: number } }>("threads", "t-1")
    expect(cached?.entries.length).toBe(51)
    expect(cached?.entries[50]?.id).toBe("m-50")
    expect(cached?.stream).toEqual({ streamId: "s1", seq: 51 })

    // Regression: a shorter unanchored array on the same stream MUST NEVER wipe prior entries!
    await idb.appendEntries("t-1", [{ id: "m-51" }], { stream: { streamId: "s1", seq: 52 } })
    const afterShort = await idb.get<{ entries: Array<{ id: string }>; stream: { streamId: string; seq: number } }>("threads", "t-1")
    expect(afterShort?.entries.length).toBe(51)
    expect(afterShort?.entries[0]?.id).toBe("m-0")

    // Outbox writes MUST always use strict durability.
    await idb.put("outbox", "op-2", { id: "op-2", text: "critical" })
    expect(harness.recordedTxs.at(-1)?.durability).toBe("strict")
    await idb.putOutbox("op-3", { id: "op-3", text: "critical-2" })
    expect(harness.recordedTxs.at(-1)?.durability).toBe("strict")

    // Legacy sessions list & olderSettled adapters work seamlessly.
    await idb.put("sessions", "list", [{ id: "x", updatedAt: 10 }, { id: "y", updatedAt: 30 }])
    await idb.put("sessions", "olderSettled", { before: 1, count: 2 })
    expect((await idb.get<Array<{ id: string }>>("sessions", "list"))?.map((s) => s.id)).toEqual(["y", "x"])
    expect(await idb.get<{ before: number; count: number }>("sessions", "olderSettled")).toEqual({ before: 1, count: 2 })

    // Legacy idb.del("threads", "t-1") clears both thread_meta and thread_entries.
    await idb.del("threads", "t-1")
    expect(await idb.get("threads", "t-1")).toBeUndefined()
  })
})
