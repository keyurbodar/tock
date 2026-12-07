import { create } from "zustand"

const MAX_SESSIONS = 32
const MAX_CARDS_PER_SESSION = 5
const MAX_CONTEXT_CHARS = 1500

export interface VisualCardRecord {
  readonly title: string
  readonly state: Readonly<Record<string, unknown>>
  readonly checklists: Readonly<Record<string, string>>
  readonly updatedAt: number
}

interface VisualStoreState {
  readonly sessions: Readonly<Record<string, Readonly<Record<string, VisualCardRecord>>>>
  readonly sessionOrder: readonly string[]
  setCardValue: (
    sessionId: string | undefined,
    cardId: string,
    title: string,
    key: string,
    value: unknown,
  ) => void
  setCardState: (
    sessionId: string | undefined,
    cardId: string,
    title: string,
    state: Readonly<Record<string, unknown>>,
  ) => void
  setChecklistProgress: (
    sessionId: string | undefined,
    cardId: string,
    cardTitle: string,
    checklistTitle: string,
    done: number,
    total: number,
  ) => void
  clearCard: (sessionId: string | undefined, cardId: string) => void
  clearSession: (sessionId: string | undefined) => void
  resetAll: () => void
}

function sanitizeLabel(raw: string, maxLen = 80): string {
  const cleaned = [...raw]
    .map((ch) => (ch.charCodeAt(0) < 32 ? " " : ch))
    .join("")
    .replace(/\s+/g, " ")
    .replace(/[<>]/g, "")
    .trim()
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 3)}...` : cleaned
}

function pruneCards(
  cards: Readonly<Record<string, VisualCardRecord>>,
): Record<string, VisualCardRecord> {
  const entries = Object.entries(cards)
  if (entries.length <= MAX_CARDS_PER_SESSION) return { ...cards }
  entries.sort((a, b) => a[1].updatedAt - b[1].updatedAt)
  const kept = entries.slice(entries.length - MAX_CARDS_PER_SESSION)
  return Object.fromEntries(kept)
}

function touchSessionOrder(
  order: readonly string[],
  sessionId: string,
  sessions: Record<string, Readonly<Record<string, VisualCardRecord>>>,
): string[] {
  const nextOrder = order.filter((id) => id !== sessionId)
  nextOrder.push(sessionId)
  while (nextOrder.length > MAX_SESSIONS) {
    const oldest = nextOrder.shift()
    if (oldest !== undefined) delete sessions[oldest]
  }
  return nextOrder
}

function formatCompactValue(v: unknown): string {
  if (v === undefined) return "null"
  if (typeof v === "string") {
    return JSON.stringify(sanitizeLabel(v, 60))
  }
  if (typeof v === "number" || typeof v === "boolean") return String(v)
  if (Array.isArray(v)) {
    const preview = v.slice(0, 6).map(formatCompactValue).join(", ")
    return v.length > 6 ? `[${preview}, ...+${v.length - 6}]` : `[${preview}]`
  }
  try {
    const raw = JSON.stringify(v)
    if (typeof raw !== "string") return "null"
    return sanitizeLabel(raw, 80)
  } catch {
    return "..."
  }
}

export const useVisualStore = create<VisualStoreState>((set) => ({
  sessions: {},
  sessionOrder: [],

  setCardValue: (sessionId, cardId, title, key, value) => {
    if (!sessionId || !cardId || !key) return
    set((prev) => {
      const existingSession = prev.sessions[sessionId] ?? {}
      const existingCard = existingSession[cardId]
      const nextState: Record<string, unknown> = { ...existingCard?.state }
      if (value === undefined) {
        delete nextState[key]
      } else {
        nextState[key] = value
      }
      const nextSessions: Record<string, Readonly<Record<string, VisualCardRecord>>> = { ...prev.sessions }
      const nextCards = pruneCards({
        ...existingSession,
        [cardId]: {
          title: sanitizeLabel(title || existingCard?.title || "Visual"),
          state: nextState,
          checklists: existingCard?.checklists ?? {},
          updatedAt: Date.now(),
        },
      })
      nextSessions[sessionId] = nextCards
      const nextOrder = touchSessionOrder(prev.sessionOrder, sessionId, nextSessions)
      return { sessions: nextSessions, sessionOrder: nextOrder }
    })
  },

  setCardState: (sessionId, cardId, title, state) => {
    if (!sessionId || !cardId) return
    set((prev) => {
      const existingSession = prev.sessions[sessionId] ?? {}
      const existingCard = existingSession[cardId]
      const hasState = Object.keys(state).length > 0
      const hasChecklists = existingCard ? Object.keys(existingCard.checklists).length > 0 : false
      const nextSessions: Record<string, Readonly<Record<string, VisualCardRecord>>> = { ...prev.sessions }

      if (!hasState && !hasChecklists) {
        if (!existingCard) return prev
        const nextCards = { ...existingSession }
        delete nextCards[cardId]
        if (Object.keys(nextCards).length === 0) {
          delete nextSessions[sessionId]
          return {
            sessions: nextSessions,
            sessionOrder: prev.sessionOrder.filter((id) => id !== sessionId),
          }
        }
        nextSessions[sessionId] = nextCards
        return { sessions: nextSessions }
      }

      const nextCards = pruneCards({
        ...existingSession,
        [cardId]: {
          title: sanitizeLabel(title || existingCard?.title || "Visual"),
          state: { ...state },
          checklists: existingCard?.checklists ?? {},
          updatedAt: Date.now(),
        },
      })
      nextSessions[sessionId] = nextCards
      const nextOrder = touchSessionOrder(prev.sessionOrder, sessionId, nextSessions)
      return { sessions: nextSessions, sessionOrder: nextOrder }
    })
  },

  setChecklistProgress: (sessionId, cardId, cardTitle, checklistTitle, done, total) => {
    if (!sessionId || !cardId || total <= 0) return
    set((prev) => {
      const existingSession = prev.sessions[sessionId] ?? {}
      const existingCard = existingSession[cardId]
      const cleanChecklist = sanitizeLabel(checklistTitle || "Checklist", 60) || "Checklist"
      const nextChecklists: Record<string, string> = {
        ...existingCard?.checklists,
        [cleanChecklist]: `${done}/${total} done`,
      }
      const nextSessions: Record<string, Readonly<Record<string, VisualCardRecord>>> = { ...prev.sessions }
      const nextCards = pruneCards({
        ...existingSession,
        [cardId]: {
          title: sanitizeLabel(cardTitle || existingCard?.title || "Visual"),
          state: existingCard?.state ?? {},
          checklists: nextChecklists,
          updatedAt: Date.now(),
        },
      })
      nextSessions[sessionId] = nextCards
      const nextOrder = touchSessionOrder(prev.sessionOrder, sessionId, nextSessions)
      return { sessions: nextSessions, sessionOrder: nextOrder }
    })
  },

  clearCard: (sessionId, cardId) => {
    if (!sessionId || !cardId) return
    set((prev) => {
      const existingSession = prev.sessions[sessionId]
      if (!existingSession || !(cardId in existingSession)) return prev
      const nextCards = { ...existingSession }
      delete nextCards[cardId]
      const nextSessions: Record<string, Readonly<Record<string, VisualCardRecord>>> = { ...prev.sessions }
      if (Object.keys(nextCards).length === 0) {
        delete nextSessions[sessionId]
        return {
          sessions: nextSessions,
          sessionOrder: prev.sessionOrder.filter((id) => id !== sessionId),
        }
      }
      nextSessions[sessionId] = nextCards
      return { sessions: nextSessions }
    })
  },

  clearSession: (sessionId) => {
    if (!sessionId) return
    set((prev) => {
      if (!(sessionId in prev.sessions)) return prev
      const nextSessions = { ...prev.sessions }
      delete nextSessions[sessionId]
      return {
        sessions: nextSessions,
        sessionOrder: prev.sessionOrder.filter((id) => id !== sessionId),
      }
    })
  },

  resetAll: () => set({ sessions: {}, sessionOrder: [] }),
}))

/**
 * Formats user-modified OpenUI card state (`$state` toggles, form inputs, tabs, and checklist progress)
 * into a concise plain-text summary for invisible `visualContext` attachment on `chat.send`.
 */
export function formatSessionVisualContext(sessionId: string): string | undefined {
  const sessionCards = useVisualStore.getState().sessions[sessionId]
  if (!sessionCards) return undefined
  const ordered = Object.values(sessionCards).sort((a, b) => b.updatedAt - a.updatedAt)
  const lines: string[] = []
  for (const rec of ordered) {
    const parts: string[] = []
    for (const [key, val] of Object.entries(rec.state)) {
      const cleanKey = sanitizeLabel(key, 40)
      if (cleanKey) parts.push(`${cleanKey}=${formatCompactValue(val)}`)
    }
    for (const [label, progress] of Object.entries(rec.checklists)) {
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
