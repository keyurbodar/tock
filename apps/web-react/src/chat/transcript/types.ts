import type { ReactNode } from "react"
import type {
  AssistantMessage,
  EntryRecord,
  LiveState,
  StepsById,
  SurfaceDocument,
  ToolCallBlock,
  ToolSlot,
} from "@tock/protocol"
import { fillSentence, FOLLOWUPS_TOOL, TOOL_SENTENCES } from "@tock/protocol"
import type {
  OrchestrationV2TurnItem,
  ToolActivityIcon,
  ToolActivitySurface,
} from "@tock/client/contracts/index"
import { ASK_TOOLS, tockTimelineInput, type TockTimelineCard } from "@tock/client/tock/turnItems"
import type { Pending } from "@tock/client/tock/pending"
import { presentToolText } from "@tock/client/tock/toolText"
import { dayLabel } from "~/lib/time"

export interface OpenFileTarget {
  readonly id?: string
  readonly path?: string
  readonly title?: string
  readonly url?: string
  readonly mime?: string
}

export interface MarkdownRenderProps {
  readonly content: string
  readonly isStreaming?: boolean
  readonly side?: "me" | "agent"
  readonly sessionId?: string
  readonly onOpenFile?: (file: OpenFileTarget) => void
  readonly onOpenArtifact?: (artifactId: string, title?: string) => void
  readonly onOpenThread?: (threadId: string) => void
  readonly onOpenImage?: (src: string, alt: string) => void
}

export interface SurfaceRenderProps {
  readonly surface: SurfaceDocument
  readonly sessionId: string
}

export interface TranscriptCallbacks {
  readonly renderMarkdown?: (props: MarkdownRenderProps) => ReactNode
  readonly renderComposer?: (sessionId: string) => ReactNode
  readonly renderSurface?: (props: SurfaceRenderProps) => ReactNode
  readonly onOpenFile?: (file: OpenFileTarget) => void
  readonly onOpenArtifact?: (artifactId: string, title?: string) => void
  readonly onOpenThread?: (threadId: string) => void
}

export interface MessageAttachment {
  readonly id: string
  readonly name: string
  readonly mimeType?: string
  readonly url?: string
  readonly path?: string
}

export type WorkStepStatus = "running" | "completed" | "failed" | "cancelled" | "waiting"

export interface WorkStep {
  readonly id: string
  readonly kind: "thinking" | "tool"
  readonly title: string
  readonly toolName?: string
  readonly status: WorkStepStatus
  readonly input?: unknown
  readonly output?: string
  readonly rawOutput?: unknown
  readonly exitCode?: number
  readonly fileName?: string
  readonly itemType?: OrchestrationV2TurnItem["type"]
  readonly toolSurface?: ToolActivitySurface
  readonly toolIcon?: ToolActivityIcon
  readonly structuredItem?: OrchestrationV2TurnItem
  readonly startedAt?: number
  readonly endedAt?: number
}

export interface PendingSecretRequest {
  readonly id: string
  readonly label: string
  readonly reason: string
  readonly placeholder?: string
  readonly url?: string
}

export interface NormalizedUserRow {
  readonly kind: "user"
  readonly id: string
  readonly text: string
  readonly timestamp?: number
  readonly attachments: readonly MessageAttachment[]
  readonly status?: Pending["status"]
  readonly tail: boolean
  readonly groupNext: boolean
  readonly isRoutine?: boolean
}

export interface NormalizedAssistantRow {
  readonly kind: "assistant"
  readonly id: string
  readonly text: string
  readonly timestamp?: number
}

export interface NormalizedWorkLogRow {
  readonly kind: "worklog"
  readonly id: string
  readonly steps: readonly WorkStep[]
}

export interface NormalizedCardRow {
  readonly kind: "card"
  readonly id: string
  readonly card: TockTimelineCard
  readonly timestamp?: number
}

export interface NormalizedDayRow {
  readonly kind: "day"
  readonly id: string
  readonly label: string
}

export interface NormalizedErrorRow {
  readonly kind: "error"
  readonly id: string
  readonly title?: string
  readonly message: string
}

export interface NormalizedInterruptRow {
  readonly kind: "interrupt"
  readonly id: string
  readonly message: string
}

export interface NormalizedPlanRow {
  readonly kind: "plan"
  readonly id: string
  readonly markdown: string
  readonly timestamp?: number
}

export type NormalizedRow =
  | NormalizedDayRow
  | NormalizedUserRow
  | NormalizedAssistantRow
  | NormalizedWorkLogRow
  | NormalizedCardRow
  | NormalizedPlanRow
  | NormalizedErrorRow
  | NormalizedInterruptRow

export interface CommittedProjection {
  readonly rows: readonly NormalizedRow[]
  readonly pendingSecrets: readonly PendingSecretRequest[]
}

const FILE_LINK_RE = /\[([^\]\n]+)\]\(tock-file:([\w-]+)\)/g

function extractInlineFileAttachments(text: string): readonly MessageAttachment[] {
  const attachments: MessageAttachment[] = []
  for (const match of text.matchAll(FILE_LINK_RE)) {
    const name = match[1]
    const id = match[2]
    if (name && id) {
      attachments.push({ id, name })
    }
  }
  return attachments
}

function stripInlineFileLinks(text: string): string {
  return text.replace(FILE_LINK_RE, "").replace(/\n{3,}/g, "\n\n").trim()
}

function toEpochMs(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (value && typeof value === "object" && "epochMillis" in value && typeof value.epochMillis === "number") {
    return value.epochMillis
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : undefined
  }
  return undefined
}

function mapTurnItemStatus(status: string): WorkStepStatus {
  switch (status) {
    case "running":
      return "running"
    case "waiting":
      return "waiting"
    case "failed":
      return "failed"
    case "interrupted":
    case "cancelled":
      return "cancelled"
    default:
      return "completed"
  }
}

function formatToolOutput(output: unknown): string | undefined {
  if (output === undefined || output === null) return undefined
  if (typeof output === "string") return presentToolText(output)
  try {
    return presentToolText(JSON.stringify(output, null, 2))
  } catch {
    return String(output)
  }
}

/**
 * Pure user-bubble grouping pass:
 * Consecutive `kind === "user"` rows form a Duet bubble run where every bubble
 * except the last gets `tail: false, groupNext: true`, and ONLY the last bubble
 * in the run gets `tail: true, groupNext: false`.
 * Any non-user row (assistant, day separator, worklog, card, etc.) breaks the run.
 */
export function computeUserBubbleGrouping<T extends { readonly kind: string }>(
  rows: readonly T[],
): T[] {
  return rows.map((row, index) => {
    if (row.kind !== "user") return row
    const next = rows[index + 1]
    const hasNextUser = next !== undefined && next.kind === "user"
    return {
      ...row,
      tail: !hasNextUser,
      groupNext: hasNextUser,
    }
  })
}

export function normalizeCommittedRows(input: {
  readonly sessionId: string
  readonly entries: readonly EntryRecord[]
  readonly steps: StepsById
  readonly placed: Readonly<Record<string, string>>
  readonly pending: readonly Pending[]
  readonly error: string | null
  readonly now?: number
}): CommittedProjection {
  const now = input.now ?? Date.now()
  const projected = tockTimelineInput({
    threadId: input.sessionId,
    entries: input.entries,
    live: null,
    steps: input.steps,
    placed: input.placed,
    parting: null,
    now,
  })

  const rawRows: NormalizedRow[] = []
  const pendingSecrets: PendingSecretRequest[] = []
  let activeWorkSteps: WorkStep[] = []
  let activeWorkId: string | null = null
  let lastDayKey: string | null = null

  const flushWorkLog = () => {
    if (activeWorkSteps.length === 0) return
    rawRows.push({
      kind: "worklog",
      id: `work:${activeWorkId ?? activeWorkSteps[0]!.id}`,
      steps: activeWorkSteps,
    })
    activeWorkSteps = []
    activeWorkId = null
  }

  const maybePushDay = (timestamp: number | undefined, seedId: string) => {
    if (!timestamp) return
    const key = new Date(timestamp).toDateString()
    if (key === lastDayKey) return
    lastDayKey = key
    flushWorkLog()
    rawRows.push({
      kind: "day",
      id: `day:${key}:${seedId}`,
      label: dayLabel(timestamp, now),
    })
  }

  for (const projectedItem of projected.visibleTurnItems) {
    const item = projectedItem.item
    const ts = toEpochMs(item.startedAt)

    switch (item.type) {
      case "user_message": {
        flushWorkLog()
        maybePushDay(ts, String(item.id))
        const imageAttachments: MessageAttachment[] = item.attachments.map((att) => ({
          id: att.id,
          name: att.name,
          mimeType: att.mimeType,
          url: projected.attachmentUrlById.get(att.id),
        }))
        const inlineFiles = extractInlineFileAttachments(item.text)
        const displayText = inlineFiles.length > 0 ? stripInlineFileLinks(item.text) : item.text
        rawRows.push({
          kind: "user",
          id: String(item.id),
          text: displayText,
          timestamp: ts,
          attachments: [...imageAttachments, ...inlineFiles],
          tail: true,
          groupNext: false,
          isRoutine: item.createdBy === "system",
        })
        break
      }

      case "assistant_message": {
        flushWorkLog()
        maybePushDay(ts, String(item.id))
        rawRows.push({
          kind: "assistant",
          id: String(item.id),
          text: item.text,
          timestamp: ts,
        })
        break
      }

      case "reasoning": {
        if (!item.text.trim()) break
        activeWorkId ??= String(item.id)
        activeWorkSteps.push({
          id: String(item.id),
          kind: "thinking",
          title: item.status === "running" ? "Thinking" : "Thought",
          status: mapTurnItemStatus(item.status),
          output: item.text,
          itemType: "reasoning",
          structuredItem: item,
          startedAt: ts,
          endedAt: toEpochMs(item.completedAt),
        })
        break
      }

      case "dynamic_tool": {
        const sentMessage =
          item.toolName === "t3-code.send_to_user" &&
          typeof item.output === "object" &&
          item.output !== null &&
          "sentMessage" in item.output &&
          typeof item.output.sentMessage === "string"
            ? item.output.sentMessage
            : undefined

        if (sentMessage?.startsWith("tock-card:")) {
          const cardId = sentMessage.slice("tock-card:".length)
          const card = projected.cardsById.get(cardId)
          if (card) {
            flushWorkLog()
            rawRows.push({
              kind: "card",
              id: `card:${cardId}`,
              card,
              timestamp: ts,
            })
            break
          }
        }

        activeWorkId ??= String(item.id)
        activeWorkSteps.push({
          id: String(item.id),
          kind: "tool",
          toolName: item.toolName ?? undefined,
          title: item.title || item.toolName || "Tool",
          status: mapTurnItemStatus(item.status),
          input: item.input,
          output: formatToolOutput(item.output),
          rawOutput: item.output,
          itemType: "dynamic_tool",
          toolSurface: item.toolSurface,
          toolIcon: item.toolIcon,
          structuredItem: item,
          startedAt: ts,
          endedAt: toEpochMs(item.completedAt),
        })
        break
      }

      case "command_execution": {
        activeWorkId ??= String(item.id)
        activeWorkSteps.push({
          id: String(item.id),
          kind: "tool",
          toolName: "command",
          title: item.title || "Ran command",
          status: mapTurnItemStatus(item.status),
          input: item.input,
          output: formatToolOutput(item.output),
          rawOutput: item.output,
          exitCode: item.exitCode,
          itemType: "command_execution",
          structuredItem: item,
          startedAt: ts,
          endedAt: toEpochMs(item.completedAt),
        })
        break
      }

      case "file_change": {
        activeWorkId ??= String(item.id)
        activeWorkSteps.push({
          id: String(item.id),
          kind: "tool",
          toolName: "file_write",
          title: item.title || `Updated ${item.fileName}`,
          status: mapTurnItemStatus(item.status),
          input: { file: item.fileName, additions: item.additions },
          output: item.newStr,
          fileName: item.fileName,
          itemType: "file_change",
          structuredItem: item,
          startedAt: ts,
          endedAt: toEpochMs(item.completedAt),
        })
        break
      }

      case "proposed_plan": {
        flushWorkLog()
        rawRows.push({
          kind: "plan",
          id: String(item.id),
          markdown: item.markdown,
          timestamp: ts,
        })
        break
      }

      case "secret_request": {
        if (item.secretStatus === "pending") {
          pendingSecrets.push({
            id: String(item.id),
            label: item.label,
            reason: item.reason,
            placeholder: item.placeholder,
            url: item.url,
          })
        } else {
          activeWorkId ??= String(item.id)
          activeWorkSteps.push({
            id: String(item.id),
            kind: "tool",
            toolName: "request_secret",
            title: item.title || `Secret: ${item.label}`,
            status: mapTurnItemStatus(item.status),
            itemType: "secret_request",
            structuredItem: item,
            startedAt: ts,
            endedAt: toEpochMs(item.completedAt),
          })
        }
        break
      }

      case "approval_request":
      case "user_input_request": {
        if (item.status !== "waiting") {
          activeWorkId ??= String(item.id)
          activeWorkSteps.push({
            id: String(item.id),
            kind: "tool",
            toolName: "ask_owner",
            title: item.title || (item.type === "approval_request" ? "Requested approval" : "Asked you"),
            status: mapTurnItemStatus(item.status),
            itemType: item.type,
            structuredItem: item,
            startedAt: ts,
            endedAt: toEpochMs(item.completedAt),
          })
        }
        break
      }

      case "run_interrupt_result": {
        flushWorkLog()
        rawRows.push({
          kind: "interrupt",
          id: String(item.id),
          message: item.message || "Stopped",
        })
        break
      }

      case "error": {
        flushWorkLog()
        rawRows.push({
          kind: "error",
          id: String(item.id),
          title: item.title ?? undefined,
          message: item.failure.message,
        })
        break
      }

      default:
        break
    }
  }

  flushWorkLog()

  // Append optimistic / queued user bubbles at the tail of committed rows.
  for (const item of input.pending) {
    const inlineFiles = extractInlineFileAttachments(item.text)
    const displayText = inlineFiles.length > 0 ? stripInlineFileLinks(item.text) : item.text
    rawRows.push({
      kind: "user",
      id: `pending:${item.id}`,
      text: displayText,
      attachments: inlineFiles,
      status: item.status,
      tail: true,
      groupNext: false,
    })
  }

  if (input.error) {
    rawRows.push({
      kind: "error",
      id: `thread-error:${input.error}`,
      title: "Error",
      message: input.error,
    })
  }

  return {
    rows: computeUserBubbleGrouping(rawRows),
    pendingSecrets,
  }
}

function sentenceForLiveTool(name: string, args: Readonly<Record<string, unknown>>, status: WorkStepStatus): string {
  const description = typeof args.description === "string" ? args.description.trim() : ""
  if (description) return description
  const known = TOOL_SENTENCES[name]
  if (!known) return name.replace(/_/g, " ")
  const key =
    status === "running" || status === "waiting"
      ? "inProgress"
      : status === "failed"
        ? "failed"
        : status === "cancelled"
          ? "stopped"
          : "completed"
  return fillSentence(known.status[key], known.object?.(args))
}

function slotStatusToWorkStepStatus(status: ToolSlot["status"]): WorkStepStatus {
  switch (status) {
    case "done":
      return "completed"
    case "waiting":
      return "waiting"
    default:
      return "running"
  }
}

export function extractLiveAssistantView(input: {
  readonly live: LiveState | null
  readonly streaming: AssistantMessage | null
  readonly streamingOutputs: Readonly<Record<string, string>>
  readonly parting: AssistantMessage | null
}): {
  readonly steps: readonly WorkStep[]
  readonly text: string
  readonly isStreamingText: boolean
} {
  const activeMessage = input.streaming ?? input.live?.generation?.message ?? null
  const displayMessage = activeMessage ?? input.parting
  const steps: WorkStep[] = []
  const seenCallIds = new Set<string>()
  const slotByCallId = new Map<string, ToolSlot>(
    (input.live?.tools ?? []).map((slot) => [slot.callId, slot]),
  )

  const textParts: string[] = []
  let lastBlockIsText = false

  if (displayMessage) {
    displayMessage.content.forEach((block, index) => {
      const isLast = index === displayMessage.content.length - 1
      if (block.type === "text") {
        if (block.text.trim()) {
          textParts.push(block.text)
          lastBlockIsText = isLast
        }
        return
      }
      if (block.type === "thinking") {
        if (!block.thinking.trim()) return
        const running = Boolean(activeMessage && isLast)
        steps.push({
          id: `live-thinking:${index}`,
          kind: "thinking",
          title: running ? "Thinking" : "Thought",
          status: running ? "running" : "completed",
          output: block.thinking,
          itemType: "reasoning",
        })
        return
      }
      const call: ToolCallBlock = block
      if (call.name === FOLLOWUPS_TOOL || ASK_TOOLS.has(call.name)) return
      seenCallIds.add(call.id)
      const slot = slotByCallId.get(call.id)
      const stepStatus: WorkStepStatus = slot
        ? slotStatusToWorkStepStatus(slot.status)
        : activeMessage
          ? "running"
          : "completed"
      const output = input.streamingOutputs[call.id] ?? slot?.output
      const sentenceKind = TOOL_SENTENCES[call.name]?.kind
      const itemType: OrchestrationV2TurnItem["type"] =
        sentenceKind === "run"
          ? "command_execution"
          : sentenceKind === "write"
            ? "file_change"
            : "dynamic_tool"
      steps.push({
        id: call.id,
        kind: "tool",
        toolName: call.name,
        title: sentenceForLiveTool(call.name, call.arguments, stepStatus),
        status: stepStatus,
        input: call.arguments,
        output: output ? presentToolText(output) : undefined,
        rawOutput: output,
        itemType,
      })
    })
  }

  for (const slot of input.live?.tools ?? []) {
    if (seenCallIds.has(slot.callId) || slot.name === FOLLOWUPS_TOOL || ASK_TOOLS.has(slot.name)) continue
    const stepStatus = slotStatusToWorkStepStatus(slot.status)
    const output = input.streamingOutputs[slot.callId] ?? slot.output
    const sentenceKind = TOOL_SENTENCES[slot.name]?.kind
    const itemType: OrchestrationV2TurnItem["type"] =
      sentenceKind === "run"
        ? "command_execution"
        : sentenceKind === "write"
          ? "file_change"
          : "dynamic_tool"
    steps.push({
      id: slot.callId,
      kind: "tool",
      toolName: slot.name,
      title: sentenceForLiveTool(slot.name, {}, stepStatus),
      status: stepStatus,
      output: output ? presentToolText(output) : undefined,
      rawOutput: output,
      itemType,
    })
  }

  const text = textParts.join("\n\n")
  return {
    steps,
    text,
    isStreamingText: Boolean(activeMessage && text.length > 0 && (lastBlockIsText || input.live?.run !== undefined)),
  }
}
