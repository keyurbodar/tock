import { createSignal, onCleanup, Show } from "solid-js"
import { Portal } from "@solidjs/web"
import { Icon } from "@tock/ui/icon"
import type { ElementProps } from "./render"
import { DITHER_SOURCE } from "./dither"

/**
 * A custom visual: one self-contained HTML document the model wrote, for what the catalog cannot say (a simulation, a
 * live-recomputing dither, a custom chart). Ported from t3code's html_render and Synara's InlineVisualFrame:
 * - Opaque-origin sandbox (allow-scripts only), loaded from srcdoc, under a policy that is the document's first element:
 *   inline code and data: media run, nothing is fetched, nothing reaches the app or its cookies.
 * - t3code's base sheet and theme variables (--background, --foreground, --muted, --card, --border, --primary, --accent,
 *   --chart-1 to --chart-8, --radius, --font-sans, --font-mono) plus Tock's (--accent, --series-1 to 8, --text...).
 * - A small bridge: the page reports its height (the frame grows to it), tock.send(text) sends a follow-up as you,
 *   tock.open(url) opens an https link. Expand opens it full screen (t3code's HtmlRenderDialog).
 * While the reply streams the document is still being written, so it renders once its fence closes.
 */
const POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'"

const theme = (host: Element | null) => {
  const css = host ? getComputedStyle(host) : null
  const read = (name: string, fallback = "") => css?.getPropertyValue(name).trim() || fallback
  const series = ["violet", "cyan", "emerald", "amber", "rose", "sky", "fuchsia", "lime"].map((k) => read("--tds-viz-" + k))
  const vars: Record<string, string> = {
    "--background": "transparent",
    "--foreground": read("--tds-viz-text"),
    "--text": read("--tds-viz-text"),
    "--muted": read("--tds-viz-muted"),
    "--muted-foreground": read("--tds-viz-muted"),
    "--faint": read("--tds-viz-faint"),
    "--card": read("--tds-viz-panel"),
    "--surface": read("--tds-viz-panel"),
    "--border": read("--tds-viz-rule"),
    "--rule": read("--tds-viz-rule"),
    "--primary": read("--acc", series[0]),
    "--accent": read("--acc", series[0]),
    "--radius": "14px",
    "--font-sans": read("--tds-font-sans", "system-ui, sans-serif"),
    "--font": read("--tds-font-sans", "system-ui, sans-serif"),
    "--font-mono": read("--tds-font-mono", "ui-monospace, monospace"),
  }
  series.forEach((value, i) => ((vars["--chart-" + (i + 1)] = value), (vars["--series-" + (i + 1)] = value)))
  return ":root{" + Object.entries(vars).map(([k, v]) => k + ":" + v).join(";") + "}"
}

const BASE = "html{color-scheme:dark;padding:8px;background:transparent}body{margin:0;background:transparent;color:var(--foreground);font:14px/1.5 var(--font-sans);-webkit-font-smoothing:antialiased}*{box-sizing:border-box}button,input,select{font:inherit;color:inherit}button{cursor:pointer}canvas,svg,img{max-width:100%}"

const BRIDGE = "(function(){var post=function(m){parent.postMessage(Object.assign({gx:1},m),'*')};var last=0;var size=function(){var h=Math.ceil(document.documentElement.getBoundingClientRect().height);if(Math.abs(h-last)>1){last=h;post({type:'size',h:h})}};new ResizeObserver(size).observe(document.documentElement);addEventListener('load',size);window.tock={send:function(t){post({type:'send',text:String(t)})},open:function(u){post({type:'open',url:String(u)})}};addEventListener('error',function(e){post({type:'error',message:String(e.message)})})})();"

const documentOf = (html: string, host: Element | null) => {
  const head = "<meta http-equiv=\"Content-Security-Policy\" content=\"" + POLICY + "\"><meta charset=\"utf-8\"><meta name=\"color-scheme\" content=\"dark\"><style>" + theme(host) + BASE + "</style><script>" + BRIDGE + DITHER_SOURCE + "</" + "script>"
  const body = html.replace(/^\s*<!doctype[^>]*>/i, "")
  return "<!doctype html><html><head>" + head + "</head><body>" + body.replace(/<\/?(html|head|body)[^>]*>/gi, "") + "</body></html>"
}

function Frame(props: { html: string; host: () => Element | null; onSend: (text: string) => void; full?: boolean; height?: number }) {
  const [height, setHeight] = createSignal(props.height ?? 0)
  let frame: HTMLIFrameElement | undefined
  const onMessage = (event: MessageEvent) => {
    if (!frame || event.source !== frame.contentWindow) return
    const data = event.data as { gx?: number; type?: string; h?: number; text?: string; url?: string } | null
    if (!data || data.gx !== 1) return
    if (data.type === "size" && typeof data.h === "number") setHeight(Math.min(data.h, 4000))
    if (data.type === "send" && data.text?.trim()) props.onSend(data.text.trim().slice(0, 2000))
    if (data.type === "open" && data.url?.startsWith("https://")) open(data.url, "_blank", "noopener,noreferrer")
  }
  addEventListener("message", onMessage)
  onCleanup(() => removeEventListener("message", onMessage))
  return (
    <iframe
      ref={(el) => (frame = el)}
      class="tds-gen-visual-frame"
      title="Visual"
      sandbox="allow-scripts"
      referrerpolicy="no-referrer"
      srcdoc={documentOf(props.html, props.host())}
      data-drawn={height() ? "" : undefined}
      style={props.full ? undefined : { height: Math.max(height(), 48) + "px" }}
    />
  )
}

export function Visual(p: ElementProps) {
  let box!: HTMLElement
  const [full, setFull] = createSignal(false)
  const html = () => (typeof p.props.html === "string" ? p.props.html : "")
  return (
    <section ref={box} class="tds-gen-visual">
      <header class="tds-gen-visual-head">
        <span>{typeof p.props.title === "string" ? p.props.title : ""}</span>
        <button type="button" class="tds-ib" aria-label="Expand" data-tip="" onClick={() => setFull(true)} disabled={p.live}>
          <Icon name="arrow-square-out" size="chip" />
        </button>
      </header>
      <Show when={!p.live && html()} fallback={<div class="tds-gen-visual-wait" data-shimmer="" style={{ height: (typeof p.props.height === "number" ? p.props.height : 160) + "px" }} />}>
        <Frame html={html()} host={() => box} onSend={p.send} height={typeof p.props.height === "number" ? p.props.height : undefined} />
      </Show>
      <Show when={full()}>
        <Portal>
          <div class="tds-gen-visual-full" data-material="solid" role="dialog" aria-modal="true" aria-label={(typeof p.props.title === "string" && p.props.title) || "Visual"} onKeyDown={(event) => event.key === "Escape" && setFull(false)}>
            <div class="tds-gen-visual-full-bar">
              <span>{typeof p.props.title === "string" ? p.props.title : ""}</span>
              <button type="button" class="tds-ib" aria-label="Close" ref={(el) => requestAnimationFrame(() => el.focus())} onClick={() => setFull(false)}>
                <Icon name="x" size="menu" />
              </button>
            </div>
            <Frame html={html()} host={() => box} onSend={(text) => (setFull(false), p.send(text))} full />
          </div>
        </Portal>
      </Show>
    </section>
  )
}
