import { createSignal, For, Show } from "solid-js"
import { IconButton, Pressable } from "~/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogPanel, DialogTitle } from "~/components/ui/dialog"
import { Icon } from "~/components/ui/icon"
import {
  clearPageDataAttachment,
  formatPageDataForPrompt,
  pageDataAttachment,
  resolvePageDataWriteTo,
  type PageDataAttachment,
  type ParsedPageData,
} from "~/state/page-data"

function summarizeSelection(item: PageDataAttachment): string {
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

function buildContextRows(item: PageDataAttachment): ReadonlyArray<{ readonly label: string; readonly value: string }> {
  const ctx = item.pageContext
  return [
    { label: "Context mode", value: ctx?.mode ?? "view" },
    { label: "Context dirty", value: ctx?.dirty ? "Yes" : "No" },
    { label: "Context at", value: ctx?.scrollPosition ?? "top" },
    { label: "Context design system", value: ctx?.designSystem ?? "Default" },
    { label: "Context write to", value: resolvePageDataWriteTo(item) },
    { label: "Context warnings", value: String(ctx?.warnings ?? 0) },
    { label: "Context failures", value: String(ctx?.failures ?? 0) },
  ]
}

export function PageDataChip() {
  const [inspectOpen, setInspectOpen] = createSignal(false)

  const handleRemove = () => {
    setInspectOpen(false)
    clearPageDataAttachment()
  }

  return (
    <Show when={pageDataAttachment()}>
      {(item) => (
        <div class="mb-2 flex items-start" data-page-data-chip="">
          <div class="group/page-data relative flex max-w-80 min-w-52 items-start gap-2 rounded-xl border border-hairline bg-surface-1 p-2.5 shadow-sm transition-colors duration-fast hover:bg-fill-secondary">
            <Pressable
              class="flex min-w-0 flex-1 cursor-pointer flex-col gap-1 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-fill-accent"
              aria-label={`Inspect page data from ${item().title}`}
              onClick={() => setInspectOpen(true)}
            >
              <div class="flex min-w-0 items-center gap-1.5">
                <Icon name="file-text" class="size-3.5 shrink-0 text-secondary" />
                <span class="min-w-0 truncate text-body font-medium text-primary">{item().title}</span>
              </div>
              <p class="m-0 line-clamp-2 text-caption text-secondary wrap-anywhere">
                {summarizeSelection(item())}
              </p>
              <div class="mt-0.5 flex items-center gap-1.5 text-caption text-secondary">
                <span class="rounded-md bg-fill-secondary px-1.5 py-0.5 text-3xs font-medium text-secondary">
                  Page data
                </span>
              </div>
            </Pressable>
            <IconButton
              label="Remove page data"
              variant="ghost-muted"
              size="icon-xs"
              class="shrink-0"
              onClick={handleRemove}
            >
              <Icon name="x" class="size-3.5" />
            </IconButton>
          </div>

          <Dialog open={inspectOpen()} onOpenChange={(next) => setInspectOpen(next)}>
            <DialogContent class="max-w-lg">
              <DialogHeader>
                <DialogTitle>Page data.txt</DialogTitle>
              </DialogHeader>
              <DialogPanel>
                <div class="flex flex-col gap-4">
                  <pre class="m-0 max-h-64 overflow-auto rounded-xl border border-hairline bg-fill-secondary p-3 font-mono text-caption whitespace-pre-wrap break-words text-primary">
                    {formatPageDataForPrompt(item())}
                  </pre>

                  <div class="flex flex-col gap-2">
                    <h3 class="m-0 text-caption font-medium text-secondary">
                      What the page says you&apos;re looking at:
                    </h3>
                    <div class="overflow-hidden rounded-xl border border-hairline bg-surface-1">
                      <table class="w-full border-collapse text-caption">
                        <tbody>
                          <For each={buildContextRows(item())}>
                            {(row) => (
                              <tr class="border-b border-hairline last:border-b-0">
                                <th
                                  scope="row"
                                  class="w-44 bg-fill-secondary px-3 py-2 text-left font-medium text-secondary"
                                >
                                  {row.label}
                                </th>
                                <td class="px-3 py-2 font-mono text-primary wrap-anywhere">
                                  {row.value}
                                </td>
                              </tr>
                            )}
                          </For>
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </DialogPanel>
            </DialogContent>
          </Dialog>
        </div>
      )}
    </Show>
  )
}

export function PageDataBubbleChip(props: { data: ParsedPageData }) {
  const [inspectOpen, setInspectOpen] = createSignal(false)
  return (
    <div class="mb-1.5">
      <Pressable
        class="flex max-w-full cursor-pointer items-center gap-2 rounded-lg border border-hairline bg-surface-1 px-2.5 py-1.5 text-left transition-colors duration-fast hover:bg-fill-secondary focus-visible:ring-2 focus-visible:ring-fill-accent"
        aria-label={`Inspect page data from ${props.data.title}`}
        onClick={() => setInspectOpen(true)}
      >
        <Icon name="file-text" class="size-3.5 shrink-0 text-secondary" />
        <span class="min-w-0 flex-1 truncate text-caption font-medium text-primary">{props.data.title}</span>
        <span class="shrink-0 rounded-sm bg-fill-secondary px-1.5 py-0.5 text-3xs text-secondary">Page data</span>
      </Pressable>
      <Dialog open={inspectOpen()} onOpenChange={(next) => setInspectOpen(next)}>
        <DialogContent class="max-w-lg">
          <DialogHeader>
            <DialogTitle>Page data.txt</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <pre class="m-0 max-h-80 overflow-auto rounded-xl border border-hairline bg-fill-secondary p-3 font-mono text-caption whitespace-pre-wrap break-words text-primary">
              {props.data.raw}
            </pre>
          </DialogPanel>
        </DialogContent>
      </Dialog>
    </div>
  )
}
