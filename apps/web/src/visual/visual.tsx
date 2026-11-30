import { createEffect, createSignal, For, onCleanup, Show } from "solid-js"
import { Portal } from "@solidjs/web"
import { Icon } from "@tock/ui/icon"
import { tokens } from "@tock/tokens"
import { VISUAL_CSS, visualRuntime, type VisualConfig } from "./runtime"
import allo from "../styles/fonts/Allo.woff2?url"
import mono from "../styles/fonts/PaperMono.woff2?url"
import "./visual.css"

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

/** The app's fonts as data URLs, fetched once: the sandbox has no network. */
let fonts: Promise<string> | undefined
const inline = (url: string) =>
  fetch(url)
    .then((r) => r.blob())
    .then((blob) => new Promise<string>((done) => ((reader) => ((reader.onload = () => done(String(reader.result))), reader.readAsDataURL(blob)))(new FileReader())))
const fontFaces = () =>
  (fonts ??= Promise.all([inline(allo), inline(mono)])
    .then(([sans, code]) => '@font-face{font-family:"Allo";font-weight:400 500;src:url(' + sans + ') format("woff2-variations")}@font-face{font-family:"Paper Mono";font-weight:100 900;src:url(' + code + ') format("woff2-variations")}')
    .catch(() => ""))

const config = (title: string, expandable: boolean): VisualConfig => ({ title, expandable, tween: tokens.motion.duration.panel, draw: tokens.motion.duration["lightbox-open"] * 2, fade: tokens.motion.duration.layout })

const documentOf = (title: string, html: string, host: Element, faces: string, expandable: boolean) =>
  "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"color-scheme\" content=\"dark\"><style>" +
  faces +
  "</style><style id=\"vx-theme\">" +
  themeOf(host) +
  "</style><style>" +
  VISUAL_CSS +
  "</style><script>(" +
  visualRuntime.toString() +
  ")(" +
  JSON.stringify(config(title, expandable)).replace(/</g, "\\u003c") +
  ")</" +
  "script></head><body>" +
  html +
  "</body></html>"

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

function Frame(props: { title: string; html: string; host: () => Element; onSend: (text: string) => void; onExpand?: () => void; full?: boolean }) {
  const [height, setHeight] = createSignal(0)
  const [tip, setTip] = createSignal<Tip>()
  const hideTip = () => setTip(undefined)
  addEventListener("scroll", hideTip, { capture: true, passive: true })
  onCleanup(() => removeEventListener("scroll", hideTip, { capture: true }))
  const [doc, setDoc] = createSignal<string>()
  void fontFaces().then((faces) => setDoc(documentOf(props.title, props.html, props.host(), faces, Boolean(props.onExpand))))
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
    if (data.type === "state") frame.dataset.state = JSON.stringify(data.state)
    if (data.type === "hover") data.label ? (frame.dataset.hover = data.label) : delete frame.dataset.hover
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
export function VisualCard(props: { title: string; html: string; live: boolean; onSend: (text: string) => void }) {
  let box!: HTMLElement
  const [full, setFull] = createSignal(false)
  return (
    <section ref={box} class="tds-visual" data-react="visual" data-react-label="visual">
      <Show
        when={!props.live && props.html}
        fallback={
          <div class="tds-visual-wait">
            <span>{props.title}</span>
            <div data-shimmer="" />
          </div>
        }
      >
        <Frame title={props.title} html={props.html} host={() => box} onSend={props.onSend} onExpand={() => setFull(true)} />
      </Show>
      <Show when={full()}>
        <Portal>
          <div class="tds-visual-full tds-over" data-material="solid" role="dialog" aria-modal="true" aria-label={props.title || "Visual"} onKeyDown={(event) => event.key === "Escape" && setFull(false)}>
            <div class="tds-visual-full-bar">
              <button type="button" class="tds-ib" aria-label="Close" ref={(el) => requestAnimationFrame(() => el.focus())} onClick={() => setFull(false)}>
                <Icon name="x" size="menu" />
              </button>
            </div>
            <div class="tds-visual-full-body">
              <Frame title={props.title} html={props.html} host={() => box} onSend={(text) => (setFull(false), props.onSend(text))} full />
            </div>
          </div>
        </Portal>
      </Show>
    </section>
  )
}
