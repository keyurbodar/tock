// Ported from t3code:apps/web/src/components/chat/composerPromptHistory.ts (bodies verbatim; the mention adapter at the
// end is Kiko's, since Kiko's chips carry their own ids in the text instead of draft records).
import type { OrchestrationV2Actor, OrchestrationV2CreationSource, ScheduledTaskId } from "../contracts"
import { resolveUserMessagePresentation } from "../userMessage"

const CLAUDE_ULTRATHINK_PREFIX = "Ultrathink:\n"
const REVIEW_COMMENT_BLOCK_PATTERN = /<review_comment\b[^>]*>[\s\S]*?<\/review_comment>/g
const TRAILING_LEGACY_CONTEXT =
  /\n*<(terminal_context|element_context|preview_annotation)>\n([\s\S]*?)\n<\/\1>\s*$/

export interface ComposerPromptHistoryMessage {
  readonly id: string
  readonly role: string
  readonly text: string
  readonly createdBy?: OrchestrationV2Actor | undefined
  readonly creationSource?: OrchestrationV2CreationSource | undefined
  readonly scheduledTaskId?: ScheduledTaskId | undefined
}

export interface ComposerPromptHistoryEntry {
  readonly id: string
  readonly prompt: string
}

export interface ComposerPromptHistoryPosition {
  readonly entryId: string
  readonly recalled: string
}

function findActive(entries: ReadonlyArray<ComposerPromptHistoryEntry>, position: ComposerPromptHistoryPosition): number {
  const byId = entries.findIndex((entry) => entry.id === position.entryId)
  if (byId >= 0) return byId
  return entries.findLastIndex((entry) => entry.prompt === position.recalled)
}

interface ComposerPromptHistoryStep {
  readonly position: ComposerPromptHistoryPosition | null
  readonly prompt: string
}

function stripTrailingReviewComments(prompt: string): string {
  let cut = prompt.length
  for (const match of [...prompt.matchAll(REVIEW_COMMENT_BLOCK_PATTERN)].toReversed()) {
    const blockEnd = match.index + match[0].length
    if (prompt.slice(blockEnd, cut).trim().length > 0) break
    cut = match.index
  }
  return cut === prompt.length ? prompt : prompt.slice(0, cut).trimEnd()
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function stripInlineTerminalLabels(prompt: string, headers: ReadonlyArray<string>): string {
  let result = prompt
  for (const header of headers) {
    const match = /^(.+?) lines? (\d+(?:-\d+)?)$/.exec(header)
    if (!match) continue
    const label = `@${match[1]!.trim().toLowerCase().replace(/\s+/g, "-")}:${match[2]}`
    const labelPattern = new RegExp(`(?<![\\w@.-])${escapeRegExp(label)}(?![\\d-])`)
    const index = result.search(labelPattern)
    if (index < 0) continue
    let end = index + label.length
    let start = index
    if (result[end] === " ") end += 1
    else if (result[start - 1] === " ") start -= 1
    result = result.slice(0, start) + result.slice(end)
  }
  return result
}

/**
 * Kiko's quoted reply leads the sent text as a markdown quote (apps/web/src/chat/quote.ts writes it, apps/web/src/chat/
 * attachments.ts strips it back): t3code keeps its reply in a draft record, so its recallable prompt has no such line.
 */
const KIKO_QUOTE_PREFIX = /^> \[[^\n]*\]\((?:kiko|tock)-quote:[^)]*\)\s*/
const KIKO_ATTACHMENT_ONLY = /^\s*(\[(?:\\.|[^\]\\\n])+\]\((?:kiko|tock)-file:[\w-]+\)\s*)+$/

export function recallableComposerPrompt(messageText: string): string {
  let prompt = messageText.trim()
  // Machine-sent turns (routines, surface actions) are not prompts the user typed.
  if (prompt.startsWith("[routine:") || prompt.startsWith("[surface-action]")) return ""
  if (prompt.startsWith(CLAUDE_ULTRATHINK_PREFIX)) {
    prompt = prompt.slice(CLAUDE_ULTRATHINK_PREFIX.length)
  }

  while (prompt.length > 0) {
    const withoutReviewComments = stripTrailingReviewComments(prompt)
    if (withoutReviewComments !== prompt) {
      prompt = withoutReviewComments
      continue
    }
    const legacy = TRAILING_LEGACY_CONTEXT.exec(prompt)
    if (legacy) {
      if (
        legacy[1] === "preview_annotation" &&
        /^<preview_annotation>\s*$/m.test(legacy[2]!) &&
        !/^(?:Id|Page|Comment|Targets): /m.test(legacy[2]!)
      )
        break
      const headers = Array.from(legacy[2]!.matchAll(/^- (.+):$/gm), (match) => match[1]!)
      if (legacy[1] !== "preview_annotation" && headers.length === 0) break
      prompt = prompt.slice(0, legacy.index).trimEnd()
      if (legacy[1] === "terminal_context") prompt = stripInlineTerminalLabels(prompt, headers)
      continue
    }
    break
  }

  // t3code drops the chips whose records the draft can no longer hold. Kiko's chips name themselves in the text (a
  // chat id, a file id), so recall keeps them; the quoted reply and a files-only message are what Kiko's text adds.
  prompt = prompt.replace(KIKO_QUOTE_PREFIX, "")

  const trimmed = prompt.trim()
  if (trimmed === "" || KIKO_ATTACHMENT_ONLY.test(trimmed)) return ""
  return trimmed
}

export function buildComposerPromptHistoryEntries(
  messages: ReadonlyArray<ComposerPromptHistoryMessage>,
): ComposerPromptHistoryEntry[] {
  const entries: ComposerPromptHistoryEntry[] = []
  for (const message of messages) {
    if (message.role !== "user") continue
    // Automations and other agents send user-role messages; recall only what the user typed.
    if (resolveUserMessagePresentation(message).attribution !== null) continue
    const prompt = recallableComposerPrompt(message.text)
    if (prompt.length === 0) continue
    const entry = { id: message.id, prompt }
    const previous = entries[entries.length - 1]
    if (previous && previous.prompt === prompt) {
      entries[entries.length - 1] = entry
      continue
    }
    entries.push(entry)
  }
  return entries
}

function recall(entry: ComposerPromptHistoryEntry): ComposerPromptHistoryStep {
  return {
    position: { entryId: entry.id, recalled: entry.prompt },
    prompt: entry.prompt,
  }
}

export function stepComposerPromptHistory(input: {
  readonly direction: "backward" | "forward"
  readonly entries: ReadonlyArray<ComposerPromptHistoryEntry>
  readonly position: ComposerPromptHistoryPosition | null
  readonly currentPrompt: string
}): ComposerPromptHistoryStep | null {
  const { entries, position, currentPrompt } = input
  const activeIndex = position && position.recalled === currentPrompt ? findActive(entries, position) : -1

  if (input.direction === "backward") {
    if (activeIndex < 0 && currentPrompt.length > 0) return null
    const entry = entries[activeIndex < 0 ? entries.length - 1 : activeIndex - 1]
    if (!entry) return null
    return recall(entry)
  }

  if (activeIndex < 0) return null
  const entry = entries[activeIndex + 1]
  if (!entry) return { position: null, prompt: "" }
  return recall(entry)
}
