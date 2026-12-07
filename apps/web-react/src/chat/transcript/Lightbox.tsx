import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type SyntheticEvent,
} from "react"
import { Dialog as BaseDialog } from "@base-ui/react/dialog"
import { formatAttachmentSize } from "@tock/client/chat/attachmentFormat"
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  File as FileIcon,
  Image as ImageIcon,
  Minus,
  Plus,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react"
import { fileUrl, isImage } from "~/chat/composer/attachments"
import { previewDelimiter, previewKind, renderedMode } from "~/chat/composer/preview-kind"
import { closeLightbox, useLightboxOpening, type LightboxItem } from "~/chat/lightbox-state"
import { AttachmentImage } from "~/components/chat/AttachmentImage"
import { PierreEntryIcon } from "~/components/chat/PierreEntryIcon"
import { AttachmentFilePreview } from "~/components/files/AttachmentFilePreview"
import { buttonClass } from "~/components/ui/button"
import { MiddleTruncate } from "~/components/ui/middle-truncate"
import { behavior } from "~/lib/behavior"
import { writeBlobToClipboard, writeTextToClipboard } from "~/lib/clipboard"
import { createVelocityTracker, lockAxis, projectDistance, rubberBand } from "~/lib/gesture"
import { limits } from "~/lib/limits"
import { ease, speed } from "~/lib/motion"
import { cn } from "~/lib/utils"

export interface LightboxImage {
  readonly src: string
  readonly alt?: string
}

export interface LightboxProps {
  readonly images: readonly LightboxImage[]
  readonly index: number
  readonly onClose: () => void
  readonly onIndexChange: (next: number) => void
}

/** Work that waits for the viewer to be on screen (neighbour preloads), two frames on. */
const whenIdleOpen = (fn: () => void) =>
  requestAnimationFrame(() => requestAnimationFrame(fn))

/** A picture on the stage: zooms on click (double tap on touch), drags when zoomed. */
const PICTURE =
  "cursor-zoom-in touch-none group-data-zoomed/lightbox:cursor-grab group-data-dragging/stage:cursor-grabbing"

/** How fast a thrown picture slows, per ms (scroll view rate): a flick pages even on a short drag. */
const THROW_RATE = 0.998

const LB = behavior.lightbox
const clamp = (value: number, max: number) => Math.min(max, Math.max(-max, value))

/** An acknowledgement's check lands with a small scale and fade; the label beside it keeps its widest width. */
const ACK_ICON =
  "size-4 transition-[scale,opacity] duration-snap ease-out starting:scale-50 starting:opacity-0"
const LABELS = "inline-grid justify-items-start text-left *:col-start-1 *:row-start-1"
const COPY_LABELS = [
  { state: undefined, text: "Copy" },
  { state: "yes", text: "Copied" },
  { state: "no", text: "Failed" },
] as const

const NAV_BTN_CLASS =
  "fixed top-1/2 z-10 inline-flex size-10 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border-0 bg-scrim-control text-on-scrim shadow-sm outline-none transition-[opacity,background-color] duration-snap hover:bg-scrim-control-hover focus-visible:ring-2 focus-visible:ring-on-scrim"

/** What to say when an item will not show, in the words of its kind (matches apps/web/src/chat/lightbox.tsx:46-53). */
export function lightboxFailureMessage(name: string, found?: boolean): string {
  if (/\.(mp4|mov|webm|m4v)$/i.test(name) && found === false) {
    return "Video unavailable. The file may have been moved or deleted."
  }
  if (/\.(mp4|mov|webm|m4v)$/i.test(name)) {
    return "This video can’t be played here. Download it to watch it."
  }
  if (/\.(mp3|wav|m4a|ogg|aac|flac)$/i.test(name)) {
    return "This audio can’t be played here. Download it to listen."
  }
  if (/\.pdf$/i.test(name)) {
    return "PDF unavailable. The file may have been moved, deleted or damaged."
  }
  if (isImage(name)) {
    return found
      ? "This file isn’t a valid image. Download it to open it elsewhere."
      : "Image unavailable. The file may have been moved or deleted."
  }
  return "Document unavailable. The file may have been moved or deleted."
}

const sourceOf = (item: LightboxItem): string => item.src ?? fileUrl(item.id)

const isItemImage = (item: LightboxItem): boolean =>
  previewKind(item.name, item.mime) === "image" || isImage(item.name, item.mime)

const isItemVideo = (item: LightboxItem): boolean =>
  previewKind(item.name, item.mime) === "video"

/** Warms the browser cache so the next arrow press lands on a decoded picture (T3Code neighbour preload). */
function preload(item: LightboxItem | undefined): void {
  if (!item || !isItemImage(item)) return
  const img = new Image()
  img.src = sourceOf(item)
  void img.decode().catch(() => undefined)
}

function useAck(hold = behavior.ackMs) {
  const [state, setState] = useState<"yes" | "no" | undefined>(undefined)
  const timerRef = useRef<number | undefined>(undefined)

  useEffect(() => {
    return () => {
      if (timerRef.current !== undefined) window.clearTimeout(timerRef.current)
    }
  }, [])

  const fire = useCallback(
    (result: "yes" | "no") => {
      setState(result)
      if (timerRef.current !== undefined) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => setState(undefined), hold)
    },
    [hold],
  )

  return [state, fire] as const
}

interface LoadedDoc {
  readonly blob: Blob
  readonly url: string
  readonly kind: ReturnType<typeof previewKind>
  readonly mode: ReturnType<typeof renderedMode>
  readonly ownsUrl: boolean
}

function DocumentSlide({
  item,
  attempt,
  onClose,
  onFail,
  onSize,
  onText,
  onPages,
}: {
  readonly item: LightboxItem
  readonly attempt: number
  readonly onClose: () => void
  readonly onFail: (message?: string) => void
  readonly onSize: (bytes: number) => void
  readonly onText: (text: string, truncated: boolean) => void
  readonly onPages: (count: number) => void
}) {
  const [loaded, setLoaded] = useState<LoadedDoc | null>(null)
  const named = previewKind(item.name, item.mime)

  useEffect(() => {
    let cancelled = false
    let ownedUrl: string | undefined
    setLoaded(null)

    const resolveBlob = async (): Promise<Blob> => {
      if (item.blob && attempt === 0) return item.blob
      const response = await fetch(sourceOf(item), {
        ...(attempt > 0 ? { cache: "reload" } : {}),
        signal: AbortSignal.timeout(15_000),
      })
      if (!response.ok) throw new Error("missing")
      return response.blob()
    }

    void resolveBlob().then(
      (blob) => {
        if (cancelled) return
        onSize(blob.size)
        const kind = previewKind(item.name, item.mime ?? blob.type)
        const delimiter = previewDelimiter(item.name, item.mime ?? blob.type)
        const mode = renderedMode(kind, delimiter)
        const url = kind === "pdf" ? sourceOf(item) : (ownedUrl = URL.createObjectURL(blob))
        setLoaded({ blob, url, kind, mode, ownsUrl: Boolean(ownedUrl) })
      },
      () => {
        if (!cancelled) onFail()
      },
    )

    return () => {
      cancelled = true
      if (ownedUrl) URL.revokeObjectURL(ownedUrl)
    }
  }, [item, attempt, onFail, onSize])

  const activeKind = loaded?.kind ?? named
  const activeMode = loaded?.mode ?? undefined

  return (
    <div
      data-previewable=""
      data-kind={activeKind}
      data-mode={activeMode}
      className="relative flex h-[min(700px,calc(100dvh-192px))] w-[min(760px,calc(100vw-152px))] min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl bg-page text-primary shadow-lg data-[kind=archive]:w-[min(1080px,calc(100vw-152px))] data-[kind=audio]:h-auto data-[kind=font]:w-[min(1080px,calc(100vw-152px))] data-[kind=html]:w-[min(1080px,calc(100vw-152px))] data-[kind=mermaid]:w-[min(1080px,calc(100vw-152px))] data-[kind=pdf]:w-[min(1080px,calc(100vw-152px))] data-[mode=table]:w-[min(1080px,calc(100vw-152px))] max-sm:w-[calc(100vw-32px)]"
    >
      {loaded ? (
        <AttachmentFilePreview
          name={item.name}
          mimeType={item.mime ?? loaded.blob.type}
          sizeBytes={loaded.blob.size}
          blob={loaded.blob}
          url={loaded.url}
          onClose={onClose}
          onText={onText}
          onPages={onPages}
        />
      ) : (
        <div
          className="flex min-h-0 flex-1 items-center justify-center px-6 text-caption text-secondary"
          role="status"
          aria-label="Loading file"
        >
          Loading…
        </div>
      )}
    </div>
  )
}

interface LightboxViewerProps {
  readonly items: readonly LightboxItem[]
  readonly initialIndex: number
  readonly controlledIndex?: number
  readonly onIndexChange?: (next: number) => void
  readonly from: HTMLElement | null
  readonly onClose: () => void
}

function LightboxViewer({
  items,
  initialIndex,
  controlledIndex,
  onIndexChange,
  from,
  onClose,
}: LightboxViewerProps) {
  const [internalIndex, setInternalIndex] = useState(initialIndex)
  const rawIndex = controlledIndex !== undefined ? controlledIndex : internalIndex
  const safeIndex = items.length > 0 ? ((rawIndex % items.length) + items.length) % items.length : 0
  const currentItem = items[safeIndex]!

  const [ready, setReady] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [failed, setFailed] = useState<Readonly<Record<string, string>>>({})
  const [sizes, setSizes] = useState<Readonly<Record<string, number>>>(() => {
    const initial: Record<string, number> = {}
    for (const entry of items) {
      const bytes = entry.size ?? entry.blob?.size
      if (bytes && bytes > 0) initial[entry.id] = bytes
    }
    return initial
  })
  const [found, setFound] = useState<Readonly<Record<string, boolean>>>({})
  const [pages, setPages] = useState<Readonly<Record<string, number>>>({})
  const [texts, setTexts] = useState<Readonly<Record<string, { readonly text: string; readonly truncated: boolean }>>>({})
  const [dims, setDims] = useState<Readonly<Record<string, string>>>({})
  const [retrySeq, setRetrySeq] = useState<Readonly<Record<string, number>>>({})

  const [downloaded, ackDownload] = useAck()
  const [copied, ackCopy] = useAck()

  const stageRef = useRef<HTMLDivElement | null>(null)
  const veilRef = useRef<HTMLDivElement | null>(null)
  const mediaRef = useRef<HTMLImageElement | null>(null)

  const zoomRef = useRef(zoom)
  zoomRef.current = zoom
  const indexRef = useRef(safeIndex)
  indexRef.current = safeIndex
  const closingRef = useRef(false)
  const panRef = useRef({ x: 0, y: 0 })
  const sizeRef = useRef({ w: 0, h: 0 })
  const swallowClickRef = useRef(false)
  const pointersRef = useRef(new Map<number, { x: number; y: number }>())
  const pinchRef = useRef<{ dist: number; zoom: number } | undefined>(undefined)
  const lastTapRef = useRef<{ at: number; x: number; y: number } | undefined>(undefined)
  const dragRef = useRef<
    | {
        id: number
        x: number
        y: number
        panX: number
        panY: number
        touch: boolean
        moved: boolean
        axis: "x" | "y" | undefined
      }
    | undefined
  >(undefined)
  const velocityRef = useRef({ x: createVelocityTracker(), y: createVelocityTracker() })

  const returnFocusVisibleRef = useRef(false)
  useEffect(() => {
    try {
      returnFocusVisibleRef.current = Boolean(from?.matches(":focus-visible"))
    } catch {
      returnFocusVisibleRef.current = false
    }
  }, [from])

  const currentMedia = (): HTMLElement | null => mediaRef.current
  const zoomable = (): boolean => currentMedia() instanceof HTMLImageElement

  const measure = useCallback(() => {
    const img = mediaRef.current
    sizeRef.current = img ? { w: img.offsetWidth, h: img.offsetHeight } : { w: 0, h: 0 }
  }, [])

  const bounds = useCallback(() => {
    const z = zoomRef.current
    return {
      x: (sizeRef.current.w * (z - 1)) / 2,
      y: (sizeRef.current.h * (z - 1)) / 2,
    }
  }, [])

  const settle = () => `transform ${speed("snap")}ms ${ease("out")}`

  const paint = useCallback((x: number, y: number, animate: boolean) => {
    const img = mediaRef.current
    if (!img) return
    const z = zoomRef.current
    img.style.transition = animate ? settle() : "none"
    img.style.transform =
      z === 1 && x === 0 && y === 0 ? "" : `translate(${x}px, ${y}px) scale(${z})`
  }, [])

  const apply = useCallback(
    (instant = true) => {
      const edge = bounds()
      panRef.current = {
        x: clamp(panRef.current.x, edge.x),
        y: clamp(panRef.current.y, edge.y),
      }
      paint(panRef.current.x, panRef.current.y, !instant)
    },
    [bounds, paint],
  )

  const band = (value: number, max: number, dimension: number): number =>
    value > max
      ? max + rubberBand(value - max, dimension)
      : value < -max
        ? -max - rubberBand(-max - value, dimension)
        : value

  const zoomTo = useCallback(
    (next: number, at?: { x: number; y: number }, animate = false) => {
      const img = mediaRef.current
      const stage = stageRef.current
      if (!img || !stage || !zoomable()) return
      const z = zoomRef.current
      const clamped = Math.min(limits["zoom-max"], Math.max(1, next))
      if (clamped === z) return
      if (z === 1) measure()
      const box = stage.getBoundingClientRect()
      const px0 = at ? at.x - (box.x + box.width / 2) : 0
      const py0 = at ? at.y - (box.y + box.height / 2) : 0
      panRef.current =
        clamped === 1
          ? { x: 0, y: 0 }
          : {
              x: px0 - ((px0 - panRef.current.x) * clamped) / z,
              y: py0 - ((py0 - panRef.current.y) * clamped) / z,
            }
      zoomRef.current = clamped
      setZoom(clamped)
      apply(!animate)
    },
    [apply, measure],
  )

  const fitSmall = useCallback((img: HTMLImageElement, w = img.naturalWidth, h = img.naturalHeight) => {
    if (!w || !h) return
    const gutter = LB.navX + LB.nav
    const boxW = Math.min(LB.w, window.innerWidth - gutter * 2)
    const boxH = Math.min(LB.h, window.innerHeight - gutter * 3)
    const min = LB.min
    const fit = Math.min(1, boxW / w, boxH / h)
    if (Math.max(w, h) < min) {
      const grow = min / Math.max(w, h)
      img.style.width = `${w * grow}px`
      img.style.height = `${h * grow}px`
      if (Math.max(w, h) < LB.pixelated) img.dataset.pixelated = ""
      return
    }
    if (Math.min(w, h) * fit >= min) return
    const keep = Math.min(1, (w < h ? boxW : boxH) / Math.min(w, h))
    img.dataset.long = w < h ? "y" : "x"
    if (stageRef.current) stageRef.current.dataset.edgeFade = img.dataset.long
    img.style.width = `${w * keep}px`
    img.style.height = `${h * keep}px`
  }, [])

  const handleClose = useCallback(() => {
    if (closingRef.current) return
    closingRef.current = true
    if (veilRef.current) veilRef.current.style.opacity = "0"
    onClose()
    if (from?.isConnected) {
      from.focus({ preventScroll: true, focusVisible: returnFocusVisibleRef.current } as FocusOptions)
    }
  }, [from, onClose])

  const slide = useCallback((el: HTMLElement, fromTransform: string, veilOpacity?: number) => {
    el.animate([{ transform: fromTransform }, { transform: "none" }], {
      duration: speed("snap"),
      easing: ease("out"),
    })
    if (veilOpacity !== undefined && veilRef.current) {
      veilRef.current.style.opacity = String(veilOpacity)
    }
  }, [])

  const show = useCallback(
    (next: number, dir: -1 | 1) => {
      if (closingRef.current) return
      if (next < 0 || next >= items.length) return
      if (next === indexRef.current) return
      panRef.current = { x: 0, y: 0 }
      zoomRef.current = 1
      setZoom(1)
      if (stageRef.current) {
        delete stageRef.current.dataset.edgeFade
        stageRef.current.scrollTo(0, 0)
      }
      if (onIndexChange) onIndexChange(next)
      else setInternalIndex(next)
      preload(items[next + dir])
    },
    [items, onIndexChange],
  )

  // Reveal instantly on next frame + preload neighbours two frames after open
  useEffect(() => {
    const raf = requestAnimationFrame(() => setReady(true))
    whenIdleOpen(() => {
      preload(items[safeIndex + 1])
      preload(items[safeIndex - 1])
    })
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Reset zoom/pan cleanly when active item changes
  useEffect(() => {
    panRef.current = { x: 0, y: 0 }
    zoomRef.current = 1
    setZoom(1)
    if (mediaRef.current) {
      mediaRef.current.style.transition = ""
      mediaRef.current.style.transform = ""
    }
  }, [currentItem.id])

  // Populate file size for images/videos when not already known on item
  useEffect(() => {
    const id = currentItem.id
    if (sizes[id] !== undefined) return
    const known = currentItem.size ?? currentItem.blob?.size
    if (known && known > 0) {
      setSizes((prev) => ({ ...prev, [id]: known }))
      return
    }
    const src = sourceOf(currentItem)
    if (src.startsWith("blob:") || src.startsWith("data:")) {
      void fetch(src)
        .then((r) => r.blob())
        .then((blob) => {
          if (blob.size > 0) setSizes((prev) => ({ ...prev, [id]: blob.size }))
        })
        .catch(() => undefined)
      return
    }
    try {
      const fullUrl = new URL(src, window.location.href).href
      const timing = performance.getEntriesByName(fullUrl).at(-1) as PerformanceResourceTiming | undefined
      if (timing?.decodedBodySize) {
        setSizes((prev) => ({ ...prev, [id]: timing.decodedBodySize }))
        return
      }
    } catch {
      // Ignore invalid URL
    }
    void fetch(src, { method: "HEAD" })
      .then((response) => {
        setFound((prev) => ({ ...prev, [id]: response.ok }))
        const bytes = Number(response.headers.get("content-length"))
        if (bytes > 0) setSizes((prev) => ({ ...prev, [id]: bytes }))
      })
      .catch(() => undefined)
  }, [currentItem, sizes])

  // Global keyboard shortcuts (Escape, +, -, 0, Arrows)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const key = event.key
      const zoomed = zoomRef.current > 1
      const step = limits["lightbox-pan"]
      const handled = (() => {
        if (key === "Escape") {
          handleClose()
          return true
        }
        if (key === "+" || key === "=") {
          zoomTo(zoomRef.current * limits["zoom-step"])
          return true
        }
        if (key === "-") {
          zoomTo(zoomRef.current / limits["zoom-step"])
          return true
        }
        if (key === "0") {
          zoomTo(1)
          return true
        }
        if (!key.startsWith("Arrow")) return false
        if (zoomed) {
          panRef.current = {
            x: panRef.current.x + (key === "ArrowLeft" ? step : key === "ArrowRight" ? -step : 0),
            y: panRef.current.y + (key === "ArrowUp" ? step : key === "ArrowDown" ? -step : 0),
          }
          apply()
          return true
        }
        if (key !== "ArrowLeft" && key !== "ArrowRight") return false
        const dir: -1 | 1 = key === "ArrowLeft" ? -1 : 1
        show(indexRef.current + dir, dir)
        return true
      })()
      if (!handled) return
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [apply, handleClose, show, zoomTo])

  // Wheel zoom (Ctrl+wheel) & wheel pan when zoomed
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) {
        event.preventDefault()
        zoomTo(zoomRef.current * Math.exp(-event.deltaY * limits["zoom-wheel"]), {
          x: event.clientX,
          y: event.clientY,
        })
        return
      }
      if (zoomRef.current === 1) return
      event.preventDefault()
      panRef.current = {
        x: panRef.current.x - event.deltaX,
        y: panRef.current.y - event.deltaY,
      }
      apply(true)
    }
    stage.addEventListener("wheel", onWheel, { passive: false })
    return () => stage.removeEventListener("wheel", onWheel)
  }, [apply, zoomTo])

  const spread = () => {
    const [a, b] = [...pointersRef.current.values()]
    return {
      dist: Math.hypot(a!.x - b!.x, a!.y - b!.y),
      mid: { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 },
    }
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const stage = stageRef.current
    if (
      !stage ||
      event.button !== 0 ||
      !(event.target as HTMLElement).closest("img[data-picture]:not([data-long])")
    ) {
      return
    }
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    stage.setPointerCapture(event.pointerId)
    if (pointersRef.current.size === 2 && zoomable()) {
      if (dragRef.current && mediaRef.current) mediaRef.current.style.transform = ""
      pinchRef.current = { dist: spread().dist, zoom: zoomRef.current }
      dragRef.current = undefined
      return
    }
    if (pointersRef.current.size > 1) return
    measure()
    velocityRef.current.x.reset()
    velocityRef.current.y.reset()
    dragRef.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      panX: panRef.current.x,
      panY: panRef.current.y,
      touch: event.pointerType !== "mouse",
      moved: false,
      axis: undefined,
    }
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const stage = stageRef.current
    if (!stage || !pointersRef.current.has(event.pointerId)) return
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pinchRef.current && pointersRef.current.size === 2) {
      const { dist, mid } = spread()
      zoomTo(pinchRef.current.zoom * (dist / pinchRef.current.dist), mid)
      return
    }
    const drag = dragRef.current
    if (!drag || drag.id !== event.pointerId) return
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    velocityRef.current.x.add(event.timeStamp, event.clientX)
    velocityRef.current.y.add(event.timeStamp, event.clientY)
    if (!drag.moved && Math.hypot(dx, dy) < limits["lightbox-drag-slop"]) return
    drag.moved = true
    stage.dataset.dragging = ""
    const img = mediaRef.current
    if (!img) return
    if (zoomRef.current > 1) {
      const edge = bounds()
      panRef.current = { x: drag.panX + dx, y: drag.panY + dy }
      paint(
        band(panRef.current.x, edge.x, sizeRef.current.w),
        band(panRef.current.y, edge.y, sizeRef.current.h),
        false,
      )
      return
    }
    drag.axis ??= lockAxis(dx, dy)
    img.style.transition = "none"
    if (drag.axis === "x") {
      const end =
        (dx > 0 && indexRef.current === 0) || (dx < 0 && indexRef.current === items.length - 1)
      img.style.transform = `translateX(${end ? Math.sign(dx) * rubberBand(Math.abs(dx), stage.clientWidth) : dx}px)`
    }
    if (drag.axis === "y") {
      img.style.transform = `translateY(${dy}px)`
      if (veilRef.current) {
        veilRef.current.style.transition = "none"
        veilRef.current.style.opacity = String(Math.max(0, 1 - Math.abs(dy) / (window.innerHeight / 2)))
      }
    }
  }

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const stage = stageRef.current
    if (!stage || !pointersRef.current.delete(event.pointerId)) return
    if (stage.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId)
    if (pinchRef.current) {
      if (pointersRef.current.size === 0) pinchRef.current = undefined
      return
    }
    const held = dragRef.current
    if (!held || held.id !== event.pointerId) return
    dragRef.current = undefined
    delete stage.dataset.dragging
    const dx = event.clientX - held.x
    const dy = event.clientY - held.y
    const img = mediaRef.current
    if (veilRef.current) veilRef.current.style.transition = ""
    if (!held.moved) {
      if (!held.touch || !zoomable()) return
      const now = event.timeStamp
      const lastTap = lastTapRef.current
      const twice =
        lastTap &&
        now - lastTap.at < behavior.doubleTapMs &&
        Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) <
          limits["lightbox-drag-slop"] * 4
      lastTapRef.current = twice ? undefined : { at: now, x: event.clientX, y: event.clientY }
      if (twice) {
        zoomTo(
          zoomRef.current > 1 ? 1 : limits["zoom-toggle"],
          { x: event.clientX, y: event.clientY },
          true,
        )
      }
      return
    }
    swallowClickRef.current = true
    if (!img) return
    if (zoomRef.current > 1) {
      apply(false)
      return
    }
    if (held.axis === "x") {
      const thrown = dx + projectDistance(velocityRef.current.x.velocity(event.timeStamp), THROW_RATE)
      const dir: -1 | 1 = thrown < 0 ? 1 : -1
      const next = indexRef.current + dir
      if (Math.abs(thrown) > stage.clientWidth / 2 && next >= 0 && next < items.length) {
        show(next, dir)
        return
      }
      img.style.transform = ""
      slide(img, `translateX(${dx}px)`)
      return
    }
    if (held.axis === "y") {
      const thrown = dy + projectDistance(velocityRef.current.y.velocity(event.timeStamp), THROW_RATE)
      if (Math.abs(thrown) > window.innerHeight / 4) {
        handleClose()
        return
      }
      img.style.transform = ""
      slide(img, `translateY(${dy}px)`, 1)
    }
  }

  const onStageClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (swallowClickRef.current) {
      swallowClickRef.current = false
      return
    }
    if (event.detail === 0 || !zoomable()) return
    const native = event.nativeEvent as PointerEvent
    if (native.pointerType === "touch") return
    if (!(event.target as HTMLElement).closest("img[data-picture]")) return
    zoomTo(
      zoomRef.current > 1 ? 1 : limits["zoom-toggle"],
      { x: event.clientX, y: event.clientY },
      true,
    )
  }

  const failItem = useCallback(
    (entry: LightboxItem, message?: string) => {
      setFailed((all) => ({
        ...all,
        [entry.id]: message ?? lightboxFailureMessage(entry.name, found[entry.id]),
      }))
    },
    [found],
  )

  const handleImageLoad = useCallback(
    (event: SyntheticEvent<HTMLImageElement>) => {
      const img = event.currentTarget
      if (img.naturalWidth && img.naturalHeight) {
        setDims((all) => ({
          ...all,
          [currentItem.id]: `${img.naturalWidth.toLocaleString()} × ${img.naturalHeight.toLocaleString()}`,
        }))
        fitSmall(img)
      }
    },
    [currentItem.id, fitSmall],
  )

  const handleImageError = useCallback(() => {
    const src = sourceOf(currentItem)
    if (src.startsWith("blob:") || src.startsWith("data:")) {
      failItem(currentItem)
      return
    }
    void fetch(src, { method: "HEAD" }).then(
      (response) => {
        setFound((all) => ({ ...all, [currentItem.id]: response.ok }))
        setFailed((all) => ({
          ...all,
          [currentItem.id]: lightboxFailureMessage(currentItem.name, response.ok),
        }))
      },
      () => failItem(currentItem),
    )
  }, [currentItem, failItem])

  const retry = () => {
    setFailed((all) => {
      const next = { ...all }
      delete next[currentItem.id]
      return next
    })
    setRetrySeq((all) => ({ ...all, [currentItem.id]: (all[currentItem.id] ?? 0) + 1 }))
  }

  const handleDownload = () => {
    const link = document.createElement("a")
    link.href = sourceOf(currentItem)
    link.download = currentItem.name
    link.click()
    ackDownload("yes")
  }

  const handleCopy = async () => {
    const read = texts[currentItem.id]
    const target = {
      target: currentItem.name,
      unavailable: "Copying needs a secure page (https) or a newer browser.",
      failure: `Couldn’t copy ${currentItem.name}`,
    }
    try {
      if (read) {
        await writeTextToClipboard(read.text, target)
      } else {
        try {
          const blob = currentItem.blob ?? (await (await fetch(sourceOf(currentItem))).blob())
          await writeBlobToClipboard(blob, target)
        } catch {
          await writeTextToClipboard(new URL(sourceOf(currentItem), window.location.href).href, target)
        }
      }
      ackCopy("yes")
    } catch {
      ackCopy("no")
    }
  }

  const itemIsImage = isItemImage(currentItem)
  const itemIsVideo = isItemVideo(currentItem)
  const isDocument = !itemIsImage && !itemIsVideo
  const currentFailure = failed[currentItem.id]
  const currentSize = sizes[currentItem.id]
  const currentPages = pages[currentItem.id]
  const currentDims = dims[currentItem.id]
  const currentAttempt = retrySeq[currentItem.id] ?? 0

  return (
    <BaseDialog.Root
      open
      onOpenChange={(next) => {
        if (!next) handleClose()
      }}
    >
      <BaseDialog.Portal>
        <BaseDialog.Backdrop
          ref={veilRef}
          data-slot="lightbox-backdrop"
          className="fixed inset-0 z-50 bg-black/85 transition-opacity duration-snap ease-out data-starting-style:opacity-0 data-ending-style:opacity-0"
        />
        <BaseDialog.Popup
          data-slot="lightbox"
          data-material="solid"
          aria-label={currentItem.name}
          data-ready={ready ? "" : undefined}
          data-zoomed={zoom > 1 ? "" : undefined}
          data-failed={currentFailure ? "" : undefined}
          className="group/lightbox fixed inset-0 z-50 flex flex-col items-center justify-center bg-transparent outline-none"
          onClick={(event) => {
            if (!(event.target as HTMLElement).closest("button, [data-picture], [data-previewable], [role=group]")) {
              handleClose()
            }
          }}
        >
          {!isDocument ? (
            <div
              data-lightbox-header=""
              className="absolute inset-x-6 top-5 z-10 flex items-center gap-2 opacity-0 transition-opacity duration-snap group-data-ready/lightbox:opacity-100 max-sm:inset-x-4 max-sm:gap-1.5"
            >
              <PierreEntryIcon pathValue={currentItem.name} kind="file" className="size-4 shrink-0" />
              <MiddleTruncate
                text={currentItem.name}
                className="min-w-0 font-semibold text-body text-on-scrim"
              />
              <em className="me-auto flex shrink-0 gap-2.5 text-caption not-italic text-on-scrim-muted tabular-nums max-sm:gap-1.5 max-sm:[&>span:not([data-count])]:hidden">
                {items.length > 1 ? (
                  <span data-count="" aria-live="polite" aria-atomic="true">
                    {safeIndex + 1} / {items.length}
                  </span>
                ) : null}
                {currentSize && currentSize > 0 ? (
                  <span data-size="">{formatAttachmentSize(currentSize)}</span>
                ) : null}
                {currentPages ? (
                  <span>{currentPages === 1 ? "1 page" : `${currentPages} pages`}</span>
                ) : null}
                {currentDims ? <span data-dims="">{currentDims}</span> : null}
              </em>

              {itemIsImage && !currentFailure ? (
                <button
                  type="button"
                  data-action="zoom"
                  aria-label={zoom > 1 ? "Reset zoom" : "Zoom in"}
                  aria-pressed={zoom > 1}
                  className={buttonClass(
                    "media-close",
                    "icon-sm",
                    "flex-none rounded-full ring-1 ring-white/12",
                  )}
                  onClick={() => zoomTo(zoom > 1 ? 1 : limits["zoom-toggle"], undefined, true)}
                >
                  {zoom > 1 ? (
                    <ZoomOut className="size-4" aria-hidden="true" />
                  ) : (
                    <ZoomIn className="size-4" aria-hidden="true" />
                  )}
                </button>
              ) : null}

              <button
                type="button"
                data-action="copy"
                data-ack={copied}
                aria-label={copied === "yes" ? "Copied" : "Copy"}
                title={
                  texts[currentItem.id]?.truncated
                    ? "Copy preview"
                    : texts[currentItem.id]
                      ? "Copy contents"
                      : "Copy file"
                }
                className={buttonClass(
                  "media-close",
                  "sm",
                  "flex-none rounded-full ring-1 ring-white/12 max-sm:size-8 max-sm:px-0 max-sm:*:[span]:hidden",
                )}
                onClick={() => void handleCopy()}
              >
                {copied === "yes" ? (
                  <Check className={ACK_ICON} aria-hidden="true" />
                ) : (
                  <Copy className="size-4" aria-hidden="true" />
                )}
                <span className={LABELS}>
                  {COPY_LABELS.map((entry) => (
                    <span
                      key={entry.text}
                      className={entry.state === copied ? undefined : "invisible"}
                      aria-hidden={entry.state === copied ? undefined : "true"}
                    >
                      {entry.text}
                    </span>
                  ))}
                </span>
              </button>

              <button
                type="button"
                data-action="download"
                data-ack={downloaded}
                aria-label={downloaded ? "Saved" : "Download"}
                className={buttonClass(
                  "media-close",
                  "sm",
                  "flex-none rounded-full ring-1 ring-white/12 max-sm:size-8 max-sm:px-0 max-sm:*:[span]:hidden",
                )}
                onClick={handleDownload}
              >
                {downloaded ? (
                  <Check className={ACK_ICON} aria-hidden="true" />
                ) : (
                  <Download className="size-4" aria-hidden="true" />
                )}
                <span className={LABELS}>
                  <span className={downloaded ? "invisible" : undefined}>Download</span>
                  <span
                    className={downloaded ? undefined : "invisible"}
                    aria-hidden={downloaded ? undefined : "true"}
                  >
                    Saved
                  </span>
                </span>
              </button>

              <button
                type="button"
                data-action="close"
                aria-label="Close"
                className={buttonClass("media-close", "icon-sm", "flex-none rounded-full ring-1 ring-white/12")}
                onClick={handleClose}
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
          ) : null}

          <div
            ref={stageRef}
            data-stage=""
            className="group/stage relative grid max-h-[calc(100dvh-160px)] max-w-[calc(100vw-64px)] place-items-center group-data-failed/lightbox:[&>:last-child]:invisible [&>img]:block [&>img]:max-h-[min(700px,calc(100dvh-12rem))] [&>img]:max-w-[min(1080px,calc(100vw-8rem))] [&>img]:rounded-lg [&>img]:shadow-lg [&>img]:select-none [&>video]:block [&>video]:max-h-[min(700px,calc(100dvh-12rem))] [&>video]:max-w-[min(1080px,calc(100vw-8rem))] [&>video]:rounded-lg [&>video]:shadow-lg"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onClick={onStageClick}
          >
            {itemIsImage ? (
              <AttachmentImage
                key={`${currentItem.id}:${currentAttempt}`}
                imgRef={mediaRef}
                name={currentItem.name}
                mimeType={currentItem.mime}
                src={sourceOf(currentItem)}
                alt={currentItem.name}
                decoding="sync"
                dataPicture
                className={PICTURE}
                onLoad={handleImageLoad}
                onError={handleImageError}
              />
            ) : itemIsVideo ? (
              <video
                key={`${currentItem.id}:${currentAttempt}`}
                src={sourceOf(currentItem)}
                controls
                autoPlay
                playsInline
                data-picture=""
                className={PICTURE}
                onError={() => failItem(currentItem)}
              />
            ) : (
              <DocumentSlide
                key={`${currentItem.id}:${currentAttempt}`}
                item={currentItem}
                attempt={currentAttempt}
                onClose={handleClose}
                onFail={(msg) => failItem(currentItem, msg)}
                onSize={(bytes) => setSizes((all) => ({ ...all, [currentItem.id]: bytes }))}
                onText={(text, truncated) =>
                  setTexts((all) => ({ ...all, [currentItem.id]: { text, truncated } }))
                }
                onPages={(count) => setPages((all) => ({ ...all, [currentItem.id]: count }))}
              />
            )}
          </div>

          {itemIsImage && !currentFailure ? (
            <div
              role="group"
              aria-label="Zoom"
              className="absolute bottom-4 left-4 z-10 flex items-center gap-0.5 rounded-xl bg-scrim-control p-1 opacity-0 ring-1 ring-white/12 transition-opacity duration-snap group-data-ready/lightbox:opacity-100 *:[button]:relative *:[button]:grid *:[button]:h-7 *:[button]:min-w-7 *:[button]:cursor-pointer *:[button]:place-items-center *:[button]:rounded-md *:[button]:border-0 *:[button]:bg-transparent *:[button]:px-2 *:[button]:text-body *:[button]:text-on-scrim-muted *:[button]:hover:bg-on-scrim-wash *:[button]:hover:text-on-scrim *:[button]:aria-pressed:text-on-scrim *:[button]:disabled:opacity-40 *:[span]:min-w-11 *:[span]:text-center *:[span]:text-body *:[span]:text-on-scrim-muted *:[span]:tabular-nums"
            >
              <button
                type="button"
                aria-label="Zoom out"
                disabled={zoom <= 1}
                onClick={() => zoomTo(zoomRef.current / limits["zoom-step"])}
              >
                <Minus className="size-3" aria-hidden="true" />
              </button>
              <span>{Math.round(zoom * 100)}%</span>
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => zoomTo(zoomRef.current * limits["zoom-step"])}
              >
                <Plus className="size-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                data-preset=""
                aria-pressed={zoom === 1 ? "true" : "false"}
                onClick={() => zoomTo(1, undefined, true)}
              >
                100%
              </button>
              <button
                type="button"
                data-preset=""
                aria-pressed={zoom === 2 ? "true" : "false"}
                onClick={() => zoomTo(2, undefined, true)}
              >
                200%
              </button>
              <button
                type="button"
                aria-label="Reset zoom"
                onClick={() => zoomTo(1, undefined, true)}
              >
                <RotateCcw className="size-3" aria-hidden="true" />
              </button>
            </div>
          ) : null}

          {currentFailure ? (
            <div
              className="absolute flex max-w-[calc(100vw-4rem)] flex-col items-center gap-3 text-center text-body text-on-scrim-muted"
              role="alert"
            >
              <span className="grid size-10 place-items-center rounded-lg bg-on-scrim-wash text-on-scrim-muted">
                {itemIsImage ? (
                  <ImageIcon className="size-4" aria-hidden="true" />
                ) : (
                  <FileIcon className="size-4" aria-hidden="true" />
                )}
              </span>
              <p>{currentFailure}</p>
              <button
                type="button"
                data-action="retry"
                className={buttonClass("media-close", "sm", "rounded-full text-on-scrim")}
                onClick={retry}
              >
                Try again
              </button>
            </div>
          ) : null}

          {items.length > 1 ? (
            <>
              <button
                type="button"
                data-dir="prev"
                aria-label="Previous image"
                disabled={safeIndex === 0}
                className={cn(
                  NAV_BTN_CLASS,
                  "left-7 opacity-0 group-data-ready/lightbox:opacity-100 disabled:pointer-events-none disabled:opacity-30",
                )}
                onClick={() => show(safeIndex - 1, -1)}
              >
                <ChevronLeft className="size-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                data-dir="next"
                aria-label="Next image"
                disabled={safeIndex === items.length - 1}
                className={cn(
                  NAV_BTN_CLASS,
                  "right-7 opacity-0 group-data-ready/lightbox:opacity-100 disabled:pointer-events-none disabled:opacity-30",
                )}
                onClick={() => show(safeIndex + 1, 1)}
              >
                <ChevronRight className="size-4" aria-hidden="true" />
              </button>
              <div
                data-edge-fade="x"
                className="absolute bottom-5.5 z-10 flex max-w-[calc(100vw-2rem)] gap-1.5 overflow-x-auto overscroll-x-contain rounded-xl bg-scrim-control p-1.5 opacity-0 transition-opacity duration-snap group-data-ready/lightbox:opacity-100 *:[button]:relative *:[button]:size-11 *:[button]:flex-none *:[button]:cursor-pointer *:[button]:overflow-hidden *:[button]:rounded-lg *:[button]:border-0 *:[button]:p-0 *:[button]:opacity-50 *:[button]:transition-opacity *:[button]:data-on:opacity-100 *:[button]:data-on:ring-2 *:[button]:data-on:ring-on-scrim [&_img]:block [&_img]:size-full [&_img]:object-cover"
              >
                {items.map((entry, idx) => (
                  <button
                    key={entry.id}
                    type="button"
                    data-on={idx === safeIndex ? "" : undefined}
                    aria-label={entry.name}
                    aria-current={idx === safeIndex ? "true" : undefined}
                    onClick={() => show(idx, idx > safeIndex ? 1 : -1)}
                  >
                    {isItemImage(entry) && !failed[entry.id] ? (
                      <img
                        src={sourceOf(entry)}
                        alt=""
                        draggable={false}
                        onError={() => failItem(entry)}
                      />
                    ) : (
                      <span className="grid size-full place-items-center bg-fill-card">
                        <PierreEntryIcon pathValue={entry.name} kind="file" className="m-auto size-3.5" />
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </>
          ) : null}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  )
}

/** Global host mounted once in AppRootLayout so openLightbox(...) works from anywhere in the app. */
export function LightboxHost() {
  const opening = useLightboxOpening()
  if (!opening || opening.items.length === 0) return null
  return (
    <LightboxViewer
      items={opening.items}
      initialIndex={opening.index}
      from={opening.from}
      onClose={closeLightbox}
    />
  )
}

/** Backwards-compatible controlled Lightbox export (used by Transcript.tsx). */
export function Lightbox({ images, index, onClose, onIndexChange }: LightboxProps) {
  const items = useMemo<readonly LightboxItem[]>(
    () =>
      images.map((image, idx) => ({
        id: `${image.src}:${idx}`,
        name: image.alt || "image.png",
        src: image.src,
        mime: "image/*",
      })),
    [images],
  )
  if (items.length === 0) return null
  const safeIndex = ((index % items.length) + items.length) % items.length
  return (
    <LightboxViewer
      items={items}
      initialIndex={safeIndex}
      controlledIndex={safeIndex}
      onIndexChange={onIndexChange}
      from={null}
      onClose={onClose}
    />
  )
}
