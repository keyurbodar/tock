import type { PageDataPayload } from "@tock/artifact-runtime"
import { createSignal, type Accessor } from "solid-js"
import { toast } from "~/components/ui/toast"

export interface PageDataAttachment extends PageDataPayload {
  readonly id: string
  readonly capturedAt: number
}

const SELECTION_KIND_LABELS: Record<PageDataAttachment["selectionKind"], string> = {
  text: "Selected text",
  element: "Selected element",
  provenance: "Data provenance",
}

let seq = 0

function createAttachmentId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID()
  }
  seq += 1
  return `page-data-${Date.now()}-${seq}`
}

const [attachment, setAttachment] = createSignal<PageDataAttachment | null>(null)

export const pageDataAttachment: Accessor<PageDataAttachment | null> = attachment

export function setPageDataAttachment(payload: PageDataPayload): PageDataAttachment {
  const previous = attachment()
  const next: PageDataAttachment = {
    ...payload,
    id: createAttachmentId(),
    capturedAt: Date.now(),
  }
  setAttachment(next)
  if (previous !== null) {
    toast({
      type: "info",
      title: `The page data on your next message was replaced with new data from "${payload.title}".`,
    })
  }
  return next
}

export function clearPageDataAttachment(): void {
  setAttachment(null)
}

export function resolvePageDataWriteTo(item: PageDataAttachment): string {
  if (item.writeTo) return item.writeTo
  if (item.slug) return `artifacts/${item.slug}`
  if (item.artifactId) return `artifacts/${item.artifactId}`
  return item.title
}

export function formatPageDataForPrompt(item: PageDataAttachment): string {
  const lines: string[] = [
    `WriteTo: ${resolvePageDataWriteTo(item)}`,
    "From the viewer's page:",
    `Kind: ${SELECTION_KIND_LABELS[item.selectionKind]}`,
    `Source page: ${item.kind}`,
    `In the page: ${item.title}`,
  ]
  if (item.selector) {
    lines.push(`In the page's files: Inside ${item.selector}`)
  }
  if (item.text) {
    lines.push(`Text: ${item.text}`)
  }
  if (item.sources && item.sources.length > 0) {
    lines.push(`Sources: ${item.sources.join(", ")}`)
  }
  if (item.box || item.visible !== undefined || item.childCount !== undefined) {
    const parts: string[] = []
    if (item.visible !== undefined) parts.push(`visible=${item.visible}`)
    if (item.childCount !== undefined) parts.push(`children=${item.childCount}`)
    if (item.box) parts.push(`box=${Math.round(item.box.w)}x${Math.round(item.box.h)}px`)
    lines.push(`Element diagnostics: ${parts.join(", ")}`)
  }
  return lines.join("\n")
}
