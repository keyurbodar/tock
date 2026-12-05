/**
 * Persistent non-virtualized iframe pool for t3code's HtmlRenderDocument (apps/web/src/components/files/BrowserDocumentFrame.tsx @66526def).
 */
import { createSignal, For, onCleanup } from "solid-js"
import { HTML_RENDER_MAX_HEIGHT, HTML_RENDER_MIN_HEIGHT } from "@tock/protocol/html-render"
import { rememberVisualHeight } from "../visual-heights"

const MAX_POOLED_FRAMES = 8

export interface PooledHtmlFrame {
  readonly key: string
  readonly sessionId: string
  readonly src: string
  readonly title: string
  readonly width: number
  readonly height: number
  readonly top: number
  readonly left: number
  readonly visible: boolean
  readonly loaded: boolean
}

const [frames, setFrames] = createSignal<readonly PooledHtmlFrame[]>([])
const heightListeners = new Map<string, Set<(height: number) => void>>()
const loadedListeners = new Map<string, Set<() => void>>()
const iframeNodes = new Map<string, HTMLIFrameElement>()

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

function postTheme(frame: HTMLIFrameElement | undefined) {
  if (!frame?.contentWindow) return
  frame.contentWindow.postMessage({ tockHtml: 1, type: "theme", theme: readThemePayload() }, "*")
}

export function broadcastHtmlRenderTheme(): void {
  const theme = readThemePayload()
  for (const frame of iframeNodes.values()) {
    frame.contentWindow?.postMessage({ tockHtml: 1, type: "theme", theme }, "*")
  }
}

export function upsertPooledFrame(entry: Omit<PooledHtmlFrame, "loaded">): void {
  setFrames((prev) => {
    const existing = prev.find((f) => f.key === entry.key)
    const rest = prev.filter((f) => f.key !== entry.key)
    const next: PooledHtmlFrame = {
      ...entry,
      loaded: existing?.loaded ?? false,
      height: existing && existing.loaded ? Math.max(existing.height, entry.height) : entry.height,
    }
    const merged = [...rest, next]
    if (merged.length > MAX_POOLED_FRAMES) {
      const evicted = merged.slice(0, merged.length - MAX_POOLED_FRAMES)
      for (const e of evicted) iframeNodes.delete(e.key)
      return merged.slice(merged.length - MAX_POOLED_FRAMES)
    }
    return merged
  })
}

export function hidePooledFrame(key: string): void {
  setFrames((prev) => prev.map((f) => (f.key === key ? { ...f, visible: false } : f)))
}

export function subscribeFrameEvents(
  key: string,
  onHeight: (height: number) => void,
  onLoaded: () => void,
): () => void {
  let hs = heightListeners.get(key)
  if (!hs) {
    hs = new Set()
    heightListeners.set(key, hs)
  }
  hs.add(onHeight)

  let ls = loadedListeners.get(key)
  if (!ls) {
    ls = new Set()
    loadedListeners.set(key, ls)
  }
  ls.add(onLoaded)

  const existing = frames().find((f) => f.key === key)
  if (existing?.loaded) onLoaded()

  return () => {
    hs?.delete(onHeight)
    ls?.delete(onLoaded)
  }
}

/**
 * Non-virtualized layer inside a chat's scroll column that holds live sandboxed HTML iframes.
 * Because iframes never leave this DOM parent when virtua unmounts a row or when channels switch,
 * browsers never reload them and scrolling stays compositor-locked at 120fps.
 */
export function HtmlRenderPoolLayer(props: { sessionId: string }) {
  const onMessage = (event: MessageEvent) => {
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
    for (const [key, frame] of iframeNodes.entries()) {
      if (event.source !== frame.contentWindow) continue
      if (data.type === "ready") {
        postTheme(frame)
        setFrames((prev) => prev.map((f) => (f.key === key ? { ...f, loaded: true } : f)))
        loadedListeners.get(key)?.forEach((fn) => fn())
        return
      }
      if (data.type === "height" && typeof data.height === "number" && Number.isFinite(data.height)) {
        const clamped = Math.max(HTML_RENDER_MIN_HEIGHT, Math.min(HTML_RENDER_MAX_HEIGHT, Math.ceil(data.height)))
        const current = frames().find((f) => f.key === key)
        if (current) rememberVisualHeight(key, current.width, clamped)
        setFrames((prev) => prev.map((f) => (f.key === key ? { ...f, height: clamped, loaded: true } : f)))
        heightListeners.get(key)?.forEach((fn) => fn(clamped))
        loadedListeners.get(key)?.forEach((fn) => fn())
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
        return
      }
    }
  }

  addEventListener("message", onMessage)
  const themeObserver =
    typeof MutationObserver !== "undefined"
      ? new MutationObserver(() => broadcastHtmlRenderTheme())
      : undefined
  themeObserver?.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
  onCleanup(() => {
    removeEventListener("message", onMessage)
    themeObserver?.disconnect()
  })

  const sessionFrames = () => frames().filter((f) => f.sessionId === props.sessionId)

  return (
    <div class="pointer-events-none absolute inset-0 z-10 overflow-hidden" data-html-render-pool="">
      <For each={sessionFrames()}>
        {(entry) => (
          <iframe
            ref={(el) => {
              iframeNodes.set(entry.key, el)
            }}
            src={entry.src}
            title={entry.title}
            sandbox="allow-scripts allow-forms"
            allow="fullscreen"
            referrerpolicy="no-referrer"
            onLoad={() => {
              const el = iframeNodes.get(entry.key)
              postTheme(el)
              setFrames((prev) => prev.map((f) => (f.key === entry.key ? { ...f, loaded: true } : f)))
              loadedListeners.get(entry.key)?.forEach((fn) => fn())
            }}
            class="absolute block border-0 bg-transparent"
            style={{
              top: `${entry.top}px`,
              left: `${entry.left}px`,
              width: `${entry.width}px`,
              height: `${entry.height}px`,
              visibility: entry.visible && entry.loaded ? "visible" : "hidden",
              "pointer-events": entry.visible && entry.loaded ? "auto" : "none",
            }}
          />
        )}
      </For>
    </div>
  )
}
