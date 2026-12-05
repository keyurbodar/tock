import DOMPurify from "dompurify"
import type { DiagramType } from "pele/lazy"
import { createEffect, createSignal, onCleanup, Show, untrack } from "solid-js"
import { serializeCodeBlockToMarkdown } from "@tock/client/timeline/markdown-clipboard"
import type { SurfacePalette } from "@tock/protocol/surface"
import { Button } from "~/components/ui/button"
import { createCopy } from "~/components/ui/copy"
import { Icon } from "~/components/ui/icon"
import { behavior } from "~/lib/behavior"
import { cn } from "~/lib/utils"
import {
  formatPaletteLabel,
  loadRough,
  nextPaletteName,
  readSurfaceThemeTokens,
  roughifySvg,
  svgToLightboxUrl,
  unroughifySvg,
  useVizThemeTick,
} from "~/surface/rough-svg"
import { CodeBlock } from "./code"
import { isLightboxOpen, openLightbox } from "./lightbox-state"

type Pele = typeof import("pele/lazy")
type PeleLoad = { readonly status: "loaded"; readonly pele: Pele } | { readonly status: "failed" }

let coreLoad: Promise<PeleLoad> | null = null
const diagramLoads = new Map<DiagramType, Promise<PeleLoad>>()

function loadCore(): Promise<PeleLoad> {
  coreLoad ??= import("pele/lazy").then(
    (pele): PeleLoad => ({ status: "loaded", pele }),
    (): PeleLoad => ({ status: "failed" }),
  )
  return coreLoad
}

function loadDiagramType(pele: Pele, type: DiagramType): Promise<PeleLoad> {
  let load = diagramLoads.get(type)
  if (!load) {
    load = pele.load(type).then(
      (ok): PeleLoad => (ok === false ? { status: "failed" } : { status: "loaded", pele }),
      (): PeleLoad => ({ status: "failed" }),
    )
    diagramLoads.set(type, load)
  }
  return load
}

function detectDiagramType(pele: Pele, source: string): DiagramType | null {
  try {
    return pele.detectType(source)
  } catch {
    return null
  }
}

let purifier: ReturnType<typeof DOMPurify> | null = null

// 1:1 with t3code MermaidDiagram.tsx: defense-in-depth SVG sanitization.
function sanitizeDiagramSvg(svg: string): Node {
  purifier ??= DOMPurify(window)
  return (
    purifier.sanitize(svg, {
      FORBID_ATTR: ["href", "xlink:href", "src", "srcset"],
      FORBID_TAGS: ["a", "image", "foreignObject", "style"],
      USE_PROFILES: { svg: true, svgFilters: true },
      RETURN_DOM_FRAGMENT: true,
    }) ?? document.createDocumentFragment()
  )
}

const PELE_COLOR_VARIABLES = [
  "--pele-bg",
  "--pele-fg",
  "--pele-muted",
  "--pele-line",
  "--pele-surface",
  "--pele-surface-alt",
  "--pele-border",
  "--pele-accent",
  "--pele-critical",
  "--pele-error",
  "--pele-font",
  "--pele-font-mono",
  "--pele-radius",
  ...Array.from({ length: 8 }, (_, index) => `--pele-series-${index + 1}`),
] as const

/** Optional directive inside Mermaid comments: `%% palette: rose-pine` or `%% style: sketch`. */
function parseDirectives(source: string): { palette?: string; handDrawn?: boolean } {
  const paletteMatch = /^\s*%%\s*palette\s*:\s*([a-z0-9-]+)\s*$/im.exec(source)
  const styleMatch = /^\s*%%\s*style\s*:\s*(sketch|rough|hand-?drawn)\s*$/im.exec(source)
  return {
    ...(paletteMatch ? { palette: paletteMatch[1]!.toLowerCase() } : {}),
    ...(styleMatch ? { handDrawn: true } : {}),
  }
}

/**
 * Pele Mermaid renderer (1:1 port of t3code MermaidDiagram.tsx on pele/lazy + DOMPurify),
 * extended with flexible data palettes (Gruvbox default, Rose Pine/Catppuccin/custom),
 * live Rough.js Sketch/Clean mode toggle, source copy, and Lightbox expand.
 */
export function PeleDiagram(props: {
  source: string
  title?: string
  palette?: SurfacePalette
  handDrawn?: boolean
  open?: boolean
  embedded?: boolean
}) {
  const directives = () => parseDirectives(props.source)
  const [paletteOverride, setPaletteOverride] = createSignal<SurfacePalette | undefined>(undefined)
  const [sketchOverride, setSketchOverride] = createSignal<boolean | undefined>(undefined)
  const [renderError, setRenderError] = createSignal<string | null>(null)
  const [ready, setReady] = createSignal(false)
  const [attempt, setAttempt] = createSignal(0)
  const themeTick = useVizThemeTick()

  const basePalette = () => props.palette ?? directives().palette
  const activePalette = () => paletteOverride() ?? basePalette()
  const isSketch = () => sketchOverride() ?? props.handDrawn ?? directives().handDrawn ?? false

  // Reset user override if agent updates props via update_surface.
  createEffect(
    () => props.palette,
    () => void setPaletteOverride(undefined),
  )
  createEffect(
    () => props.handDrawn,
    () => void setSketchOverride(undefined),
  )

  let mountEl: HTMLDivElement | undefined
  let activeMounted: { destroy: () => void } | undefined
  let renderSeq = 0

  const applyPaletteVars = (el: HTMLElement, palette: SurfacePalette | undefined) => {
    const tokens = readSurfaceThemeTokens(palette)
    for (let i = 0; i < 8; i += 1) {
      const color = tokens.palette[i % tokens.palette.length]
      if (color) el.style.setProperty(`--pele-series-${i + 1}`, color)
    }
    if (palette !== undefined && tokens.palette[0]) {
      el.style.setProperty("--pele-accent", tokens.palette[0])
    } else {
      el.style.removeProperty("--pele-accent")
    }
  }

  const syncRough = (seq: number) => {
    const svg = mountEl?.querySelector<SVGSVGElement>("svg")
    if (!svg) return
    if (!untrack(isSketch)) {
      unroughifySvg(svg)
      return
    }
    const key = `${untrack(() => props.source.slice(0, 120))}:${untrack(() => props.title ?? "")}`
    void loadRough().then(
      (rough) => {
        if (seq !== renderSeq || !svg.isConnected) return
        if (untrack(isSketch)) roughifySvg(svg, rough, key)
      },
      () => undefined,
    )
  }

  createEffect(
    () => [props.source, props.open ?? false, attempt()] as const,
    ([rawSource, open]) => {
      activeMounted?.destroy()
      activeMounted = undefined
      const seq = ++renderSeq
      if (open) {
        setReady(false)
        return
      }
      const trimmed = rawSource.trim()
      if (!trimmed) return
      void loadCore().then(async (core) => {
        if (seq !== renderSeq || !mountEl) return
        if (core.status === "failed") {
          setRenderError("The diagram renderer failed to load.")
          setReady(false)
          return
        }
        const type = detectDiagramType(core.pele, trimmed)
        const loaded = type ? await loadDiagramType(core.pele, type) : core
        if (seq !== renderSeq || !mountEl) return
        if (loaded.status === "failed") {
          setRenderError("Failed to load diagram module.")
          setReady(false)
          return
        }
        applyPaletteVars(mountEl, untrack(activePalette))
        const fontSize = Number.parseFloat(getComputedStyle(mountEl).fontSize) || 14
        activeMounted = loaded.pele.mount(mountEl, trimmed, {
          links: false,
          images: false,
          zoom: false,
          autoDirection: false,
          fontSize,
          sanitize: sanitizeDiagramSvg,
          onRender: () => {
            if (seq !== renderSeq) return
            setRenderError(null)
            setReady(true)
            syncRough(seq)
          },
          onError: (error) => {
            if (seq !== renderSeq) return
            setRenderError(error instanceof Error ? error.message : "The diagram could not be rendered.")
            setReady(false)
          },
        })
      })
    },
  )

  // Live instant theme + palette + Sketch/Clean updates without remounting Pele.
  createEffect(
    () => [activePalette(), isSketch(), themeTick(), ready()] as const,
    ([palette, , , isReady]) => {
      if (!mountEl) return
      applyPaletteVars(mountEl, palette)
      if (!isReady) return
      syncRough(renderSeq)
    },
  )

  onCleanup(() => {
    renderSeq += 1
    activeMounted?.destroy()
    activeMounted = undefined
    mountEl = undefined
  })

  const copySource = createCopy({
    timeout: behavior.ackMs,
    target: {
      target: "the diagram",
      unavailable: "Copying needs a secure page (https) or a newer browser.",
      failure: "Couldn't copy diagram.",
    },
  })

  const expand = (trigger: HTMLElement) => {
    if (isLightboxOpen()) return
    const svg = mountEl?.querySelector<SVGSVGElement>("svg")
    if (!svg) return
    const nextUrl = svgToLightboxUrl(svg, {
      cssVarNames: PELE_COLOR_VARIABLES,
      roughHalo: untrack(isSketch),
    })
    if (!openLightbox([{ id: `pele-${renderSeq}`, name: `${props.title || "Diagram"}.svg`, src: nextUrl, revokeOnClose: true }], 0, trigger)) {
      URL.revokeObjectURL(nextUrl)
    }
  }

  return (
    <Show
      when={!props.open}
      fallback={<CodeBlock code={props.source} lang="mermaid" open={Boolean(props.open)} />}
    >
      <figure
        class={cn(
          "group/diagram relative flex flex-col gap-2 rounded-8 bg-surface-raised shadow-xs",
          props.embedded ? "p-3" : "my-[0.65rem] p-4",
        )}
        data-markdown-mermaid=""
        data-markdown-copy={serializeCodeBlockToMarkdown(props.source, "mermaid")}
        data-pele-diagram=""
        data-sketch={isSketch() ? "true" : undefined}
        data-language="mermaid"
      >
        <div class="flex min-h-6 items-center justify-between gap-2">
          <Show when={props.title} fallback={<span class="text-xs font-medium text-fg-faint">Diagram</span>}>
            {(title) => <span class="truncate text-sm font-medium text-fg-strong">{title()}</span>}
          </Show>
          <Show when={ready() && !renderError()}>
            <div class="flex items-center gap-0.5 rounded-8 bg-control p-0.5 opacity-0 transition-opacity duration-(--speed-feedback) ease-out-quint group-hover/diagram:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
              <Button
                type="button"
                size="xs"
                variant={isSketch() ? "secondary" : "ghost-muted"}
                class="h-6 gap-1 px-2 text-xs"
                aria-pressed={isSketch() ? "true" : "false"}
                aria-label="Hand-drawn sketch style"
                title={isSketch() ? "Switch to crisp vector" : "Switch to Rough.js hand-drawn sketch"}
                onClick={() => setSketchOverride(!untrack(isSketch))}
              >
                <Icon name="pencil-simple" class="size-3" />
                <span>Sketch</span>
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost-muted"
                class="h-6 gap-1 px-2 text-xs"
                aria-label={`Palette ${formatPaletteLabel(activePalette())}. Change colors`}
                title="Cycle color palette"
                onClick={() => setPaletteOverride(nextPaletteName(untrack(activePalette), untrack(basePalette)))}
              >
                <Icon name="palette" class="size-3" />
                <span>{formatPaletteLabel(activePalette())}</span>
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost-muted"
                class="size-6"
                aria-label={copySource.copied() ? "Copied diagram source" : "Copy Mermaid source"}
                title={copySource.copied() ? "Copied" : "Copy Mermaid source"}
                onClick={() => copySource.copy(props.source)}
              >
                <Icon name={copySource.copied() ? "check" : "copy"} class="size-3" />
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost-muted"
                class="size-6"
                aria-label="Expand diagram"
                title="Expand diagram"
                onClick={(e) => expand(e.currentTarget)}
              >
                <Icon name="arrow-square-out" class="size-3" />
              </Button>
            </div>
          </Show>
        </div>

        <Show when={renderError()}>
          {(err) => (
            <div class="flex flex-col gap-2">
              <div class="flex items-center justify-between gap-2">
                <p class="m-0 text-xs text-danger" role="alert">Unable to render diagram: {err()}</p>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost-muted"
                  onClick={() => {
                    coreLoad = null
                    diagramLoads.clear()
                    setRenderError(null)
                    setAttempt((n) => n + 1)
                  }}
                >
                  Retry
                </Button>
              </div>
              <CodeBlock code={props.source} lang="mermaid" open={false} />
            </div>
          )}
        </Show>

        <div
          class={cn(
            "chat-markdown-mermaid flex w-full justify-center overflow-x-auto [&_svg]:h-auto [&_svg]:max-w-full",
            renderError() && "hidden",
          )}
        >
          <div
            ref={(el) => (mountEl = el)}
            class="tk-pele flex w-full justify-center cursor-zoom-in"
            data-rough-active={isSketch() ? "true" : undefined}
            onClick={(e) => {
              if (ready() && e.currentTarget.querySelector("svg")) expand(e.currentTarget)
            }}
          />
        </div>
      </figure>
    </Show>
  )
}

export function MermaidBlock(props: { code: string; open: boolean }) {
  return <PeleDiagram source={props.code} open={props.open} />
}
