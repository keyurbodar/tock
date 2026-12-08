import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react"
import { ArrowUp, Square } from "lucide-react"
import type { RunAttemptId, RunId } from "@tock/client/contracts/index"
import { preserveReadingPosition } from "@tock/client/lib/preserveReadingPosition"
import {
  CHAT_TIMELINE_ANCHOR_OFFSET,
  resolveDisclosureRevealScrollDelta,
} from "@tock/client/timeline/timelineScrollAnchoring"
import type { WorkGroupViewState } from "~/components/chat/Timeline"
import { channelToneName } from "~/lib/glyph"
import { cn } from "~/lib/utils"
import {
  abortThread,
  clearThreadDock,
  isThreadWorking,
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
import { toggleSetItem } from "./projection"
import { ScrollPill } from "./ScrollPill"
import type { DisclosureRevealTarget, OpenFileTarget, TranscriptCallbacks } from "./types"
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
 * - Virtualized `<CommittedList>` (T3 Code `@tock/client` projection, subscribes ONLY to committed state)
 * - Streaming `<LiveTurn>` (T3 Code `@tock/client` projection, subscribes ONLY to live state, 0 cascade into CommittedList)
 * - T3 Code disclosure scroll anchoring (`CHAT_TIMELINE_ANCHOR_OFFSET`, `resolveDisclosureRevealScrollDelta`, `preserveReadingPosition`)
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
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const columnRef = useRef<HTMLDivElement | null>(null)
  const stopPreservingRef = useRef<((() => void) & { readonly settle?: () => void }) | null>(null)
  const [lightbox, setLightbox] = useState<{
    readonly images: readonly LightboxImage[]
    readonly index: number
  } | null>(null)
  const scroller = useChatScroller(sessionId)
  const followingRef = useRef(scroller.following)
  followingRef.current = scroller.following

  const handleOpenImage = useCallback((src: string, alt: string) => {
    setLightbox({ images: [{ src, alt }], index: 0 })
  }, [])

  const setScrollRef = useCallback(
    (node: HTMLDivElement | null) => {
      scrollRef.current = node
      setScrollElement(node)
      scroller.attach(node)
    },
    [scroller.attach],
  )

  const setColumnRef = useCallback(
    (node: HTMLDivElement | null) => {
      columnRef.current = node
      scroller.attachContent(node)
    },
    [scroller.attachContent],
  )

  // Preserve reading line across container width changes when scrolled up (t3code preserveReadingPosition).
  useEffect(() => {
    if (!scrollElement) return
    const stop = preserveReadingPosition(scrollElement, () => !followingRef.current)
    stopPreservingRef.current = stop
    return () => {
      stop()
      if (stopPreservingRef.current === stop) stopPreservingRef.current = null
    }
  }, [scrollElement])

  const handleRowsResize = useCallback(() => {
    queueMicrotask(() => {
      stopPreservingRef.current?.settle?.()
      scroller.onContentResize()
    })
  }, [scroller.onContentResize])

  // t3code's preserveDisclosurePosition (apps/web/src/chat/transcript.tsx:307-332).
  const preserveDisclosure = useCallback(
    (anchorKey: string, reveal?: DisclosureRevealTarget) => {
      const column = columnRef.current
      const viewport = scrollRef.current
      if (!column || !viewport) return
      if (isThreadWorking(sessionId) && followingRef.current) return
      const escape = (val: string) =>
        typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(val) : val
      const anchorRow = column.querySelector<HTMLElement>(
        `[data-timeline-row-id="${escape(anchorKey)}"]`,
      )
      if (anchorRow) scroller.anchor(anchorRow)
      else scroller.releaseFollow()
      if (!reveal) return
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const col = columnRef.current
          const scrollerEl = scrollRef.current
          if (!col || !scrollerEl) return
          const row = col.querySelector<HTMLElement>(
            `[data-timeline-row-id="${escape(anchorKey)}"]`,
          )
          if (!row) return
          const entry = reveal.entryId
            ? row.querySelector<HTMLElement>(`[data-work-entry-id="${escape(reveal.entryId)}"]`)
            : null
          const content = reveal.contentKey
            ? col.querySelector<HTMLElement>(
                `[data-timeline-row-id="${escape(reveal.contentKey)}"]`,
              )
            : null
          const bounds = (entry ?? row).getBoundingClientRect()
          const viewportRect = scrollerEl.getBoundingClientRect()
          const delta = resolveDisclosureRevealScrollDelta({
            rowTop: bounds.top,
            rowBottom: content?.getBoundingClientRect().bottom ?? bounds.bottom,
            viewportTop: viewportRect.top,
            viewportBottom: viewportRect.bottom,
            composerOverlayHeight: parseFloat(getComputedStyle(col).paddingBottom) || 0,
            anchorOffset: CHAT_TIMELINE_ANCHOR_OFFSET,
          })
          scroller.reveal(delta)
        }),
      )
    },
    [scroller.anchor, scroller.releaseFollow, scroller.reveal, sessionId],
  )

  // Clear thread dock state when switching away or unmounting.
  useEffect(() => {
    return () => {
      clearThreadDock(sessionId)
    }
  }, [sessionId])

  // Shared WorkLog / TurnFold disclosure state across CommittedList and LiveTurn so
  // expanding a live step or thought persists seamlessly when the turn commits.
  const [expandedWorkGroupIds, setExpandedWorkGroupIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  )
  const [expandedRunIds, setExpandedRunIds] = useState<ReadonlySet<RunId>>(() => new Set())
  const [expandedAttemptIds, setExpandedAttemptIds] = useState<ReadonlySet<RunAttemptId>>(
    () => new Set(),
  )
  const workGroupViewStateRef = useRef<WorkGroupViewState>({
    scrollPositions: new Map(),
    expandedEntries: new Set(),
  })

  useEffect(() => {
    setExpandedWorkGroupIds(new Set())
    setExpandedRunIds(new Set())
    setExpandedAttemptIds(new Set())
    workGroupViewStateRef.current = {
      scrollPositions: new Map(),
      expandedEntries: new Set(),
    }
  }, [sessionId])

  const onToggleWorkGroup = useCallback(
    (groupId: string, rowId: string) => {
      preserveDisclosure(
        rowId,
        expandedWorkGroupIds.has(groupId) ? undefined : { contentKey: `${groupId}:details` },
      )
      setExpandedWorkGroupIds((prev) => toggleSetItem(prev, groupId))
    },
    [expandedWorkGroupIds, preserveDisclosure],
  )

  const onToggleTurnFold = useCallback(
    (runId: RunId) => {
      preserveDisclosure(`turn-fold:${runId}`)
      setExpandedRunIds((prev) => toggleSetItem(prev, runId))
    },
    [preserveDisclosure],
  )

  const onToggleAttemptFold = useCallback(
    (attemptId: string) => {
      preserveDisclosure(`attempt-fold:${attemptId}`)
      setExpandedAttemptIds((prev) => toggleSetItem(prev, attemptId as RunAttemptId))
    },
    [preserveDisclosure],
  )

  const onToggleWorkEntry = useCallback(
    (entryId: string, collapsed: boolean) => {
      if (typeof document === "undefined") return
      const escaped =
        typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape(entryId)
          : entryId
      const rowId = columnRef.current
        ?.querySelector(`[data-work-entry-id="${escaped}"]`)
        ?.closest("[data-timeline-row-id]")
        ?.getAttribute("data-timeline-row-id")
      if (rowId) preserveDisclosure(rowId, collapsed ? undefined : { entryId })
    },
    [preserveDisclosure],
  )

  const sharedDisclosure = useMemo(
    () => ({
      expandedWorkGroupIds,
      expandedRunIds,
      expandedAttemptIds,
      workGroupViewState: workGroupViewStateRef.current,
      onToggleWorkGroup,
      onToggleTurnFold,
      onToggleAttemptFold,
      onToggleWorkEntry,
    }),
    [
      expandedAttemptIds,
      expandedRunIds,
      expandedWorkGroupIds,
      onToggleAttemptFold,
      onToggleTurnFold,
      onToggleWorkEntry,
      onToggleWorkGroup,
    ],
  )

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
          ref={setColumnRef}
          data-timeline-column=""
          className="mx-auto flex w-full max-w-[var(--chat-content-max-width)] flex-col px-3 pt-14 pb-6 sm:px-5"
        >
          <CommittedList
            sessionId={sessionId}
            scrollRef={scrollRef}
            topPadding={56}
            disclosure={sharedDisclosure}
            renderMarkdown={renderMarkdown}
            renderSurface={renderSurface}
            onOpenFile={handleOpenFile}
            onOpenArtifact={handleOpenArtifact}
            onOpenThread={onOpenThread}
            onOpenImage={handleOpenImage}
            onPreserveDisclosure={preserveDisclosure}
            onRowsResize={handleRowsResize}
          />

          <LiveTurn
            sessionId={sessionId}
            disclosure={sharedDisclosure}
            renderMarkdown={renderMarkdown}
            renderSurface={renderSurface}
            onOpenFile={handleOpenFile}
            onOpenArtifact={handleOpenArtifact}
            onOpenThread={onOpenThread}
            onOpenImage={handleOpenImage}
            onPreserveDisclosure={preserveDisclosure}
            onContentChange={scroller.onContentResize}
          />

          <InteractiveCards sessionId={sessionId} onContentChange={scroller.onContentResize} />
        </div>
      </div>

      <div className="pointer-events-none relative z-10 flex justify-center">
        <div className="pointer-events-auto absolute -top-12">
          <ScrollPill
            visible={scroller.scrolledUp && !scroller.gliding}
            onClick={() => scroller.fastScrollToBottom()}
          />
        </div>
      </div>

      {renderComposer ? (
        renderComposer(sessionId)
      ) : (
        <div className="glass-composer-dock mx-auto w-full max-w-[var(--chat-content-max-width)] shrink-0 px-3 pt-1 pb-3 sm:px-5">
          <DefaultComposerFallback
            sessionId={sessionId}
            onSent={() => scroller.pinToEnd()}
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
