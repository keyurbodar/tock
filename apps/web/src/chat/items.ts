import { limits } from "~/lib/limits"
import type {
  AssistantMessage,
  EntryRecord,
  ImageBlock,
  LiveState,
  Message,
  ToolCallBlock,
  ToolResultMessage,
  ToolSlot,
} from "@tock/protocol"
import { FOLLOWUPS_TOOL, followupsOf, type Followup } from "@tock/protocol"
import { ASK_TOOLS } from "@tock/client/tock/turnItems"
import { formatDayAwareTimestamp } from "@tock/client/timeline/timestampFormat"
import { m } from "@tock/client/i18n"

export type Item =
  /** ref: the message's durable address, "<entry id>:<message index>" (user) or "<entry id>:<message index>:<block index>" (agent text). Reactions and replies point at it; key stays the render key. Queued bubbles have none yet. */
  | { readonly kind: "user"; readonly key: string; readonly ref?: string; readonly text: string; readonly images: readonly ImageBlock[]; readonly at: number | null }
  | { readonly kind: "routine"; readonly key: string; readonly ref?: string; readonly name: string; readonly text: string; readonly at: number | null }
  | { readonly kind: "text"; readonly key: string; readonly ref?: string; readonly text: string; readonly streaming: boolean; readonly at: number | null }
  | { readonly kind: "caption"; readonly key: string; readonly text: string; readonly side: "me" | "agent" }
  | { readonly kind: "divider"; readonly key: string; readonly text: string; readonly tone?: "passed" | "new" }
  | { readonly kind: "ask"; readonly key: string; readonly callId: string; readonly ask: Ask; readonly answer: string | undefined; readonly pending: boolean }
  /** A visual a tool draws in the chat (show_visual). */
  | { readonly kind: "card"; readonly key: string; readonly card: Card; readonly ref: string | undefined; readonly at: number | null }
  /** What a tool hands the owner as plain markdown: a proposed plan. */
  | { readonly kind: "note"; readonly key: string; readonly text: string }

export type Card = { readonly type: "visual"; readonly title: string; readonly html: string; readonly live: boolean; readonly id: string | undefined; readonly store: string | undefined }

export interface Ask {
  readonly kind: "approval" | "question" | "secret" | "feedback"
  readonly question: string
  readonly summary: string | undefined
  readonly options: readonly string[]
  readonly questions: readonly { readonly question: string; readonly options: readonly string[]; readonly multiple: boolean }[]
}

const askOf = (call: ToolCallBlock): Ask => {
  const args = (call.arguments ?? {}) as Record<string, unknown>
  const s = (value: unknown) => (typeof value === "string" ? value : "")
  if (call.name === "request_secret") return { kind: "secret", question: s(args.purpose), summary: s(args.origin) || undefined, options: [s(args.name) || "SECRET"], questions: [] }
  if (call.name === "request_feedback") return { kind: "feedback", question: s(args.question), summary: undefined, options: ["Good", "Needs work"], questions: [] }
  const strings = (value: unknown) => (Array.isArray(value) ? value.filter((option): option is string => typeof option === "string").slice(0, 4) : [])
  const asked = Array.isArray(args.questions)
    ? args.questions.flatMap((entry: unknown) =>
        typeof entry === "object" && entry !== null && "question" in entry && typeof entry.question === "string" && "options" in entry && strings(entry.options).length
          ? [{ question: entry.question, options: strings(entry.options), multiple: "multiple" in entry && entry.multiple === true }]
          : [],
      )
    : []
  const question = typeof args.question === "string" ? args.question : ""
  const options = strings(args.options).length ? strings(args.options) : (asked[0]?.options ?? [])
  const kind = args.kind === "question" || (args.kind !== "approval" && options.length) ? "question" : "approval"
  return {
    kind,
    question,
    summary: typeof args.summary === "string" ? args.summary : undefined,
    options: kind === "approval" ? ["Approve", "Deny"] : options,
    questions: kind === "approval" ? [] : asked.length ? asked : [{ question, options, multiple: args.multiple === true }],
  }
}

/** The follow-ups the agent proposed in the latest turn, keyed by their call; none once that turn errored or was stopped. */
export const followupsIn = (entries: readonly EntryRecord[]): { readonly key: string; readonly items: readonly Followup[] } | undefined => {
  const messages = entries.flatMap((entry) => entry.model ?? [])
  const turn = messages.slice(messages.findLastIndex((message) => message.role === "user") + 1)
  const last = turn.findLast((message) => message.role === "assistant")
  if (!last || last.role !== "assistant" || last.stopReason === "error" || last.stopReason === "aborted") return undefined
  const call = turn.flatMap((message) => (message.role === "assistant" ? message.content : [])).findLast((block) => block.type === "toolCall" && block.name === FOLLOWUPS_TOOL)
  if (!call || call.type !== "toolCall") return undefined
  const items = followupsOf(call.arguments)
  return items.length ? { key: call.id, items } : undefined
}

export const hasPendingAsk = (entries: readonly EntryRecord[]) => {
  const messages = entries.flatMap((entry) => entry.model ?? [])
  const answered = new Set(messages.flatMap((message) => (message.role === "toolResult" ? [message.toolCallId] : [])))
  return messages.some((message) => message.role === "assistant" && message.stopReason !== "aborted" && message.content.some((block) => block.type === "toolCall" && ASK_TOOLS.has(block.name) && !answered.has(block.id)))
}

const answerOf = (result: ToolResultMessage | undefined): string | undefined => {
  const text = (result?.content ?? []).flatMap((block) => (block.type === "text" ? [block.text] : [])).join("")
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== "object" || parsed === null) return undefined
    if ("answer" in parsed && typeof parsed.answer === "string") return parsed.answer
    // request_feedback and request_secret answer in their own words.
    if ("feedback" in parsed && typeof parsed.feedback === "string") return parsed.feedback
    if ("stored" in parsed) return parsed.stored === true ? "stored" : "declined"
    return undefined
  } catch {
    return undefined
  }
}

/** The visual a show_visual call draws: shown while it is written and once it passed the contract; a rejected one draws nothing, because the model fixes it and calls again. */
function cardOf(call: ToolCallBlock, status: "running" | "done" | "failed" | "cancelled"): Card | undefined {
  if (call.name !== "show_visual" || (status !== "running" && status !== "done")) return undefined
  const s = (value: unknown) => (typeof value === "string" ? value : "")
  return { type: "visual", title: s(call.arguments.title), html: s(call.arguments.html), live: status === "running", id: s(call.arguments.id) || undefined, store: undefined }
}

/** A tool call whose arguments the owner reads as plain markdown: a proposed plan. */
function noteOf(call: ToolCallBlock): string | undefined {
  const args = call.arguments
  if (call.name !== "propose_plan") return undefined
  const steps = Array.isArray(args.steps) ? args.steps.filter((step): step is string => typeof step === "string") : []
  if (!steps.length) return undefined
  return "**" + (typeof args.title === "string" && args.title ? args.title : "Plan") + "**\n\n" + steps.map((step, i) => i + 1 + ". " + step).join("\n") + (typeof args.notes === "string" && args.notes ? "\n\n" + args.notes : "")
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

const abortedResult = (data: unknown) => {
  if (typeof data !== "object" || data === null || !("diagnostics" in data) || !Array.isArray(data.diagnostics)) return false
  return data.diagnostics.some(
    (diagnostic: unknown) => typeof diagnostic === "object" && diagnostic !== null && "code" in diagnostic && diagnostic.code === "aborted",
  )
}

const userImages = (message: Extract<Message, { role: "user" }>) =>
  typeof message.content === "string" ? [] : message.content.filter((block) => block.type === "image")

export function buildItems(
  entries: readonly EntryRecord[],
  live: LiveState | null,
  pending: readonly { readonly text: string; readonly status?: string }[],
  online = true,
  now = Date.now(),
  parting: AssistantMessage | null = null,
): Item[] {
  const items: Item[] = []
  /** Where each visual id was first drawn: drawing the same id again replaces it there (t3code's revisions). */
  const visualAt = new Map<string, number>()
  let lastAt: number | null = null
  const stamp = (key: string, at: number | null) => {
    if (at === null) return
    const divider = timeDivider(lastAt, at, now)
    lastAt = at
    if (divider) items.push({ kind: "divider", key: `divider:${key}`, ...divider })
  }
  const results = new Map<string, ToolResultMessage>()
  const slots = new Map<string, ToolSlot>((live?.tools ?? []).map((slot) => [slot.callId, slot]))
  const running = live?.run !== undefined
  const aborted = new Set<string>()
  for (const entry of entries)
    for (const message of entry.model ?? []) {
      if (message.role !== "toolResult") continue
      results.set(message.toolCallId, message)
      if (abortedResult(entry.data)) aborted.add(message.toolCallId)
    }

  /** Thinking, tool calls, stops and errors are t3code's timeline rows (@tock/client/tock/turnItems); these are the rest. */
  const assistant = (message: AssistantMessage, key: string, streaming: boolean) => {
    message.content.forEach((block, index) => {
      const blockKey = `${key}:${index}`
      if (block.type === "text") {
        if (block.text.trim() !== "") items.push({ kind: "text", key: message.timestamp ? `text:${message.timestamp}:${index}` : blockKey, ref: streaming ? undefined : blockKey, text: block.text, streaming, at: message.timestamp ?? null })
        return
      }
      // Follow-ups are chips above the composer (./followups), never a transcript row.
      if (block.type === "thinking" || block.name === FOLLOWUPS_TOOL) return
      const note = streaming ? undefined : noteOf(block)
      if (note !== undefined) return void items.push({ kind: "note", key: `${blockKey}:note`, text: note })
      const result = results.get(block.id)
      const slot = slots.get(block.id)
      const unfinished = result === undefined && (streaming || (running && slot?.status !== "done"))
      const cancelled = result === undefined ? !unfinished && message.stopReason === "aborted" : aborted.has(block.id)
      if (ASK_TOOLS.has(block.name) && !streaming) items.push({ kind: "ask", key: `${blockKey}:ask`, callId: block.id, ask: askOf(block), answer: answerOf(result), pending: result === undefined && !cancelled })
      // A visual holds its place (a titled placeholder) while the model is still writing it.
      if (!streaming || block.name === "show_visual") {
        const card = cardOf(block, unfinished ? "running" : cancelled ? "cancelled" : result?.isError ? "failed" : "done")
        if (card?.type === "visual" && !streaming) {
          const store = card.id ?? blockKey
          const at = card.id === undefined ? undefined : visualAt.get(card.id)
          const old = at === undefined ? undefined : items[at]
          if (old && old.kind === "card") {
            items[at!] = { ...old, card: { ...card, store } }
            return
          }
          if (card.id !== undefined) visualAt.set(card.id, items.length)
          items.push({ kind: "card", key: `${blockKey}:card`, card: { ...card, store }, ref: blockKey, at: message.timestamp ?? null })
        } else if (card) items.push({ kind: "card", key: `${blockKey}:card`, card, ref: streaming ? undefined : blockKey, at: message.timestamp ?? null })
      }
    })
  }

  let users = 0
  for (const entry of entries) {
    (entry.model ?? []).forEach((message, index) => {
      const key = `${entry.id}:${index}`
      if (message.role === "user") {
        const bubble = `user:${users++}`
        const text = userText(message)
        const routine = routineName(entry)
        stamp(key, message.timestamp ?? null)
        if (routine === undefined) items.push({ kind: "user", key: bubble, ref: key, text, images: userImages(message), at: message.timestamp ?? null })
        else {
          const tag = `[routine:${routine}] `
          items.push({ kind: "routine", key: bubble, ref: key, name: routine, text: text.startsWith(tag) ? text.slice(tag.length) : text, at: message.timestamp ?? null })
        }
      } else if (message.role === "assistant") {
        assistant(message, key, false)
      }
    })
  }
  // The live message and its saved copy can both exist for a frame (the save lands before live clears): draw it once.
  const savedAt = new Set(entries.flatMap((entry) => (entry.model ?? []).flatMap((m) => (m.role === "assistant" && m.timestamp !== undefined ? [m.timestamp] : []))))
  const unsaved = (message: AssistantMessage) => message.timestamp === undefined || !savedAt.has(message.timestamp)
  if (live?.generation?.message) unsaved(live.generation.message) && assistant(live.generation.message, "live", true)
  else if (parting && unsaved(parting)) assistant(parting, "live", false)
  // t3code: queued sends live in the queue above the composer, and optimistic sends are passed directly into
  // deriveTimelineEntriesFromVisibleTurnItemsWithState (optimisticMessages) so Working/Thinking rows render below them.
  if (pending.length > 0 && !online) items.push({ kind: "caption", key: "caption:offline", text: "Sends when you’re back online", side: "me" })
  return items
}
