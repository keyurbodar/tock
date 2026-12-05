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

const STEPS_STORAGE_KEY = "tock:openui:steps:v2"

interface PersistedStepsEnvelope {
  readonly order: string[]
  readonly entries: Record<string, Record<string, { readonly done: boolean; readonly baseState: string }>>
}

function readStepsEnvelope(): PersistedStepsEnvelope {
  try {
    const raw = window.localStorage.getItem(STEPS_STORAGE_KEY)
    if (!raw) return { order: [], entries: {} }
    const parsed = JSON.parse(raw) as Partial<PersistedStepsEnvelope> | null
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { order: [], entries: {} }
    const order = Array.isArray(parsed.order) ? parsed.order.filter((k): k is string => typeof k === "string") : []
    const entries =
      parsed.entries && typeof parsed.entries === "object" && !Array.isArray(parsed.entries)
        ? (parsed.entries as PersistedStepsEnvelope["entries"])
        : {}
    return { order, entries }
  } catch {
    return { order: [], entries: {} }
  }
}

/** Loads persisted local checklist ticks for a specific OpenUI Steps block. */
export function loadPersistedSteps(
  cardKey: string,
  stepsId: string,
): Readonly<Record<string, { readonly done: boolean; readonly baseState: string }>> {
  const env = readStepsEnvelope()
  const entry = env.entries[`${cardKey}:${stepsId}`]
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return {}
  const out: Record<string, { readonly done: boolean; readonly baseState: string }> = {}
  for (const [k, v] of Object.entries(entry)) {
    if (v && typeof v === "object" && typeof v.done === "boolean" && typeof v.baseState === "string") {
      out[k] = { done: v.done, baseState: v.baseState }
    }
  }
  return out
}

/** Saves local checklist ticks for an OpenUI Steps block into bounded LRU localStorage. */
export function savePersistedSteps(
  cardKey: string,
  stepsId: string,
  overrides: Readonly<Record<string, { readonly done: boolean; readonly baseState: string }>>,
): void {
  const fullKey = `${cardKey}:${stepsId}`
  let serialized = ""
  try {
    serialized = JSON.stringify(overrides)
  } catch {
    return
  }
  if (serialized.length > MAX_ENTRY_BYTES) return

  const env = readStepsEnvelope()
  const nextOrder = env.order.filter((k) => k !== fullKey)
  const nextEntries: PersistedStepsEnvelope["entries"] = { ...env.entries }
  if (Object.keys(overrides).length === 0) {
    delete nextEntries[fullKey]
  } else {
    nextOrder.push(fullKey)
    nextEntries[fullKey] = { ...overrides }
    while (nextOrder.length > MAX_CARDS) {
      const oldest = nextOrder.shift()
      if (oldest) delete nextEntries[oldest]
    }
  }
  try {
    window.localStorage.setItem(STEPS_STORAGE_KEY, JSON.stringify({ order: nextOrder, entries: nextEntries }))
  } catch {
    // Ignore storage quota or private-browsing failures cleanly.
  }
}
