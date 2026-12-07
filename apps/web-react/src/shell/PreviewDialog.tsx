import { Dialog } from "@base-ui/react/dialog"
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  File,
  FileCode2,
  FileText,
  Image as ImageIcon,
  PanelRightOpen,
  Sparkles,
  X,
} from "lucide-react"
import { useEffect, type ReactNode } from "react"
import {
  useArtifactDetailQuery,
  useWorkspaceFileQuery,
} from "~/state/queries"
import { useWorkspaceStore, type RightSidebarTab } from "~/state/workspace-store"
import { fileKindFromName } from "~/state/workspace-tree"
import {
  artifactUrlFor,
  isMarkdownFile,
  useStoredFileTextQuery,
} from "./ArtifactViewerTab"

export interface PreviewDialogProps {
  readonly renderMarkdown?: (markdown: string) => ReactNode
}

function PeekArtifactBody({ artifactId, title }: { readonly artifactId: string; readonly title: string }) {
  const detailQuery = useArtifactDetailQuery(artifactId)
  const cacheKey = `${detailQuery.data?.publishedVersion ?? 0}-${detailQuery.data?.updatedAt ?? 0}`
  const src = artifactUrlFor(artifactId, null, cacheKey)

  return (
    <iframe
      title={title}
      src={src}
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
      className="h-full w-full border-0 bg-surface-0"
    />
  )
}

function PeekFileBody({
  item,
  renderMarkdown,
}: {
  readonly item: RightSidebarTab
  readonly renderMarkdown?: (markdown: string) => ReactNode
}) {
  const kind = item.fileKind ?? fileKindFromName(item.title, item.mime)
  const isMd = isMarkdownFile(item.title, item.mime)
  const isMedia = kind === "image" || kind === "pdf" || kind === "video"

  const workspaceQuery = useWorkspaceFileQuery(item.filePath)
  const storedTextQuery = useStoredFileTextQuery(
    item.fileUrl,
    !item.filePath && Boolean(item.fileUrl) && !isMedia,
  )

  const content = item.filePath ? workspaceQuery.data : storedTextQuery.data
  const initialLoading = item.filePath
    ? workspaceQuery.isPending && workspaceQuery.data === undefined
    : !isMedia && Boolean(item.fileUrl) && storedTextQuery.isPending && storedTextQuery.data === undefined
  const error = item.filePath ? workspaceQuery.error : storedTextQuery.error

  if (kind === "image" && item.fileUrl) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <img
          src={item.fileUrl}
          alt={item.title}
          className="max-h-full max-w-full rounded-xl border border-hairline object-contain"
        />
      </div>
    )
  }

  if (kind === "pdf" && item.fileUrl) {
    return (
      <iframe
        src={item.fileUrl}
        title={item.title}
        className="h-full w-full border-0 bg-surface-0"
      />
    )
  }

  if (kind === "video" && item.fileUrl) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <video
          src={item.fileUrl}
          controls
          className="max-h-full max-w-full rounded-xl border border-hairline"
        />
      </div>
    )
  }

  if (initialLoading) {
    return (
      <div className="flex flex-col gap-2.5 p-6">
        <div className="h-4 w-2/3 animate-skeleton rounded bg-fill-control" />
        <div className="h-4 w-1/2 animate-skeleton rounded bg-fill-control" />
        <div className="h-4 w-5/6 animate-skeleton rounded bg-fill-control" />
      </div>
    )
  }

  if (error) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-1.5 p-6 text-center">
        <p className="text-footnote font-medium text-danger">Couldn’t load preview</p>
        <p className="text-caption text-muted">
          {error instanceof Error ? error.message : String(error)}
        </p>
      </div>
    )
  }

  if (typeof content === "string") {
    if (isMd && renderMarkdown) {
      return (
        <div className="tk-scroll h-full overflow-auto p-6">
          <div className="chat-markdown mx-auto max-w-3xl text-body text-primary">
            {renderMarkdown(content)}
          </div>
        </div>
      )
    }
    return (
      <div className="tk-scroll h-full overflow-auto p-5">
        <pre className="m-0 font-mono text-code leading-relaxed whitespace-pre-wrap break-words text-primary">
          <code>{content}</code>
        </pre>
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
      <File className="size-7 text-muted" />
      <p className="text-footnote font-medium text-primary">{item.title}</p>
      <p className="text-caption text-muted">Preview unavailable for this file.</p>
    </div>
  )
}

export function PreviewDialog({ renderMarkdown }: PreviewDialogProps) {
  const quickPeek = useWorkspaceStore((s) => s.quickPeek)
  const closeQuickPeek = useWorkspaceStore((s) => s.closeQuickPeek)
  const stepQuickPeek = useWorkspaceStore((s) => s.stepQuickPeek)
  const openRightTab = useWorkspaceStore((s) => s.openRightTab)

  const open = quickPeek !== null
  const current = quickPeek ? quickPeek.items[quickPeek.index] : undefined
  const total = quickPeek?.items.length ?? 0
  const index = quickPeek?.index ?? 0

  useEffect(() => {
    if (!open || total <= 1) return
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
  }, [open, total, stepQuickPeek])

  const externalHref =
    current?.kind === "artifact" && current.artifactId
      ? artifactUrlFor(current.artifactId, null)
      : current?.fileUrl

  const handleOpenInTab = () => {
    if (!current) return
    openRightTab(current)
    closeQuickPeek()
  }

  const fileKind = current ? (current.fileKind ?? fileKindFromName(current.title, current.mime)) : "other"

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) closeQuickPeek()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="dialog-backdrop fixed inset-0 z-50 transition-opacity duration-fast" />
        <Dialog.Popup className="glass-dialog fixed top-1/2 left-1/2 z-50 flex h-[min(82vh,760px)] w-[min(92vw,960px)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden border border-hairline text-primary outline-none">
          {/* Header */}
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-hairline px-4 py-2.5">
            <div className="flex min-w-0 items-center gap-2">
              {current?.kind === "artifact" ? (
                <Sparkles className="size-4 shrink-0 text-accent" />
              ) : fileKind === "image" ? (
                <ImageIcon className="size-4 shrink-0 text-tint-blue" />
              ) : fileKind === "code" ? (
                <FileCode2 className="size-4 shrink-0 text-tint-orange" />
              ) : (
                <FileText className="size-4 shrink-0 text-secondary" />
              )}
              <div className="flex min-w-0 flex-col">
                <Dialog.Title className="truncate text-footnote font-semibold text-primary">
                  {current?.title ?? "Preview"}
                </Dialog.Title>
                {current?.subtitle && (
                  <Dialog.Description className="truncate text-2xs text-muted">
                    {current.subtitle}
                  </Dialog.Description>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {total > 1 && (
                <div className="flex items-center gap-0.5 rounded-lg border border-hairline bg-surface-1 px-1 py-0.5">
                  <button
                    type="button"
                    onClick={() => stepQuickPeek(-1)}
                    title="Previous (←)"
                    aria-label="Previous item"
                    className="flex size-6 items-center justify-center rounded-md text-secondary hover:bg-fill-ghost-hover hover:text-primary"
                  >
                    <ChevronLeft className="size-3.5" />
                  </button>
                  <span className="px-1 text-2xs text-muted tabular-nums">
                    {index + 1} / {total}
                  </span>
                  <button
                    type="button"
                    onClick={() => stepQuickPeek(1)}
                    title="Next (→)"
                    aria-label="Next item"
                    className="flex size-6 items-center justify-center rounded-md text-secondary hover:bg-fill-ghost-hover hover:text-primary"
                  >
                    <ChevronRight className="size-3.5" />
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={handleOpenInTab}
                className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-fill-primary px-2.5 text-caption font-medium text-on-primary transition-colors hover:bg-fill-primary-hover"
              >
                <PanelRightOpen className="size-3.5" />
                <span>Open in tab</span>
              </button>

              {externalHref && (
                <a
                  href={externalHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Open in new tab"
                  aria-label="Open in new tab"
                  className="flex size-7 items-center justify-center rounded-lg text-secondary hover:bg-fill-ghost-hover hover:text-primary"
                >
                  <ExternalLink className="size-3.5" />
                </a>
              )}

              <Dialog.Close
                aria-label="Close quick peek"
                className="flex size-7 items-center justify-center rounded-lg text-muted hover:bg-fill-ghost-hover hover:text-primary"
              >
                <X className="size-4" />
              </Dialog.Close>
            </div>
          </div>

          {/* Content */}
          <div className="min-h-0 flex-1 overflow-hidden bg-surface-0">
            {current?.kind === "artifact" && current.artifactId ? (
              <PeekArtifactBody artifactId={current.artifactId} title={current.title} />
            ) : current ? (
              <PeekFileBody item={current} renderMarkdown={renderMarkdown} />
            ) : null}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
