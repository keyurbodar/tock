import { cacheHash } from "~/surface/viz-cache"

const STORAGE_KEY = "tock:openui:state:v1"
const MAX_CARDS = 64
const MAX_ENTRY_BYTES = 16 * 1024

interface PersistedEnvelope {
  readonly order: string[]
  readonly entries: Record<string, Record<string, unknown>>
}

function readEnvelope(): PersistedEnvelope {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return { order: [], entries: {} }
    const parsed = JSON.parse(raw) as Partial<PersistedEnvelope>
    const order = Array.isArray(parsed.order) ? parsed.order.filter((k): k is string => typeof k === "string") : []
    const entries =
      parsed.entries && typeof parsed.entries === "object" && !Array.isArray(parsed.entries)
        ? (parsed.entries as Record<string, Record<string, unknown>>)
        : {}
    return { order, entries }
  } catch {
    return { order: [], entries: {} }
  }
}

function writeEnvelope(env: PersistedEnvelope): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(env))
  } catch {
    // Ignore private-browsing / storage-quota failures cleanly.
  }
}

/**
 * Computes a stable, collision-resistant storage key for an OpenUI card based on its
 * root title, declared `$state` variable names, and optional host cacheId.
 */
export function openuiStateStorageKey(
  stateDeclarations: Readonly<Record<string, unknown>>,
  cardTitle: string,
  code: string,
  cacheId?: string,
): string | null {
  const keys = Object.keys(stateDeclarations).sort()
  if (keys.length === 0) return null
  const seed = `${cacheId ?? ""}|${cardTitle}|${keys.join(",")}|${code.slice(0, 240)}`
  return cacheHash(seed)
}

/** Loads previously persisted `$state` values matching currently declared `$state` keys. */
export function loadPersistedOpenUIState(
  storageKey: string,
  declaredKeys: readonly string[],
): Record<string, unknown> {
  if (declaredKeys.length === 0) return {}
  const env = readEnvelope()
  const saved = env.entries[storageKey]
  if (!saved || typeof saved !== "object") return {}
  const out: Record<string, unknown> = {}
  for (const key of declaredKeys) {
    if (key in saved && saved[key] !== undefined) out[key] = saved[key]
  }
  return out
}

/** Saves the current `$state` snapshot for an OpenUI card into bounded LRU localStorage. */
export function savePersistedOpenUIState(
  storageKey: string,
  snapshot: Readonly<Record<string, unknown>>,
  declaredKeys: readonly string[],
): void {
  if (declaredKeys.length === 0) return
  const filtered: Record<string, unknown> = {}
  for (const key of declaredKeys) {
    if (key in snapshot) filtered[key] = snapshot[key]
  }
  let serialized = ""
  try {
    serialized = JSON.stringify(filtered)
  } catch {
    return
  }
  if (serialized.length > MAX_ENTRY_BYTES) return

  const env = readEnvelope()
  const nextOrder = env.order.filter((k) => k !== storageKey)
  nextOrder.push(storageKey)
  const nextEntries: Record<string, Record<string, unknown>> = { ...env.entries, [storageKey]: filtered }
  while (nextOrder.length > MAX_CARDS) {
    const oldest = nextOrder.shift()
    if (oldest) delete nextEntries[oldest]
  }
  writeEnvelope({ order: nextOrder, entries: nextEntries })
}
