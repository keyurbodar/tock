import { create } from "zustand"

const STORAGE_KEY = "tock.reactions.v1"

/** Default quick tapback emojis shown in the reaction bar (matching apps/web). */
export const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"] as const
export type QuickReactionEmoji = (typeof QUICK_REACTIONS)[number]

export interface ReactionEntry {
  readonly emoji: string
  readonly seq: number
}

export const BURST_PARTICLES = [
  { dx: "-18px", dy: "-14px", color: "var(--cds-bg-tint-yellow)" },
  { dx: "0px", dy: "-22px", color: "var(--cds-fill-accent)" },
  { dx: "18px", dy: "-14px", color: "var(--cds-bg-tint-yellow)" },
  { dx: "22px", dy: "2px", color: "var(--cds-bg-tint-orange)" },
  { dx: "14px", dy: "16px", color: "var(--cds-bg-tint-yellow)" },
  { dx: "-2px", dy: "20px", color: "var(--cds-fill-accent)" },
  { dx: "-16px", dy: "14px", color: "var(--cds-bg-tint-orange)" },
  { dx: "-22px", dy: "0px", color: "var(--cds-bg-tint-yellow)" },
] as const

function loadStored(): Record<string, ReactionEntry> {
  if (typeof localStorage === "undefined") return {}
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== "object" || parsed === null) return {}
    const out: Record<string, ReactionEntry> = {}
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string") out[k] = { emoji: v, seq: 0 }
    }
    return out
  } catch {
    return {}
  }
}

function saveStored(entries: Readonly<Record<string, ReactionEntry>>): void {
  if (typeof localStorage === "undefined") return
  try {
    const plain: Record<string, string> = {}
    for (const [k, v] of Object.entries(entries)) plain[k] = v.emoji
    localStorage.setItem(STORAGE_KEY, JSON.stringify(plain))
  } catch {
    // Ignore storage quota errors
  }
}

let nextSeq = 1

export const reactionKey = (sessionId: string, target: string): string => `${sessionId}:${target}`

interface ReactionStoreState {
  readonly entries: Readonly<Record<string, ReactionEntry>>
  readonly toggle: (sessionId: string, target: string, emoji: string) => void
}

export const useReactionStore = create<ReactionStoreState>()((set) => ({
  entries: loadStored(),
  toggle: (sessionId, target, emoji) =>
    set((state) => {
      const key = reactionKey(sessionId, target)
      const next = { ...state.entries }
      if (next[key]?.emoji === emoji) {
        delete next[key]
      } else {
        next[key] = { emoji, seq: nextSeq++ }
      }
      saveStored(next)
      return { entries: next }
    }),
}))

export function useMessageReaction(
  sessionId: string | undefined,
  target: string | undefined,
): ReactionEntry | undefined {
  return useReactionStore((s) =>
    sessionId && target ? s.entries[reactionKey(sessionId, target)] : undefined,
  )
}

export function toggleMessageReaction(sessionId: string, target: string, emoji: string): void {
  useReactionStore.getState().toggle(sessionId, target, emoji)
}
