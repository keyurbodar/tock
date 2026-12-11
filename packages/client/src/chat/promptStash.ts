import * as Schema from "effect/Schema"

export const PROMPT_STASH_STORAGE_KEY = "kiko:prompt-stash:v1"

/** Pre-rename storage key; read as a fallback so existing stashes survive the rename. Writes use the new key. */
const LEGACY_PROMPT_STASH_STORAGE_KEY = "tock:prompt-stash:v1"
export const MAX_STASH_ENTRIES = 100
const SNIPPET_MAX_CHARS = 90

export const PromptStashEntrySchema = Schema.Struct({
  id: Schema.String,
  createdAt: Schema.String,
  prompt: Schema.String,
})
export type PromptStashEntry = typeof PromptStashEntrySchema.Type

const StashStoreJson = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.Literal(1),
    entries: Schema.Array(PromptStashEntrySchema),
  }),
)

const decodeStore = Schema.decodeUnknownOption(StashStoreJson)
const encodeStore = Schema.encodeSync(StashStoreJson)

export interface StashStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

const sessionMemory = new Map<string, string>()
const sessionMemoryStorage: StashStorage = {
  getItem: (key) => sessionMemory.get(key) ?? null,
  setItem: (key, value) => void sessionMemory.set(key, value),
}

function defaultStorage(): StashStorage {
  try {
    if (typeof localStorage !== "undefined") return localStorage
  } catch {}
  return sessionMemoryStorage
}

export function loadStash(storage: StashStorage = defaultStorage()): readonly PromptStashEntry[] {
  try {
    const raw = storage.getItem(PROMPT_STASH_STORAGE_KEY) ?? storage.getItem(LEGACY_PROMPT_STASH_STORAGE_KEY)
    if (!raw) return []
    const decoded = decodeStore(raw)
    return decoded._tag === "Some" ? decoded.value.entries : []
  } catch {
    return []
  }
}

function saveStash(entries: readonly PromptStashEntry[], storage: StashStorage): boolean {
  try {
    storage.setItem(PROMPT_STASH_STORAGE_KEY, encodeStore({ version: 1, entries }))
    return true
  } catch {
    return false
  }
}

let fallbackIdSeq = 0

/** `crypto.randomUUID` exists only in secure contexts; on plain-http origins it is absent or throws. */
function randomStashId(): string {
  try {
    const secureCrypto = (globalThis as { crypto?: Crypto }).crypto
    if (secureCrypto && typeof secureCrypto.randomUUID === "function") return secureCrypto.randomUUID()
  } catch {
    // Fall through to the generated id below.
  }
  fallbackIdSeq += 1
  const randomPart =
    typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function"
      ? Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, "0")).join("")
      : Math.random().toString(36).slice(2, 10)
  return `stash-${Date.now().toString(36)}-${fallbackIdSeq.toString(36)}-${randomPart}`
}

export function pushStash(
  prompt: string,
  storage: StashStorage = defaultStorage(),
): { readonly ok: boolean; readonly entry?: PromptStashEntry; readonly entries: readonly PromptStashEntry[] } {
  const trimmed = prompt.trim()
  if (!trimmed) return { ok: false, entries: loadStash(storage) }
  const current = loadStash(storage)
  const entry: PromptStashEntry = {
    id: randomStashId(),
    createdAt: new Date().toISOString(),
    prompt: trimmed,
  }
  const next = [entry, ...current].slice(0, MAX_STASH_ENTRIES)
  const ok = saveStash(next, storage)
  return ok ? { ok: true, entry, entries: next } : { ok: false, entries: current }
}

export function removeStash(
  id: string,
  storage: StashStorage = defaultStorage(),
): { readonly removed: PromptStashEntry | undefined; readonly entries: readonly PromptStashEntry[] } {
  const current = loadStash(storage)
  const removed = current.find((entry) => entry.id === id)
  if (!removed) return { removed: undefined, entries: current }
  const next = current.filter((entry) => entry.id !== id)
  saveStash(next, storage)
  return { removed, entries: next }
}

export function stashSnippet(entry: PromptStashEntry): string {
  const compact = entry.prompt.trim().replace(/\s+/g, " ")
  if (compact.length <= SNIPPET_MAX_CHARS) return compact
  return `${compact.slice(0, SNIPPET_MAX_CHARS).trimEnd()}…`
}
