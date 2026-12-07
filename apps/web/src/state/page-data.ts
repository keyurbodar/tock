import type { PageDataPayload } from "@tock/artifact-runtime"
import { createSignal, type Accessor } from "solid-js"
import { toast } from "~/components/ui/toast"
import {
  formatPageDataForPrompt,
  resolvePageDataWriteTo,
  splitPageData,
  type PageDataAttachment,
  type ParsedPageData,
} from "~/lib/page-data-codec"

export { formatPageDataForPrompt, resolvePageDataWriteTo, splitPageData, type PageDataAttachment, type ParsedPageData }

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
