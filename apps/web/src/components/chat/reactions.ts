import { createSignal } from "solid-js"

const STORAGE_KEY = "tock.reactions.v1"

export const QUICK_EMOJIS = ["👍", "❤️", "😂", "😮", "😢", "🙏"] as const

export interface ReactionEntry {
  readonly emoji: string
  readonly seq: number
}

function loadStored(): Record<string, string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== "object" || parsed === null) return {}
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"))
  } catch {
    return {}
  }
}

function saveStored(map: ReadonlyMap<string, ReactionEntry>) {
  try {
    const obj: Record<string, string> = {}
    for (const [k, v] of map) obj[k] = v.emoji
    localStorage.setItem(STORAGE_KEY, JSON.stringify(obj))
  } catch {
    // Ignore quota/storage errors.
  }
}

const initial = new Map<string, ReactionEntry>(Object.entries(loadStored()).map(([k, emoji]) => [k, { emoji, seq: 0 }]))
const [reactions, setReactions] = createSignal<ReadonlyMap<string, ReactionEntry>>(initial)
let nextSeq = 1

export const reactionKey = (sessionId: string, target: string) => `${sessionId}:${target}`

export function getReaction(sessionId: string, target: string | undefined): ReactionEntry | undefined {
  if (!target) return undefined
  return reactions().get(reactionKey(sessionId, target))
}

export function toggleReaction(sessionId: string, target: string, emoji: string) {
  const key = reactionKey(sessionId, target)
  setReactions((prev) => {
    const next = new Map(prev)
    const current = next.get(key)
    if (current?.emoji === emoji) next.delete(key)
    else next.set(key, { emoji, seq: nextSeq++ })
    saveStored(next)
    return next
  })
}


/** The burst a new reaction throws off its badge: eight particles in the warm hues, flown out on the flourish speed. */
export const BURST_PARTICLES = [
  { dx: "-18px", dy: "-14px", color: "var(--color-hue-yellow-solid)" },
  { dx: "0px", dy: "-22px", color: "var(--color-accent)" },
  { dx: "18px", dy: "-14px", color: "var(--color-hue-yellow-solid)" },
  { dx: "22px", dy: "2px", color: "var(--color-hue-orange-solid)" },
  { dx: "14px", dy: "16px", color: "var(--color-hue-yellow-solid)" },
  { dx: "-2px", dy: "20px", color: "var(--color-accent)" },
  { dx: "-16px", dy: "14px", color: "var(--color-hue-orange-solid)" },
  { dx: "-22px", dy: "0px", color: "var(--color-hue-yellow-solid)" },
] as const
