import { createStateStore } from "@json-render/core"
import { JSONUIProvider, Renderer } from "@json-render/react"
import type { SurfaceDocument } from "@tock/protocol/surface"
import { parseInlineVisualBlock, type VisualSpec } from "@tock/protocol/visual"
import { Component, useEffect, useMemo, useRef, type ErrorInfo, type ReactNode } from "react"
import { cn } from "~/lib/utils"
import { surfaceToVisualSpec } from "./legacy-adapter"
import { visualRegistry } from "./registry"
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

function VisualRenderErrorCard({ message }: { readonly message?: string }) {
  return (
    <div className="rounded-card border border-line bg-surface-panel p-4 text-caption text-secondary shadow-panel-sm">
      <div className="font-medium text-primary">Couldn&apos;t render visual</div>
      {message ? <div className="mt-1">{message}</div> : null}
    </div>
  )
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Failed to render visual."
}

export interface VisualRendererProps extends VisualActionCallbacks {
  readonly spec: VisualSpec
  readonly specVersion?: string | number
  readonly visualId?: string
  readonly loading?: boolean
  readonly className?: string
}

function flattenStatePatches(
  obj: Record<string, unknown>,
  prefix = "",
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(obj)) {
    const ptr = `${prefix}/${k}`
    out[ptr] = v
  }
  return out
}

export function VisualRenderer({
  spec,
  specVersion,
  visualId,
  loading = false,
  onSend,
  onOpenArtifact,
  onOpenFile,
  className,
}: VisualRendererProps) {
  const storeRef = useRef(createStateStore(spec?.state ?? {}))
  const callbacksRef = useRef({ onSend, onOpenArtifact, onOpenFile })
  callbacksRef.current = { onSend, onOpenArtifact, onOpenFile }

  // Sync incoming live spec.state updates into the controlled json-render store
  // so live patches (progress, status, chart data, metrics) animate smoothly in place!
  useEffect(() => {
    if (!spec?.state) return
    storeRef.current.update(flattenStatePatches(spec.state))
  }, [spec?.state])

  const handlers = useMemo(
    () => ({
      send_message: async (params: Record<string, unknown>) => {
        const text = typeof params.text === "string" ? params.text.trim() : ""
        if (text) callbacksRef.current.onSend?.(text)
      },
      open_artifact: async (params: Record<string, unknown>) => {
        const artifactId = typeof params.artifactId === "string" ? params.artifactId.trim() : ""
        const title = typeof params.title === "string" ? params.title : undefined
        if (artifactId) callbacksRef.current.onOpenArtifact?.(artifactId, title)
      },
      open_file: async (params: Record<string, unknown>) => {
        const path = typeof params.path === "string" ? params.path : undefined
        const fileId = typeof params.fileId === "string" ? params.fileId : undefined
        const title = typeof params.title === "string" ? params.title : undefined
        if (path || fileId) {
          callbacksRef.current.onOpenFile?.({ id: fileId, path, title })
        }
      },
      set_state: async (params: Record<string, unknown>) => {
        const rawPath = typeof params.path === "string" ? params.path : ""
        if (!rawPath) return
        const ptr = rawPath.startsWith("/") ? rawPath : `/${rawPath}`
        storeRef.current.set(ptr, params.value)
      },
      copy: async (params: Record<string, unknown>) => {
        const text = typeof params.text === "string" ? params.text : ""
        if (text && typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text)
        }
      },
    }),
    [],
  )

  const specVersionValue =
    specVersion ?? (spec as unknown as { readonly version?: unknown } | null | undefined)?.version
  const specVersionPart =
    typeof specVersionValue === "string" || typeof specVersionValue === "number"
      ? String(specVersionValue)
      : ""
  const elementCount = spec?.elements ? Object.keys(spec.elements).length : 0
  const specLength = (() => {
    try {
      return JSON.stringify(spec)?.length ?? elementCount
    } catch {
      return elementCount
    }
  })()
  const resetKey = `${visualId ?? "inline"}:${specVersionPart}:${spec?.root ?? ""}:${elementCount}:${specLength}`

  return (
    <VisualErrorBoundary resetKey={resetKey}>
      <div
        data-visual-root={visualId ?? "inline"}
        className={cn("tk-viz-in my-2 max-w-[min(100%,44rem)]", className)}
      >
        <JSONUIProvider
          registry={visualRegistry}
          store={storeRef.current}
          handlers={handlers}
        >
          <Renderer spec={spec} registry={visualRegistry} loading={loading} />
        </JSONUIProvider>
      </div>
    </VisualErrorBoundary>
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

  const converted = useMemo(() => {
    try {
      return { spec: surfaceToVisualSpec(effective), message: "" }
    } catch (error) {
      console.error("[LiveVisualCard] Failed to convert surface to visual spec", error)
      return { spec: null as VisualSpec | null, message: errorMessage(error) }
    }
  }, [effective])

  if (!converted.spec) {
    return <VisualRenderErrorCard message={converted.message} />
  }

  return (
    <VisualRenderer
      spec={converted.spec}
      specVersion={effective.version}
      visualId={effective.id}
      loading={Boolean(effective.streaming)}
      onSend={onSend}
      onOpenArtifact={onOpenArtifact}
      onOpenFile={onOpenFile}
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
 * Renders inline ```visual and ```json-render fenced blocks (and gracefully degrades legacy
 * ```openui blocks in historical transcripts).
 */
export function InlineVisualBlock({
  code,
  language = "visual",
  isStreaming = false,
  onSend,
  onOpenArtifact,
  onOpenFile,
}: InlineVisualBlockProps) {
  const converted = useMemo(() => {
    try {
      return { parsed: parseInlineVisualBlock(code), message: "" }
    } catch (error) {
      console.error("[InlineVisualBlock] Failed to parse inline visual block", error)
      return {
        parsed: null as ReturnType<typeof parseInlineVisualBlock> | null,
        message: errorMessage(error),
      }
    }
  }, [code])

  if (!converted.parsed) {
    return <VisualRenderErrorCard message={converted.message} />
  }

  const parsed = converted.parsed

  if (parsed.spec) {
    return (
      <VisualRenderer
        spec={parsed.spec}
        specVersion={code.length}
        loading={isStreaming}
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

  // Graceful fallback for historical ```openui or malformed JSON blocks
  return (
    <div className="my-2 max-w-[min(100%,44rem)] overflow-hidden rounded-card border border-hairline bg-surface-panel p-3.5 text-caption text-secondary shadow-panel-sm">
      <div className="font-medium text-primary">
        {language.startsWith("openui") ? "Legacy OpenUI block" : "Visual source"}
      </div>
      <details className="mt-1.5">
        <summary className="cursor-pointer select-none text-caption text-secondary hover:text-primary">
          View specification
        </summary>
        <pre className="mt-2 max-h-56 overflow-auto rounded-lg bg-surface-0/80 p-2.5 font-mono text-2xs text-secondary tk-scroll">
          {code}
        </pre>
      </details>
    </div>
  )
}

export default VisualRenderer
