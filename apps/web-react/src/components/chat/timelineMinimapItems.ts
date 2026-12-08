import type { MessagesTimelineRow } from "@tock/client/timeline/MessagesTimeline.logic"

export interface TimelineMinimapItem {
  readonly id: string
  readonly rowIndex: number
  readonly userText: string | null
  readonly assistantText: string | null
}

/** Port of t3code:apps/web/src/components/chat/timelineMinimapItems.ts. */
export function deriveTimelineMinimapItems(
  rows: ReadonlyArray<MessagesTimelineRow>,
): TimelineMinimapItem[] {
  const items: TimelineMinimapItem[] = []
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]
    if (row?.kind !== "message" || row.message.role !== "user") {
      continue
    }

    items.push({
      id: row.id,
      rowIndex: index,
      userText: row.message.text,
      assistantText: resolveFinalAssistantTextForTurn(rows, index),
    })
  }
  return items
}

function resolveFinalAssistantTextForTurn(
  rows: ReadonlyArray<MessagesTimelineRow>,
  userRowIndex: number,
): string | null {
  let finalAssistantText: string | null = null
  for (let index = userRowIndex + 1; index < rows.length; index += 1) {
    const row = rows[index]
    if (row?.kind !== "message") {
      continue
    }
    if (row.message.role === "user") {
      break
    }
    if (row.message.role === "assistant") {
      finalAssistantText = row.message.text ?? null
    }
  }
  return finalAssistantText
}

/** Strips markdown formatting into clean single-line preview text without loading remark/unified. */
export function markdownPlainText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^>\s?/gm, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/(^|[\s(])[*_~]+/g, "$1")
    .replace(/[*_~]+(?=[\s).,!?:;]|$)/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

function compactMinimapPreview(text: string | null | undefined): string | null {
  const compact = text?.replace(/\s+/g, " ").trim() ?? ""
  return compact.length > 0 ? compact : null
}

export function resolveTimelineMinimapPreview(
  item: TimelineMinimapItem | null,
): TimelineMinimapItem | null {
  return item === null
    ? null
    : {
        ...item,
        userText: compactMinimapPreview(item.userText),
        assistantText: compactMinimapPreview(
          item.assistantText === null ? null : markdownPlainText(item.assistantText.slice(0, 1_500)),
        ),
      }
}
