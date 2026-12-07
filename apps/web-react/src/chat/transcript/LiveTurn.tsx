import { useEffect, type ReactNode } from "react"
import { AlertCircle, Loader2, RefreshCw } from "lucide-react"
import { cn } from "~/lib/utils"
import { useThreadLive } from "~/state/app-store"
import { MessageBubble } from "./MessageBubble"
import { extractLiveAssistantView, type MarkdownRenderProps, type OpenFileTarget } from "./types"
import { WorkLog, WorkLogBlock, WorkLogRow } from "./WorkLog"

export interface LiveTurnProps {
  readonly sessionId: string
  readonly renderMarkdown?: (props: MarkdownRenderProps) => ReactNode
  readonly onOpenFile?: (file: OpenFileTarget) => void
  readonly onOpenArtifact?: (artifactId: string, title?: string) => void
  readonly onOpenThread?: (threadId: string) => void
  readonly onOpenImage?: (src: string, alt: string) => void
  readonly onContentChange?: () => void
  readonly className?: string
}

/**
 * CRITICAL PERFORMANCE INVARIANT:
 * `<LiveTurn>` subscribes ONLY to `useThreadLive(sessionId)`.
 * It renders below the virtualized `<CommittedList>` inside the same scroll container
 * so committed rows do 0 re-renders during 60Hz streaming.
 */
export function LiveTurn({
  sessionId,
  renderMarkdown,
  onOpenFile,
  onOpenArtifact,
  onOpenThread,
  onOpenImage,
  onContentChange,
  className,
}: LiveTurnProps) {
  const liveSlice = useThreadLive(sessionId)
  const { live, streaming, streamingRev, streamingOutputs, parting, runActive } = liveSlice

  const { steps, text, isStreamingText } = extractLiveAssistantView({
    live,
    streaming,
    streamingOutputs,
    parting,
  })

  const retry = live?.generation?.retry
  const failure = !runActive && live?.runFailure && live.runFailure.reason !== "aborted" ? live.runFailure : null
  const hasRunningStep = steps.some((step) => step.status === "running" || step.status === "waiting")
  const showThinkingRow = runActive && text.length === 0 && !retry && !hasRunningStep

  const hasContent = steps.length > 0 || text.length > 0 || showThinkingRow || Boolean(retry) || Boolean(failure)

  useEffect(() => {
    if (hasContent) {
      onContentChange?.()
    }
  }, [hasContent, onContentChange, streamingRev, steps.length, text.length, showThinkingRow])

  if (!hasContent) return null

  return (
    <div className={cn("flex w-full flex-col items-start", className)} data-live-turn="true">
      {steps.length > 0 && <WorkLog steps={steps} live />}

      {text.length > 0 && (
        <MessageBubble
          role="assistant"
          text={text}
          isStreaming={isStreamingText || runActive}
          sessionId={sessionId}
          renderMarkdown={renderMarkdown}
          onOpenFile={onOpenFile}
          onOpenArtifact={onOpenArtifact}
          onOpenThread={onOpenThread}
          onOpenImage={onOpenImage}
        />
      )}

      {showThinkingRow && (
        <WorkLogBlock className="w-full max-w-[min(100%,44rem)]">
          <WorkLogRow
            role="status"
            aria-label="Agent is thinking"
            icon={<Loader2 className="size-3.5 shrink-0 animate-spin text-secondary" aria-hidden="true" />}
            label={<span className="tk-shim text-body text-secondary">Thinking…</span>}
          />
        </WorkLogBlock>
      )}

      {retry && (
        <WorkLogBlock className="w-full max-w-[min(100%,44rem)]">
          <WorkLogRow
            role="status"
            icon={<RefreshCw className="size-3.5 shrink-0 animate-spin text-warning" aria-hidden="true" />}
            label={<span className="tk-shim truncate text-body text-warning">Retrying… {retry.error}</span>}
          />
        </WorkLogBlock>
      )}

      {failure && (
        <div
          role="alert"
          className="tk-viz-in mb-3 flex w-full max-w-[min(100%,44rem)] items-start gap-2.5 rounded-card border border-danger bg-danger p-3 text-footnote text-danger"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <div className="min-w-0">
            <div className="font-medium">Run stopped</div>
            <div className="mt-0.5 text-caption opacity-90 break-words">
              {failure.detail ?? failure.reason}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
