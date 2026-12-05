/**
 * 1:1 Solid port of t3code apps/web/src/components/chat/HtmlRenderFrame.tsx @66526def.
 * Frameless directly on the thread background, served from an immutable HTTP URL
 * (/api/visuals/:id?v=:version#tock-theme=...), with pre-paint theme bootstrap,
 * scrollIntoView containment, cached heights, double-buffered updates, and live theme sync.
 */
import { createEffect, createSignal, onCleanup, onSettled, Show, untrack } from "solid-js"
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
    ["--muted", "--color-surface-sunken"],
    ["--muted-foreground", "--color-fg-muted"],
    ["--card", "--color-surface-raised"],
    ["--card-foreground", "--color-fg"],
    ["--secondary", "--color-control"],
    ["--secondary-foreground", "--color-control-fg"],
    ["--border", "--color-border"],
    ["--ring", "--color-focus"],
    ["--primary", "--color-accent"],
    ["--primary-foreground", "--color-accent-fg"],
    ["--accent", "--color-accent"],
    ["--accent-foreground", "--color-accent-fg"],
    ["--success", "--color-success"],
    ["--warning", "--color-warning"],
    ["--danger", "--color-danger"],
    ["--destructive", "--color-danger"],
    ["--code-background", "--color-code-block"],
    ["--radius", "--radius-8"],
    ["--font-sans", "--font-sans"],
    ["--font-mono", "--font-mono"],
    ["--chart-1", "--color-viz-1"],
    ["--chart-2", "--color-viz-2"],
    ["--chart-3", "--color-viz-3"],
    ["--chart-4", "--color-viz-4"],
    ["--chart-5", "--color-viz-5"],
    ["--chart-6", "--color-viz-6"],
    ["--chart-7", "--color-viz-7"],
    ["--chart-8", "--color-viz-8"],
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
}) {
  let box!: HTMLDivElement
  let inlineFrame: HTMLIFrameElement | undefined
  let modalFrame: HTMLIFrameElement | undefined
  const key = () => `${props.id}:v${props.version}`

  // Freeze initial URL per revision so theme changes use postMessage instead of reloading the iframe.
  const [shown, setShown] = createSignal({
    key: untrack(key),
    src: buildFrameUrl(untrack(() => props.id), untrack(() => props.version), true),
  })
  const [incoming, setIncoming] = createSignal<{ readonly key: string; readonly src: string } | null>(null)
  let incomingFrame: HTMLIFrameElement | undefined

  const [width, setWidth] = createSignal(0)
  const [height, setHeight] = createSignal(
    readVisualHeight(untrack(key), 0) ?? props.initialHeight ?? HTML_RENDER_DEFAULT_HEIGHT,
  )
  const [expanded, setExpanded] = createSignal(false)
  const [modalSrc, setModalSrc] = createSignal<string | null>(null)

  const postThemeTo = (target: HTMLIFrameElement | undefined) => {
    target?.contentWindow?.postMessage({ tockHtml: 1, type: "theme", theme: readThemePayload() }, "*")
  }
  const postThemeAll = () => {
    postThemeTo(inlineFrame)
    postThemeTo(incomingFrame)
    postThemeTo(modalFrame)
  }

  const onMessage = (event: MessageEvent) => {
    const fromInline = inlineFrame !== undefined && event.source === inlineFrame.contentWindow
    const fromIncoming = incomingFrame !== undefined && event.source === incomingFrame.contentWindow
    const fromModal = modalFrame !== undefined && event.source === modalFrame.contentWindow
    if (!fromInline && !fromIncoming && !fromModal) return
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
      if (fromModal) postThemeTo(modalFrame)
      else if (fromIncoming) {
        postThemeTo(incomingFrame)
        const next = incoming()
        if (next) {
          requestAnimationFrame(() => {
            setShown(next)
            setIncoming(null)
          })
        }
      } else postThemeTo(inlineFrame)
      return
    }
    if (data.type === "height" && typeof data.height === "number" && Number.isFinite(data.height)) {
      if (fromModal) return
      const clamped = Math.max(HTML_RENDER_MIN_HEIGHT, Math.min(HTML_RENDER_MAX_HEIGHT, Math.ceil(data.height)))
      const w = width()
      if (w > 0) rememberVisualHeight(key(), w, clamped)
      setHeight(clamped)
      return
    }
    if (data.type === "key" && typeof data.key === "string") {
      const target = fromModal ? modalFrame : inlineFrame
      target?.dispatchEvent(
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
  const themeObserver = typeof MutationObserver !== "undefined" ? new MutationObserver(postThemeAll) : undefined
  themeObserver?.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-viz-theme"] })
  const media = typeof window !== "undefined" ? window.matchMedia?.("(prefers-color-scheme: dark)") : undefined
  media?.addEventListener?.("change", postThemeAll)
  onCleanup(() => {
    removeEventListener("message", onMessage)
    themeObserver?.disconnect()
    media?.removeEventListener?.("change", postThemeAll)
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
    () => [props.id, props.version] as const,
    ([id, version]) => {
      const nextKey = `${id}:v${version}`
      const cached = readVisualHeight(nextKey, width())
      if (cached !== undefined) setHeight(cached)
      if (shown().key !== nextKey && incoming()?.key !== nextKey) {
        setIncoming({ key: nextKey, src: buildFrameUrl(id, version, true) })
      }
    },
  )

  const openModal = () => {
    setModalSrc(buildFrameUrl(props.id, props.version, false))
    setExpanded(true)
  }

  return (
    <div ref={box} class="group/html-render relative w-full max-w-190 min-w-0" style={{ height: `${height()}px` }}>
      <Show when={incoming()}>
        {(next) => (
          <iframe
            ref={(el) => {
              incomingFrame = el
            }}
            src={next().src}
            title={props.title || "Visual"}
            sandbox="allow-scripts allow-forms"
            allow="fullscreen"
            referrerpolicy="no-referrer"
            aria-hidden="true"
            inert
            onLoad={() => {
              postThemeTo(incomingFrame)
              requestAnimationFrame(() => {
                if (incoming()?.key === next().key) {
                  setShown(next())
                  setIncoming(null)
                }
              })
            }}
            class="pointer-events-none absolute inset-0 block size-full border-0 bg-transparent opacity-0"
          />
        )}
      </Show>
      <iframe
        ref={(el) => {
          inlineFrame = el
        }}
        src={shown().src}
        title={props.title || "Visual"}
        sandbox="allow-scripts allow-forms"
        allow="fullscreen"
        referrerpolicy="no-referrer"
        loading="lazy"
        onLoad={() => postThemeTo(inlineFrame)}
        class="relative block size-full border-0 bg-transparent"
      />
      <div class="absolute end-2 top-2 flex gap-1 opacity-0 transition-opacity duration-(--speed-feedback) ease-out-quint focus-within:opacity-100 group-hover/html-render:opacity-100 pointer-coarse:opacity-100">
        <Button size="icon-xs" variant="glass" aria-label="Open full screen" onClick={openModal}>
          <Icon name="arrow-square-out" class="size-3.5" />
        </Button>
      </div>
      <Dialog
        open={expanded()}
        onOpenChange={(open) => {
          setExpanded(open)
          if (!open) setModalSrc(null)
        }}
      >
        <DialogContent showCloseButton={false} class="flex h-[85vh] w-[min(92vw,1120px)] max-w-none flex-col gap-3 p-4">
          <div class="flex items-center justify-between gap-2">
            <DialogTitle class="truncate text-sm font-medium text-fg-strong">{props.title || "Visual"}</DialogTitle>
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
                class="min-h-0 w-full flex-1 rounded-8 border-0 bg-transparent"
              />
            )}
          </Show>
        </DialogContent>
      </Dialog>
    </div>
  )
}
