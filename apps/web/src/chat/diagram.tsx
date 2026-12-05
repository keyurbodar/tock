import { createEffect, createSignal, onCleanup, Show } from "solid-js"
import { lazyModule } from "~/lib/lazy"
import { CodeBlock } from "./code"

type MermaidApi = typeof import("mermaid")["default"]

const [mermaidMod, setMermaidMod] = createSignal<MermaidApi>()
const loadMermaid = lazyModule(() => import("mermaid").then((m) => void setMermaidMod(() => m.default)))

let diagramSeq = 0

function readMermaidTheme() {
  const root = document.documentElement
  const css = getComputedStyle(root)
  const dark = root.classList.contains("dark")
  const v = (name: string) => css.getPropertyValue(name).trim()
  return {
    dark,
    variables: {
      darkMode: dark,
      background: "transparent",
      fontFamily: v("--font-sans") || "system-ui, sans-serif",
      fontSize: "13px",
      primaryColor: v("--color-surface-raised"),
      primaryTextColor: v("--color-fg-strong"),
      primaryBorderColor: v("--color-viz-1"),
      secondaryColor: v("--color-surface-sunken"),
      secondaryTextColor: v("--color-fg"),
      secondaryBorderColor: v("--color-viz-2"),
      tertiaryColor: v("--color-control"),
      tertiaryTextColor: v("--color-fg"),
      tertiaryBorderColor: v("--color-viz-3"),
      lineColor: v("--color-fg-muted"),
      textColor: v("--color-fg"),
      nodeBkg: v("--color-surface-raised"),
      nodeBorder: v("--color-viz-1"),
      clusterBkg: v("--color-surface-sunken"),
      clusterBorder: v("--color-border-strong"),
      edgeLabelBackground: v("--color-surface"),
    },
  }
}

/**
 * Local lazy-loaded Mermaid renderer (strict securityLevel, zero external CDN dependency).
 * Keeps the highlighted source visible until the SVG finishes rendering so virtua never suffers a 0px collapse,
 * and re-renders automatically on light/dark theme switches or code updates.
 */
export function MermaidBlock(props: { code: string; open: boolean }) {
  void loadMermaid()
  const [svg, setSvg] = createSignal<string | null>(null)
  const [failed, setFailed] = createSignal(false)
  const [themeTick, setThemeTick] = createSignal(0)

  if (typeof MutationObserver !== "undefined") {
    const mo = new MutationObserver(() => setThemeTick((t) => t + 1))
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-viz-theme"] })
    onCleanup(() => mo.disconnect())
  }

  let runId = 0
  createEffect(
    () => [mermaidMod(), props.code, props.open, themeTick()] as const,
    ([api, code, open]) => {
      if (open || !api || !code.trim()) return
      const currentRun = ++runId
      const { dark, variables } = readMermaidTheme()
      api.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        theme: dark ? "dark" : "base",
        themeVariables: variables,
      })
      const id = `tock-mmd-${++diagramSeq}`
      void api
        .render(id, code)
        .then((res) => {
          if (currentRun !== runId) return
          setFailed(false)
          setSvg(res.svg)
        })
        .catch(() => {
          if (currentRun !== runId) return
          setFailed(true)
          setSvg(null)
        })
    },
  )

  return (
    <Show when={!props.open && !failed() && svg()} fallback={<CodeBlock code={props.code} lang="mermaid" open={props.open} />}>
      {(markup) => (
        <figure
          class="chat-markdown-mermaid my-[0.65rem] flex justify-center overflow-x-auto rounded-8 bg-surface-raised p-4 shadow-xs [&_svg]:h-auto [&_svg]:max-w-full"
          data-language="mermaid"
          data-react="code"
          data-react-label="diagram"
          innerHTML={markup()}
        />
      )}
    </Show>
  )
}
