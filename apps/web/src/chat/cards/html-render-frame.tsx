/**
 * 1:1 Solid port of t3code apps/web/src/components/chat/HtmlRenderFrame.tsx @66526def.
 * Frameless directly on the thread background, served from an immutable HTTP URL
 * (/api/visuals/:id?v=:version#tock-theme=...), with pre-paint theme bootstrap,
 * scrollIntoView containment, cached heights, double-buffered updates, and live theme sync.
 */
import { createEffect, createSignal, For, onCleanup, onSettled, Show, untrack } from "solid-js"
import {
  HTML_RENDER_DEFAULT_HEIGHT,
  HTML_RENDER_MAX_HEIGHT,
  HTML_RENDER_MIN_HEIGHT,
} from "@tock/protocol/html-render"
import { Button } from "~/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogTitle } from "~/components/ui/dialog"
import { Icon } from "~/components/ui/icon"
import { Skeleton } from "~/components/ui/skeleton"
import { useVizThemeTick } from "~/surface/rough-svg"
import { observeNearViewport } from "~/surface/viz-cache"
import { readVisualHeight, rememberVisualHeight } from "../visual-heights"

function readThemePayload() {
  const root = document.documentElement
  const css = getComputedStyle(root)
  const scheme = root.classList.contains("dark") ? "dark" : "light"
  const keys = [
    ["--background", "--cds-page-bg"],
    ["--foreground", "--cds-text-primary"],
    ["--muted", "--cds-surface-0"],
    ["--muted-foreground", "--cds-text-secondary"],
    ["--card", "--cds-surface-panel"],
    ["--card-foreground", "--cds-text-primary"],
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
  const vars: Record<string, string> = {}
  for (const [alias, token] of keys) {
    const val = css.getPropertyValue(token).trim()
    if (val) vars[alias] = val
  }
  return { scheme, vars }
}

function buildFrameUrl(id: string, version: number, containScroll: boolean): string {
  const hash = `tock-theme=${encodeURIComponent(JSON.stringify(readThemePayload()))}${containScroll ? "&tock-contain-scroll" : ""}`
  return `/api/visuals/${encodeURIComponent(id)}?v=${version}#${hash}`
}

export function HtmlRenderFrame(props: {
  id: string
  title: string
  version: number
  initialHeight?: number
  streaming?: boolean
}) {
  let box!: HTMLDivElement
  const frameRefs = new Map<string, HTMLIFrameElement>()
  let modalFrame: HTMLIFrameElement | undefined
  const key = () => `${props.id}:v${props.version}`

  interface FrameSlot {
    readonly key: string
    readonly src: string
  }

  // True double-buffering: each revision keeps its own iframe node identity so promoting incoming never reloads the visible iframe.
  const initialSlot = untrack(() => props.streaming)
    ? null
    : {
        key: untrack(key),
        src: buildFrameUrl(
          untrack(() => props.id),
          untrack(() => props.version),
          true,
        ),
      }
  const [frames, setFrames] = createSignal<readonly FrameSlot[]>(initialSlot ? [initialSlot] : [])
  const [activeKey, setActiveKey] = createSignal<string | null>(initialSlot ? initialSlot.key : null)

  const [width, setWidth] = createSignal(0)
  const [height, setHeight] = createSignal(
    readVisualHeight(untrack(key), 0) ?? props.initialHeight ?? HTML_RENDER_DEFAULT_HEIGHT,
  )
  const [expanded, setExpanded] = createSignal(false)
  const [modalSrc, setModalSrc] = createSignal<string | null>(null)
  const [nearEver, setNearEver] = createSignal(false)
  const [readyKey, setReadyKey] = createSignal<string | null>(null)
  const ready = () => readyKey() !== null && readyKey() === activeKey()
  const themeTick = useVizThemeTick()

  const postThemeTo = (target: HTMLIFrameElement | undefined) => {
    target?.contentWindow?.postMessage(
      { tockHtml: 1, type: "theme", theme: readThemePayload() },
      "*",
    )
  }
  const postThemeAll = () => {
    for (const el of frameRefs.values()) postThemeTo(el)
    postThemeTo(modalFrame)
  }

  const promoteLoaded = (slotKey: string) => {
    // Wait two frames so the loaded document completes its first paint before revealing over the skeleton or prior revision.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (!frames().some((f) => f.key === slotKey)) return
        setActiveKey(slotKey)
        setReadyKey(slotKey)
        setFrames((prev) => prev.filter((f) => f.key === slotKey))
        for (const k of frameRefs.keys()) {
          if (k !== slotKey) frameRefs.delete(k)
        }
      })
    })
  }

  const findSlotKeyBySource = (source: MessageEventSource | null): string | undefined => {
    for (const [k, el] of frameRefs.entries()) {
      if (el.contentWindow === source) return k
    }
    return undefined
  }

  const onMessage = (event: MessageEvent) => {
    const fromModal = modalFrame !== undefined && event.source === modalFrame.contentWindow
    const slotKey = fromModal ? undefined : findSlotKeyBySource(event.source)
    if (!fromModal && !slotKey) return
    const data = event.data as {
      tockHtml?: number
      type?: string
      height?: number
      key?: string
    } | null
    if (!data || data.tockHtml !== 1) return
    if (data.type === "ready") {
      if (fromModal) postThemeTo(modalFrame)
      else if (slotKey) postThemeTo(frameRefs.get(slotKey))
      return
    }
    if (data.type === "height" && typeof data.height === "number" && Number.isFinite(data.height)) {
      if (fromModal || !slotKey) return
      const clamped = Math.max(
        HTML_RENDER_MIN_HEIGHT,
        Math.min(HTML_RENDER_MAX_HEIGHT, Math.ceil(data.height)),
      )
      const w = width()
      if (w > 0) rememberVisualHeight(slotKey, w, clamped)
      if (slotKey === key() || slotKey === activeKey()) setHeight(clamped)
      if (readyKey() !== slotKey) promoteLoaded(slotKey)
      return
    }
    // Only allow Escape to close our fullscreen dialog; never synthesize arbitrary host keyboard shortcuts from sandboxed HTML.
    if (data.type === "key" && data.key === "Escape" && fromModal) {
      setExpanded(false)
    }
  }

  addEventListener("message", onMessage)
  createEffect(
    () => themeTick(),
    () => postThemeAll(),
  )
  const media =
    typeof window !== "undefined" ? window.matchMedia?.("(prefers-color-scheme: dark)") : undefined
  media?.addEventListener?.("change", postThemeAll)
  onCleanup(() => {
    removeEventListener("message", onMessage)
    media?.removeEventListener?.("change", postThemeAll)
    frameRefs.clear()
  })

  onSettled(() => {
    if (!box) return
    const measure = () => {
      const w = Math.round(box.clientWidth)
      if (w <= 0 || w === width()) return
      setWidth(w)
      const cached = readVisualHeight(key(), w)
      if (cached !== undefined) setHeight(cached)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(box)
    const stopObserving = observeNearViewport(box, (near) => {
      if (near) setNearEver(true)
    })
    return () => {
      ro.disconnect()
      stopObserving()
    }
  })

  createEffect(
    () => [props.id, props.version, props.streaming === true] as const,
    ([id, version, streaming]) => {
      if (streaming) {
        setReadyKey(null)
        return
      }
      const nextKey = `${id}:v${version}`
      const cached = readVisualHeight(nextKey, width())
      if (cached !== undefined) setHeight(cached)
      setFrames((prev) => {
        if (prev.some((f) => f.key === nextKey)) return prev
        const active = prev.find((f) => f.key === activeKey())
        const nextSlot: FrameSlot = { key: nextKey, src: buildFrameUrl(id, version, true) }
        return active ? [active, nextSlot] : [nextSlot]
      })
      if (!activeKey()) setActiveKey(nextKey)
    },
  )

  const openModal = () => {
    setModalSrc(buildFrameUrl(props.id, props.version, false))
    setExpanded(true)
  }

  return (
    <div
      ref={box}
      class="group/html-render relative w-full max-w-190 min-w-0"
      style={{ height: `${height()}px` }}
    >
      <Show when={nearEver() && props.streaming !== true}>
        <For each={frames()}>
          {(slot) => {
            const isActive = () => activeKey() === slot.key && readyKey() === slot.key
            return (
              <iframe
                ref={(el) => {
                  frameRefs.set(slot.key, el)
                }}
                src={slot.src}
                title={props.title || "Visual"}
                sandbox="allow-scripts allow-forms"
                allow="fullscreen"
                referrerpolicy="no-referrer"
                aria-hidden={isActive() ? undefined : "true"}
                inert={!isActive()}
                onLoad={() => {
                  postThemeTo(frameRefs.get(slot.key))
                  promoteLoaded(slot.key)
                }}
                class={
                  isActive()
                    ? "relative z-1 block size-full border-0 bg-transparent opacity-100 transition-opacity duration-snap ease-out"
                    : "pointer-events-none absolute inset-0 z-0 block size-full border-0 bg-transparent opacity-0"
                }
              />
            )
          }}
        </For>
      </Show>
      <Show when={props.streaming === true || !ready()}>
        <div class="absolute inset-0">
          <Skeleton
            loading
            id={`html-render:${props.id}`}
            label="Building visual"
            class="h-full w-full"
            contentClass="flex h-full w-full flex-col gap-3 p-4"
          >
            <div class="flex items-center gap-3">
              <div class="size-9 rounded-lg" skullet-block="" />
              <div class="min-w-0 flex-1">
                <div class="h-3.5 w-36 rounded-sm" skullet-block="" />
                <div class="mt-2 h-3 w-24 rounded-sm" skullet-block="" />
              </div>
            </div>
            <div class="grid min-h-0 flex-1 grid-cols-3 items-end gap-3">
              <div class="h-2/5 rounded-md" skullet-block="" />
              <div class="h-3/5 rounded-md" skullet-block="" />
              <div class="h-4/5 rounded-md" skullet-block="" />
            </div>
          </Skeleton>
        </div>
      </Show>
      <Show when={ready() && props.streaming !== true}>
        <div class="absolute end-2 top-2 flex gap-1 opacity-0 transition-opacity duration-snap ease-out focus-within:opacity-100 group-hover/html-render:opacity-100 pointer-coarse:opacity-100">
          <Button size="icon-xs" variant="glass" aria-label="Open full screen" onClick={openModal}>
            <Icon name="arrow-square-out" class="size-3.5" />
          </Button>
        </div>
      </Show>
      <Dialog
        open={expanded()}
        onOpenChange={(open) => {
          setExpanded(open)
          if (!open) setModalSrc(null)
        }}
      >
        <DialogContent
          showCloseButton={false}
          class="flex h-[85vh] w-[min(92vw,1120px)] max-w-none flex-col gap-3 p-4"
        >
          <div class="flex items-center justify-between gap-2">
            <DialogTitle class="truncate text-body font-medium text-primary">
              {props.title || "Visual"}
            </DialogTitle>
            <DialogClose>
              <Button size="icon-xs" variant="ghost" aria-label="Close">
                <Icon name="x" class="size-3.5" />
              </Button>
            </DialogClose>
          </div>
          <Show when={expanded() && modalSrc()}>
            {(url) => (
              <iframe
                ref={(el) => {
                  modalFrame = el
                }}
                src={url()}
                title={props.title || "Visual"}
                sandbox="allow-scripts allow-forms"
                allow="fullscreen"
                referrerpolicy="no-referrer"
                onLoad={() => postThemeTo(modalFrame)}
                class="min-h-0 w-full flex-1 rounded-lg border-0 bg-transparent"
              />
            )}
          </Show>
        </DialogContent>
      </Dialog>
    </div>
  )
}
