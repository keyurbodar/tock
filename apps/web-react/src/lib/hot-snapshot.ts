import { CACHE_SCHEMA_VERSION } from "./idb"
import * as Predicate from "effect/Predicate"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import { isStorageRefused, withStorage } from "./web-storage"

const HOT_SNAPSHOT_KEY = "kiko:l0:v2"
const HOT_SNAPSHOT_VERSION = 1
const HOT_SNAPSHOT_MAX_BYTES = 32 * 1024
const HOT_SNAPSHOT_MAX_SESSIONS = 25
const HOT_SNAPSHOT_MAX_ENTRIES = 12
const MAX_ENTRY_TEXT_CHARS = 320
const MAX_TITLE_CHARS = 120
const MAX_PREVIEW_CHARS = 160

export interface HotSessionSummary {
  readonly id: string
  readonly title: string
  readonly updatedAt: number
  readonly messageCount?: number
  readonly unread?: boolean
  readonly busy?: boolean
  readonly icon?: string | null
  readonly tone?: string | null
  readonly preview?: string | null
  readonly needs?: string | null
  readonly needsKind?: string | null
}

export interface HotEntryPreview {
  readonly id: string
  readonly role: "user" | "assistant" | "system"
  readonly text: string
  readonly timestamp?: number
}

export interface HotActiveThread {
  readonly id: string
  readonly entries: readonly HotEntryPreview[]
  readonly heights?: Readonly<Record<string, number>>
}

export interface HotSnapshot {
  readonly v: typeof HOT_SNAPSHOT_VERSION
  readonly schemaVersion: number
  readonly savedAt: number
  /** The backend origin these rows came from; a snapshot is painted only while that backend is the configured one. */
  readonly owner?: string
  readonly sessions: readonly HotSessionSummary[]
  readonly active?: HotActiveThread | null
}

export interface HotSnapshotInput {
  readonly schemaVersion?: number
  readonly savedAt?: number
  readonly owner?: string
  readonly sessions: readonly HotSessionSummary[]
  readonly active?: HotActiveThread | null
}

const encoder = new TextEncoder()


const clip = (value: string, max: number) => (value.length <= max ? value : value.slice(0, max - 1) + "…")

function isHotSessionSummary(value: unknown): value is HotSessionSummary {
  return Predicate.isObject(value) && typeof value.id === "string" && typeof value.title === "string" && typeof value.updatedAt === "number"
}

function isHotEntryPreview(value: unknown): value is HotEntryPreview {
  return (
    Predicate.isObject(value) &&
    typeof value.id === "string" &&
    (value.role === "user" || value.role === "assistant" || value.role === "system") &&
    typeof value.text === "string"
  )
}

function isHotSnapshot(value: unknown): value is HotSnapshot {
  if (!Predicate.isObject(value)) return false
  if (value.v !== HOT_SNAPSHOT_VERSION) return false
  if (value.schemaVersion !== CACHE_SCHEMA_VERSION || typeof value.savedAt !== "number") return false
  if (value.owner !== undefined && typeof value.owner !== "string") return false
  if (!Array.isArray(value.sessions) || !value.sessions.every(isHotSessionSummary)) return false
  if (value.active !== undefined && value.active !== null) {
    if (!Predicate.isObject(value.active) || typeof value.active.id !== "string") return false
    if (!Array.isArray(value.active.entries) || !value.active.entries.every(isHotEntryPreview)) return false
  }
  return true
}

/** Extract plain text from a message content string or array of text parts. */
function textFromContent(content: unknown): string {
  if (typeof content === "string") return content.trim()
  if (!Array.isArray(content)) return ""
  const parts: string[] = []
  for (const item of content) {
    if (typeof item === "string") parts.push(item)
    else if (Predicate.isObject(item) && item.type === "text" && typeof item.text === "string") parts.push(item.text)
  }
  return parts.join("\n").trim()
}

/** Convert a protocol EntryRecord (or already-lite preview) into a compact L0 preview entry. */
export function toHotEntryPreview(entry: unknown, index = 0): HotEntryPreview | null {
  if (isHotEntryPreview(entry)) {
    return {
      id: entry.id,
      role: entry.role,
      text: clip(entry.text, MAX_ENTRY_TEXT_CHARS),
      ...(typeof entry.timestamp === "number" ? { timestamp: entry.timestamp } : {}),
    }
  }
  if (!Predicate.isObject(entry)) return null
  const id = typeof entry.id === "string" ? entry.id : `e-${index}`
  const model = Array.isArray(entry.model) ? entry.model : null
  if (!model || model.length === 0) return null
  let role: HotEntryPreview["role"] = "assistant"
  let timestamp: number | undefined
  const chunks: string[] = []
  for (const message of model) {
    if (!Predicate.isObject(message)) continue
    if (message.role !== "user" && message.role !== "assistant" && message.role !== "system") continue
    role = message.role
    if (typeof message.timestamp === "number") timestamp = message.timestamp
    const text = textFromContent(message.content)
    if (text) chunks.push(text)
  }
  const combined = chunks.join("\n").trim()
  if (!combined) return null
  return {
    id,
    role,
    text: clip(combined, MAX_ENTRY_TEXT_CHARS),
    ...(timestamp !== undefined ? { timestamp } : {}),
  }
}

/** Convert a session/thread row into a compact L0 session summary. */
export function toHotSessionSummary(session: unknown): HotSessionSummary | null {
  if (!Predicate.isObject(session) || typeof session.id !== "string") return null
  const meta = Predicate.isObject(session.meta) ? session.meta : null
  const rawTitle = (typeof meta?.title === "string" && meta.title.trim()) || (typeof session.title === "string" ? session.title.trim() : "")
  return {
    id: session.id,
    title: clip(rawTitle || "Untitled", MAX_TITLE_CHARS),
    updatedAt: typeof session.updatedAt === "number" ? session.updatedAt : 0,
    ...(typeof session.messageCount === "number" && Number.isFinite(session.messageCount)
      ? { messageCount: Math.max(0, Math.floor(session.messageCount)) }
      : {}),
    ...(meta?.unread === true ? { unread: true } : {}),
    ...(session.busy === true ? { busy: true } : {}),
    ...(typeof meta?.icon === "string" ? { icon: meta.icon } : {}),
    ...(typeof meta?.tone === "string" ? { tone: meta.tone } : {}),
    ...(typeof session.preview === "string" && session.preview ? { preview: clip(session.preview, MAX_PREVIEW_CHARS) } : {}),
    ...(typeof session.needs === "string" ? { needs: clip(session.needs, MAX_PREVIEW_CHARS) } : {}),
    ...(typeof session.needsKind === "string" ? { needsKind: session.needsKind } : {}),
  }
}

/**
 * Synchronous ~0.2 ms L0 read from localStorage. Returns null when empty, malformed, or version-mismatched.
 */
export function readHotSnapshot(storage?: Pick<Storage, "getItem">): HotSnapshot | null {
  const raw = storage
    ? refusedAsUndefined(() => storage.getItem(HOT_SNAPSHOT_KEY))
    : withStorage("local", (store) => store.getItem(HOT_SNAPSHOT_KEY))
  if (!raw) return null
  const parsed = Option.getOrUndefined(decodeJson(raw))
  return isHotSnapshot(parsed) ? parsed : null
}

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

/** One call on an injected storage; a browser refusal reads as undefined. */
function refusedAsUndefined<A>(use: () => A): A | undefined {
  try {
    return use()
  } catch (error) {
    if (isStorageRefused(error)) return undefined
    throw error
  }
}

function byteLength(text: string): number {
  return encoder.encode(text).byteLength
}

function sanitizeHeights(heights: Readonly<Record<string, number>> | undefined): Record<string, number> | undefined {
  if (!heights) return undefined
  const out: Record<string, number> = {}
  let count = 0
  for (const [key, value] of Object.entries(heights)) {
    if (count >= 64) break
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      out[key] = Math.round(value)
      count++
    }
  }
  return count > 0 ? out : undefined
}

/** Serialize snapshot within the strict 32 KB UTF-8 budget, trimming least-critical fields first if needed. */
function serializeHotSnapshot(input: HotSnapshotInput): string {
  let sessions: HotSessionSummary[] = input.sessions.slice(0, HOT_SNAPSHOT_MAX_SESSIONS).map((s) => ({
    ...s,
    title: clip(s.title, MAX_TITLE_CHARS),
    ...(typeof s.preview === "string" ? { preview: clip(s.preview, MAX_PREVIEW_CHARS) } : {}),
  }))
  let entries: HotEntryPreview[] = (input.active?.entries ?? []).slice(-HOT_SNAPSHOT_MAX_ENTRIES).map((e) => ({
    ...e,
    text: clip(e.text, MAX_ENTRY_TEXT_CHARS),
  }))
  let heights = sanitizeHeights(input.active?.heights)

  const build = (): HotSnapshot => ({
    v: HOT_SNAPSHOT_VERSION,
    schemaVersion: input.schemaVersion ?? CACHE_SCHEMA_VERSION,
    savedAt: input.savedAt ?? Date.now(),
    ...(input.owner !== undefined ? { owner: input.owner } : {}),
    sessions,
    ...(input.active
      ? {
          active: {
            id: input.active.id,
            entries,
            ...(heights ? { heights } : {}),
          },
        }
      : {}),
  })

  let serialized = JSON.stringify(build())
  if (byteLength(serialized) <= HOT_SNAPSHOT_MAX_BYTES) return serialized

  // 1. Drop persisted row heights first if over budget.
  heights = undefined
  serialized = JSON.stringify(build())
  if (byteLength(serialized) <= HOT_SNAPSHOT_MAX_BYTES) return serialized

  // 2. Drop session preview snippets.
  sessions = sessions.map(({ preview: _preview, ...rest }) => rest)
  serialized = JSON.stringify(build())
  if (byteLength(serialized) <= HOT_SNAPSHOT_MAX_BYTES) return serialized

  // 3. Shrink entry text and entry count progressively.
  entries = entries.map((e) => ({ ...e, text: clip(e.text, 120) }))
  serialized = JSON.stringify(build())
  while (byteLength(serialized) > HOT_SNAPSHOT_MAX_BYTES && entries.length > 0) {
    entries = entries.slice(1)
    serialized = JSON.stringify(build())
  }

  // 4. Trim tail sessions until strictly <= 32 KB.
  while (byteLength(serialized) > HOT_SNAPSHOT_MAX_BYTES && sessions.length > 0) {
    sessions = sessions.slice(0, sessions.length - 1)
    serialized = JSON.stringify(build())
  }
  return serialized
}

/** Write the L0 hot snapshot synchronously (capped at <=32 KB). Returns false if storage is unavailable or quota fails. */
function writeHotSnapshot(input: HotSnapshotInput, storage?: Pick<Storage, "setItem">): boolean {
  const serialized = serializeHotSnapshot(input)
  const write = (store: Pick<Storage, "setItem">) => {
    store.setItem(HOT_SNAPSHOT_KEY, serialized)
    return true
  }
  return (storage ? refusedAsUndefined(() => write(storage)) : withStorage("local", write)) ?? false
}

export function clearHotSnapshot(storage?: Pick<Storage, "removeItem">): void {
  if (storage) refusedAsUndefined(() => storage.removeItem(HOT_SNAPSHOT_KEY))
  else withStorage("local", (store) => store.removeItem(HOT_SNAPSHOT_KEY))
}

/** Coalesced idle writer: batches rapid updates onto requestIdleCallback so hot interactions stay 0 ms. */
export function createHotSnapshotWriter(producer: () => HotSnapshotInput | null) {
  let idleId: number | undefined
  let timerId: ReturnType<typeof setTimeout> | undefined

  const cancel = () => {
    if (idleId !== undefined && typeof cancelIdleCallback === "function") {
      cancelIdleCallback(idleId)
      idleId = undefined
    }
    if (timerId !== undefined) {
      clearTimeout(timerId)
      timerId = undefined
    }
  }

  const flush = () => {
    cancel()
    const next = producer()
    if (next) writeHotSnapshot(next)
  }

  const schedule = () => {
    if (idleId !== undefined || timerId !== undefined) return
    if (typeof requestIdleCallback === "function") {
      idleId = requestIdleCallback(
        () => {
          idleId = undefined
          flush()
        },
        { timeout: 1500 },
      )
    } else {
      timerId = setTimeout(() => {
        timerId = undefined
        flush()
      }, 250)
    }
  }

  const onPageHide = () => flush()
  const onVisibilityChange = () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") flush()
  }

  if (typeof window !== "undefined") window.addEventListener("pagehide", onPageHide)
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibilityChange)

  const dispose = () => {
    cancel()
    if (typeof window !== "undefined") window.removeEventListener("pagehide", onPageHide)
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibilityChange)
  }

  return { schedule, flush, dispose }
}
