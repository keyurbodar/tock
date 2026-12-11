import { ArrowDown01Icon, ArrowRight01Icon, Cancel01Icon, File02Icon } from "@hugeicons/core-free-icons"
import { AppIcon } from "~/components/ui/huge-icon"
import { useState } from "react"
import type { PageDataPayload } from "@kiko/artifact-runtime"
import { formatPageDataForPrompt, resolvePageDataWriteTo } from "~/lib/page-data-codec"
import { useWorkspaceStore } from "~/state/workspace-store"

function summarizeSelection(item: PageDataPayload): string {
  if (item.selectionKind === "text") {
    const snippet = (item.text ?? "").trim()
    return snippet ? `Selected text: "${snippet}"` : "Selected text"
  }
  if (item.selectionKind === "provenance") {
    const sourceLabel = item.sources && item.sources.length > 0 ? item.sources.join(", ") : item.selector
    if (sourceLabel && item.text) return `Provenance: ${sourceLabel} (${item.text})`
    if (sourceLabel) return `Provenance: ${sourceLabel}`
    return item.text ? `Provenance: ${item.text}` : "Data provenance"
  }
  if (item.selector) return `Element: ${item.selector}`
  if (item.text) return `Element: "${item.text}"`
  return "Selected element"
}

export function PageDataChip() {
  const pageData = useWorkspaceStore((s) => s.pageDataAttachment)
  const setPageDataAttachment = useWorkspaceStore((s) => s.setPageDataAttachment)
  const [expanded, setExpanded] = useState(false)

  if (!pageData) return null

  const handleDismiss = () => {
    setExpanded(false)
    setPageDataAttachment(null)
  }

  return (
    <div className="mb-2 flex flex-col gap-1.5" data-page-data-chip="">
      <div className="flex max-w-full items-start gap-2 rounded-xl border border-hairline bg-surface-1/80 p-2 shadow-sm">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          aria-label={`Inspect page data from ${pageData.title}`}
          className="flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-fill-accent"
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <AppIcon icon={File02Icon} className="size-3.5 shrink-0 text-secondary" aria-hidden="true" />
            <span className="min-w-0 truncate text-footnote font-medium text-primary">{pageData.title}</span>
            <span className="shrink-0 rounded-sm bg-fill-secondary px-1.5 py-px text-3xs font-medium text-secondary">
              Page data
            </span>
            {expanded ? (
              <AppIcon icon={ArrowDown01Icon} className="size-3 shrink-0 text-muted" aria-hidden="true" />
            ) : (
              <AppIcon icon={ArrowRight01Icon} className="size-3 shrink-0 text-muted" aria-hidden="true" />
            )}
          </div>
          <p className="m-0 line-clamp-1 text-caption text-secondary wrap-anywhere">
            {summarizeSelection(pageData)}
          </p>
        </button>

        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Remove page data"
          className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted transition-colors duration-fast hover:bg-fill-button-ghost-hover hover:text-primary"
        >
          <AppIcon icon={Cancel01Icon} className="size-3.5" aria-hidden="true" />
        </button>
      </div>

      {expanded ? (
        <div className="rounded-xl border border-hairline bg-surface-0/90 p-2.5">
          <div className="mb-1.5 flex items-center justify-between gap-2 text-3xs text-muted">
            <span className="font-mono truncate">{resolvePageDataWriteTo(pageData)}</span>
            <span>{pageData.kind}</span>
          </div>
          <pre className="m-0 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-caption text-secondary tk-scroll">
            {formatPageDataForPrompt(pageData)}
          </pre>
        </div>
      ) : null}
    </div>
  )
}
