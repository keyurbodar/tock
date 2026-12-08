import { keepPreviousData, useQuery } from "@tanstack/react-query"
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  File,
  FileText,
  Image as ImageIcon,
  ListChecks,
  Maximize2,
  Sparkles,
  X,
} from "lucide-react"
import { useEffect, useMemo, type ReactNode } from "react"
import { previewKind } from "~/chat/composer/preview-kind"
import { openLightbox, type LightboxItem } from "~/chat/lightbox-state"
import { AttachmentImage } from "~/components/chat/AttachmentImage"
import { AttachmentFilePreview } from "~/components/files/AttachmentFilePreview"
import { MediaVideoPlayer } from "~/components/media/MediaVideoPlayer"
import { Button, buttonClass, IconButton } from "~/components/ui/button"
import { Dialog, DialogClose, DialogPopup, DialogTitle } from "~/components/ui/dialog"
import { readMediaBlob } from "~/lib/mediaContent"
import { useArtifactDetailQuery, useWorkspaceFileQuery } from "~/state/queries"
import { useWorkspaceStore, type RightSidebarTab } from "~/state/workspace-store"

export interface PreviewDialogProps {
  readonly renderMarkdown?: (markdown: string) => ReactNode
}

function artifactUrlFor(id: string, cacheKey?: string | number): string {
  const base = `/api/artifacts/${encodeURIComponent(id)}`
  return cacheKey ? `${base}?r=${encodeURIComponent(String(cacheKey))}` : base
}

function fileNameOf(tab: RightSidebarTab): string {
  return tab.filePath || tab.title
}

function isImageTab(tab: RightSidebarTab): boolean {
  if (tab.fileKind === "image" || tab.mime?.startsWith("image/")) return true
  return previewKind(tab.filePath || tab.fileUrl || tab.title, tab.mime) === "image"
}

function isPdfTab(tab: RightSidebarTab): boolean {
  if (tab.fileKind === "pdf" || tab.mime === "application/pdf") return true
  return previewKind(tab.filePath || tab.fileUrl || tab.title, tab.mime) === "pdf"
}

function isVideoTab(tab: RightSidebarTab): boolean {
  if (tab.fileKind === "video" || tab.mime?.startsWith("video/")) return true
  return previewKind(tab.filePath || tab.fileUrl || tab.title, tab.mime) === "video"
}

function isMarkdownFile(tab: RightSidebarTab): boolean {
  if (tab.mime === "text/markdown") return true
  return previewKind(tab.filePath || tab.title, tab.mime) === "markdown"
}

function TabIcon({ tab, className }: { readonly tab: RightSidebarTab; readonly className?: string }) {
  if (tab.kind === "artifact") return <Sparkles className={className} />
  if (tab.kind === "task") return <ListChecks className={className} />
  if (isImageTab(tab)) return <ImageIcon className={className} />
  if (isPdfTab(tab) || isMarkdownFile(tab)) return <FileText className={className} />
  return <File className={className} />
}

function usePeekFileBlobQuery(url: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ["files", "blob", url ?? ""],
    enabled: Boolean(url) && enabled,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<Blob> => readMediaBlob(url!),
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

function PeekLoadingSkeleton() {
  return (
    <div className="flex flex-col gap-2.5 p-6">
      <i className="h-4 w-[42%] animate-skeleton rounded-md bg-fill-ghost-hover" />
      <i className="h-3.5 w-[88%] animate-skeleton rounded-md bg-fill-ghost-hover" />
      <i className="h-3.5 w-[76%] animate-skeleton rounded-md bg-fill-ghost-hover" />
      <i className="h-3.5 w-[64%] animate-skeleton rounded-md bg-fill-ghost-hover" />
    </div>
  )
}

function PeekFileBody({
  tab,
  onClose,
}: {
  readonly tab: RightSidebarTab
  readonly onClose: () => void
}) {
  const workspaceQuery = useWorkspaceFileQuery(tab.filePath)
  const remoteBlobQuery = usePeekFileBlobQuery(tab.fileUrl, !tab.filePath && Boolean(tab.fileUrl))

  const workspaceBlob = useMemo(() => {
    if (!tab.filePath || typeof workspaceQuery.data !== "string") return null
    return new Blob([workspaceQuery.data], { type: tab.mime ?? "text/plain" })
  }, [tab.filePath, tab.mime, workspaceQuery.data])

  const blob = tab.filePath ? workspaceBlob : (remoteBlobQuery.data ?? null)

  const objectUrl = useMemo(() => {
    if (!blob) return null
    return URL.createObjectURL(blob)
  }, [blob])

  useEffect(() => {
    if (!objectUrl) return
    return () => URL.revokeObjectURL(objectUrl)
  }, [objectUrl])

  const loading = tab.filePath
    ? workspaceQuery.isPending && workspaceQuery.data === undefined
    : Boolean(tab.fileUrl) && remoteBlobQuery.isPending && remoteBlobQuery.data === undefined

  const error = tab.filePath
    ? workspaceQuery.error
      ? "Unable to load file preview."
      : workspaceQuery.data === null
        ? "File not found in workspace."
        : null
    : remoteBlobQuery.error
      ? "Unable to load file preview."
      : !tab.fileUrl
        ? "No preview available for this file."
        : null

  if (loading) return <PeekLoadingSkeleton />

  if (error || !blob || !objectUrl) {
    return (
      <div className="grid h-full place-items-center p-8 text-center">
        <div className="flex flex-col items-center gap-2">
          <File className="size-7 text-muted" aria-hidden="true" />
          <p className="m-0 text-body text-secondary">{error ?? "Unable to load file preview."}</p>
        </div>
      </div>
    )
  }

  const name = fileNameOf(tab)
  const effectiveUrl = isPdfTab(tab) && tab.fileUrl ? tab.fileUrl : objectUrl

  return (
    <div className="flex h-full min-h-0 flex-col">
      <AttachmentFilePreview
        name={name}
        mimeType={tab.mime ?? (blob.type || undefined)}
        sizeBytes={blob.size}
        blob={blob}
        url={effectiveUrl}
        origin={tab.filePath ? "Workspace" : "File"}
        onClose={onClose}
      />
    </div>
  )
}

function PeekImageBody({
  tab,
  onExpand,
}: {
  readonly tab: RightSidebarTab
  readonly onExpand: (trigger: HTMLElement | null) => void
}) {
  return (
    <div className="relative flex size-full flex-col items-center justify-center overflow-auto bg-surface-0 p-6">
      <button
        type="button"
        onClick={(event) => onExpand(event.currentTarget)}
        aria-label={`Expand ${tab.title} in lightbox`}
        className="group relative flex max-h-full max-w-full cursor-zoom-in items-center justify-center rounded-lg outline-none focus-visible:shadow-focus"
      >
        <AttachmentImage
          name={fileNameOf(tab)}
          mimeType={tab.mime}
          src={tab.fileUrl}
          alt={tab.title}
          className="max-h-[calc(min(82dvh,720px)-6rem)] max-w-full rounded-lg object-contain shadow-md"
        />
        <span className="pointer-events-none absolute right-2.5 bottom-2.5 inline-flex items-center gap-1 rounded-full bg-scrim-control px-2.5 py-1 text-caption font-control text-on-scrim opacity-85 shadow-sm transition-opacity duration-fast group-hover:opacity-100">
          <Maximize2 className="size-3" aria-hidden="true" />
          Expand
        </span>
      </button>
    </div>
  )
}

export function PreviewDialog(_props: PreviewDialogProps) {
  const quickPeek = useWorkspaceStore((s) => s.quickPeek)
  const closeQuickPeek = useWorkspaceStore((s) => s.closeQuickPeek)
  const stepQuickPeek = useWorkspaceStore((s) => s.stepQuickPeek)
  const openRightTab = useWorkspaceStore((s) => s.openRightTab)

  const items = quickPeek?.items ?? []
  const isOpen = Boolean(quickPeek && items.length > 0)
  const currentIndex = quickPeek?.index ?? 0
  const currentItem = items[currentIndex]
  const canStep = items.length > 1

  const canExpandToLightbox = Boolean(
    currentItem && currentItem.kind !== "artifact" && currentItem.kind !== "task" && currentItem.fileUrl,
  )

  const promoteToTab = () => {
    if (!currentItem) return
    openRightTab(currentItem)
    closeQuickPeek()
  }

  const expandToLightbox = (trigger?: HTMLElement | null) => {
    if (!currentItem || !currentItem.fileUrl) return
    const expandable: { readonly tab: RightSidebarTab; readonly item: LightboxItem }[] = []
    for (const entry of items) {
      if (entry.kind === "artifact" || entry.kind === "task" || !entry.fileUrl) continue
      expandable.push({
        tab: entry,
        item: {
          id: entry.id,
          name: fileNameOf(entry),
          src: entry.fileUrl,
          mime: entry.mime,
        },
      })
    }
    if (expandable.length === 0) return
    const targetIdx = Math.max(
      0,
      expandable.findIndex((entry) => entry.tab.id === currentItem.id),
    )
    closeQuickPeek()
    openLightbox(
      expandable.map((entry) => entry.item),
      targetIdx,
      trigger ?? null,
    )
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
                {canExpandToLightbox && (
                  <IconButton
                    variant="ghost-muted"
                    size="icon-xs"
                    label="Expand in lightbox"
                    onClick={(event) => expandToLightbox(event.currentTarget)}
                  >
                    <Maximize2 className="size-3.5" />
                  </IconButton>
                )}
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
                <PeekImageBody tab={currentItem} onExpand={expandToLightbox} />
              ) : isVideoTab(currentItem) && currentItem.fileUrl ? (
                <div className="grid size-full place-items-center overflow-auto p-6">
                  <MediaVideoPlayer
                    src={currentItem.fileUrl}
                    label={currentItem.title}
                    preload="metadata"
                    autoPlay={false}
                    className="block max-h-full max-w-full text-center"
                    videoClassName="aspect-auto max-h-[calc(min(82dvh,720px)-6rem)] w-auto max-w-full rounded-lg border border-line shadow-md"
                  />
                </div>
              ) : currentItem.filePath || currentItem.fileUrl ? (
                <PeekFileBody tab={currentItem} onClose={closeQuickPeek} />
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
