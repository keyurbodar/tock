// oxlint-disable tock/no-values -- the host hands the sandboxed visual frame its theme, timings and sizes as plain values
import { createEffect, createSignal, For, onCleanup, Show } from "solid-js"
import { Portal } from "@solidjs/web"
import { Icon } from "@tock/ui/icon"
import { tokens } from "@tock/tokens"
import { VISUAL_CSS, visualRuntime, type VisualConfig } from "./runtime"
import allo from "../styles/fonts/Allo.woff2?url"
import mono from "../styles/fonts/PaperMono.woff2?url"
import "@tock/ui/chat/visual.css"
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle } from "@tock/ui/dialog"
import { IconButton } from "@tock/ui/button"

/**
 * A visual the agent drew (show_visual): an SVG or canvas body fragment in an opaque-origin sandbox, framed by the host.
 * Engine from t3code's html_render (sandbox, policy, bridge, expand) and Synara's InlineVisualFrame (sized to its
 * content, never a scrollbar); the contract (theme variables only, nine host controls, host hover and tweened
 * redraws) is in @tock/protocol/visual/contract and the runtime in ./runtime.
 */

/** Tock's tokens as the frame's theme variables: the only colours a visual may use. */
const THEME: Record<string, string> = {
  "--text": "--tds-text-tx",
  "--muted": "--tds-text-muted",
  "--faint": "--tds-text-faint",
  "--border": "--tds-overlay-fill-12",
  "--grid": "--tds-overlay-chip",
  "--accent": "--tds-text-tx",
  "--positive": "--tds-status-done",
  "--negative": "--tds-status-failed",
  "--warning": "--tds-status-needs",
  "--surface": "--tds-surface-raise",
  "--surface-hi": "--tds-surface-attach",
  "--bg": "--tds-surface-main",
}
const themeOf = (host: Element) => {
  const css = getComputedStyle(host)
  const vars: string[] = Object.entries(THEME).map(([name, token]) => name + ":" + css.getPropertyValue(token).trim())
  for (let i = 1; i <= 8; i++) vars.push("--chart-" + i + ":" + css.getPropertyValue("--tds-chart-" + i).trim())
  vars.push('--font:"Allo",' + css.getPropertyValue("--tds-font-sans").trim(), '--mono:"Paper Mono",' + css.getPropertyValue("--tds-font-mono").trim())
  vars.push("--dur:" + tokens.motion.duration.hover + "ms", "--ease:" + tokens.motion.curve.std)
  vars.push("--bleed:" + tokens.size["visual-bleed"] + "px")
  vars.push("--dim-delay:" + tokens.motion.duration["chip-hover"] / 2 + "ms")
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
  (fonts ??= Promise.all([inline(allo), inline(mono)])
    .then(([sans, code]) => '@font-face{font-family:"Allo";font-weight:400 500;src:url(' + sans + ') format("woff2-variations")}@font-face{font-family:"Paper Mono";font-weight:100 900;src:url(' + code + ') format("woff2-variations")}')
    .catch(() => ""))

const config = (title: string, expandable: boolean, saved?: Record<string, unknown>): VisualConfig => ({ title, expandable, saved, tween: tokens.motion.duration.panel, draw: tokens.motion.duration["lightbox-open"] * 2, fade: tokens.motion.duration.layout })

/** What a visual still being written can show: its markup with every script held back and the half-written tail cut. */
const previewOf = (html: string) => {
  let out = html.replace(/<script\b[\s\S]*?(<\/script>|$)/gi, "")
  const open = out.lastIndexOf("<")
  if (open > out.lastIndexOf(">")) out = out.slice(0, open)
  return out
}

/** ui-sdk's --ui-* tokens from the frame's theme, so its controls wear Tock's look unless the model restyles them. */
const UI_THEME = ":root{--ui-background:var(--bg);--ui-foreground:var(--text);--ui-muted:var(--surface);--ui-muted-foreground:var(--muted);--ui-border:var(--border);--ui-input:var(--surface);--ui-primary:var(--text);--ui-primary-foreground:var(--bg);--ui-destructive:var(--negative);--ui-ring:var(--accent);--ui-ring-border:var(--border);--ui-overlay:var(--surface);--ui-font-sans:var(--font);--ui-font-mono:var(--mono)}"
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
  if (item.action === "copy") return void navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]).catch(() => {})
  const url = URL.createObjectURL(blob)
  const link = Object.assign(document.createElement("a"), { href: url, download: item.name ?? "visual" })
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), tokens.motion.duration.flash)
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
      const gap = tokens.space[12] ?? 0
      const w = el.offsetWidth
      const h = el.offsetHeight
      const x = tip.x + gap + w > innerWidth ? tip.x - gap - w : tip.x + gap
      const y = tip.y - h - gap < 0 ? tip.y + gap : tip.y - h - gap
      setAt({ x: Math.max(0, x), y })
    },
  )
  return (
    <div ref={el} class="tds-visual-tip" style={{ transform: "translate(" + at().x + "px, " + at().y + "px)" }}>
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

function Frame(props: { title: string; html: string; live?: boolean; store?: string; host: () => Element; onSend: (text: string) => void; onExpand?: () => void; full?: boolean }) {
  const [height, setHeight] = createSignal(0)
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
  let pending = ""
  let streamTimer: ReturnType<typeof setTimeout> | undefined
  let settle: ReturnType<typeof setTimeout> | undefined
  /** Which page the frame was last asked to show: "" (none), "stream", or the whole html. Only the newest ask lands. */
  let asked = ""
  let ask = 0
  const show = (html: string, whole: boolean) => {
    const key = whole ? html : "stream"
    if (asked === key || (!whole && asked !== "")) return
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
      streamTimer ??= setTimeout(pushStream, tokens.motion.duration.fast)
      // Once the writing stops the page is whole: load it even while the call is still being checked.
      clearTimeout(settle)
      settle = setTimeout(() => show(html, true), tokens.motion.duration["reconnect-grace"])
    },
  )
  let frame: HTMLIFrameElement | undefined
  const onMessage = (event: MessageEvent) => {
    if (!frame || event.source !== frame.contentWindow) return
    const data = event.data as { vx?: number; type?: string; h?: number; text?: string; url?: string; message?: string; state?: unknown; label?: string | null } | null
    if (!data || data.vx !== 1) return
    if (data.type === "size" && typeof data.h === "number") setHeight(Math.min(data.h, tokens.size["visual-max"]))
    if (data.type === "send" && data.text?.trim()) props.onSend(data.text.trim().slice(0, tokens.limit["visual-send"]))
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
    <Show when={doc()}>
      {(srcdoc) => (
        <iframe
          ref={(el) => (frame = el)}
          onLoad={() => ((loaded = true), props.live && pushStream())}
          class="tds-visual-frame"
          title={props.title || "Visual"}
          // t3code's policy: an opaque origin (no cookies, no access to the app) that may load libraries, fetch and download.
          sandbox="allow-scripts allow-forms allow-popups allow-downloads"
          referrerpolicy="no-referrer"
          srcdoc={srcdoc()}
          data-drawn={height() ? "" : undefined}
          style={props.full ? undefined : { height: Math.max(height(), tokens.size["visual-min"]) + "px" }}
        />
      )}
    </Show>
    </>
  )
}

/** A visual in the chat: a placeholder of its eventual size while the agent writes it, then the live frame. */
export function VisualCard(props: { title: string; html: string; live: boolean; store?: string; onSend: (text: string) => void }) {
  let box!: HTMLElement
  const [full, setFull] = createSignal(false)
  return (
    <section ref={box} class="tds-visual" data-react="visual" data-react-label="visual">
      <Show
        when={props.html}
        fallback={
          <div class="tds-visual-wait">
            <span>{props.title}</span>
            <div data-shimmer="" />
          </div>
        }
      >
        <Frame title={props.title} html={props.html} live={props.live} store={props.store} host={() => box} onSend={props.onSend} onExpand={() => setFull(true)} />
      </Show>
      <Dialog open={full()} onOpenChange={setFull}>
        <DialogBackdrop />
        <DialogContent class="top-6 h-[calc(100vh-var(--spacing)*12)] max-h-none w-[calc(100vw-var(--spacing)*12)] max-w-none">
          <DialogTitle class="sr-only">{props.title || "Visual"}</DialogTitle>
          <div class="flex h-control-base flex-none items-center justify-end px-1">
            <DialogClose render={(close) => <IconButton {...(close as object)} label="Close" size="icon-sm">
                <Icon name="x" size="menu" />
              </IconButton>} />
          </div>
          <div class="min-h-0 flex-1 overflow-auto px-4 pb-4">
            <Frame title={props.title} html={props.html} store={props.store} host={() => box} onSend={(text) => (setFull(false), props.onSend(text))} full />
          </div>
        </DialogContent>
      </Dialog>
    </section>
  )
}
