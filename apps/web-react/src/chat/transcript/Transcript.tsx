import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react"
import type { LegendListRef } from "@legendapp/list/react"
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
import { BOTTOM_THRESHOLD_PX, distanceFromBottom } from "./useChatScroller"

export interface TranscriptProps extends TranscriptCallbacks {
  readonly sessionId: string
  readonly className?: string
}

/**
 * T3 Code's TimelineListFooter (MessagesTimeline.tsx:165):
 * Observes footer growth (streaming `<LiveTurn>` & `<InteractiveCards>`) via ResizeObserver
 * so LegendList stays pinned to the bottom while following live output without touching committed items.
 */
function TimelineListFooter({
  onGrow,
  children,
}: {
  readonly onGrow: (() => void) | undefined
  readonly children: ReactNode
}) {
  const contentRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const content = contentRef.current
    if (!content || !onGrow || typeof ResizeObserver === "undefined") return
    let height = content.offsetHeight
    const observer = new ResizeObserver(() => {
      const next = content.offsetHeight
      if (next > height) onGrow()
      height = next
    })
    observer.observe(content)
    return () => observer.disconnect()
  }, [onGrow])

  return (
    <div
      ref={contentRef}
      className="mx-auto flex w-full max-w-[var(--chat-content-max-width)] flex-col px-3 pb-6 sm:px-5"
    >
      {children}
    </div>
  )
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
 * Full chat transcript surface built directly on T3 Code's `@legendapp/list/react` `<LegendList>`
 * timeline architecture:
 * - Frosted `.glass-header` top bar
 * - `[data-tone={tone}]` channel color scope for Duet bubbles
 * - Single `<LegendList>` viewport (`maintainVisibleContentPosition` + `maintainScrollAtEnd` + `getItemType`)
 *   hosting committed rows + isolated `<LiveTurn>` / `<InteractiveCards>` in `TimelineListFooter`
 * - Shared WorkLog/TurnFold disclosure state so expanding live steps persists across commit
 * - T3 Code disclosure scroll anchoring (`CHAT_TIMELINE_ANCHOR_OFFSET`, `resolveDisclosureRevealScrollDelta`, `preserveReadingPosition`)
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

  const listRef = useRef<LegendListRef | null>(null)
  const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null)
  const scrollRef = useRef<HTMLElement | null>(null)
  const stopPreservingRef = useRef<((() => void) & { readonly settle?: () => void }) | null>(null)
  const [lightbox, setLightbox] = useState<{
    readonly images: readonly LightboxImage[]
    readonly index: number
  } | null>(null)

  const [following, setFollowing] = useState(true)
  const [scrolledUp, setScrolledUp] = useState(false)
  const followingRef = useRef(true)
  followingRef.current = following

  useEffect(() => {
    setFollowing(true)
    setScrolledUp(false)
    followingRef.current = true
  }, [sessionId])

  const handleOpenImage = useCallback((src: string, alt: string) => {
    setLightbox({ images: [{ src, alt }], index: 0 })
  }, [])

  const handleViewportAttach = useCallback((node: HTMLElement | null) => {
    scrollRef.current = node
    setScrollElement(node)
  }, [])

  const handleScrollViewport = useCallback((node?: HTMLElement | null) => {
    const el = node ?? scrollRef.current ?? listRef.current?.getScrollableNode() ?? null
    if (!el) return
    if (scrollRef.current !== el) {
      scrollRef.current = el
      setScrollElement(el)
    }
    const dist = distanceFromBottom(el.scrollHeight, el.scrollTop, el.clientHeight)
    const atBottom = dist <= BOTTOM_THRESHOLD_PX
    followingRef.current = atBottom
    setFollowing((prev) => (prev === atBottom ? prev : atBottom))
    const up = dist > BOTTOM_THRESHOLD_PX && el.scrollHeight > el.clientHeight + 8
    setScrolledUp((prev) => (prev === up ? prev : up))
  }, [])

  const scrollToEndImmediate = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight)
    followingRef.current = true
    setFollowing(true)
    setScrolledUp(false)
  }, [])

  const handleFooterGrow = useCallback(() => {
    if (!followingRef.current) return
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight)
  }, [])

  const handleMinimapNavigate = useCallback(() => {
    followingRef.current = false
    setFollowing(false)
  }, [])

  const handleJumpToBottom = useCallback(() => {
    followingRef.current = true
    setFollowing(true)
    setScrolledUp(false)
    if (listRef.current) {
      void listRef.current.scrollToEnd({ animated: true })
    } else {
      scrollToEndImmediate()
    }
  }, [scrollToEndImmediate])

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
    })
  }, [])

  // t3code's preserveDisclosurePosition (MessagesTimeline.tsx).
  const preserveDisclosure = useCallback(
    (anchorKey: string, reveal?: DisclosureRevealTarget) => {
      const viewport = scrollRef.current ?? listRef.current?.getScrollableNode() ?? null
      if (!viewport) return
      const dist = distanceFromBottom(viewport.scrollHeight, viewport.scrollTop, viewport.clientHeight)
      if (dist > BOTTOM_THRESHOLD_PX) {
        followingRef.current = false
        setFollowing(false)
      }
      if (isThreadWorking(sessionId) && followingRef.current) return
      if (!reveal) return
      const escape = (val: string) =>
        typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(val) : val
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const scrollerEl = scrollRef.current
          if (!scrollerEl) return
          const row = scrollerEl.querySelector<HTMLElement>(
            `[data-timeline-row-id="${escape(anchorKey)}"]`,
          )
          if (!row) return
          const entry = reveal.entryId
            ? row.querySelector<HTMLElement>(`[data-work-entry-id="${escape(reveal.entryId)}"]`)
            : null
          const content = reveal.contentKey
            ? scrollerEl.querySelector<HTMLElement>(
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
            composerOverlayHeight: 0,
            anchorOffset: CHAT_TIMELINE_ANCHOR_OFFSET,
          })
          if (delta > 0) {
            scrollerEl.scrollTop = Math.min(
              scrollerEl.scrollHeight - scrollerEl.clientHeight,
              scrollerEl.scrollTop + delta,
            )
          }
        }),
      )
    },
    [sessionId],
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
      const rowId = scrollRef.current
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

  const listFooter = useMemo(
    () => (
      <TimelineListFooter onGrow={handleFooterGrow}>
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
          onContentChange={handleFooterGrow}
        />
        <InteractiveCards sessionId={sessionId} onContentChange={handleFooterGrow} />
      </TimelineListFooter>
    ),
    [
      handleFooterGrow,
      handleOpenArtifact,
      handleOpenFile,
      handleOpenImage,
      onOpenThread,
      preserveDisclosure,
      renderMarkdown,
      renderSurface,
      sessionId,
      sharedDisclosure,
    ],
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

      <CommittedList
        sessionId={sessionId}
        listRef={listRef}
        scrollRef={scrollRef}
        topPadding={56}
        disclosure={sharedDisclosure}
        followEnd={following}
        listFooter={listFooter}
        onScrollViewport={handleScrollViewport}
        onViewportAttach={handleViewportAttach}
        onMinimapNavigate={handleMinimapNavigate}
        renderMarkdown={renderMarkdown}
        renderSurface={renderSurface}
        onOpenFile={handleOpenFile}
        onOpenArtifact={handleOpenArtifact}
        onOpenThread={onOpenThread}
        onOpenImage={handleOpenImage}
        onPreserveDisclosure={preserveDisclosure}
        onRowsResize={handleRowsResize}
      />

      <div className="pointer-events-none relative z-10 flex justify-center">
        <div className="pointer-events-auto absolute -top-12">
          <ScrollPill visible={scrolledUp} onClick={handleJumpToBottom} />
        </div>
      </div>

      {renderComposer ? (
        renderComposer(sessionId)
      ) : (
        <div className="glass-composer-dock mx-auto w-full max-w-[var(--chat-content-max-width)] shrink-0 px-3 pt-1 pb-3 sm:px-5">
          <DefaultComposerFallback sessionId={sessionId} onSent={scrollToEndImmediate} />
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
