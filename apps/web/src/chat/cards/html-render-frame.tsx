/**
 * Port of t3code's HtmlRenderFrame (apps/web/src/components/chat/HtmlRenderFrame.tsx @66526def)
 * upgraded with a persistent non-virtualized LRU iframe pool (html-render-pool.tsx) and skullet lazy loading
 * so scrolling and channel switches never reload the iframe or shift layout.
 */
import { createEffect, createSignal, onCleanup, onSettled, Show } from "solid-js"
import { HTML_RENDER_DEFAULT_HEIGHT } from "@tock/protocol/html-render"
import { Button } from "~/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogTitle } from "~/components/ui/dialog"
import { Icon } from "~/components/ui/icon"
import { Skeleton } from "~/components/ui/skeleton"
import { readVisualHeight } from "../visual-heights"
import { hidePooledFrame, subscribeFrameEvents, upsertPooledFrame } from "./html-render-pool"

export function HtmlRenderFrame(props: {
  sessionId: string
  id: string
  title: string
  version: number
  initialHeight?: number
  pending?: boolean
}) {
  let slot!: HTMLDivElement
  const key = () => `${props.id}:v${props.version}`
  const src = () => `/api/visuals/${encodeURIComponent(props.id)}?v=${props.version}`
  const [height, setHeight] = createSignal(
    readVisualHeight(key(), 0) ?? props.initialHeight ?? HTML_RENDER_DEFAULT_HEIGHT,
  )
  const [loaded, setLoaded] = createSignal(false)
  const [near, setNear] = createSignal(false)
  const [expanded, setExpanded] = createSignal(false)

  const syncGeometry = () => {
    if (!slot || !near() || props.pending) return
    const column = slot.closest("[data-timeline-column]")
    if (!(column instanceof HTMLElement)) return
    const slotRect = slot.getBoundingClientRect()
    const colRect = column.getBoundingClientRect()
    const width = Math.round(slotRect.width)
    if (width <= 0) return
    const cached = readVisualHeight(key(), width)
    const nextH = cached ?? height()
    if (cached !== undefined && cached !== height()) setHeight(cached)
    upsertPooledFrame({
      key: key(),
      sessionId: props.sessionId,
      src: src(),
      title: props.title || "Visual",
      width,
      height: nextH,
      top: Math.round(slotRect.top - colRect.top),
      left: Math.round(slotRect.left - colRect.left),
      visible: true,
    })
  }

  onSettled(() => {
    if (!slot || typeof IntersectionObserver === "undefined") {
      setNear(true)
      syncGeometry()
      return
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true)
          syncGeometry()
        }
      },
      { rootMargin: "240px 0px" },
    )
    io.observe(slot)
    const ro = new ResizeObserver(() => syncGeometry())
    ro.observe(slot)
    return () => {
      io.disconnect()
      ro.disconnect()
    }
  })

  createEffect(
    () => [key(), near(), props.pending, height()] as const,
    ([currentKey]) => {
      const unsub = subscribeFrameEvents(
        currentKey,
        (nextH) => setHeight(nextH),
        () => setLoaded(true),
      )
      syncGeometry()
      onCleanup(() => {
        unsub()
        hidePooledFrame(currentKey)
      })
    },
  )

  return (
    <section class="group/html-render relative w-full max-w-190 min-w-0">
      <div class="mb-1.5 flex items-center justify-between gap-2">
        <span class="truncate text-xs font-medium text-fg-muted">{props.title || "Visual"}</span>
        <Show when={!props.pending}>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Open full screen"
            class="opacity-0 transition-opacity duration-(--speed-feedback) ease-out-quint focus-within:opacity-100 group-hover/html-render:opacity-100 pointer-coarse:opacity-100"
            onClick={() => setExpanded(true)}
          >
            <Icon name="arrow-square-out" class="size-3.5" />
          </Button>
        </Show>
      </div>

      <Skeleton
        loading={Boolean(props.pending) || !loaded()}
        id={`html:${key()}`}
        label={props.title || "Visual"}
        class="w-full"
      >
        <div
          ref={slot}
          class="w-full rounded-12 bg-surface-raised shadow-low"
          style={{ height: `${height()}px` }}
        />
      </Skeleton>

      <Dialog open={expanded()} onOpenChange={setExpanded}>
        <DialogContent class="h-[85vh] w-[min(92vw,1120px)] max-w-none flex flex-col gap-3 p-4">
          <div class="flex items-center justify-between gap-2">
            <DialogTitle class="truncate text-sm font-medium text-fg-strong">{props.title || "Visual"}</DialogTitle>
            <DialogClose>
              <Button size="icon-xs" variant="ghost" aria-label="Close">
                <Icon name="x" class="size-3.5" />
              </Button>
            </DialogClose>
          </div>
          <Show when={expanded()}>
            <iframe
              src={src()}
              title={props.title || "Visual"}
              sandbox="allow-scripts allow-forms"
              allow="fullscreen"
              referrerpolicy="no-referrer"
              class="min-h-0 w-full flex-1 rounded-8 border-0 bg-surface-sunken"
            />
          </Show>
        </DialogContent>
      </Dialog>
    </section>
  )
}
