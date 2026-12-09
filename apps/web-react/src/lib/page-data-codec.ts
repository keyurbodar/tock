import type { PageDataPayload } from "@kiko/artifact-runtime"

export interface PageDataAttachment extends PageDataPayload {
  readonly id: string
  readonly capturedAt: number
}

export interface ParsedPageData {
  readonly title: string
  readonly kindLabel: string
  readonly summary: string
  readonly raw: string
}

const SELECTION_KIND_LABELS: Record<PageDataPayload["selectionKind"], string> = {
  text: "Selected text",
  element: "Selected element",
  provenance: "Data provenance",
}

export function resolvePageDataWriteTo(item: Pick<PageDataPayload, "writeTo" | "slug" | "artifactId" | "title">): string {
  if (item.writeTo) return item.writeTo
  if (item.slug) return `artifacts/${item.slug}`
  if (item.artifactId) return `artifacts/${item.artifactId}`
  return item.title
}

export function formatPageDataForPrompt(item: PageDataPayload): string {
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

const PAGE_DATA_PREFIX = "[Page data]\n"

export function splitPageData(input: string): { readonly pageData: ParsedPageData | null; readonly text: string } {
  if (!input.startsWith(PAGE_DATA_PREFIX)) return { pageData: null, text: input }
  const splitIdx = input.indexOf("\n\n", PAGE_DATA_PREFIX.length)
  const rawBlock = splitIdx === -1 ? input.slice(PAGE_DATA_PREFIX.length) : input.slice(PAGE_DATA_PREFIX.length, splitIdx)
  const rest = splitIdx === -1 ? "" : input.slice(splitIdx + 2)
  const lines = rawBlock.split("\n")
  let title = "Page data"
  let kindLabel = "Selected element"
  let selector = ""
  let excerpt = ""
  for (const line of lines) {
    if (line.startsWith("In the page: ")) title = line.slice("In the page: ".length).trim() || title
    else if (line.startsWith("Kind: ")) kindLabel = line.slice("Kind: ".length).trim() || kindLabel
    else if (line.startsWith("In the page's files: Inside ")) selector = line.slice("In the page's files: Inside ".length).trim()
    else if (line.startsWith("Text: ")) excerpt = line.slice("Text: ".length).trim()
  }
  const summary = excerpt ? `${kindLabel}: "${excerpt}"` : selector ? `${kindLabel}: ${selector}` : kindLabel
  return {
    pageData: { title, kindLabel, summary, raw: rawBlock },
    text: rest,
  }
}
