import { ArrowExpand01Icon, Cancel01Icon } from "@hugeicons/core-free-icons"
import { AppIcon } from "~/components/ui/huge-icon"
import { memo, useCallback, useEffect, useRef, useState } from "react"
import {
  HTML_RENDER_DEFAULT_HEIGHT,
  HTML_RENDER_MAX_HEIGHT,
  HTML_RENDER_MIN_HEIGHT,
} from "@kiko/protocol/html-render"
import { Button, buttonClass } from "~/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogTitle } from "~/components/ui/dialog"
import { Skeleton } from "~/components/ui/controls"
import { backendFetch, isCrossOriginBackend } from "~/lib/backend-config"

/** How long a loaded frame may stay hidden waiting for its first height report before it is shown anyway. */
const FIRST_HEIGHT_WAIT_MS = 600
const WIDTH_BUCKET_PX = 4
const PERSIST_DELAY_MS = 400
const STORAGE_KEY = "kiko:heights:visual"
const MAX_HEIGHT_ENTRIES = 200

const THEME_KEYS = [
  ["--background", "--cds-page-bg"],
  ["--foreground", "--cds-text-primary"],
  ["--muted", "--cds-surface-2"],
  ["--muted-foreground", "--cds-text-secondary"],
  ["--card", "--cds-surface-panel"],
  ["--card-foreground", "--cds-text-primary"],
  ["--popover", "--cds-surface-popover"],
  ["--popover-foreground", "--cds-text-primary"],
  ["--secondary", "--cds-fill-control"],
  ["--secondary-foreground", "--cds-text-primary"],
  ["--border", "--cds-border-line"],
  ["--ring", "--cds-fill-accent"],
  ["--primary", "--cds-fill-accent"],
  ["--primary-foreground", "--cds-fill-primary"],
  ["--accent", "--cds-fill-accent"],
  ["--accent-foreground", "--cds-fill-primary"],
  ["--success", "--cds-text-success"],
  ["--warning", "--cds-text-warning"],
  ["--danger", "--cds-text-danger"],
  ["--destructive", "--cds-text-danger"],
  ["--code-background", "--cds-bg-neutral"],
  ["--radius", "--radius-lg"],
  ["--font-sans", "--font-sans"],
  ["--font-mono", "--font-mono"],
  ["--chart-1", "--cds-chart-categorical-1"],
  ["--chart-2", "--cds-chart-categorical-2"],
  ["--chart-3", "--cds-chart-categorical-3"],
  ["--chart-4", "--cds-chart-categorical-4"],
  ["--chart-5", "--cds-chart-categorical-5"],
  ["--chart-6", "--cds-chart-categorical-6"],
  ["--chart-7", "--cds-chart-categorical-7"],
  ["--chart-8", "--cds-chart-categorical-8"],
] as const

interface ThemePayload {
  readonly scheme: "dark" | "light"
  readonly vars: Readonly<Record<string, string>>
}

let cachedThemePayload: (ThemePayload & { readonly stamp: string }) | undefined

const themeStamp = (root: HTMLElement): string =>
  `${root.className}\u0001${root.getAttribute("style") ?? ""}\u0001${root.dataset.theme ?? ""}`

const VISUAL_BOOTSTRAP_REV = 3

function resolveCssColor(raw: string): string {
  if (!raw || !raw.includes("var(") || typeof document === "undefined") return raw
  const probe = document.createElement("span")
  probe.style.color = raw
  document.documentElement.appendChild(probe)
  const resolved = getComputedStyle(probe).color
  probe.remove()
  return resolved || raw
}

function readThemePayload(): ThemePayload {
  if (typeof document === "undefined") {
    return { scheme: "dark", vars: {} }
  }
  const root = document.documentElement
  const stamp = themeStamp(root)
  if (cachedThemePayload?.stamp === stamp) return cachedThemePayload
  const css = getComputedStyle(root)
  const vars: Record<string, string> = {}
  for (const [alias, token] of THEME_KEYS) {
    const val = css.getPropertyValue(token).trim()
    if (val) vars[alias] = alias.startsWith("--font-") || alias === "--radius" ? val : resolveCssColor(val)
  }
  const isDark =
    root.classList.contains("dark") ||
    root.dataset.theme === "dark" ||
    css.colorScheme.includes("dark")
  cachedThemePayload = {
    stamp,
    scheme: isDark ? "dark" : "light",
    vars,
  }
  return cachedThemePayload
}

const dropThemePayload = () => {
  cachedThemePayload = undefined
}

function buildFrameHash(containScroll: boolean): string {
  const theme = encodeURIComponent(JSON.stringify(readThemePayload()))
  return `kiko-theme=${theme}${containScroll ? "&kiko-contain-scroll" : ""}&tock-theme=${theme}${containScroll ? "&tock-contain-scroll" : ""}`
}

function buildFramePath(id: string, version: number): string {
  return `/api/visuals/${encodeURIComponent(id)}?v=${version}&r=${VISUAL_BOOTSTRAP_REV}`
}

function buildFrameUrl(id: string, version: number, containScroll: boolean): string {
  return `${buildFramePath(id, version)}#${buildFrameHash(containScroll)}`
}

async function resolveFrameSrc(
  id: string,
  version: number,
  containScroll: boolean,
  signal?: AbortSignal,
): Promise<{ readonly src: string; readonly blobUrl: string | null }> {
  if (!isCrossOriginBackend()) {
    return { src: buildFrameUrl(id, version, containScroll), blobUrl: null }
  }
  const res = await backendFetch(buildFramePath(id, version), { signal })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const html = await res.text()
  const blobUrl = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }))
  return { src: `${blobUrl}#${buildFrameHash(containScroll)}`, blobUrl }
}

// Bounded LRU height cache mirrored to sessionStorage (ported from apps/web/src/lib/visual-heights.ts).
const heightEntries = new Map<string, number>()
const latestHeightBucket = new Map<string, number>()
let heightsLoaded = false
let persistTimer: ReturnType<typeof setTimeout> | undefined

const bucketOf = (width: number): number => Math.round(width / WIDTH_BUCKET_PX)
const compositeKey = (key: string, bucket: number): string => `${key}\u0001${bucket}`

function loadHeightsOnce(): void {
  if (heightsLoaded) return
  heightsLoaded = true
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    const rows: unknown = raw ? JSON.parse(raw) : []
    if (!Array.isArray(rows)) return
    for (const row of rows.slice(-MAX_HEIGHT_ENTRIES)) {
      if (!Array.isArray(row)) continue
      const [key, bucket, height] = row as unknown[]
      if (
        typeof key !== "string" ||
        typeof bucket !== "number" ||
        typeof height !== "number" ||
        !(height > 0)
      ) {
        continue
      }
      heightEntries.set(compositeKey(key, bucket), height)
      latestHeightBucket.set(key, bucket)
    }
  } catch {
    // Storage unavailable: keep heights in memory.
  }
}

function persistHeights(): void {
  persistTimer = undefined
  try {
    const rows = [...heightEntries].map(([composite, height]) => {
      const at = composite.lastIndexOf("\u0001")
      return [composite.slice(0, at), Number(composite.slice(at + 1)), height]
    })
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(rows))
  } catch {
    // Over quota or unavailable: keep heights in memory.
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    if (persistTimer === undefined) return
    clearTimeout(persistTimer)
    persistHeights()
  })
}

function readVisualHeight(key: string | undefined, width = 0): number | undefined {
  if (key === undefined) return undefined
  loadHeightsOnce()
  const bucket = width > 0 ? bucketOf(width) : latestHeightBucket.get(key)
  if (bucket === undefined) return undefined
  const composite = compositeKey(key, bucket)
  const height = heightEntries.get(composite)
  if (height === undefined) return undefined
  heightEntries.delete(composite)
  heightEntries.set(composite, height)
  return height
}

function rememberVisualHeight(key: string | undefined, width: number, height: number): void {
  if (key === undefined || width <= 0 || !Number.isFinite(height) || height <= 0) return
  loadHeightsOnce()
  const bucket = bucketOf(width)
  const composite = compositeKey(key, bucket)
  const rounded = Math.round(height)
  const known = heightEntries.get(composite)
  latestHeightBucket.set(key, bucket)
  heightEntries.delete(composite)
  heightEntries.set(composite, rounded)
  if (known === rounded) return
  for (const oldest of heightEntries.keys()) {
    if (heightEntries.size <= MAX_HEIGHT_ENTRIES) break
    heightEntries.delete(oldest)
    const at = oldest.lastIndexOf("\u0001")
    const owner = oldest.slice(0, at)
    if (latestHeightBucket.get(owner) === Number(oldest.slice(at + 1))) {
      latestHeightBucket.delete(owner)
    }
  }
  if (persistTimer === undefined) {
    persistTimer = setTimeout(persistHeights, PERSIST_DELAY_MS)
  }
}

interface FrameSlot {
  readonly key: string
  readonly src: string
}

export interface HtmlRenderFrameProps {
  readonly id: string
  readonly title: string
  readonly version: number
  readonly initialHeight?: number
  readonly streaming?: boolean
}

/**
 * 1:1 React port of T3 Code's `HtmlRenderFrame` + `apps/web/src/chat/cards/html-render-frame.tsx`.
 * Frameless sandboxed iframe served from `/api/visuals/:id?v=:version#kiko-theme=...` with pre-paint
 * theme bootstrap, live postMessage theme sync, height reporting + LRU cache, double-buffered updates,
 * streaming skeleton, and fullscreen dialog preview.
 */
export const HtmlRenderFrame = memo(function HtmlRenderFrame({
  id,
  title,
  version,
  initialHeight,
  streaming = false,
}: HtmlRenderFrameProps) {
  const slotKey = `${id}:v${version}`
  const boxRef = useRef<HTMLDivElement | null>(null)
  const frameRefs = useRef<Map<string, HTMLIFrameElement>>(new Map())
  const modalFrameRef = useRef<HTMLIFrameElement | null>(null)
  const awaitingHeightRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const widthRef = useRef(0)

  const [frames, setFrames] = useState<readonly FrameSlot[]>(() =>
    streaming || isCrossOriginBackend() ? [] : [{ key: slotKey, src: buildFrameUrl(id, version, true) }],
  )
  const blobUrlsRef = useRef<Set<string>>(new Set())
  const modalBlobUrlRef = useRef<string | null>(null)
  const [activeKey, setActiveKey] = useState<string | null>(() => (streaming ? null : slotKey))
  const [readyKey, setReadyKey] = useState<string | null>(null)
  const [height, setHeight] = useState<number>(
    () => readVisualHeight(slotKey, 0) ?? initialHeight ?? HTML_RENDER_DEFAULT_HEIGHT,
  )
  const [expanded, setExpanded] = useState(false)
  const [modalSrc, setModalSrc] = useState<string | null>(null)
  const [nearEver, setNearEver] = useState(false)

  const stateRef = useRef({ slotKey, activeKey, readyKey })
  stateRef.current = { slotKey, activeKey, readyKey }

  const ready = readyKey !== null && readyKey === activeKey

  const postThemeTo = useCallback((target: HTMLIFrameElement | null | undefined) => {
    target?.contentWindow?.postMessage(
      { kikoHtml: 1, tockHtml: 1, type: "theme", theme: readThemePayload() },
      "*",
    )
  }, [])

  const postThemeAll = useCallback(() => {
    for (const el of frameRefs.current.values()) postThemeTo(el)
    postThemeTo(modalFrameRef.current)
  }, [postThemeTo])

  const stopAwaiting = useCallback((key: string) => {
    const timer = awaitingHeightRef.current.get(key)
    if (timer !== undefined) {
      clearTimeout(timer)
      awaitingHeightRef.current.delete(key)
    }
  }, [])

  const promoteLoaded = useCallback(
    (targetKey: string) => {
      stopAwaiting(targetKey)
      // Wait two frames so the loaded document completes its first paint before revealing.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setFrames((prev) => {
            if (!prev.some((f) => f.key === targetKey)) return prev
            return prev.filter((f) => f.key === targetKey)
          })
          setActiveKey(targetKey)
          setReadyKey(targetKey)
          for (const existingKey of frameRefs.current.keys()) {
            if (existingKey !== targetKey) frameRefs.current.delete(existingKey)
          }
        })
      })
    },
    [stopAwaiting],
  )

  const promoteOnFirstHeight = useCallback(
    (targetKey: string) => {
      if (awaitingHeightRef.current.has(targetKey) || stateRef.current.readyKey === targetKey) return
      awaitingHeightRef.current.set(
        targetKey,
        setTimeout(() => {
          awaitingHeightRef.current.delete(targetKey)
          promoteLoaded(targetKey)
        }, FIRST_HEIGHT_WAIT_MS),
      )
    },
    [promoteLoaded],
  )

  // Listen for ready / height / Escape messages and sync theme changes.
  // oxlint-disable-next-line kiko-web/no-unreasoned-state-sync -- window message listener for the sandboxed iframes
  useEffect(() => {
    const findSlotKeyBySource = (source: MessageEventSource | null): string | undefined => {
      for (const [k, el] of frameRefs.current.entries()) {
        if (el.contentWindow === source) return k
      }
      return undefined
    }

    const onMessage = (event: MessageEvent) => {
      const fromModal =
        modalFrameRef.current !== null && event.source === modalFrameRef.current.contentWindow
      const sourceSlotKey = fromModal ? undefined : findSlotKeyBySource(event.source)
      if (!fromModal && !sourceSlotKey) return

      const raw: unknown = event.data
      if (typeof raw !== "object" || raw === null) return
      const data = raw as {
        readonly kikoHtml?: unknown
        readonly tockHtml?: unknown
        readonly type?: unknown
        readonly height?: unknown
        readonly key?: unknown
      }
      if (data.kikoHtml !== 1 && data.tockHtml !== 1) return

      if (data.type === "ready") {
        if (fromModal) postThemeTo(modalFrameRef.current)
        else if (sourceSlotKey) postThemeTo(frameRefs.current.get(sourceSlotKey))
        return
      }

      if (data.type === "height" && typeof data.height === "number" && Number.isFinite(data.height)) {
        if (fromModal || !sourceSlotKey) return
        const clamped = Math.max(
          HTML_RENDER_MIN_HEIGHT,
          Math.min(HTML_RENDER_MAX_HEIGHT, Math.ceil(data.height)),
        )
        const w = widthRef.current
        if (w > 0) rememberVisualHeight(sourceSlotKey, w, clamped)
        if (sourceSlotKey === stateRef.current.slotKey || sourceSlotKey === stateRef.current.activeKey) {
          setHeight(clamped)
        }
        if (stateRef.current.readyKey !== sourceSlotKey) {
          promoteLoaded(sourceSlotKey)
        }
        return
      }

      // Only allow Escape to close our fullscreen dialog; never synthesize arbitrary host shortcuts.
      if (data.type === "key" && data.key === "Escape" && fromModal) {
        setExpanded(false)
      }
    }

    const onThemeChange = () => {
      dropThemePayload()
      postThemeAll()
    }

    window.addEventListener("message", onMessage)
    const media = window.matchMedia?.("(prefers-color-scheme: dark)")
    media?.addEventListener?.("change", onThemeChange)

    const themeObserver =
      typeof MutationObserver !== "undefined"
        ? new MutationObserver(onThemeChange)
        : null
    themeObserver?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme"],
    })

    return () => {
      window.removeEventListener("message", onMessage)
      media?.removeEventListener?.("change", onThemeChange)
      themeObserver?.disconnect()
      for (const timer of awaitingHeightRef.current.values()) clearTimeout(timer)
      awaitingHeightRef.current.clear()
      frameRefs.current.clear()
    }
  }, [postThemeAll, postThemeTo, promoteLoaded])

  // Track container width and near-viewport visibility.
  // oxlint-disable-next-line kiko-web/no-unreasoned-state-sync -- a ResizeObserver tracks the box width to restore cached frame heights
  useEffect(() => {
    const box = boxRef.current
    if (!box) return

    const measure = () => {
      const w = Math.round(box.clientWidth)
      if (w <= 0 || w === widthRef.current) return
      widthRef.current = w
      const cached = readVisualHeight(stateRef.current.slotKey, w)
      if (cached !== undefined) setHeight(cached)
    }
    measure()

    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null
    ro?.observe(box)

    if (typeof IntersectionObserver === "undefined") {
      setNearEver(true)
      return () => ro?.disconnect()
    }

    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNearEver(true)
          io.disconnect()
        }
      },
      { rootMargin: "320px 0px" },
    )
    io.observe(box)

    return () => {
      ro?.disconnect()
      io.disconnect()
    }
  }, [])

  // Revoke any cross-origin visual blob URLs on unmount.
  // oxlint-disable-next-line kiko-web/no-unreasoned-state-sync -- revokes the frame object URLs on unmount
  useEffect(() => {
    const urls = blobUrlsRef.current
    return () => {
      for (const u of urls) URL.revokeObjectURL(u)
      urls.clear()
      if (modalBlobUrlRef.current) {
        URL.revokeObjectURL(modalBlobUrlRef.current)
        modalBlobUrlRef.current = null
      }
    }
  }, [])

  // Queue a new double-buffered frame slot whenever id/version/streaming changes.
  // oxlint-disable-next-line kiko-web/no-unreasoned-state-sync -- loads the iframe slot for this render once streaming ends
  useEffect(() => {
    if (streaming) {
      setReadyKey(null)
      return
    }
    const cached = readVisualHeight(slotKey, widthRef.current)
    if (cached !== undefined) setHeight(cached)
    if (!isCrossOriginBackend()) {
      setFrames((prev) => {
        if (prev.some((f) => f.key === slotKey)) return prev
        const currentActive = prev.find((f) => f.key === stateRef.current.activeKey)
        const nextSlot: FrameSlot = { key: slotKey, src: buildFrameUrl(id, version, true) }
        return currentActive ? [currentActive, nextSlot] : [nextSlot]
      })
      setActiveKey((prev) => prev ?? slotKey)
      return
    }
    const controller = new AbortController()
    void resolveFrameSrc(id, version, true, controller.signal)
      .then(({ src, blobUrl }) => {
        if (controller.signal.aborted) {
          if (blobUrl) URL.revokeObjectURL(blobUrl)
          return
        }
        if (blobUrl) blobUrlsRef.current.add(blobUrl)
        setFrames((prev) => {
          if (prev.some((f) => f.key === slotKey)) return prev
          const currentActive = prev.find((f) => f.key === stateRef.current.activeKey)
          const nextSlot: FrameSlot = { key: slotKey, src }
          return currentActive ? [currentActive, nextSlot] : [nextSlot]
        })
        setActiveKey((prev) => prev ?? slotKey)
      })
      .catch(() => {
        // Ignore aborts / transient fetch failures; skeleton stays until retry.
      })
    return () => controller.abort()
  }, [id, slotKey, streaming, version])

  const openModal = useCallback(() => {
    setExpanded(true)
    if (!isCrossOriginBackend()) {
      setModalSrc(buildFrameUrl(id, version, false))
      return
    }
    void resolveFrameSrc(id, version, false)
      .then(({ src, blobUrl }) => {
        if (modalBlobUrlRef.current) URL.revokeObjectURL(modalBlobUrlRef.current)
        modalBlobUrlRef.current = blobUrl
        setModalSrc(src)
      })
      .catch(() => undefined)
  }, [id, version])

  return (
    <div
      ref={boxRef}
      className="group/html-render relative w-full max-w-190 min-w-0 [contain:layout_style]"
      style={{ height: `${height}px` }}
    >
      {nearEver && !streaming
        ? frames.map((slot) => {
            const isActive = activeKey === slot.key && readyKey === slot.key
            return (
              <iframe
                key={slot.key}
                ref={(el) => {
                  if (el) frameRefs.current.set(slot.key, el)
                  else frameRefs.current.delete(slot.key)
                }}
                src={slot.src}
                title={title || "Visual"}
                sandbox="allow-scripts allow-forms"
                allow="fullscreen"
                referrerPolicy="no-referrer"
                aria-hidden={isActive ? undefined : "true"}
                inert={!isActive}
                onLoad={() => {
                  postThemeTo(frameRefs.current.get(slot.key))
                  promoteOnFirstHeight(slot.key)
                }}
                className={
                  isActive
                    ? "relative z-1 block size-full border-0 bg-transparent opacity-100 transition-opacity duration-snap ease-out"
                    : "pointer-events-none absolute inset-0 z-0 block size-full border-0 bg-transparent opacity-0"
                }
              />
            )
          })
        : null}

      {streaming || !ready ? (
        <div
          role="status"
          aria-label="Building visual"
          className="absolute inset-0 flex h-full w-full flex-col gap-3 rounded-xl bg-surface-0 p-4"
        >
          <div className="flex items-center gap-3">
            <Skeleton className="size-9 rounded-lg" />
            <div className="min-w-0 flex-1">
              <Skeleton className="h-3.5 w-36 rounded-sm" />
              <Skeleton className="mt-2 h-3 w-24 rounded-sm" />
            </div>
          </div>
          <div className="grid min-h-0 flex-1 grid-cols-3 items-end gap-3">
            <Skeleton className="h-2/5 rounded-md" />
            <Skeleton className="h-3/5 rounded-md" />
            <Skeleton className="h-4/5 rounded-md" />
          </div>
        </div>
      ) : null}

      {ready && !streaming ? (
        <div className="absolute end-2 top-2 z-2 flex gap-1 opacity-0 transition-opacity duration-snap ease-out focus-within:opacity-100 group-hover/html-render:opacity-100 pointer-coarse:opacity-100">
          <Button
            type="button"
            size="icon-xs"
            variant="secondary"
            aria-label="Open full screen"
            className="glass rounded-full shadow-sm"
            onClick={openModal}
          >
            <AppIcon icon={ArrowExpand01Icon} className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      ) : null}

      <Dialog
        open={expanded}
        onOpenChange={(open) => {
          setExpanded(open)
          if (!open) {
            setModalSrc(null)
            if (modalBlobUrlRef.current) {
              URL.revokeObjectURL(modalBlobUrlRef.current)
              modalBlobUrlRef.current = null
            }
          }
        }}
      >
        <DialogContent
          showCloseButton={false}
          className="flex h-[85dvh] w-[min(92vw,960px)] max-w-[calc(100vw-2rem)] flex-col gap-3 p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <DialogTitle className="truncate text-body font-medium text-primary">
              {title || "Visual"}
            </DialogTitle>
            {/* DialogClose is the button: never nest a Button inside DialogClose. */}
            <DialogClose aria-label="Close" className={buttonClass("ghost", "icon-xs")}>
              <AppIcon icon={Cancel01Icon} className="size-3.5" aria-hidden="true" />
            </DialogClose>
          </div>
          {expanded && modalSrc ? (
            <iframe
              ref={modalFrameRef}
              src={modalSrc}
              title={title || "Visual"}
              sandbox="allow-scripts allow-forms"
              allow="fullscreen"
              referrerPolicy="no-referrer"
              onLoad={() => postThemeTo(modalFrameRef.current)}
              className="min-h-0 w-full flex-1 rounded-lg border-0 bg-transparent"
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
})
