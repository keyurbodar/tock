import { useCallback, useEffect, useState, type FormEvent, type KeyboardEvent } from "react"
import { ArrowUp, Square } from "lucide-react"
import { channelToneName } from "~/lib/glyph"
import { cn } from "~/lib/utils"
import {
  abortThread,
  clearThreadDock,
  sendMessage,
  useSessionById,
  useThreadLive,
} from "~/state/app-store"
import { useWorkspaceStore } from "~/state/workspace-store"
import { ChatHeader } from "./ChatHeader"
import { CommittedList } from "./CommittedList"
import { InteractiveCards } from "./InteractiveCards"
import { Lightbox, type LightboxImage } from "./Lightbox"
import { LiveTurn } from "./LiveTurn"
import { ScrollPill } from "./ScrollPill"
import type { OpenFileTarget, TranscriptCallbacks } from "./types"
import { useChatScroller } from "./useChatScroller"

export interface TranscriptProps extends TranscriptCallbacks {
  readonly sessionId: string
  readonly className?: string
}

function DefaultComposerFallback({
  sessionId,
  onSent,
}: {
  readonly sessionId: string
  readonly onSent: () => void
}) {
  const [text, setText] = useState("")
  const runActive = useThreadLive(sessionId).runActive

  const submit = () => {
    const trimmed = text.trim()
    if (!trimmed) return
    setText("")
    void sendMessage(sessionId, trimmed)
    onSent()
  }

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault()
    submit()
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault()
      submit()
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="glass-composer flex items-end gap-2 rounded-composer border border-line px-3.5 py-2.5"
    >
      <textarea
        rows={1}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder="Message…"
        aria-label="Message input"
        className="max-h-40 min-h-6 flex-1 resize-none bg-transparent text-body text-primary placeholder:text-muted focus:outline-none"
      />
      {runActive && !text.trim() ? (
        <button
          type="button"
          onClick={() => void abortThread(sessionId)}
          aria-label="Stop generation"
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-fill-control text-primary transition-colors duration-snap hover:bg-fill-control-hover"
        >
          <Square className="size-3 fill-current" />
        </button>
      ) : (
        <button
          type="submit"
          disabled={!text.trim()}
          aria-label="Send message"
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-fill-primary text-on-primary transition-colors duration-snap hover:bg-fill-primary-hover disabled:opacity-disabled"
        >
          <ArrowUp className="size-4" />
        </button>
      )}
    </form>
  )
}

/**
 * Full chat transcript surface:
 * - Frosted `.glass-header` top bar
 * - `[data-tone={tone}]` channel color scope for Duet bubbles
 * - Virtualized `<CommittedList>` (subscribes ONLY to committed state)
 * - Streaming `<LiveTurn>` (subscribes ONLY to live state, 0 cascade into CommittedList)
 * - `<InteractiveCards>` for pending questions, approvals, and secret requests
 * - Floating frosted `<ScrollPill>` when scrolled up
 * - Bottom `.glass-composer-dock` rendering `renderComposer(sessionId)`
 */
export function Transcript({
  sessionId,
  renderMarkdown,
  renderComposer,
  renderSurface,
  onOpenFile,
  onOpenArtifact,
  onOpenThread,
  className,
}: TranscriptProps) {
  const session = useSessionById(sessionId)
  const tone = channelToneName(session?.meta?.tone, sessionId)

  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null)
  const [lightbox, setLightbox] = useState<{ readonly images: readonly LightboxImage[]; readonly index: number } | null>(null)
  const scroller = useChatScroller(sessionId)

  const handleOpenImage = useCallback((src: string, alt: string) => {
    setLightbox({ images: [{ src, alt }], index: 0 })
  }, [])

  const setScrollRef = useCallback(
    (node: HTMLDivElement | null) => {
      setScrollElement(node)
      scroller.attach(node)
    },
    [scroller.attach],
  )

  // Clear thread dock state when switching away or unmounting.
  useEffect(() => {
    return () => {
      clearThreadDock(sessionId)
    }
  }, [sessionId])

  const handleOpenFile = useCallback(
    (file: OpenFileTarget) => {
      if (onOpenFile) {
        onOpenFile(file)
        return
      }
      useWorkspaceStore.getState().openFileTab({
        id: file.id,
        title: file.title ?? file.path ?? "File",
        filePath: file.path,
        fileUrl: file.url,
        mime: file.mime,
      })
    },
    [onOpenFile],
  )

  const handleOpenArtifact = useCallback(
    (artifactId: string, title?: string) => {
      if (onOpenArtifact) {
        onOpenArtifact(artifactId, title)
        return
      }
      useWorkspaceStore.getState().openArtifactTab(artifactId, title)
    },
    [onOpenArtifact],
  )

  return (
    <section
      data-tone={tone}
      className={cn(
        "relative flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-page",
        className,
      )}
    >
      <ChatHeader sessionId={sessionId} onNavigateThread={onOpenThread} />

      <div
        ref={setScrollRef}
        onScroll={scroller.onScroll}
        data-timeline-viewport=""
        className="tk-scroll relative min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        <div
          ref={scroller.attachContent}
          data-timeline-column=""
          className="mx-auto flex w-full max-w-[var(--chat-content-max-width)] flex-col px-3 pb-6 sm:px-5"
        >
          <CommittedList
            sessionId={sessionId}
            scrollElement={scrollElement}
            topPadding={56}
            renderMarkdown={renderMarkdown}
            renderSurface={renderSurface}
            onOpenFile={handleOpenFile}
            onOpenArtifact={handleOpenArtifact}
            onOpenThread={onOpenThread}
            onOpenImage={handleOpenImage}
            onRowCountChange={scroller.pinToEnd}
          />

          <LiveTurn
            sessionId={sessionId}
            renderMarkdown={renderMarkdown}
            onOpenFile={handleOpenFile}
            onOpenArtifact={handleOpenArtifact}
            onOpenThread={onOpenThread}
            onOpenImage={handleOpenImage}
            onContentChange={scroller.pinToEnd}
          />

          <InteractiveCards
            sessionId={sessionId}
            onContentChange={scroller.pinToEnd}
          />
        </div>
      </div>

      <div className="pointer-events-none relative z-10 flex justify-center">
        <div className="pointer-events-auto absolute -top-12">
          <ScrollPill
            visible={scroller.scrolledUp}
            onClick={() => scroller.scrollToBottom("smooth")}
          />
        </div>
      </div>

      {renderComposer ? (
        renderComposer(sessionId)
      ) : (
        <div className="glass-composer-dock mx-auto w-full max-w-[var(--chat-content-max-width)] shrink-0 px-3 pt-1 pb-3 sm:px-5">
          <DefaultComposerFallback
            sessionId={sessionId}
            onSent={() => scroller.scrollToBottom("auto")}
          />
        </div>
      )}

      {lightbox && (
        <Lightbox
          images={lightbox.images}
          index={lightbox.index}
          onClose={() => setLightbox(null)}
          onIndexChange={(next) => setLightbox((cur) => (cur ? { ...cur, index: next } : null))}
        />
      )}
    </section>
  )
}
