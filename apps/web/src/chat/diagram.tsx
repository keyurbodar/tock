import DOMPurify from "dompurify"
import type { DiagramType } from "pele/lazy"
import { createEffect, createMemo, createSignal, onCleanup, Show, untrack } from "solid-js"
import { serializeCodeBlockToMarkdown } from "@tock/client/timeline/markdown-clipboard"
import type { SurfacePalette } from "@tock/protocol/surface"
import { Button } from "~/components/ui/button"
import { createCopy } from "~/components/ui/copy"
import { Icon } from "~/components/ui/icon"
import { Skeleton } from "~/components/ui/skeleton"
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
import {
  cacheHash,
  isTimelineScrolling,
  observeNearViewport,
  readCachedHeight,
  readCachedSvg,
  writeCachedHeight,
  writeCachedSvg,
} from "~/surface/viz-cache"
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

/** The figure's header row (min-h-6) and the gap under it, plus its padding: what the figure adds around the diagram. */
const FIGURE_CHROME_PX = 64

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
  const [cachedHeight, setCachedHeight] = createSignal(180)
  /**
   * While the fence streams it is a code block, and it is as tall as its source. The diagram's placeholder starts from
   * that height (less the figure's own header), so closing the fence does not collapse the block to the default and
   * then grow it again: it goes from the code's height straight to the diagram's.
   */
  const [streamFloor, setStreamFloor] = createSignal(0)
  let streamingHeight = 0
  const streamingObserver = new ResizeObserver(([entry]) => (streamingHeight = entry?.contentRect.height ?? streamingHeight))
  const watchStreaming = (el: HTMLDivElement) => {
    streamingObserver.disconnect()
    streamingObserver.observe(el)
  }
  onCleanup(() => streamingObserver.disconnect())
  createEffect(
    () => props.open ?? false,
    (open) => {
      if (open) return
      streamingObserver.disconnect()
      // The figure's header row and gap sit above the placeholder; the block as a whole keeps the code's height.
      if (streamingHeight > 0) setStreamFloor(Math.max(0, streamingHeight - FIGURE_CHROME_PX))
    },
  )
  const themeTick = useVizThemeTick()

  const basePalette = () => props.palette ?? directives().palette
  const activePalette = () => paletteOverride() ?? basePalette()
  const isSketch = () => sketchOverride() ?? props.handDrawn ?? directives().handDrawn ?? false
  const cacheKey = createMemo(() => {
    void themeTick()
    const scheme = document.documentElement.classList.contains("dark") ? "dark" : "light"
    return `pele:${cacheHash(
      [props.source, props.title ?? "", JSON.stringify(activePalette() ?? ""), String(isSketch()), scheme].join("\u0001"),
    )}`
  })

  // Reset user override if agent updates props via update_surface.
  createEffect(
    () => props.palette,
    () => void setPaletteOverride(undefined),
  )
  createEffect(
    () => props.handDrawn,
    () => void setSketchOverride(undefined),
  )

  let figureEl: HTMLElement | undefined
  let mountEl: HTMLDivElement | undefined
  let activeMounted: { destroy: () => void } | undefined
  let renderSeq = 0
  let syncSeq = 0
  let currentRenderedKey: string | undefined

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

  const syncRough = (seq: number, liveSeq?: number): Promise<void> => {
    const stale = () => seq !== renderSeq || (liveSeq !== undefined && liveSeq !== syncSeq)
    const svg = mountEl?.querySelector<SVGSVGElement>("svg")
    if (!svg || stale()) return Promise.resolve()
    if (!untrack(isSketch)) {
      unroughifySvg(svg)
      return Promise.resolve()
    }
    const key = `${untrack(() => props.source.slice(0, 120))}:${untrack(() => props.title ?? "")}`
    return loadRough().then(
      (rough) => {
        if (stale() || !svg.isConnected) return
        if (untrack(isSketch)) roughifySvg(svg, rough, key)
      },
      () => undefined,
    )
  }

  const injectCached = (key: string): boolean => {
    const cached = readCachedSvg(key)
    if (!cached || !mountEl) return false
    applyPaletteVars(mountEl, untrack(activePalette))
    mountEl.innerHTML = cached.markup
    currentRenderedKey = key
    setCachedHeight(readCachedHeight(key) ?? cached.height)
    setRenderError(null)
    setReady(true)
    return true
  }

  const cacheRendered = (seq: number, key: string): boolean => {
    if (seq !== renderSeq || !mountEl) return false
    const svg = mountEl.querySelector<SVGSVGElement>("svg")
    if (!svg) return false
    const rect = svg.getBoundingClientRect()
    const height = rect.height || Number.parseFloat(svg.getAttribute("height") ?? "0") || 0
    if (!Number.isFinite(height) || height <= 0) return false
    writeCachedSvg(key, { markup: svg.outerHTML, height })
    writeCachedHeight(key, height, rect.width)
    setCachedHeight(height)
    return true
  }

  const whenNearAndSettled = (target: Element, run: () => void): (() => void) => {
    let cancelled = false
    let started = false
    let isNearNow = false
    let settleTimer: ReturnType<typeof setTimeout> | undefined
    let stopObserving: (() => void) | undefined
    const clearTimer = () => {
      if (settleTimer !== undefined) {
        clearTimeout(settleTimer)
        settleTimer = undefined
      }
    }
    const attemptStart = () => {
      if (cancelled || started || !isNearNow) return
      if (untrack(isTimelineScrolling)) {
        clearTimer()
        settleTimer = setTimeout(attemptStart, behavior.ackMs / 10)
        return
      }
      started = true
      clearTimer()
      stopObserving?.()
      run()
    }
    stopObserving = observeNearViewport(target, (near) => {
      isNearNow = near
      if (near) attemptStart()
      else clearTimer()
    })
    return () => {
      cancelled = true
      clearTimer()
      stopObserving?.()
    }
  }

  const renderPele = (seq: number, trimmed: string) => {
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
          void syncRough(seq).then(() => {
            if (seq !== renderSeq) return
            const key = untrack(cacheKey)
            if (cacheRendered(seq, key)) currentRenderedKey = key
            setRenderError(null)
            setReady(true)
          })
        },
        onError: (error) => {
          if (seq !== renderSeq) return
          setRenderError(
            error instanceof Error ? error.message : "The diagram could not be rendered.",
          )
          setReady(false)
        },
      })
    })
  }

  createEffect(
    () => [props.source, props.open ?? false, attempt()] as const,
    ([rawSource, open]) => {
      activeMounted?.destroy()
      activeMounted = undefined
      currentRenderedKey = undefined
      syncSeq += 1
      const seq = ++renderSeq
      if (open) {
        setReady(false)
        return
      }
      const trimmed = rawSource.trim()
      if (!trimmed) {
        setReady(false)
        return
      }
      const mount = mountEl
      if (!mount) return
      const initialKey = untrack(cacheKey)
      setCachedHeight(readCachedHeight(initialKey) ?? 180)
      if (injectCached(initialKey)) return
      setRenderError(null)
      setReady(false)
      mount.innerHTML = ""
      return whenNearAndSettled(figureEl ?? mount, () => renderPele(seq, trimmed))
    },
  )

  // Live instant theme + palette + Sketch/Clean updates without remounting Pele.
  createEffect(
    () => [cacheKey(), activePalette(), ready()] as const,
    ([key, palette, isReady]) => {
      const mount = mountEl
      if (!mount) return
      applyPaletteVars(mount, palette)
      if (!isReady || renderError()) return
      if (currentRenderedKey === key) return
      const rememberedHeight = readCachedHeight(key)
      if (rememberedHeight !== undefined) setCachedHeight(rememberedHeight)
      const seq = ++syncSeq
      if (injectCached(key)) return
      const mountedSeq = renderSeq
      return whenNearAndSettled(figureEl ?? mount, () => {
        void syncRough(mountedSeq, seq).then(() => {
          if (seq !== syncSeq) return
          if (cacheRendered(mountedSeq, key)) currentRenderedKey = key
        })
      })
    },
  )

  onCleanup(() => {
    renderSeq += 1
    syncSeq += 1
    activeMounted?.destroy()
    activeMounted = undefined
    mountEl = undefined
    figureEl = undefined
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
    if (
      !openLightbox(
        [
          {
            id: `pele-${renderSeq}`,
            name: `${props.title || "Diagram"}.svg`,
            src: nextUrl,
            revokeOnClose: true,
          },
        ],
        0,
        trigger,
      )
    ) {
      URL.revokeObjectURL(nextUrl)
    }
  }

  return (
    <Show
      when={!props.open}
      fallback={
        <div ref={watchStreaming}>
          <CodeBlock code={props.source} lang="mermaid" open={Boolean(props.open)} />
        </div>
      }
    >
      <figure
        ref={(el) => (figureEl = el)}
        class={cn(
          "group/diagram relative flex flex-col gap-2 rounded-lg bg-surface-panel shadow-sm",
          props.embedded ? "p-3" : "my-[0.65rem] p-4",
        )}
        data-markdown-mermaid=""
        data-markdown-copy={serializeCodeBlockToMarkdown(props.source, "mermaid")}
        data-pele-diagram=""
        data-sketch={isSketch() ? "true" : undefined}
        data-language="mermaid"
      >
        <div class="flex min-h-6 items-center justify-between gap-2">
          <Show
            when={props.title}
            fallback={<span class="text-caption font-medium text-muted">Diagram</span>}
          >
            {(title) => <span class="truncate text-body font-medium text-primary">{title()}</span>}
          </Show>
          <Show when={ready() && !renderError()}>
            <div class="flex items-center gap-0.5 rounded-lg bg-fill-control p-0.5 opacity-0 transition-opacity duration-snap ease-out group-hover/diagram:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
              <Button
                type="button"
                size="xs"
                variant={isSketch() ? "secondary" : "ghost-muted"}
                class="h-6 gap-1 px-2 text-caption"
                aria-pressed={isSketch() ? "true" : "false"}
                aria-label="Hand-drawn sketch style"
                title={
                  isSketch() ? "Switch to crisp vector" : "Switch to Rough.js hand-drawn sketch"
                }
                onClick={() => setSketchOverride(!untrack(isSketch))}
              >
                <Icon name="pencil-simple" class="size-3" />
                <span>Sketch</span>
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost-muted"
                class="h-6 gap-1 px-2 text-caption"
                aria-label={`Palette ${formatPaletteLabel(activePalette())}. Change colors`}
                title="Cycle color palette"
                onClick={() =>
                  setPaletteOverride(nextPaletteName(untrack(activePalette), untrack(basePalette)))
                }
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
                <p class="m-0 text-caption text-danger" role="alert">
                  Unable to render diagram: {err()}
                </p>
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

        <div class="relative w-full">
          <Show when={!ready() && !renderError()}>
            <div style={{ height: `${Math.max(cachedHeight(), streamFloor())}px` }}>
              <Skeleton
                loading
                id={`pele-diagram:${cacheHash(props.source)}`}
                label="Rendering diagram"
                class="h-full w-full"
                contentClass="flex h-full w-full flex-col items-center justify-center gap-5 p-6"
              >
                <div class="h-9 w-36 rounded-lg" skullet-block="" />
                <div class="flex items-center gap-4">
                  <div class="size-11 rounded-lg" skullet-block="" />
                  <div class="h-2 w-14 rounded-sm" skullet-block="" />
                  <div class="h-10 w-32 rounded-lg" skullet-block="" />
                </div>
                <div class="flex items-center gap-4">
                  <div class="h-10 w-28 rounded-lg" skullet-block="" />
                  <div class="h-2 w-14 rounded-sm" skullet-block="" />
                  <div class="size-11 rounded-lg" skullet-block="" />
                </div>
              </Skeleton>
            </div>
          </Show>
          <div
            class={cn(
              "chat-markdown-mermaid flex w-full justify-center overflow-x-auto [&_svg]:h-auto [&_svg]:max-w-full",
              renderError() && "hidden",
              !ready() && "absolute inset-0 opacity-0 pointer-events-none",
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
        </div>
      </figure>
    </Show>
  )
}

export function MermaidBlock(props: { code: string; open: boolean }) {
  return <PeleDiagram source={props.code} open={props.open} />
}
