/**
 * 1:1 Solid port of t3code's HtmlRenderFrame (apps/web/src/components/chat/HtmlRenderFrame.tsx @66526def).
 * Frameless directly on the thread background (no bubble, no outer card), served from an
 * immutable HTTP URL (/api/visuals/:id?v=:version), with exact cached height and live theme sync.
 */
import { createEffect, createSignal, onCleanup, onSettled, Show } from "solid-js"
import { HTML_RENDER_DEFAULT_HEIGHT, HTML_RENDER_MAX_HEIGHT, HTML_RENDER_MIN_HEIGHT } from "@tock/protocol/html-render"
import { Button } from "~/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogTitle } from "~/components/ui/dialog"
import { Icon } from "~/components/ui/icon"
import { readVisualHeight, rememberVisualHeight } from "../visual-heights"

function readThemePayload() {
  const root = document.documentElement
  const css = getComputedStyle(root)
  const scheme = root.classList.contains("dark") ? "dark" : "light"
  const keys = [
    ["--background", "--color-surface"],
    ["--foreground", "--color-fg"],
    ["--muted", "--color-fg-muted"],
    ["--card", "--color-surface-raised"],
    ["--border", "--color-border"],
    ["--accent", "--color-accent"],
    ["--success", "--color-success"],
    ["--warning", "--color-warning"],
    ["--danger", "--color-danger"],
    ["--radius", "--radius-8"],
    ["--font-sans", "--font-sans"],
    ["--font-mono", "--font-mono"],
    ["--chart-1", "--color-hue-blue-solid"],
    ["--chart-2", "--color-hue-teal-solid"],
    ["--chart-3", "--color-hue-purple-solid"],
    ["--chart-4", "--color-hue-orange-solid"],
    ["--chart-5", "--color-hue-green-solid"],
    ["--chart-6", "--color-hue-yellow-solid"],
    ["--chart-7", "--color-hue-red-solid"],
    ["--chart-8", "--color-fg-muted"],
  ] as const
  const vars: Record<string, string> = {}
  for (const [alias, token] of keys) {
    const val = css.getPropertyValue(token).trim()
    if (val) vars[alias] = val
  }
  return { scheme, vars }
}

export function HtmlRenderFrame(props: {
  id: string
  title: string
  version: number
  initialHeight?: number
}) {
  let box!: HTMLDivElement
  let frame: HTMLIFrameElement | undefined
  const key = () => `${props.id}:v${props.version}`
  const src = () => `/api/visuals/${encodeURIComponent(props.id)}?v=${props.version}`
  const [width, setWidth] = createSignal(0)
  const [height, setHeight] = createSignal(
    readVisualHeight(key(), 0) ?? props.initialHeight ?? HTML_RENDER_DEFAULT_HEIGHT,
  )
  const [expanded, setExpanded] = createSignal(false)

  const postTheme = () => {
    frame?.contentWindow?.postMessage({ tockHtml: 1, type: "theme", theme: readThemePayload() }, "*")
  }

  const onMessage = (event: MessageEvent) => {
    if (!frame || event.source !== frame.contentWindow) return
    const data = event.data as {
      tockHtml?: number
      type?: string
      height?: number
      key?: string
      code?: string
      metaKey?: boolean
      ctrlKey?: boolean
      shiftKey?: boolean
      altKey?: boolean
    } | null
    if (!data || data.tockHtml !== 1) return
    if (data.type === "ready") {
      postTheme()
      return
    }
    if (data.type === "height" && typeof data.height === "number" && Number.isFinite(data.height)) {
      const clamped = Math.max(HTML_RENDER_MIN_HEIGHT, Math.min(HTML_RENDER_MAX_HEIGHT, Math.ceil(data.height)))
      rememberVisualHeight(key(), width(), clamped)
      setHeight(clamped)
      return
    }
    if (data.type === "key" && typeof data.key === "string") {
      frame.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: data.key,
          code: typeof data.code === "string" ? data.code : "",
          metaKey: Boolean(data.metaKey),
          ctrlKey: Boolean(data.ctrlKey),
          shiftKey: Boolean(data.shiftKey),
          altKey: Boolean(data.altKey),
          bubbles: true,
          cancelable: true,
        }),
      )
    }
  }

  addEventListener("message", onMessage)
  const themeObserver =
    typeof MutationObserver !== "undefined" ? new MutationObserver(postTheme) : undefined
  themeObserver?.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
  onCleanup(() => {
    removeEventListener("message", onMessage)
    themeObserver?.disconnect()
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
    return () => ro.disconnect()
  })

  createEffect(
    () => key(),
    (k) => {
      const cached = readVisualHeight(k, width())
      if (cached !== undefined) setHeight(cached)
    },
  )

  return (
    <div ref={box} class="group/html-render relative w-full max-w-190 min-w-0" style={{ height: `${height()}px` }}>
      <iframe
        ref={(el) => {
          frame = el
        }}
        src={src()}
        title={props.title || "Visual"}
        sandbox="allow-scripts allow-forms"
        allow="fullscreen"
        referrerpolicy="no-referrer"
        onLoad={postTheme}
        class="block size-full border-0 bg-transparent"
      />
      <div class="absolute end-2 top-2 flex gap-1 opacity-0 transition-opacity duration-(--speed-feedback) ease-out-quint focus-within:opacity-100 group-hover/html-render:opacity-100 pointer-coarse:opacity-100">
        <Button
          size="icon-xs"
          variant="secondary"
          aria-label="Open full screen"
          onClick={() => setExpanded(true)}
        >
          <Icon name="arrow-square-out" class="size-3.5" />
        </Button>
      </div>
      <Dialog open={expanded()} onOpenChange={setExpanded}>
        <DialogContent class="flex h-[85vh] w-[min(92vw,1120px)] max-w-none flex-col gap-3 p-4">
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
              onLoad={(e) => {
                e.currentTarget.contentWindow?.postMessage({ tockHtml: 1, type: "theme", theme: readThemePayload() }, "*")
              }}
              class="min-h-0 w-full flex-1 rounded-8 border-0 bg-transparent"
            />
          </Show>
        </DialogContent>
      </Dialog>
    </div>
  )
}
