// oxlint-disable tock/no-values -- builds the sandboxed mermaid frame document as a string
import { createSignal, onCleanup, Show, untrack } from "solid-js"
import { CodeBlock } from "./code"
import { readVisualHeight, rememberVisualHeight } from "./visual-heights"

/** Pinned so a diagram renders the same tomorrow; loaded by the sandboxed frame, never by the app. */
const MERMAID = "https://cdn.jsdelivr.net/npm/mermaid@11.12.0/dist/mermaid.min.js"
const POLICY = "default-src 'none'; script-src 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'"

/**
 * A mermaid fence in a reply draws as a diagram (t3code's MarkdownMermaidCodeBlock), in an opaque-origin sandbox with
 * securityLevel strict so labels never run in the app. The frame reports its drawn height so the card fits it; while
 * the fence streams, or if mermaid can't draw it, the source shows as a code block instead.
 */
export function MermaidBlock(props: { code: string; open: boolean }) {
  const key = () => "mermaid:" + props.code
  const [height, setHeight] = createSignal(readVisualHeight(untrack(key), 0) ?? 0)
  const [failed, setFailed] = createSignal(false)
  let frame: HTMLIFrameElement | undefined
  const onMessage = (event: MessageEvent) => {
    if (!frame || event.source !== frame.contentWindow || typeof event.data !== "object" || event.data === null) return
    const data = event.data as { tds?: string; h?: number }
    if (data.tds !== "mermaid-ok" || typeof data.h !== "number") return void (data.tds === "mermaid-error" && setFailed(true))
    setHeight(Math.ceil(data.h))
    rememberVisualHeight(untrack(key), 0, Math.ceil(data.h))
  }
  addEventListener("message", onMessage)
  onCleanup(() => removeEventListener("message", onMessage))
  const doc = () => {
    const text = untrack(() => props.code)
    return '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="' + POLICY + '"><meta charset="utf-8"><meta name="color-scheme" content="dark"><style>html{color-scheme:dark}html,body{margin:0;background:transparent}body{display:flex;justify-content:center;padding:16px;box-sizing:border-box}svg{max-width:100%;height:auto}</style></head><body><pre class="mermaid" id="d"></pre><script src="' + MERMAID + '" onerror="parent.postMessage({tds:\'mermaid-error\'},\'*\')"></script><script>document.getElementById("d").textContent=' + JSON.stringify(text).replaceAll("<", "\\u003c") + ';if(window.mermaid){mermaid.initialize({startOnLoad:false,securityLevel:"strict",theme:"dark",themeVariables:{background:"transparent"}});mermaid.run({nodes:[document.getElementById("d")]}).then(function(){parent.postMessage({tds:"mermaid-ok",h:document.body.scrollHeight},"*")},function(){parent.postMessage({tds:"mermaid-error"},"*")})}</script></body></html>'
  }
  return (
    <Show when={!props.open && !failed()} fallback={<CodeBlock code={props.code} lang="mermaid" open={props.open} />}>
      <figure class="chat-markdown-mermaid my-[0.65rem] overflow-x-auto" data-language="mermaid" data-react="code" data-react-label="diagram" data-drawn={height() ? "" : undefined}>
        <iframe class="block w-full border-0" loading="lazy" ref={(el) => (frame = el)} title="Diagram" sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc={doc()} style={{ height: (height() || 0) + "px" }} />
      </figure>
    </Show>
  )
}
