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
import { parseStreamingSurface, type SurfaceDocument } from "@tock/protocol/surface"
import { formatDayAwareTimestamp } from "@tock/client/timeline/timestampFormat"
import { m } from "@tock/client/i18n"

export type Item =
  /** ref: the message's durable address, "<entry id>:<message index>" (user) or "<entry id>:<message index>:<block index>" (agent text). Reactions and replies point at it; key stays the render key. Queued bubbles have none yet. */
  | { readonly kind: "user"; readonly key: string; readonly ref?: string; readonly text: string; readonly images: readonly ImageBlock[]; readonly at: number | null }
  | { readonly kind: "routine"; readonly key: string; readonly ref?: string; readonly name: string; readonly text: string; readonly at: number | null }
  | { readonly kind: "text"; readonly key: string; readonly ref?: string; readonly text: string; readonly streaming: boolean; readonly at: number | null }
  | { readonly kind: "caption"; readonly key: string; readonly text: string; readonly side: "me" | "agent" }
  | { readonly kind: "divider"; readonly key: string; readonly text: string; readonly tone?: "passed" | "new" }
  /** A generative surface, HTML render, or native domain card in the chat. */
  | { readonly kind: "card"; readonly key: string; readonly card: Card; readonly ref: string | undefined; readonly at: number | null }

export type Card =
  | { readonly type: "surface"; readonly surface: SurfaceDocument; readonly streaming: boolean }
  | { readonly type: "html"; readonly id: string; readonly title: string; readonly version: number; readonly height?: number; readonly pending: boolean }
  | { readonly type: "plan"; readonly title: string; readonly markdown: string }
  | { readonly type: "routine"; readonly name: string; readonly scheduleType: string; readonly schedule: string; readonly prompt: string; readonly enabled?: boolean }
  | { readonly type: "skill"; readonly name: string; readonly description?: string; readonly channels?: readonly string[] }
  | { readonly type: "draft"; readonly to?: string; readonly subject?: string; readonly body: string; readonly channel?: string }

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

function parseResultJson(result: ToolResultMessage | undefined): Record<string, unknown> | undefined {
  if (!result || result.isError) return undefined
  const text = result.content.find((b) => b.type === "text")?.text
  if (!text) return undefined
  try {
    const parsed = JSON.parse(text) as unknown
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

function cardOf(
  call: ToolCallBlock,
  status: "running" | "done" | "failed" | "cancelled",
  result: ToolResultMessage | undefined,
): Card | undefined {
  if (status !== "running" && status !== "done") return undefined
  const s = (value: unknown) => (typeof value === "string" ? value : "")

  if (call.name === "show_surface") {
    if (status === "done") {
      const parsed = parseResultJson(result)
      const surface = parsed?.surface as SurfaceDocument | undefined
      if (surface && typeof surface.id === "string" && Array.isArray(surface.layout)) {
        return { type: "surface", surface, streaming: false }
      }
      const fallback = parseStreamingSurface(call.arguments)
      if (fallback.layout.length > 0) {
        return {
          type: "surface",
          streaming: false,
          surface: {
            id: fallback.id ?? call.id,
            version: 1,
            ...(fallback.title ? { title: fallback.title } : {}),
            layout: fallback.layout,
            data: fallback.data,
            status: "open",
            updatedAt: Date.now(),
          },
        }
      }
      return undefined
    }
    const partial = parseStreamingSurface(call.arguments)
    if (partial.layout.length === 0 && !partial.title) return undefined
    return {
      type: "surface",
      streaming: true,
      surface: {
        id: partial.id ?? call.id,
        version: 0,
        ...(partial.title ? { title: partial.title } : {}),
        layout: partial.layout,
        data: partial.data,
        status: "open",
        updatedAt: Date.now(),
      },
    }
  }

  if (call.name === "render_html") {
    if (status === "done") {
      const parsed = parseResultJson(result)
      if (!parsed || typeof parsed.id !== "string") return undefined
      return {
        type: "html",
        id: parsed.id,
        title: s(parsed.title) || s(call.arguments.title) || "Visual",
        version: typeof parsed.version === "number" ? parsed.version : 1,
        height: typeof parsed.height === "number" ? parsed.height : undefined,
        pending: false,
      }
    }
    return {
      type: "html",
      id: s(call.arguments.id) || call.id,
      title: s(call.arguments.title) || "Visual",
      version: 0,
      height: typeof call.arguments.height === "number" ? call.arguments.height : undefined,
      pending: true,
    }
  }

  if (call.name === "propose_plan" && status === "done") {
    const title = s(call.arguments.title) || "Proposed plan"
    const markdown =
      s(call.arguments.markdown) ||
      [
        Array.isArray(call.arguments.steps) ? call.arguments.steps.map((step, i) => `${i + 1}. ${String(step)}`).join("\n") : "",
        s(call.arguments.notes),
      ]
        .filter(Boolean)
        .join("\n\n")
    if (!markdown) return undefined
    return { type: "plan", title, markdown }
  }

  if (call.name === "routine_upsert" && status === "done") {
    const name = s(call.arguments.name)
    if (!name) return undefined
    return {
      type: "routine",
      name,
      scheduleType: s(call.arguments.scheduleType) || "interval",
      schedule: s(call.arguments.schedule),
      prompt: s(call.arguments.prompt),
      enabled: typeof call.arguments.enabled === "boolean" ? call.arguments.enabled : true,
    }
  }

  if (call.name === "save_skill" && status === "done") {
    const parsed = parseResultJson(result)
    const name = s(parsed?.name) || s(call.arguments.name)
    if (!name) return undefined
    const channels = Array.isArray(parsed?.channels) ? parsed.channels.map(String) : undefined
    return {
      type: "skill",
      name,
      description: s(call.arguments.description) || undefined,
      channels,
    }
  }

  if (call.name === "draft_message" && status === "done") {
    const body = s(call.arguments.body)
    if (!body) return undefined
    return {
      type: "draft",
      to: typeof call.arguments.to === "string" ? call.arguments.to : undefined,
      subject: typeof call.arguments.subject === "string" ? call.arguments.subject : undefined,
      body,
      channel: s(call.arguments.channel) || "Draft",
    }
  }

  return undefined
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
  /** Where each surface/html id was first drawn: updating the same id replaces it in place. */
  const cardAt = new Map<string, number>()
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
      const result = results.get(block.id)
      const slot = slots.get(block.id)
      const unfinished = result === undefined && (streaming || (running && slot?.status !== "done"))
      const cancelled = result === undefined ? !unfinished && message.stopReason === "aborted" : aborted.has(block.id)
      const status = unfinished ? "running" : cancelled ? "cancelled" : result?.isError ? "failed" : "done"

      if (block.name === "update_surface" && status === "done") {
        const parsed = parseResultJson(result)
        const updated = parsed?.surface as SurfaceDocument | undefined
        if (updated && typeof updated.id === "string") {
          const at = cardAt.get(`surface:${updated.id}`)
          const old = at === undefined ? undefined : items[at]
          if (old && old.kind === "card" && old.card.type === "surface") {
            items[at!] = { ...old, card: { type: "surface", surface: updated, streaming: false } }
          }
        }
        return
      }

      if (!streaming || block.name === "show_surface" || block.name === "render_html") {
        const card = cardOf(block, status, result)
        if (!card) return
        const stableId =
          card.type === "surface"
            ? `surface:${card.surface.id}`
            : card.type === "html"
              ? `html:${card.id}`
              : undefined
        if (stableId && !streaming) {
          const at = cardAt.get(stableId)
          const old = at === undefined ? undefined : items[at]
          if (old && old.kind === "card") {
            items[at!] = { ...old, card }
            return
          }
          cardAt.set(stableId, items.length)
        }
        items.push({ kind: "card", key: `${blockKey}:card`, card, ref: streaming ? undefined : blockKey, at: message.timestamp ?? null })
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
        if (text.startsWith("[surface-action] ")) {
          let label = "Submitted card action"
          try {
            const payload = JSON.parse(text.slice("[surface-action] ".length)) as { title?: string; event?: string }
            if (payload.event) label = `${payload.title ? `${payload.title} · ` : ""}${payload.event.replaceAll("_", " ")}`
          } catch {
            // Keep default caption
          }
          items.push({ kind: "caption", key: `surface-action:${bubble}`, text: label, side: "me" })
        } else if (routine === undefined) items.push({ kind: "user", key: bubble, ref: key, text, images: userImages(message), at: message.timestamp ?? null })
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
