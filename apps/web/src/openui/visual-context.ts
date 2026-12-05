/**
 * Lightweight per-session registry of user-modified OpenUI card state (`$state` toggles/inputs and
 * `Steps` checklist ticks). Attached as invisible `visualContext` on the user's next `chat.send`
 * so the assistant immediately knows what the user selected without cluttering chat bubbles.
 */

interface VisualCardRecord {
  title: string
  state: Record<string, unknown>
  steps: Record<string, string>
  updatedAt: number
}

const MAX_SESSIONS = 32
const MAX_CARDS_PER_SESSION = 5
const MAX_CONTEXT_CHARS = 1500
const bySession = new Map<string, Map<string, VisualCardRecord>>()

function sanitizeLabel(raw: string, maxLen = 80): string {
  const cleaned = [...raw]
    .map((ch) => (ch.charCodeAt(0) < 32 ? " " : ch))
    .join("")
    .replace(/\s+/g, " ")
    .replace(/[<>]/g, "")
    .trim()
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 3)}...` : cleaned
}

function getSessionMap(sessionId: string): Map<string, VisualCardRecord> {
  const existing = bySession.get(sessionId)
  if (existing) {
    // Refresh LRU order on write
    bySession.delete(sessionId)
    bySession.set(sessionId, existing)
    return existing
  }
  const map = new Map<string, VisualCardRecord>()
  bySession.set(sessionId, map)
  while (bySession.size > MAX_SESSIONS) {
    const oldestKey = bySession.keys().next().value
    if (oldestKey !== undefined) bySession.delete(oldestKey)
    else break
  }
  return map
}

function pruneSession(map: Map<string, VisualCardRecord>): void {
  if (map.size <= MAX_CARDS_PER_SESSION) return
  const entries = [...map.entries()].sort((a, b) => a[1].updatedAt - b[1].updatedAt)
  while (map.size > MAX_CARDS_PER_SESSION) {
    const oldest = entries.shift()
    if (oldest) map.delete(oldest[0])
  }
}

export function deleteVisualState(sessionId: string | undefined, cardKey: string): void {
  if (!sessionId) return
  const map = bySession.get(sessionId)
  if (!map) return
  map.delete(cardKey)
  if (map.size === 0) bySession.delete(sessionId)
}

export function reportVisualStateDelta(
  sessionId: string | undefined,
  cardKey: string,
  title: string,
  changedState: Readonly<Record<string, unknown>>,
): void {
  if (!sessionId) return
  const map = getSessionMap(sessionId)
  const existing = map.get(cardKey)
  const nextState = { ...changedState }
  const hasState = Object.keys(nextState).length > 0
  const hasSteps = existing ? Object.keys(existing.steps).length > 0 : false
  if (!hasState && !hasSteps) {
    map.delete(cardKey)
    if (map.size === 0) bySession.delete(sessionId)
    return
  }
  map.set(cardKey, {
    title: sanitizeLabel(title || existing?.title || "Visual"),
    state: nextState,
    steps: existing?.steps ?? {},
    updatedAt: Date.now(),
  })
  pruneSession(map)
}

export function reportVisualStepsDelta(
  sessionId: string | undefined,
  cardKey: string,
  cardTitle: string,
  stepsTitle: string,
  done: number,
  total: number,
): void {
  if (!sessionId || total <= 0) return
  const map = getSessionMap(sessionId)
  const existing = map.get(cardKey)
  const cleanStepsTitle = sanitizeLabel(stepsTitle || "Checklist", 60) || "Checklist"
  const nextSteps = { ...existing?.steps, [cleanStepsTitle]: `${done}/${total} done` }
  map.set(cardKey, {
    title: sanitizeLabel(cardTitle || existing?.title || "Visual"),
    state: existing?.state ?? {},
    steps: nextSteps,
    updatedAt: Date.now(),
  })
  pruneSession(map)
}

function formatCompactValue(v: unknown): string {
  if (v === undefined) return "null"
  if (typeof v === "string") {
    const clean = sanitizeLabel(v, 60)
    return JSON.stringify(clean)
  }
  if (typeof v === "number" || typeof v === "boolean") return String(v)
  if (Array.isArray(v)) {
    const preview = v.slice(0, 6).map(formatCompactValue).join(", ")
    return v.length > 6 ? `[${preview}, ...+${v.length - 6}]` : `[${preview}]`
  }
  try {
    const raw = JSON.stringify(v)
    if (typeof raw !== "string") return "null"
    const clean = sanitizeLabel(raw, 80)
    return clean
  } catch {
    return "..."
  }
}

/** Returns a concise plain-text summary of user-modified visual controls in this thread, or undefined if none. */
export function formatSessionVisualContext(sessionId: string): string | undefined {
  const map = bySession.get(sessionId)
  if (!map || map.size === 0) return undefined
  const lines: string[] = []
  const ordered = [...map.values()].sort((a, b) => b.updatedAt - a.updatedAt)
  for (const rec of ordered) {
    const parts: string[] = []
    for (const [k, v] of Object.entries(rec.state)) {
      const cleanKey = sanitizeLabel(k, 40)
      if (cleanKey) parts.push(`${cleanKey}=${formatCompactValue(v)}`)
    }
    for (const [label, progress] of Object.entries(rec.steps)) {
      parts.push(`${sanitizeLabel(label, 60)}: ${progress}`)
    }
    if (parts.length > 0) {
      lines.push(`- ${sanitizeLabel(rec.title, 80)}: ${parts.join(", ")}`)
    }
  }
  if (lines.length === 0) return undefined
  const joined = lines.join("\n")
  return joined.length > MAX_CONTEXT_CHARS ? `${joined.slice(0, MAX_CONTEXT_CHARS - 3)}...` : joined
}
