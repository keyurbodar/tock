import { limits } from "~/lib/limits"
import type {
  AssistantMessage,
  EntryRecord,
  ImageBlock,
  LiveState,
  Message,
} from "@tock/protocol"
import { FOLLOWUPS_TOOL, followupsOf, type Followup } from "@tock/protocol"
import { formatSurfaceActionMessage } from "@tock/protocol/surface"
import { formatDayAwareTimestamp } from "@tock/client/timeline/timestampFormat"
import { m } from "@tock/client/i18n"

export type Item =
  /** ref: the message's durable address, "<entry id>:<message index>" (user) or "<entry id>:<message index>:<block index>" (agent text). Reactions and replies point at it; key stays the render key. Queued bubbles have none yet. */
  | { readonly kind: "user"; readonly key: string; readonly ref?: string; readonly text: string; readonly images: readonly ImageBlock[]; readonly at: number | null }
  | { readonly kind: "routine"; readonly key: string; readonly ref?: string; readonly name: string; readonly text: string; readonly at: number | null }
  | { readonly kind: "text"; readonly key: string; readonly ref?: string; readonly text: string; readonly streaming: boolean; readonly at: number | null }
  | { readonly kind: "caption"; readonly key: string; readonly text: string; readonly side: "me" | "agent" }
  /** before: the id of the message row a divider belongs above, for one whose message is not an item (a send still on its way). */
  | { readonly kind: "divider"; readonly key: string; readonly text: string; readonly tone?: "passed" | "new"; readonly before?: string }

/**
 * The follow-ups the agent proposed in the latest turn, keyed by their call; none once that turn errored or was stopped.
 * Read backward from the end and only as far as the turn's own messages, so a long chat costs no more than a short one.
 */
export const followupsIn = (entries: readonly EntryRecord[]): { readonly key: string; readonly items: readonly Followup[] } | undefined => {
  let last: AssistantMessage | undefined
  let call: Extract<AssistantMessage["content"][number], { type: "toolCall" }> | undefined
  turn: for (let at = entries.length - 1; at >= 0; at--) {
    const messages = entries[at]!.model ?? []
    for (let index = messages.length - 1; index >= 0; index--) {
      const message = messages[index]!
      if (message.role === "user") break turn
      if (message.role !== "assistant") continue
      last ??= message
      if (last.stopReason === "error" || last.stopReason === "aborted") return undefined
      for (let block = message.content.length - 1; block >= 0 && !call; block--) {
        const content = message.content[block]!
        if (content.type === "toolCall" && content.name === FOLLOWUPS_TOOL) call = content
      }
    }
  }
  if (!last || !call) return undefined
  const items = followupsOf(call.arguments)
  return items.length ? { key: call.id, items } : undefined
}

const MINUTE = 60_000
/**
 * The chat's time stamp, t3code's timestampFormat: only a centred, muted time after a gap, no dividers. The same day
 * reads "2:37 PM"; another day reads "yesterday at 3:06 AM" or a date.
 */
export function timeDivider(previous: number | null, at: number, now: number): { text: string; tone?: "passed" } | undefined {
  if (previous !== null && new Date(previous).toDateString() === new Date(at).toDateString() && at - previous < limits["divider-passed-min"] * MINUTE) return undefined
  return { text: formatDayAwareTimestamp(new Date(at).toISOString(), "locale", now, undefined, m) }
}

const userText = (message: Extract<Message, { role: "user" }>) =>
  typeof message.content === "string"
    ? message.content
    : message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n")

const routineName = (entry: EntryRecord) => {
  if (entry.kind !== "tock.routine") return undefined
  const data = entry.data
  return typeof data === "object" && data !== null && "name" in data && typeof data.name === "string" ? data.name : undefined
}

const userImages = (message: Extract<Message, { role: "user" }>) =>
  typeof message.content === "string" ? [] : message.content.filter((block) => block.type === "image")

export function buildItems(
  entries: readonly EntryRecord[],
  live: LiveState | null,
  /** at: when a send was made, so its time divider stands above it from the moment it is sent, not from when it is stored. */
  pending: readonly { readonly id?: string; readonly text: string; readonly status?: string; readonly at?: number }[],
  online = true,
  now = Date.now(),
  parting: AssistantMessage | null = null,
): Item[] {
  const items: Item[] = []
  let lastAt: number | null = null
  const stamp = (key: string, at: number | null, before?: string) => {
    if (at === null) return
    const divider = timeDivider(lastAt, at, now)
    lastAt = at
    if (divider) items.push({ kind: "divider", key: `divider:${key}`, ...divider, ...(before === undefined ? {} : { before }) })
  }

  /** Thinking, tool calls, cards, stops and errors are first-class t3code timeline rows (@tock/client/tock/turnItems); these carry message bodies, dividers and offline captions. */
  const assistant = (message: AssistantMessage, key: string, streaming: boolean) => {
    message.content.forEach((block, index) => {
      if (block.type !== "text") return
      if (block.text.trim() === "") return
      const blockKey = `${key}:${index}`
      items.push({
        kind: "text",
        key: message.timestamp ? `text:${message.timestamp}:${index}` : blockKey,
        ref: streaming ? undefined : blockKey,
        text: block.text,
        streaming,
        at: message.timestamp ?? null,
      })
    })
  }

  let users = 0
  for (const entry of entries) {
    (entry.model ?? []).forEach((message, index) => {
      const key = `${entry.id}:${index}`
      if (message.role === "user") {
        const bubble = `user:${users++}`
        const rawText = userText(message)
        const routine = routineName(entry)
        stamp(key, message.timestamp ?? null)
        if (routine === undefined) items.push({ kind: "user", key: bubble, ref: key, text: formatSurfaceActionMessage(rawText), images: userImages(message), at: message.timestamp ?? null })
        else {
          const tag = `[routine:${routine}] `
          const stripped = rawText.startsWith(tag) ? rawText.slice(tag.length) : rawText
          items.push({ kind: "routine", key: bubble, ref: key, name: routine, text: formatSurfaceActionMessage(stripped), at: message.timestamp ?? null })
        }
      } else if (message.role === "assistant") {
        assistant(message, key, false)
      }
    })
  }
  // Match turnItems.ts: emit parting (keyed "parting") AND live (keyed "live") so a finished reply never vanishes while the next streams.
  const savedAt = new Set(entries.flatMap((entry) => (entry.model ?? []).flatMap((msg) => (msg.role === "assistant" && msg.timestamp !== undefined ? [msg.timestamp] : []))))
  const unsaved = (message: AssistantMessage) => message.timestamp === undefined || !savedAt.has(message.timestamp)
  const liveMessage = live?.generation?.message
  if (parting && unsaved(parting) && parting.timestamp !== liveMessage?.timestamp) assistant(parting, "parting", false)
  if (liveMessage && unsaved(liveMessage)) assistant(liveMessage, "live", true)
  for (const send of pending) if (send.id !== undefined && send.at !== undefined) stamp(`send:${send.id}`, send.at, send.id)
  if (pending.length > 0 && !online) items.push({ kind: "caption", key: "caption:offline", text: "Sends when you’re back online", side: "me" })
  return items
}
