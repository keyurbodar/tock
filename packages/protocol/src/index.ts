export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max"

export interface OwnerSettings {
  readonly maxSubagents: number
  readonly model: string | null
  readonly backgroundModel: string | null
  readonly fallbackModel: string | null
  readonly timezone: string
  readonly memoryPaused?: boolean
  readonly updatedAt: number
}

export interface ModelInfo {
  readonly provider: string
  readonly id: string
  readonly name: string
  readonly reasoning: boolean
  readonly thinkingLevels: readonly ThinkingLevel[]
  readonly contextWindow: number
  readonly cost: { readonly input: number; readonly output: number }
}

export interface ProviderInfo {
  readonly id: string
  readonly name: string
  readonly configured: boolean
}

export interface SessionSummary {
  readonly id: string
  readonly busy: boolean
  readonly title: string
  readonly preview: string
  readonly messageCount: number
  readonly updatedAt: number | null
  /** The preview is the owner's own message (the row reads "you: …"). */
  readonly mine?: boolean
  /** The question toast is waiting on you for, while an ask is pending. */
  readonly needs?: string | null
  /** What kind of ask it is: an approval, or a question, secret or feedback you answer. */
  readonly needsKind?: "approval" | "question" | "secret" | "feedback" | null
}

export interface TextBlock {
  readonly type: "text"
  readonly text: string
}

export interface ThinkingBlock {
  readonly type: "thinking"
  readonly thinking: string
}

export interface ImageBlock {
  readonly type: "image"
  readonly data: string
  readonly mimeType: string
}

export interface ToolCallBlock {
  readonly type: "toolCall"
  readonly id: string
  readonly name: string
  readonly arguments: Readonly<Record<string, unknown>>
}

export interface UserMessage {
  readonly role: "user"
  readonly content: string | readonly (TextBlock | ImageBlock)[]
  readonly timestamp?: number
}

export interface AssistantMessage {
  readonly role: "assistant"
  readonly content: readonly (TextBlock | ThinkingBlock | ToolCallBlock)[]
  readonly model?: string
  readonly stopReason?: string
  readonly errorMessage?: string
  readonly timestamp?: number
}

export interface ToolResultMessage {
  readonly role: "toolResult"
  readonly toolCallId: string
  readonly toolName: string
  readonly content: readonly (TextBlock | ImageBlock)[]
  readonly isError: boolean
  readonly timestamp?: number
}

export type Message = UserMessage | AssistantMessage | ToolResultMessage

export interface EntryRecord {
  readonly id: string
  readonly kind: string
  readonly model?: readonly Message[]
  readonly data?: unknown
}

export interface ToolSlot {
  readonly callId: string
  readonly name: string
  readonly status: "pending" | "running" | "sleeping" | "waiting" | "done"
  readonly output?: string
}

/**
 * One step of a turn's work log, recorded by the server as it happens and replayed as-is for history. Keyed by `id`:
 * a tool call's id, or "<assistant message timestamp>:<block index>" for a thinking block. `status` is the step's
 * lifecycle; whether a finished tool call failed is its result's `isError`.
 */
export interface StepRecord {
  readonly id: string
  readonly kind: "thinking" | "tool"
  readonly startedAt: number
  readonly endedAt?: number
  readonly status: "running" | "done" | "cancelled"
}

export type StepsById = Readonly<Record<string, StepRecord>>

export interface LiveState {
  readonly run?: { readonly taskId: string; readonly turns: number }
  readonly generation?: {
    readonly attempt: number
    readonly message?: AssistantMessage
    readonly retry?: { readonly at: number; readonly error: string }
  }
  readonly tools?: readonly ToolSlot[]
  readonly runFailure?: { readonly reason: string; readonly detail?: string }
}

export interface ConversationView {
  readonly entries: readonly EntryRecord[]
  readonly before?: string
  readonly docs: Readonly<Record<string, unknown>>
}

/**
 * Where a chat's stream stands: the sequence of the last update a socket has, and the id of the stream that produced it.
 * Both come back on every update, so a client knows it is continuous (t3code's `snapshotSequence` + `afterSequence`) and
 * a restarted durable object (a new stream id) forces one resync instead of a silent stale view.
 */
export interface SessionStream {
  readonly streamId: string
  readonly seq: number
}

/** One chat's change since the previous frame: the entries that are new, and the documents that changed (pi.live). */
export interface ConversationDelta extends SessionStream {
  readonly entries: readonly EntryRecord[]
  readonly docs: Readonly<Record<string, unknown>>
}

/** Everything a socket needs to render one chat, sent once on subscribe and after a gap (t3code's thread snapshot). */
export interface SessionSnapshot extends SessionStream {
  readonly sessionId: string
  readonly subscribed: true
  readonly replayed?: number
  /** The socket already held this exact stream state, so no entries are sent (an unchanged chat costs no bytes). */
  readonly unchanged?: true
  readonly messages?: readonly EntryRecord[]
  readonly live?: LiveState | null
  readonly steps?: StepsById
  readonly queued?: readonly QueuedSend[]
  readonly ask?: unknown
}

export interface FileMeta {
  readonly id: string
  readonly name: string
  readonly mime: string
  readonly size: number
  readonly sessionId: string | null
  readonly createdAt: number
}

export type ThreadStatus = "idle" | "working" | "needs" | "failed" | "done"

/** A send the server holds queued behind the running work, keyed by the client's operationId. */
export interface QueuedSend {
  readonly operationId: string
  readonly text: string
}

/** Every icon the client can draw as a channel glyph (the vendored Tock icons); the namer picks from these only. */
export const CHANNEL_ICONS = [
  "code", "calendar-check", "chart-line-up", "hash", "globe", "broom", "currency-dollar", "airplane-tilt", "palette",
  "sparkle", "git-pull-request", "flask", "note-pencil", "cloud-rain", "calendar-blank", "magnifying-glass", "bug",
  "rocket-launch", "lightbulb", "chat-circle", "list-checks", "file-text", "image", "pencil-simple", "check-circle",
  "lightning", "arrow-clockwise", "play", "map-trifold", "suitcase-rolling", "chart-bar", "envelope-simple", "lock-simple",
  "trash", "wrench", "question", "book-open", "terminal-window", "shopping-cart", "heart", "star", "clock", "users",
] as const
export type ChannelIcon = (typeof CHANNEL_ICONS)[number]

/** The Tock palette a channel glyph is tinted with. */
export const CHANNEL_TONES = ["sky", "rose", "sage", "lilac", "sand", "ochre", "teal", "slate", "plum"] as const
export type ChannelTone = (typeof CHANNEL_TONES)[number]

export const isChannelIcon = (value: unknown): value is ChannelIcon => typeof value === "string" && (CHANNEL_ICONS as readonly string[]).includes(value)
export const isChannelTone = (value: unknown): value is ChannelTone => typeof value === "string" && (CHANNEL_TONES as readonly string[]).includes(value)

/** Who set a chat's title: the namer from the first message, or the owner (whose rename always wins). */
export type TitleSource = "auto" | "user"

export interface ThreadMeta {
  /** The channel glyph the server picked for this chat, null until the namer has run. */
  readonly icon: ChannelIcon | null
  readonly tone: ChannelTone | null
  readonly titleSource: TitleSource | null
  /** Read cursor: timestamp of the newest message the owner has seen in this chat (0 when never opened). */
  readonly readAt: number
  readonly pinned: boolean
  /** Epoch ms the chat was pinned at, null when it is not pinned. Orders the pins strip, newest first. */
  readonly pinnedAt: number | null
  readonly folder: string | null
  readonly snoozedUntil: number | null
  /** Settled (t3code's settledOverride "settled"): by hand, or automatically after a week without activity. */
  readonly archived: boolean
  /** When it settled, null while it is not settled. The settled shelf and its server pages order by it, newest first. */
  readonly settledAt: number | null
  /** Derived on the server: an assistant message newer than readAt, or the owner marked it unread. */
  readonly unread: boolean
  readonly title: string | null
}

export interface ThreadSummary extends SessionSummary {
  readonly status: ThreadStatus
  readonly meta: ThreadMeta
}

/** t3code's OrchestrationV2OlderSettledThreads: where session.list cut settled chats, and how many are older. */
export interface OlderSettled {
  /** Settle time of the cut: settled chats strictly older are left out and read with session.settled. */
  readonly before: number
  readonly count: number
}

/** session.list: every chat but the settled ones older than the cut. */
export interface SessionList {
  readonly threads: readonly (SessionSummary & { readonly meta: ThreadMeta })[]
  readonly olderSettled: OlderSettled | null
}

export interface ServerEvent {
  readonly seq: number
  readonly event: string
  readonly payload: unknown
}

export type ServerFrame =
  | { readonly id?: string; readonly type: "ok"; readonly data?: unknown }
  | { readonly id?: string; readonly type: "error"; readonly code: string; readonly message: string }
  | { readonly type: "event"; readonly seq: number; readonly event: string; readonly payload: unknown }
  | { readonly id?: string; readonly type: "pong"; readonly ts: number }

/** TDS KbSugg: up to three next steps the agent proposes for its turn, through the suggest_followups tool. The call is part of the turn's transcript, so they survive a reload. */
export const FOLLOWUPS_TOOL = "suggest_followups"
export const FOLLOWUPS_MAX = 3

export interface Followup {
  /** One emoji shown before the label. */
  readonly emoji: string
  /** A short label, two to four words. */
  readonly label: string
  /** The full prompt sent when the chip is picked; the hover tooltip shows it. */
  readonly prompt: string
}

/** Reads a suggest_followups call's arguments, dropping malformed entries and keeping at most three. */
export const followupsOf = (args: Record<string, unknown>): readonly Followup[] =>
  (Array.isArray(args.suggestions) ? args.suggestions : [])
    .flatMap((entry: unknown) => {
      if (typeof entry !== "object" || entry === null) return []
      const { emoji, label, prompt } = entry as Record<string, unknown>
      return typeof label === "string" && label.trim() && typeof prompt === "string" && prompt.trim()
        ? [{ emoji: typeof emoji === "string" ? emoji.trim() : "", label: label.trim(), prompt: prompt.trim() }]
        : []
    })
    .slice(0, FOLLOWUPS_MAX)
export * from "./mentions"
export * from "./work-log/codeRun"
export * from "./work-log/sentences"

/** The main toast chat (Duet's "Claude" row): one fixed thread the agent row opens; it never shows in the channel list. */
export const MAIN_THREAD_ID = "00000000-0000-4000-8000-000000000001"
