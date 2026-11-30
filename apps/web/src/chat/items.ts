import type {
  AssistantMessage,
  EntryRecord,
  ImageBlock,
  LiveState,
  Message,
  ToolCallBlock,
  ToolResultMessage,
  ToolSlot,
  StepsById,
} from "@tock/protocol"
import { FOLLOWUPS_TOOL, followupsOf, type Followup } from "@tock/protocol"
import { tokens } from "@tock/tokens"

/**
 * One step of a turn. `key` is the step's stable id (the tool call's id, or "<message timestamp>:<block index>" for a
 * thought), the same while the message streams and once it is stored, so a row never remounts when its message lands.
 * Times come from the server's step record, falling back to the message's own timestamp for history recorded before it.
 */
export type Step =
  | { readonly kind: "thinking"; readonly key: string; readonly text: string; readonly active: boolean; readonly startedAt: number | null; readonly endedAt: number | null }
  | {
      readonly kind: "tool"
      readonly key: string
      readonly call: ToolCallBlock
      readonly result: ToolResultMessage | undefined
      readonly status: "running" | "done" | "failed" | "cancelled"
      /** Output the tool is printing while it runs. */
      readonly output: string | undefined
      readonly startedAt: number | null
      readonly endedAt: number | null
    }

export type Item =
  /** ref: the message's durable address, "<entry id>:<message index>" (user) or "<entry id>:<message index>:<block index>" (agent text). Reactions and replies point at it; key stays the render key. Queued bubbles have none yet. */
  | { readonly kind: "user"; readonly key: string; readonly ref?: string; readonly text: string; readonly images: readonly ImageBlock[]; readonly at: number | null; readonly queued?: boolean }
  | { readonly kind: "routine"; readonly key: string; readonly name: string; readonly text: string; readonly at: number | null }
  | {
      readonly kind: "work"
      readonly key: string
      readonly steps: readonly Step[]
      readonly active: boolean
      readonly startedAt: number | null
      readonly endedAt: number | null
    }
  | { readonly kind: "typing"; readonly key: string }
  | { readonly kind: "text"; readonly key: string; readonly ref?: string; readonly text: string; readonly streaming: boolean; readonly at: number | null }
  | { readonly kind: "error"; readonly key: string; readonly title: string; readonly detail: string; readonly retry?: string }
  | { readonly kind: "caption"; readonly key: string; readonly text: string; readonly side: "me" | "agent" }
  | { readonly kind: "divider"; readonly key: string; readonly text: string; readonly tone?: "passed" | "new" }
  | { readonly kind: "ask"; readonly key: string; readonly ask: Ask; readonly answer: string | undefined; readonly pending: boolean }
  /** A card a tool leaves in the chat (ported from t3code and Synara): a plan, a routine, a reminder, a helper's run. */
  | { readonly kind: "card"; readonly key: string; readonly card: Card; readonly ref: string | undefined; readonly at: number | null }

export type Card =
  | { readonly type: "plan"; readonly title: string; readonly steps: readonly string[]; readonly notes: string | undefined }
  | { readonly type: "routine"; readonly routine: Readonly<Record<string, unknown>>; readonly name: string; readonly schedule: string; readonly scheduleType: string; readonly prompt: string; readonly enabled: boolean }
  | { readonly type: "reminder"; readonly note: string; readonly at: number }
  | { readonly type: "visual"; readonly title: string; readonly html: string; readonly live: boolean; readonly id: string | undefined; readonly store: string | undefined }
  | { readonly type: "subagent"; readonly task: string; readonly status: "running" | "done" | "failed" | "cancelled"; readonly result: string | undefined; readonly startedAt: number | null; readonly endedAt: number | null }

export interface Ask {
  readonly kind: "approval" | "question" | "secret" | "feedback"
  readonly question: string
  readonly summary: string | undefined
  readonly options: readonly string[]
  readonly questions: readonly { readonly question: string; readonly options: readonly string[]; readonly multiple: boolean }[]
}

/** The tools that pause for the owner and show a card for it. */
export const ASK_TOOLS = new Set(["ask_owner", "request_secret", "request_feedback"])

export const askOf = (call: ToolCallBlock): Ask => {
  const args = call.arguments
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

export const answerOf = (result: ToolResultMessage | undefined): string | undefined => {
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

const resultText = (result: ToolResultMessage | undefined) => (result?.content ?? []).flatMap((block) => (block.type === "text" ? [block.text] : [])).join("")
const parseResult = (result: ToolResultMessage | undefined): Record<string, unknown> | undefined => {
  try {
    const parsed: unknown = JSON.parse(resultText(result))
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

/** The card a tool call leaves in the chat, if it is one that does. */
export function cardOf(call: ToolCallBlock, result: ToolResultMessage | undefined, status: "running" | "done" | "failed" | "cancelled", startedAt: number | null, endedAt: number | null): Card | undefined {
  const args = call.arguments
  const s = (value: unknown) => (typeof value === "string" ? value : "")
  if (call.name === "propose_plan") {
    const steps = Array.isArray(args.steps) ? args.steps.filter((step): step is string => typeof step === "string") : []
    return steps.length ? { type: "plan", title: s(args.title) || "Plan", steps, notes: s(args.notes) || undefined } : undefined
  }
  if (call.name === "routine_upsert" && status === "done" && !result?.isError) {
    const saved = parseResult(result) ?? (args as Record<string, unknown>)
    return { type: "routine", routine: saved, name: s(saved.name) || s(args.name), schedule: s(saved.schedule) || s(args.schedule), scheduleType: s(saved.scheduleType) || s(args.scheduleType), prompt: s(saved.prompt) || s(args.prompt), enabled: saved.enabled !== false && saved.enabled !== 0 }
  }
  if (call.name === "schedule_followup" && status === "done" && !result?.isError) {
    const delay = typeof args.delaySeconds === "number" ? args.delaySeconds : 0
    return { type: "reminder", note: s(args.note), at: (endedAt ?? startedAt ?? Date.now()) + delay * 1000 }
  }
  // A visual shows while it is written (a placeholder) and once it passed the contract; a rejected one leaves no card,
  // because the model fixes it and calls again.
  if (call.name === "show_visual") return status === "running" || status === "done" ? { type: "visual", title: s(args.title), html: s(args.html), live: status === "running", id: s(args.id) || undefined, store: undefined } : undefined
  if (call.name === "spawn_subagent") return { type: "subagent", task: s(args.task), status, result: status === "running" ? undefined : resultText(result) || undefined, startedAt, endedAt }
  return undefined
}

const HOUR = 3_600_000
const day = (at: number) => new Date(at).toDateString()
const dayLabel = (at: number, now: number) => {
  if (day(at) === day(now)) return "Today"
  if (day(at) === day(now - 24 * HOUR)) return "Yesterday"
  return new Date(at).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })
}
const MINUTE = 60_000
/**
 * TDS CxDividersTime: a day divider once per day; a wavy "2 hours later" for a gap inside the same sitting
 * (limit.divider-passed-min up to limit.divider-sitting-hours); the day with the time after a longer gap.
 */
export function timeDivider(previous: number | null, at: number, now: number): { text: string; tone?: "passed" } | undefined {
  if (previous === null || day(previous) !== day(at)) return { text: dayLabel(at, now) }
  const gap = at - previous
  if (gap < tokens.limit["divider-passed-min"] * MINUTE) return undefined
  if (gap < tokens.limit["divider-sitting-hours"] * HOUR) {
    const hours = Math.floor(gap / HOUR)
    const minutes = Math.floor(gap / MINUTE)
    return { text: hours ? `${hours} ${hours === 1 ? "hour" : "hours"} later` : `${minutes} minutes later`, tone: "passed" }
  }
  const time = new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
  return { text: `${new Date(at).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}, ${time}` }
}

interface Work {
  kind: "work"
  key: string
  steps: Step[]
  active: boolean
  startedAt: number | null
  endedAt: number | null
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
  steps: StepsById = {},
  parting: AssistantMessage | null = null,
): Item[] {
  const items: (Exclude<Item, { kind: "work" }> | Work)[] = []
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

  let turn: Work | undefined
  let turnAt = 0
  let turnStart: number | null = null
  let turnKey = "work:start"
  const work = (): Work => {
    if (turn) return turn
    turn = { kind: "work", key: turnKey, steps: [], active: false, startedAt: turnStart, endedAt: null }
    items.splice(turnAt, 0, turn)
    return turn
  }
  const startTurn = (key: string, at: number | null) => {
    turn = undefined
    turnKey = `work:${key}`
    turnAt = items.length
    turnStart = at
  }

  const assistant = (message: AssistantMessage, key: string, streaming: boolean) => {
    message.content.forEach((block, index) => {
      const blockKey = `${key}:${index}`
      if (block.type === "text") {
        if (block.text.trim() !== "") items.push({ kind: "text", key: message.timestamp ? `text:${message.timestamp}:${index}` : blockKey, ref: streaming ? undefined : blockKey, text: block.text, streaming, at: message.timestamp ?? null })
        return
      }
      if (block.type === "thinking") {
        if (block.thinking.trim() === "") return
        const group = work()
        const active = streaming && index === message.content.length - 1
        const id = `${message.timestamp ?? key}:${index}`
        const record = steps[id]
        group.steps.push({ kind: "thinking", key: id, text: block.thinking, active, startedAt: record?.startedAt ?? message.timestamp ?? null, endedAt: active ? null : (record?.endedAt ?? null) })
        group.active ||= active
        return
      }
      const result = results.get(block.id)
      const slot = slots.get(block.id)
      const unfinished = result === undefined && (streaming || (running && slot?.status !== "done"))
      const cancelled = result === undefined ? !unfinished && message.stopReason === "aborted" : aborted.has(block.id)
      if (block.name === FOLLOWUPS_TOOL) return
      const group = work()
      const record = steps[block.id]
      group.steps.push({
        output: unfinished ? slot?.output : undefined,
        startedAt: record?.startedAt ?? message.timestamp ?? null,
        endedAt: unfinished ? null : (record?.endedAt ?? result?.timestamp ?? null),
        kind: "tool",
        key: block.id,
        call: block,
        result,
        status: unfinished ? "running" : cancelled ? "cancelled" : result?.isError ? "failed" : "done",
      })
      group.active ||= unfinished
      if (ASK_TOOLS.has(block.name) && !streaming) items.push({ kind: "ask", key: `${blockKey}:ask`, ask: askOf(block), answer: answerOf(result), pending: result === undefined && !cancelled })
      // A visual holds its place (a titled placeholder) while the model is still writing it.
      if (!streaming || block.name === "show_visual") {
        const card = cardOf(block, result, unfinished ? "running" : cancelled ? "cancelled" : result?.isError ? "failed" : "done", record?.startedAt ?? message.timestamp ?? null, unfinished ? null : (record?.endedAt ?? result?.timestamp ?? null))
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
    const open = turn as Work | undefined
    // A message's timestamp is when it started, so a turn of one message read "Worked for 0s": the turn ends at the latest
    // of its messages and its recorded steps.
    if (open && message.timestamp) open.endedAt = Math.max(open.endedAt ?? 0, message.timestamp, ...open.steps.map((step) => step.endedAt ?? 0))
    if (!streaming && message.stopReason === "aborted") items.push({ kind: "caption", key: `${key}:stopped`, text: "Stopped", side: "agent" })
    if (!streaming && message.stopReason === "error" && message.errorMessage)
      items.push({ kind: "error", key: `${key}:error`, title: "The model returned an error", detail: message.errorMessage, retry: asked })
  }

  let users = 0
  let asked: string | undefined
  for (const entry of entries) {
    (entry.model ?? []).forEach((message, index) => {
      const key = `${entry.id}:${index}`
      if (message.role === "user") {
        const bubble = `user:${users++}`
        const text = userText(message)
        const routine = routineName(entry)
        asked = text
        stamp(key, message.timestamp ?? null)
        if (routine === undefined) {
          items.push({ kind: "user", key: bubble, ref: key, text, images: userImages(message), at: message.timestamp ?? null })
          startTurn(key, message.timestamp ?? null)
        } else {
          const tag = `[routine:${routine}] `
          items.push({ kind: "routine", key: bubble, name: routine, text: text.startsWith(tag) ? text.slice(tag.length) : text, at: message.timestamp ?? null })
          startTurn(key, message.timestamp ?? null)
        }
      } else if (message.role === "assistant") {
        assistant(message, key, false)
      }
    })
  }
  // The live message and its saved copy can both exist for a frame (the save lands before live clears): draw it once,
  // or its thinking streams twice (the live copy over the saved one).
  const savedAt = new Set(entries.flatMap((entry) => (entry.model ?? []).flatMap((m) => (m.role === "assistant" && m.timestamp !== undefined ? [m.timestamp] : []))))
  const unsaved = (message: AssistantMessage) => message.timestamp === undefined || !savedAt.has(message.timestamp)
  if (live?.generation?.message) unsaved(live.generation.message) && assistant(live.generation.message, "live", true)
  else if (parting && unsaved(parting)) assistant(parting, "live", false)
  const current = turn as Work | undefined
  if (running && current) current.active = true
  if (running && !current && items.at(-1)?.kind !== "text") items.splice(turnAt, 0, { kind: "typing", key: "typing" })
  pending.forEach(({ text }, index) => items.push({ kind: "user", key: `user:${users + index}`, text, images: [], at: null, queued: true }))
  const held = running || pending.some((item) => item.status === "queued")
  if (pending.length > 0 && !online) items.push({ kind: "caption", key: "caption:offline", text: "Sends when you’re back online", side: "me" })
  else if (pending.length > 0 && held) items.push({ kind: "caption", key: "caption:queued", text: "Waiting for toast to finish this step", side: "me" })
  if (pending.length > 0 && !held && online) items.push({ kind: "typing", key: "typing" })
  if (!running && live?.runFailure?.reason === "aborted" && items.at(-1)?.kind !== "caption" && items.some((item) => item.kind === "user"))
    items.push({ kind: "caption", key: "caption:stopped", text: "Stopped", side: "agent" })
  if (live?.generation?.retry)
    items.push({ kind: "error", key: "retry", title: "Retrying", detail: live.generation.retry.error })
  const failure = live?.runFailure
  const told = items.at(-1)?.kind === "error" && (items.at(-1) as { detail: string }).detail === (failure?.detail ?? failure?.reason)
  if (!running && failure && failure.reason !== "aborted" && !told)
    items.push({
      kind: "error",
      key: "failure",
      title: "The run stopped",
      detail: live.runFailure.detail ?? live.runFailure.reason,
      retry: asked,
    })
  const last = items.findLastIndex((item) => item.kind === "error" && item.retry !== undefined)
  return running || pending.length > 0 || items.slice(last + 1).some((item) => item.kind === "user")
    ? items.map((item) => (item.kind === "error" && item.retry !== undefined ? { ...item, retry: undefined } : item))
    : items.map((item, index) => (item.kind === "error" && index !== last && item.retry !== undefined ? { ...item, retry: undefined } : item))
}
