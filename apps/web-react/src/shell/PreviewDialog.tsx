import { keepPreviousData, useQuery } from "@tanstack/react-query"
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  File,
  FileText,
  Image as ImageIcon,
  ListChecks,
  Sparkles,
  X,
} from "lucide-react"
import { useEffect, type ReactNode } from "react"
import { Button, buttonClass, IconButton } from "~/components/ui/button"
import { Dialog, DialogClose, DialogPopup, DialogTitle } from "~/components/ui/dialog"
import { ScrollArea } from "~/components/ui/scroll-area"
import { useArtifactDetailQuery, useWorkspaceFileQuery } from "~/state/queries"
import { useWorkspaceStore, type RightSidebarTab } from "~/state/workspace-store"

export interface PreviewDialogProps {
  readonly renderMarkdown?: (markdown: string) => ReactNode
}

function artifactUrlFor(
  id: string,
  cacheKey?: string | number,
): string {
  const base = `/api/artifacts/${encodeURIComponent(id)}`
  return cacheKey ? `${base}?r=${encodeURIComponent(String(cacheKey))}` : base
}

function isImageTab(tab: RightSidebarTab): boolean {
  if (tab.fileKind === "image" || tab.mime?.startsWith("image/")) return true
  const target = tab.filePath || tab.fileUrl || tab.title
  return /\.(png|jpe?g|gif|webp|svg|avif|ico)$/i.test(target)
}

function isPdfTab(tab: RightSidebarTab): boolean {
  if (tab.fileKind === "pdf" || tab.mime === "application/pdf") return true
  const target = tab.filePath || tab.fileUrl || tab.title
  return /\.pdf$/i.test(target)
}

function isVideoTab(tab: RightSidebarTab): boolean {
  if (tab.fileKind === "video" || tab.mime?.startsWith("video/")) return true
  const target = tab.filePath || tab.fileUrl || tab.title
  return /\.(mp4|mov|webm|m4v)$/i.test(target)
}

function isMarkdownFile(tab: RightSidebarTab): boolean {
  if (tab.mime === "text/markdown") return true
  const target = tab.filePath || tab.title
  return /\.(md|markdown|mdx)$/i.test(target)
}

function isTextTab(tab: RightSidebarTab): boolean {
  if (tab.filePath) return true
  if (
    tab.mime?.startsWith("text/") ||
    tab.mime?.includes("json") ||
    tab.mime?.includes("javascript") ||
    tab.mime?.includes("xml")
  ) {
    return true
  }
  const target = tab.fileUrl || tab.title
  return /\.(md|markdown|txt|json|ts|tsx|js|jsx|py|rs|go|html?|css|ya?ml|toml|sql|sh|csv|xml|log)$/i.test(
    target,
  )
}

function TabIcon({ tab, className }: { readonly tab: RightSidebarTab; readonly className?: string }) {
  if (tab.kind === "artifact") return <Sparkles className={className} />
  if (tab.kind === "task") return <ListChecks className={className} />
  if (isImageTab(tab)) return <ImageIcon className={className} />
  if (isPdfTab(tab) || isMarkdownFile(tab)) return <FileText className={className} />
  return <File className={className} />
}

function usePeekFileTextQuery(url: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["files", "text", url ?? ""],
    enabled: Boolean(url) && enabled,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<string> => {
      const resp = await fetch(url!, { credentials: "same-origin" })
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
      return resp.text()
    },
  })
}

function PeekArtifactBody({
  artifactId,
  title,
}: {
  readonly artifactId: string
  readonly title: string
}) {
  const detailQuery = useArtifactDetailQuery(artifactId)
  const cacheKey = `${detailQuery.data?.publishedVersion ?? 0}-${detailQuery.data?.updatedAt ?? 0}`
  const src = artifactUrlFor(artifactId, cacheKey)

  return (
    <iframe
      src={src}
      title={title}
      sandbox="allow-scripts allow-forms"
      referrerPolicy="no-referrer"
      className="block size-full border-0 bg-page"
    />
  )
}

function TextFilePreview({
  tab,
  renderMarkdown,
}: {
  readonly tab: RightSidebarTab
  readonly renderMarkdown?: (markdown: string) => ReactNode
}) {
  const workspaceQuery = useWorkspaceFileQuery(tab.filePath)
  const storedTextQuery = usePeekFileTextQuery(
    tab.fileUrl,
    !tab.filePath && Boolean(tab.fileUrl),
  )

  const content = tab.filePath ? workspaceQuery.data : storedTextQuery.data
  const loading = tab.filePath
    ? workspaceQuery.isPending && workspaceQuery.data === undefined
    : Boolean(tab.fileUrl) &&
      storedTextQuery.isPending &&
      storedTextQuery.data === undefined
  const error = tab.filePath
    ? workspaceQuery.error
      ? "Unable to load file preview."
      : workspaceQuery.data === null
        ? "File not found in workspace."
        : null
    : storedTextQuery.error
      ? "Unable to load file preview."
      : !tab.fileUrl
        ? "No preview available for this file."
        : null

  if (loading) {
    return (
      <div className="flex flex-col gap-2.5 p-6">
        <i className="h-4 w-[42%] animate-skeleton rounded-md bg-fill-ghost-hover" />
        <i className="h-3.5 w-[88%] animate-skeleton rounded-md bg-fill-ghost-hover" />
        <i className="h-3.5 w-[76%] animate-skeleton rounded-md bg-fill-ghost-hover" />
        <i className="h-3.5 w-[64%] animate-skeleton rounded-md bg-fill-ghost-hover" />
      </div>
    )
  }

  if (error) {
    return (
      <div className="grid h-full place-items-center p-8 text-center">
        <div className="flex flex-col items-center gap-2">
          <File className="size-7 text-muted" />
          <p className="m-0 text-body text-secondary">{error}</p>
        </div>
      </div>
    )
  }

  if (isMarkdownFile(tab) && renderMarkdown) {
    return (
      <ScrollArea className="h-full">
        <div className="chat-markdown px-6 py-5 text-body text-primary">
          {renderMarkdown(content ?? "")}
        </div>
      </ScrollArea>
    )
  }

  return (
    <ScrollArea className="h-full">
      <pre className="m-0 p-5 font-mono text-code leading-relaxed whitespace-pre-wrap break-words text-primary">
        {content ?? ""}
      </pre>
    </ScrollArea>
  )
}

export function PreviewDialog({ renderMarkdown }: PreviewDialogProps) {
  const quickPeek = useWorkspaceStore((s) => s.quickPeek)
  const closeQuickPeek = useWorkspaceStore((s) => s.closeQuickPeek)
  const stepQuickPeek = useWorkspaceStore((s) => s.stepQuickPeek)
  const openRightTab = useWorkspaceStore((s) => s.openRightTab)

  const items = quickPeek?.items ?? []
  const isOpen = Boolean(quickPeek && items.length > 0)
  const currentIndex = quickPeek?.index ?? 0
  const currentItem = items[currentIndex]
  const canStep = items.length > 1

  const promoteToTab = () => {
    if (!currentItem) return
    openRightTab(currentItem)
    closeQuickPeek()
  }

  useEffect(() => {
    if (!isOpen || !canStep) return
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target
      if (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault()
        stepQuickPeek(-1)
      } else if (e.key === "ArrowRight") {
        e.preventDefault()
        stepQuickPeek(1)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [isOpen, canStep, stepQuickPeek])

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(next) => {
        if (!next) closeQuickPeek()
      }}
    >
      <DialogPopup
        showCloseButton={false}
        className="h-[min(82dvh,720px)] max-w-3xl overflow-hidden p-0"
      >
        {currentItem && (
          <div className="flex h-full min-h-0 flex-col">
            <header className="flex flex-none items-center gap-2 border-b border-hairline bg-surface-1 px-4 py-2.5">
              <span className="grid size-7 shrink-0 place-items-center rounded-md bg-neutral text-secondary">
                <TabIcon tab={currentItem} className="size-4" />
              </span>

              <div className="flex min-w-0 flex-1 items-baseline gap-2">
                <DialogTitle className="min-w-0 truncate text-body font-header text-primary">
                  {currentItem.title}
                </DialogTitle>
                {currentItem.subtitle && (
                  <span className="hidden shrink-0 text-caption text-muted sm:inline">
                    {currentItem.subtitle}
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {items.length > 0 && (
                  <span className="me-1 text-caption text-secondary tabular-nums">
                    {currentIndex + 1} of {items.length}
                  </span>
                )}
                <IconButton
                  variant="ghost-muted"
                  size="icon-xs"
                  label="Previous item"
                  disabled={!canStep}
                  onClick={() => stepQuickPeek(-1)}
                >
                  <ChevronLeft className="size-4" />
                </IconButton>
                <IconButton
                  variant="ghost-muted"
                  size="icon-xs"
                  label="Next item"
                  disabled={!canStep}
                  onClick={() => stepQuickPeek(1)}
                >
                  <ChevronRight className="size-4" />
                </IconButton>
                <Button
                  size="xs"
                  variant="secondary"
                  className="ms-1.5 gap-1"
                  onClick={promoteToTab}
                >
                  <ExternalLink className="size-3.5" />
                  Open
                </Button>
                <DialogClose
                  aria-label="Close quick preview"
                  className={buttonClass("ghost", "icon-xs", "ms-0.5")}
                >
                  <X className="size-4" />
                </DialogClose>
              </div>
            </header>

            <div className="min-h-0 flex-1 overflow-hidden bg-surface-0">
              {currentItem.kind === "artifact" && currentItem.artifactId ? (
                <PeekArtifactBody
                  artifactId={currentItem.artifactId}
                  title={currentItem.title}
                />
              ) : isImageTab(currentItem) && currentItem.fileUrl ? (
                <div className="grid size-full place-items-center overflow-auto p-6">
                  <img
                    src={currentItem.fileUrl}
                    alt={currentItem.title}
                    className="max-h-full max-w-full rounded-lg object-contain shadow-md"
                  />
                </div>
              ) : isPdfTab(currentItem) && currentItem.fileUrl ? (
                <iframe
                  src={currentItem.fileUrl}
                  title={currentItem.title}
                  className="block size-full border-0 bg-page"
                />
              ) : isVideoTab(currentItem) && currentItem.fileUrl ? (
                <div className="grid size-full place-items-center overflow-auto p-6">
                  <video
                    src={currentItem.fileUrl}
                    controls
                    className="max-h-full max-w-full rounded-lg shadow-md"
                  />
                </div>
              ) : isTextTab(currentItem) ? (
                <TextFilePreview tab={currentItem} renderMarkdown={renderMarkdown} />
              ) : (
                <div className="grid h-full place-items-center p-8 text-center">
                  <div className="flex flex-col items-center gap-2.5">
                    <span className="grid size-12 place-items-center rounded-xl bg-surface-1 text-secondary shadow-card-ring">
                      <TabIcon tab={currentItem} className="size-6" />
                    </span>
                    <p className="m-0 text-body font-control text-primary">
                      {currentItem.title}
                    </p>
                    {currentItem.subtitle && (
                      <p className="m-0 text-footnote text-secondary">
                        {currentItem.subtitle}
                      </p>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      className="mt-2"
                      onClick={promoteToTab}
                    >
                      Open in tab
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </DialogPopup>
    </Dialog>
  )
}
