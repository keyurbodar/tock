import type { SurfaceDocument } from "@kiko/protocol/surface"
import { isOpenUICode, parseInlineVisualBlock } from "@kiko/protocol/visual"
import { Renderer, type LibraryActionEvent } from "@openuidev/react-lang"
import { Component, useCallback, useMemo, useRef, type ErrorInfo, type ReactNode } from "react"
import { toast } from "~/components/ui"
import { cn } from "~/lib/utils"
import { kikoOpenUILibrary } from "./registry"
import { createKikoToolProvider } from "./tool-provider"
import { useVisualById } from "./visual-store"

export interface VisualActionCallbacks {
  readonly onSend?: (text: string) => void
  readonly onOpenArtifact?: (artifactId: string, title?: string) => void
  readonly onOpenFile?: (target: { readonly id?: string; readonly path?: string; readonly title?: string }) => void
}

interface ErrorBoundaryProps {
  readonly resetKey: string
  readonly children: ReactNode
}

interface ErrorBoundaryState {
  readonly hasError: boolean
  readonly message: string
}

class VisualErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props)
    this.state = { hasError: false, message: "" }
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : "Failed to render visual.",
    }
  }

  override componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, message: "" })
    }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("[VisualErrorBoundary]", error, info)
  }

  private readonly handleRetry = (): void => {
    this.setState({ hasError: false, message: "" })
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="rounded-card border border-line bg-surface-panel p-4 text-caption text-secondary shadow-panel-sm">
          <div className="font-medium text-primary">Couldn&apos;t render visual</div>
          {this.state.message ? <div className="mt-1">{this.state.message}</div> : null}
          <button
            type="button"
            onClick={this.handleRetry}
            className="mt-2 inline-flex h-7 cursor-pointer items-center rounded-lg bg-fill-ghost-selected px-3 text-caption text-primary hover:bg-fill-control"
          >
            Retry
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

function formatFormStateSummary(
  formState: Record<string, unknown> | undefined,
  formName?: string,
): string {
  if (!formState || typeof formState !== "object") return ""
  const target =
    formName && typeof formState[formName] === "object" && formState[formName] !== null
      ? (formState[formName] as Record<string, unknown>)
      : formState
  const entries: string[] = []
  for (const [key, raw] of Object.entries(target)) {
    if (key.startsWith("$")) continue
    const value =
      typeof raw === "object" && raw !== null && "value" in raw
        ? (raw as { value: unknown }).value
        : raw
    if (value === undefined || value === null || value === "") continue
    const formatted = Array.isArray(value)
      ? value.join(", ")
      : typeof value === "object"
        ? JSON.stringify(value)
        : String(value)
    entries.push(`${key}: ${formatted}`)
  }
  return entries.join("\n")
}

export interface VisualRendererProps extends VisualActionCallbacks {
  /** OpenUI Lang program source. */
  readonly code: string
  /** Optional initial reactive $state / form state map. */
  readonly initialState?: Record<string, unknown>
  readonly specVersion?: string | number
  readonly visualId?: string
  readonly isStreaming?: boolean
  readonly className?: string
}

export function VisualRenderer({
  code,
  initialState,
  specVersion,
  visualId,
  isStreaming = false,
  onSend,
  onOpenArtifact,
  onOpenFile,
  className,
}: VisualRendererProps) {
  const callbacksRef = useRef({ onSend, onOpenArtifact, onOpenFile })
  callbacksRef.current = { onSend, onOpenArtifact, onOpenFile }

  const toolProvider = useMemo(() => createKikoToolProvider(), [])

  const handleAction = useCallback(
    (event: LibraryActionEvent<typeof kikoOpenUILibrary>) => {
      const params = (event.params ?? {}) as Record<string, unknown>
      switch (event.type) {
        case "continue_conversation": {
          const base =
            (typeof params.message === "string" && params.message.trim()) ||
            (typeof event.humanFriendlyMessage === "string" && event.humanFriendlyMessage.trim()) ||
            ""
          const formSummary = formatFormStateSummary(
            event.formState as Record<string, unknown> | undefined,
            event.formName,
          )
          const text =
            base && formSummary
              ? `${base}\n\n${formSummary}`
              : base || formSummary
          if (text) callbacksRef.current.onSend?.(text)
          break
        }
        case "open_url": {
          const url = typeof params.url === "string" ? params.url.trim() : ""
          if (/^https?:\/\//i.test(url)) {
            window.open(url, "_blank", "noopener,noreferrer")
          }
          break
        }
        case "OpenFile": {
          const path = typeof params.path === "string" ? params.path : undefined
          const fileId = typeof params.fileId === "string" ? params.fileId : undefined
          const title = typeof params.title === "string" ? params.title : undefined
          if (path || fileId) {
            callbacksRef.current.onOpenFile?.({ id: fileId, path, title })
          }
          break
        }
        case "OpenArtifact": {
          const artifactId = typeof params.artifactId === "string" ? params.artifactId.trim() : ""
          const title = typeof params.title === "string" ? params.title : undefined
          if (artifactId) {
            callbacksRef.current.onOpenArtifact?.(artifactId, title)
          }
          break
        }
        case "Copy": {
          const text = typeof params.text === "string" ? params.text : ""
          if (text && typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
            void navigator.clipboard
              .writeText(text)
              .then(() => toast.success("Copied to clipboard"))
              .catch(() => toast.error("Failed to copy"))
          }
          break
        }
        default:
          break
      }
    },
    [],
  )

  const versionPart =
    typeof specVersion === "string" || typeof specVersion === "number" ? String(specVersion) : ""
  const resetKey = `${visualId ?? "inline"}:${versionPart}:${code.length}`

  return (
    <VisualErrorBoundary resetKey={resetKey}>
      <div
        data-visual-root={visualId ?? "inline"}
        className={cn("tk-viz-in my-2 max-w-[min(100%,44rem)]", className)}
      >
        <Renderer
          response={code}
          library={kikoOpenUILibrary}
          isStreaming={isStreaming}
          toolProvider={toolProvider}
          initialState={initialState}
          onAction={handleAction}
        >
          <Renderer.QueryLoading>
            <div className="mb-2 flex items-center gap-2 rounded-lg bg-surface-1/80 px-3 py-1.5 text-caption text-secondary">
              <span className="size-2 animate-pulse rounded-full bg-accent-500" />
              <span>Loading live data…</span>
            </div>
          </Renderer.QueryLoading>
          <Renderer.QueryError>
            <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-line bg-surface-panel px-3 py-2 text-caption text-secondary">
              <span>Couldn&apos;t load live data.</span>
              <Renderer.Retry className="inline-flex h-6 cursor-pointer items-center rounded-md bg-fill-ghost-selected px-2.5 text-caption text-primary hover:bg-fill-control">
                Retry
              </Renderer.Retry>
            </div>
          </Renderer.QueryError>
          <Renderer.Content />
        </Renderer>
      </div>
    </VisualErrorBoundary>
  )
}

function LegacyVisualFallback({
  title,
  source,
  label = "Legacy visual",
  className,
}: {
  readonly title?: string
  readonly source: string
  readonly label?: string
  readonly className?: string
}) {
  return (
    <div
      className={cn(
        "my-2 max-w-[min(100%,44rem)] overflow-hidden rounded-card border border-hairline bg-surface-panel p-3.5 text-caption text-secondary shadow-panel-sm",
        className,
      )}
    >
      <div className="font-medium text-primary">{title || label}</div>
      <details className="mt-1.5">
        <summary className="cursor-pointer select-none text-caption text-secondary hover:text-primary">
          View specification
        </summary>
        <pre className="mt-2 max-h-56 overflow-auto rounded-lg bg-surface-0/80 p-2.5 font-mono text-2xs text-secondary tk-scroll">
          {source}
        </pre>
      </details>
    </div>
  )
}

export interface LiveVisualCardProps extends VisualActionCallbacks {
  readonly surface: SurfaceDocument
  readonly className?: string
}

/**
 * Granular live-updating visual card: subscribes ONLY to `useVisualById(surface.id)` so
 * server `surface.updated` pushes re-render this single card with 0 side-effects on
 * LeftSidebar, RightSidebar, or sibling transcript rows.
 */
export function LiveVisualCard({
  surface,
  onSend,
  onOpenArtifact,
  onOpenFile,
  className,
}: LiveVisualCardProps) {
  const liveDoc = useVisualById(surface.id)
  const effective = liveDoc && liveDoc.version >= surface.version ? liveDoc : surface

  if (isOpenUICode(effective.openui)) {
    return (
      <VisualRenderer
        code={effective.openui}
        initialState={effective.data}
        specVersion={effective.version}
        visualId={effective.id}
        isStreaming={Boolean(effective.streaming)}
        onSend={onSend}
        onOpenArtifact={onOpenArtifact}
        onOpenFile={onOpenFile}
        className={className}
      />
    )
  }

  // Graceful read-only fallback for pre-OpenUI historical visualSpec / surface documents
  const fallbackSource = useMemo(() => {
    try {
      return JSON.stringify(effective.visualSpec ?? { layout: effective.layout, data: effective.data }, null, 2)
    } catch {
      return ""
    }
  }, [effective])

  return (
    <LegacyVisualFallback
      title={effective.title}
      source={fallbackSource}
      label="Historical visual"
      className={className}
    />
  )
}

export interface InlineVisualBlockProps extends VisualActionCallbacks {
  readonly code: string
  readonly language?: string
  readonly isStreaming?: boolean
}

/**
 * Renders inline ```openui / ```openui-lang fenced blocks with true token-by-token
 * progressive streaming via @openuidev/react-lang, and gracefully degrades historical
 * JSON ```visual / ```json-render blocks in old transcripts.
 */
export function InlineVisualBlock({
  code,
  language = "openui",
  isStreaming = false,
  onSend,
  onOpenArtifact,
  onOpenFile,
}: InlineVisualBlockProps) {
  const trimmed = code.trim()
  const looksLikeLegacyJson = trimmed.startsWith("{")

  if (!looksLikeLegacyJson && (isStreaming || isOpenUICode(trimmed))) {
    return (
      <VisualRenderer
        code={code}
        specVersion={code.length}
        isStreaming={isStreaming}
        onSend={onSend}
        onOpenArtifact={onOpenArtifact}
        onOpenFile={onOpenFile}
      />
    )
  }

  if (isStreaming) {
    return (
      <div className="my-2 flex h-24 max-w-[min(100%,44rem)] animate-skeleton items-center justify-center rounded-card border border-hairline bg-surface-1/60 text-caption text-secondary">
        Building visual…
      </div>
    )
  }

  const parsed = useMemo(() => {
    try {
      return parseInlineVisualBlock(code, language)
    } catch {
      return {}
    }
  }, [code, language])

  if (parsed.openui) {
    return (
      <VisualRenderer
        code={parsed.openui}
        specVersion={parsed.openui.length}
        isStreaming={false}
        onSend={onSend}
        onOpenArtifact={onOpenArtifact}
        onOpenFile={onOpenFile}
      />
    )
  }

  return (
    <LegacyVisualFallback
      label={language.startsWith("openui") ? "Visual source" : "Historical JSON visual"}
      source={code}
    />
  )
}

export default VisualRenderer
