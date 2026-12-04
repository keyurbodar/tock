import { limits } from "~/lib/limits"
// oxlint-disable tock/no-values -- the host hands the sandboxed visual frame its theme, timings and sizes as plain values
import { createEffect, createSignal, For, onCleanup, onSettled, Show } from "solid-js"
import { Portal } from "@solidjs/web"
import { writeBlobToClipboard } from "~/components/ui/copy"
import { Icon } from "~/components/ui/icon"

/** Visuals are Tock's own (t3code has none): their frame's timings, bleed and height bounds. */
const V = { bleed: 10, flashMs: 1500, gap: 12, streamMs: 150, settleMs: 2000, maxHeight: 4000, minHeight: 48 } as const
import { VISUAL_CSS, visualRuntime, type VisualConfig } from "./runtime"
import inter from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url"
import { Dialog, DialogClose, DialogContent, DialogTitle } from "~/components/ui/dialog"
import { observeVisibleAnimation } from "~/lib/visibleAnimation"
import { ease, prefersReducedMotion, speed } from "~/lib/motion"
import { readVisualHeight, rememberVisualHeight } from "../chat/visual-heights"
import { buttonClass } from "~/components/ui/button"

/**
 * A visual the agent drew (show_visual): an SVG or canvas body fragment in an opaque-origin sandbox, framed by the host.
 * Engine from t3code's html_render (sandbox, policy, bridge, expand) and Synara's InlineVisualFrame (sized to its
 * content, never a scrollbar); the contract (theme variables only, nine host controls, host hover and tweened
 * redraws) is in @tock/protocol/visual/contract and the runtime in ./runtime.
 */

/** Linear's tokens as the frame's theme variables: the only colours a visual may use. */
const THEME: Record<string, string> = {
  "--text": "--color-fg",
  "--muted": "--color-fg-muted",
  "--faint": "--color-fg-faint",
  "--border": "--color-border",
  "--grid": "--color-border-faint",
  "--accent": "--color-focus",
  "--positive": "--color-success",
  "--negative": "--color-danger",
  "--warning": "--color-warning",
  "--surface": "--color-surface-sunken",
  "--surface-hi": "--color-control",
  "--bg": "--color-surface",
  "--shadow": "--shadow-high",
  "--radius": "--radius-8",
  "--radius-sm": "--radius-6",
}
/** Chart series colours in slot order: Linear's neutral label, then its hue bases. */
const CHART = ["--color-fg-muted", "--color-hue-blue-solid", "--color-hue-yellow-solid", "--color-hue-purple-solid", "--color-hue-teal-solid", "--color-hue-red-solid", "--color-hue-green-solid", "--color-hue-orange-solid"] as const
const themeOf = (host: Element) => {
  const css = getComputedStyle(host)
  const vars: string[] = Object.entries(THEME).map(([name, token]) => name + ":" + css.getPropertyValue(token).trim())
  CHART.forEach((token, i) => vars.push("--chart-" + (i + 1) + ":" + css.getPropertyValue(token).trim()))
  vars.push("--font:" + css.getPropertyValue("--font-sans").trim(), "--mono:" + css.getPropertyValue("--font-mono").trim())
  vars.push("--dur:" + speed("feedback") + "ms", "--ease:" + ease("out-quint"))
  vars.push("--bleed:" + V.bleed + "px")
  return ":root{" + vars.join(";") + "}"
}

/** A visual's control values, kept per visual so a reload or a new version of it opens where you left it. */
const STATE_KEY = "tock.visual."
const recall = (store: string): Record<string, unknown> | undefined => {
  try {
    const raw = localStorage.getItem(STATE_KEY + store)
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}
const remember = (store: string, state: unknown) => {
  try {
    localStorage.setItem(STATE_KEY + store, JSON.stringify(state))
  } catch {
    // A full or blocked storage only loses the memory, never the visual.
  }
}

/** The app's fonts as data URLs, fetched once and inlined so the page draws in them from its first frame. */
let fonts: Promise<string> | undefined
const inline = (url: string) =>
  fetch(url)
    .then((r) => r.blob())
    .then((blob) => new Promise<string>((done) => ((reader) => ((reader.onload = () => done(String(reader.result))), reader.readAsDataURL(blob)))(new FileReader())))
const fontFaces = () =>
  (fonts ??= inline(inter)
    .then((sans) => '@font-face{font-family:"Inter Variable";font-weight:100 900;src:url(' + sans + ') format("woff2-variations")}')
    .catch(() => ""))

const config = (title: string, expandable: boolean, saved?: Record<string, unknown>): VisualConfig => ({ title, expandable, saved, tween: speed("stream"), fade: speed("feedback"), ease: ease("in-out-quart"), reduced: prefersReducedMotion() })

/** What a visual still being written can show: its markup with every script held back and the half-written tail cut. */
const previewOf = (html: string) => {
  let out = html.replace(/<script\b[\s\S]*?(<\/script>|$)/gi, "")
  const open = out.lastIndexOf("<")
  if (open > out.lastIndexOf(">")) out = out.slice(0, open)
  return out
}

/** ui-sdk's --ui-* tokens from the frame's theme, so its controls wear Tock's look unless the model restyles them. */
const UI_THEME = ":root{--ui-radius:var(--radius);--ui-background:var(--bg);--ui-foreground:var(--text);--ui-muted:var(--surface);--ui-muted-foreground:var(--muted);--ui-border:var(--border);--ui-input:var(--surface);--ui-primary:var(--text);--ui-primary-foreground:var(--bg);--ui-destructive:var(--negative);--ui-ring:var(--accent);--ui-ring-border:var(--border);--ui-overlay:var(--surface);--ui-font-sans:var(--font);--ui-font-mono:var(--mono)}"
declare const __UI_SDK__: string
/** Where the app serves @ui-sdk/web's browser build (see vite.config.ts); its loader defines each component the first time its tag appears. */
export const UI_SDK = __UI_SDK__
const documentOf = (title: string, html: string, host: Element, faces: string, expandable: boolean, saved?: Record<string, unknown>) =>
  "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"color-scheme\" content=\"dark\"><style>" +
  faces +
  "</style><link rel=\"stylesheet\" href=\"" +
  location.origin +
  UI_SDK +
  "web.css\"><style id=\"vx-theme\">" +
  themeOf(host) +
  "</style><style>" +
  UI_THEME +
  VISUAL_CSS +
  "</style><script>(" +
  visualRuntime.toString() +
  ")(" +
  JSON.stringify(config(title, expandable, saved)).replace(/</g, "\\u003c") +
  ")</" +
  "script><script type=\"module\" src=\"" +
  location.origin +
  UI_SDK +
  "web.js\"></" +
  "script></head><body>" +
  html +
  "</body></html>"

type Export = { action?: string; name?: string; mime?: string; data?: string }
/** What a visual exports: a copied image, or a file saved under the visual's title. */
async function exportFile(item: Export) {
  if (typeof item.data !== "string" || !item.data) return
  const blob = item.data.startsWith("data:") ? await (await fetch(item.data)).blob() : new Blob([item.data], { type: item.mime ?? "text/plain" })
  if (item.action === "copy") return void writeBlobToClipboard(blob, { target: item.name ?? "the visual", unavailable: "Copying needs a secure page (https) or a newer browser.", failure: "Couldn’t copy " + (item.name ?? "the visual") }).catch(() => {})
  const url = URL.createObjectURL(blob)
  const link = Object.assign(document.createElement("a"), { href: url, download: item.name ?? "visual" })
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), V.flashMs)
}

type Tip = { x: number; y: number; title: string; rows: { color: string; series: string; value: string }[] }

/**
 * The readout for a hovered mark, drawn by the app over everything (the frame only says what is under the pointer), so a
 * short visual or a point at its edge never cuts it. It flips to stay on screen and never takes the pointer.
 */
function Readout(props: { tip: Tip }) {
  let el!: HTMLDivElement
  const [at, setAt] = createSignal({ x: 0, y: 0 })
  createEffect(
    () => ({ ...props.tip }),
    (tip) => {
      const gap = V.gap
      const w = el.offsetWidth
      const h = el.offsetHeight
      const x = tip.x + gap + w > innerWidth ? tip.x - gap - w : tip.x + gap
      const y = tip.y - h - gap < 0 ? tip.y + gap : tip.y - h - gap
      setAt({ x: Math.max(0, x), y })
    },
  )
  return (
    <div ref={el} class="pointer-events-none fixed top-0 left-0 z-50 min-w-24 max-w-65 rounded-6 bg-surface-raised px-2 py-1 text-xs text-fg shadow-medium [&_b]:mb-0.5 [&_b]:block [&_b]:font-medium [&_b]:text-fg [&_div]:flex [&_div]:items-center [&_div]:gap-1.5 [&_div]:text-fg-muted [&_i]:size-2 [&_i]:flex-none [&_i]:rounded-2 [&_span]:flex-1 [&_em]:text-fg [&_em]:not-italic [&_em]:tabular-nums" style={{ transform: "translate(" + at().x + "px, " + at().y + "px)" }}>
      <b>{props.tip.title}</b>
      <For each={props.tip.rows}>
        {(row) => (
          <div>
            <i style={{ background: row.color }} />
            <span>{row.series}</span>
            <em>{row.value}</em>
          </div>
        )}
      </For>
    </div>
  )
}

function Frame(props: { title: string; html: string; live?: boolean; store?: string; cacheKey?: string; host: () => Element; onSend: (text: string) => void; onExpand?: () => void; full?: boolean }) {
  // t3code's HtmlRenderFrame holds the last measured height per render, so a remount opens at its real size.
  const [width, setWidth] = createSignal(0)
  const [height, setHeight] = createSignal(readVisualHeight(props.cacheKey, width()) ?? 0)
  const [tip, setTip] = createSignal<Tip>()
  const hideTip = () => setTip(undefined)
  addEventListener("scroll", hideTip, { capture: true, passive: true })
  onCleanup(() => removeEventListener("scroll", hideTip, { capture: true }))
  const [doc, setDoc] = createSignal<string>()
  // Streaming (beyond t3code): while the model is still writing, the page shows what is written so far (its markup and
  // the app's controls, with the scripts held back) and updates in place; once the call lands it loads whole, once.
  // A new version of the same visual (show_visual again with its id) rebuilds the page in place; the controls come back
  // where you left them (saved per visual), so a refinement never resets what you were looking at.
  let loaded = false
  /** While a streamed page reloads whole, the height it last showed: the card never shrinks under the reader meanwhile. */
  let floor = 0
  let pending = ""
  let streamTimer: ReturnType<typeof setTimeout> | undefined
  let settle: ReturnType<typeof setTimeout> | undefined
  /** Which page the frame was last asked to show: "" (none), "stream", or the whole html. Only the newest ask lands. */
  let asked = ""
  let ask = 0
  const show = (html: string, whole: boolean) => {
    const key = whole ? html : "stream"
    if (asked === key || (!whole && asked !== "")) return
    if (whole && asked === "stream") floor = height()
    asked = key
    const n = ++ask
    if (whole) {
      loaded = false
      clearTimeout(streamTimer)
      streamTimer = undefined
    }
    void fontFaces().then((faces) => n === ask && setDoc(documentOf(props.title, whole ? html : "", props.host(), faces, whole && Boolean(props.onExpand), whole && props.store ? recall(props.store) : undefined)))
  }
  const pushStream = () => {
    streamTimer = undefined
    // Only while still written: a flush that lands after the whole page loaded would blank it.
    if (loaded && asked === "stream") frame?.contentWindow?.postMessage({ vx: 1, type: "stream", html: pending }, "*")
  }
  onCleanup(() => (clearTimeout(streamTimer), clearTimeout(settle)))
  createEffect(
    () => ({ html: props.html, live: props.live ?? false }),
    ({ html, live }) => {
      if (!live) return void (clearTimeout(settle), show(html, true))
      if (asked !== "" && asked !== "stream") return
      pending = previewOf(html)
      show(html, false)
      streamTimer ??= setTimeout(pushStream, V.streamMs)
      // Once the writing stops the page is whole: load it even while the call is still being checked.
      clearTimeout(settle)
      settle = setTimeout(() => show(html, true), V.settleMs)
    },
  )
  let frame: HTMLIFrameElement | undefined
  const cacheHeight = () => {
    const box = props.host()
    const measured = box instanceof HTMLElement ? box.clientWidth : 0
    if (measured === width()) return
    setWidth(measured)
    const cached = readVisualHeight(props.cacheKey, measured)
    if (cached !== undefined) setHeight(cached)
  }
  createEffect(() => props.cacheKey, () => cacheHeight())
  const onMessage = (event: MessageEvent) => {
    if (!frame || event.source !== frame.contentWindow) return
    const data = event.data as { vx?: number; type?: string; h?: number; text?: string; url?: string; message?: string; state?: unknown; label?: string | null } | null
    if (!data || data.vx !== 1) return
    if (data.type === "size" && typeof data.h === "number") {
      const measured = Math.min(data.h, V.maxHeight)
      if (floor && !loaded) return void setHeight(Math.max(measured, floor))
      floor = 0
      rememberVisualHeight(props.cacheKey, width(), measured)
      setHeight(measured)
    }
    if (data.type === "send" && data.text?.trim()) props.onSend(data.text.trim().slice(0, limits["visual-send"]))
    if (data.type === "open" && data.url?.startsWith("https://")) open(data.url, "_blank", "noopener,noreferrer")
    if (data.type === "expand") props.onExpand?.()
    // What the frame shows, mirrored on the frame element so the journeys (and devtools) can read an opaque frame.
    if (data.type === "state") {
      frame.dataset.state = JSON.stringify(data.state)
      if (props.store) remember(props.store, data.state)
    }
    if (data.type === "hover") data.label ? (frame.dataset.hover = data.label) : delete frame.dataset.hover
    if (data.type === "key") {
      // A shortcut pressed inside the visual runs as if pressed in the app.
      const k = data as unknown as { key?: string; code?: string; meta?: boolean; ctrl?: boolean; shift?: boolean; alt?: boolean }
      frame.dispatchEvent(new KeyboardEvent("keydown", { key: String(k.key ?? ""), code: String(k.code ?? ""), metaKey: !!k.meta, ctrlKey: !!k.ctrl, shiftKey: !!k.shift, altKey: !!k.alt, bubbles: true, cancelable: true }))
    }
    if (data.type === "export") void exportFile(data as unknown as Export)
    if (data.type === "tip") {
      const t = data as unknown as { on?: boolean; x?: number; y?: number; title?: string; rows?: Tip["rows"] }
      if (!t.on) return void setTip(undefined)
      const box = frame.getBoundingClientRect()
      setTip({ x: box.left + (t.x ?? 0), y: box.top + (t.y ?? 0), title: String(t.title ?? ""), rows: Array.isArray(t.rows) ? t.rows.slice(0, 12) : [] })
    }
    if (data.type === "error") console.warn("visual:", data.message)
  }
  const [near, setNear] = createSignal(false)
  createEffect(
    () => props.host(),
    (host) => {
      if (!(host instanceof HTMLElement) || typeof IntersectionObserver === "undefined") {
        setNear(true)
        return
      }
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            setNear(true)
            observer.disconnect()
          }
        },
        { rootMargin: "200px 0px" },
      )
      observer.observe(host)
      onCleanup(() => observer.disconnect())
    },
  )
  addEventListener("message", onMessage)
  onCleanup(() => removeEventListener("message", onMessage))
  return (
    <>
    <Show when={tip()}>
      {(current) => (
        <Portal>
          <Readout tip={current()} />
        </Portal>
      )}
    </Show>
    <Show when={(near() || props.live) && doc()}>
      {(srcdoc) => (
        <iframe
          ref={(el) => (frame = el)}
          loading="lazy"
          onLoad={() => ((loaded = true), props.live && pushStream())}
          class="-ml-2.5 block w-[calc(100%+20px)] border-0 bg-transparent [color-scheme:dark] opacity-0 transition-opacity duration-(--speed-feedback) ease-out-quint data-drawn:opacity-100"
          title={props.title || "Visual"}
          // t3code's policy: an opaque origin (no cookies, no access to the app) that may load libraries, fetch and download.
          sandbox="allow-scripts allow-forms allow-popups allow-downloads"
          referrerpolicy="no-referrer"
          srcdoc={srcdoc()}
          data-drawn={height() ? "" : undefined}
          style={{ height: Math.max(height(), V.minHeight) + "px" }}
        />
      )}
    </Show>
    </>
  )
}

/** A visual in the chat: a placeholder of its eventual size while the agent writes it, then the live frame. */
/** The shimmer a visual shows while it loads, paused while off screen. */
function LoadingShine() {
  let shine!: HTMLDivElement
  onSettled(() => observeVisibleAnimation(shine))
  return (
    <div ref={shine} class="live-tool-shine">
      Loading
    </div>
  )
}

export function VisualCard(props: { title: string; html: string; live: boolean; store?: string; cacheKey?: string; onSend: (text: string) => void }) {
  let box!: HTMLElement
  const [full, setFull] = createSignal(false)
  return (
    <section ref={box} class="relative w-full max-w-190 min-w-0" data-react="visual" data-react-label="visual">
      <Show
        when={props.html}
        fallback={
          <div class="flex flex-col gap-3 text-sm text-fg-muted" aria-busy="true">
            <span class="flex min-h-7 items-center">{props.title}</span>
            <LoadingShine />
          </div>
        }
      >
        <Frame title={props.title} html={props.html} live={props.live} store={props.store} cacheKey={props.cacheKey} host={() => box} onSend={props.onSend} onExpand={() => setFull(true)} />
      </Show>
      <Dialog open={full()} onOpenChange={setFull}>
        <DialogContent variant="media" showCloseButton={false} bottomStickOnMobile={false}>
          <DialogTitle class="sr-only">{props.title || "Visual"}</DialogTitle>
          <div class="relative w-[min(92vw,1176px)]">
            <DialogClose aria-label="Close" class={buttonClass("media-close", "icon-xs", "absolute right-0 -top-10 z-20")}>
              <Icon name="x" />
            </DialogClose>
            <div class="max-h-[min(86dvh,calc(100dvh-160px))] overflow-y-auto overscroll-contain rounded-8 bg-surface p-4 shadow-high">
              <Frame title={props.title} html={props.html} store={props.store} host={() => box} onSend={(text) => (setFull(false), props.onSend(text))} full />
            </div>
            <div class="mt-2 flex min-w-0 items-center justify-center gap-3 text-xs text-on-scrim-muted">
              <span class="truncate">{props.title || "Visual"}</span>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  )
}
