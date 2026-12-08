import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react"
import { cn } from "~/lib/utils"

const MIN_WIDTH = 160
const MAX_WIDTH = 560
const FILE_CONTENT_MIN_WIDTH = 256
const RESIZABLE_WIDTH_PROPERTY = "--resizable-width"

function clampWidth(value: number, min: number, max: number): number {
  return Math.round(Math.max(min, Math.min(max, value)))
}

function readStoredWidth(storageKey: string): number | null {
  if (typeof window === "undefined") return null
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (raw === null) return null
    const parsed = Number(raw)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null
  } catch {
    return null
  }
}

function writeStoredWidth(storageKey: string, value: number): void {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(storageKey, String(Math.round(value)))
  } catch {
    // Ignore storage quota / private mode errors.
  }
}

export interface FileExplorerPaneProps {
  readonly resizable: boolean
  readonly children: ReactNode
  readonly storageKey?: string
  readonly defaultWidth?: number
  readonly defaultWidthFraction?: number
  readonly minWidth?: number
  readonly resizeLabel?: string
}

/**
 * Persisted, resizable file-tree column; fills the row when resizing is disabled.
 */
export function FileExplorerPane({
  resizable,
  children,
  storageKey = "tock.fileExplorerWidth",
  defaultWidth = 256,
  defaultWidthFraction,
  minWidth = MIN_WIDTH,
  resizeLabel = "Resize file explorer",
}: FileExplorerPaneProps) {
  const [maxWidth, setMaxWidth] = useState(MAX_WIDTH)
  const [responsiveDefaultWidth, setResponsiveDefaultWidth] = useState(defaultWidth)
  const [storedWidth, setStoredWidth] = useState<number | null>(() => readStoredWidth(storageKey))
  const [dragging, setDragging] = useState(false)
  const asideRef = useRef<HTMLElement | null>(null)
  const dragStateRef = useRef<{
    readonly startX: number
    readonly startWidth: number
    readonly pointerId: number
  } | null>(null)

  const width = clampWidth(storedWidth ?? responsiveDefaultWidth, minWidth, maxWidth)

  const setWidth = useCallback(
    (next: number) => {
      const clamped = clampWidth(next, minWidth, maxWidth)
      setStoredWidth(clamped)
      writeStoredWidth(storageKey, clamped)
    },
    [maxWidth, minWidth, storageKey],
  )

  useEffect(() => {
    const host = asideRef.current
    const row = host?.parentElement
    if (!row || !resizable || typeof ResizeObserver === "undefined") return
    const measure = () => {
      const initialWidth = Math.max(
        minWidth,
        Math.min(defaultWidth, row.clientWidth * (defaultWidthFraction ?? 1)),
      )
      const availableWidth = Math.max(
        row.clientWidth - FILE_CONTENT_MIN_WIDTH,
        defaultWidthFraction === undefined ? minWidth : initialWidth,
      )
      setMaxWidth(Math.max(minWidth, Math.min(MAX_WIDTH, availableWidth)))
      setResponsiveDefaultWidth(initialWidth)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(row)
    return () => observer.disconnect()
  }, [defaultWidth, defaultWidthFraction, minWidth, resizable])

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragStateRef.current = {
      startX: event.clientX,
      startWidth: width,
      pointerId: event.pointerId,
    }
    setDragging(true)
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = dragStateRef.current
    if (!state || state.pointerId !== event.pointerId) return
    // Left edge drag: moving left increases width, moving right decreases width.
    const delta = state.startX - event.clientX
    setWidth(state.startWidth + delta)
  }

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = dragStateRef.current
    if (!state || state.pointerId !== event.pointerId) return
    dragStateRef.current = null
    setDragging(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  return (
    <aside
      ref={asideRef}
      aria-label="File explorer"
      className={cn(
        "relative flex min-h-0 min-w-0 shrink-0 bg-page",
        resizable ? "border-l border-hairline" : "flex-1",
      )}
      style={
        resizable
          ? ({
              [RESIZABLE_WIDTH_PROPERTY]: `${width}px`,
              width: `var(${RESIZABLE_WIDTH_PROPERTY})`,
            } as CSSProperties)
          : undefined
      }
    >
      {resizable ? (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={resizeLabel}
          aria-valuenow={width}
          aria-valuemin={minWidth}
          aria-valuemax={maxWidth}
          tabIndex={0}
          data-dragging={dragging ? "true" : undefined}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onKeyDown={(event) => {
            if (event.altKey || event.ctrlKey || event.metaKey) return
            let nextWidth: number
            switch (event.key) {
              case "ArrowLeft":
                nextWidth = width + 16
                break
              case "ArrowRight":
                nextWidth = width - 16
                break
              case "Home":
                nextWidth = minWidth
                break
              case "End":
                nextWidth = maxWidth
                break
              default:
                return
            }
            event.preventDefault()
            event.stopPropagation()
            setWidth(nextWidth)
          }}
          className={cn(
            "group/resize absolute inset-y-0 -left-1.5 z-20 flex w-3 cursor-col-resize touch-none select-none items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-fill-accent",
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              "h-full w-px transition-colors duration-fast",
              dragging
                ? "w-0.5 bg-fill-accent"
                : "bg-transparent group-hover/resize:w-0.5 group-hover/resize:bg-fill-accent/60 group-focus-visible/resize:w-0.5 group-focus-visible/resize:bg-fill-accent",
            )}
          />
        </div>
      ) : null}
      {children}
    </aside>
  )
}
