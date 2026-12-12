import type { SkeletonRect } from "skullet/internal"
import { BACKEND_CONFIG_KEY } from "~/backend/BackendConfig"
import { L0_HOLD_ATTRIBUTE, REMEMBERED_SCREEN_KEY } from "./l0"
import { withStorage } from "./web-storage"

const MAX_SHAPES = 700

/** The last settled screen, measured by skullet (https://skullet.lochie.me) and painted by index.html before any JS. */
export interface RememberedScreen {
  readonly v: 1
  /** The Clerk user whose screen this is; the painter refuses it for anyone else's session cookie. */
  readonly u: string | null
  readonly p: string
  readonly w: number
  readonly h: number
  readonly at: number
  /** The page colour, the skeleton's fill and its shimmer, resolved from the theme. */
  readonly bg: string
  readonly base: string
  readonly hi: string
  readonly s: readonly string[]
  readonly r: readonly Shape[]
}

/**
 * One painted shape, in viewport px: [x, y, width, height, radius, style, main]. `style` -1 is a skullet bar; any other
 * index names a surface's CSS in `s`. `main` 1 marks the route's own content, painted only when the path matches.
 */
type Shape = [number, number, number, number, string, number, 0 | 1]

type Skullet = typeof import("skullet/internal")
let skullet: Skullet | null = null
const loadSkullet = () => import("skullet/internal").then((module) => (skullet = module))

interface Box {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

const intersect = (a: Box, b: Box): Box | null => {
  const box = { left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) }
  return box.right - box.left >= 1 && box.bottom - box.top >= 1 ? box : null
}

const invisible = (color: string) => color === "transparent" || /(?:,\s*0|\/\s*0)\)$/.test(color)

/** A probe resolves a theme colour (a custom property may hold color-mix) to what the painter can use as is. */
function resolveColor(value: string, fallback: string): string {
  if (!value.trim()) return fallback
  const probe = document.createElement("i")
  probe.style.color = value
  document.body.appendChild(probe)
  const resolved = getComputedStyle(probe).color
  probe.remove()
  return resolved || fallback
}

/** Containers keep their surface under skullet's bars: every visible background and border, clipped as it is on screen. */
function surfaces(app: HTMLElement, viewport: Box, covered: ReadonlySet<Element>, main: Element | null, styles: string[], shapes: Shape[]): void {
  const styleIndex = new Map<string, number>()
  const walk = (parent: Element, clip: Box, inMain: boolean) => {
    for (const element of parent.children) {
      if (shapes.length >= MAX_SHAPES) return
      const style = getComputedStyle(element)
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") continue
      const rect = element.getBoundingClientRect()
      const box = intersect(rect, clip)
      if (!box) continue
      const isMain = inMain || element === main
      if (covered.has(element)) continue
      const fill = invisible(style.backgroundColor) ? "" : `background:${style.backgroundColor}`
      const width = parseFloat(style.borderTopWidth) || 0
      const edge = width > 0 && style.borderTopStyle !== "none" && !invisible(style.borderTopColor) ? `box-shadow:inset 0 0 0 ${width}px ${style.borderTopColor}` : ""
      if (fill || edge) {
        const css = [fill, edge].filter(Boolean).join(";")
        let index = styleIndex.get(css)
        if (index === undefined) {
          index = styles.push(css) - 1
          styleIndex.set(css, index)
        }
        shapes.push([Math.round(box.left), Math.round(box.top), Math.round(box.right - box.left), Math.round(box.bottom - box.top), style.borderRadius || "0", index, isMain ? 1 : 0])
      }
      const clips = style.overflowX !== "visible" || style.overflowY !== "visible"
      walk(element, clips ? box : clip, isMain)
    }
  }
  walk(app, viewport, false)
}

/** skullet's bars for everything outside the transcript, kept until a change outside the transcript drops them. */
let chrome: { readonly width: number; readonly height: number; readonly bars: SkeletonRect[]; readonly blocks: ReadonlySet<Element> } | null = null

/** Measures what is on screen now into the shape index.html paints on the next load. Synchronous once skullet is in. */
function measureScreen(userId: string | null): RememberedScreen | null {
  const app = document.getElementById("app")
  if (!skullet || !app || window.__kikoL0) return null
  const viewport = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }
  // Only a settled screen is worth remembering: nothing on screen loading, no dialog over it.
  const loading = [...app.querySelectorAll(`[aria-busy="true"], [${L0_HOLD_ATTRIBUTE}]`)].some((element) => intersect(element.getBoundingClientRect(), viewport))
  if (loading || document.querySelector("[role=dialog], [role=alertdialog]")) return null
  const main = app.querySelector("main")
  const mainBox = main?.getBoundingClientRect() ?? null
  // skullet measures the chrome with the transcript left out, then only the rows on screen: the list keeps rows rendered
  // well past the viewport, and measuring those would cost several times more for bars that are never painted.
  const transcript = app.querySelector("[data-timeline-viewport]")
  // The chrome (sidebar, header, composer) is measured again only after it changed: skullet's pass over it costs ~50 ms.
  if (!chrome || chrome.width !== window.innerWidth || chrome.height !== window.innerHeight) {
    const blocks = new Set<Element>()
    transcript?.setAttribute("skullet-ignore", "")
    const measured = skullet.measureSkeleton(app, app, { mark: false, onCovered: (set) => set.forEach((element) => blocks.add(element)) })
    transcript?.removeAttribute("skullet-ignore")
    chrome = { width: window.innerWidth, height: window.innerHeight, bars: measured, blocks }
  }
  const covered = new Set<Element>(chrome.blocks)
  const keep = (set: ReadonlySet<Element>) => set.forEach((element) => covered.add(element))
  const bars = [...chrome.bars]
  const lane = transcript ? intersect(transcript.getBoundingClientRect(), viewport) : null
  for (const row of lane ? (transcript?.querySelectorAll("[data-timeline-root]") ?? []) : []) {
    if (!lane || !(row instanceof HTMLElement) || !intersect(row.getBoundingClientRect(), lane)) continue
    for (const bar of skullet.measureSkeleton(row, app, { mark: false, onCovered: keep })) {
      const box = intersect({ left: bar.x, top: bar.y, right: bar.x + bar.width, bottom: bar.y + bar.height }, lane)
      if (box) bars.push({ ...bar, x: box.left, y: box.top, width: box.right - box.left, height: box.bottom - box.top })
    }
  }
  const styles: string[] = []
  const shapes: Shape[] = []
  surfaces(app, viewport, covered, main, styles, shapes)
  for (const bar of bars) {
    if (shapes.length >= MAX_SHAPES) break
    const box = intersect({ left: bar.x, top: bar.y, right: bar.x + bar.width, bottom: bar.y + bar.height }, viewport)
    if (!box) continue
    const cx = (box.left + box.right) / 2
    const cy = (box.top + box.bottom) / 2
    const isMain = mainBox !== null && cx >= mainBox.left && cx <= mainBox.right && cy >= mainBox.top && cy <= mainBox.bottom
    shapes.push([Math.round(box.left), Math.round(box.top), Math.round(box.right - box.left), Math.max(1, Math.round(box.bottom - box.top)), bar.radius, -1, isMain ? 1 : 0])
  }
  if (shapes.length === 0) return null
  const root = getComputedStyle(document.documentElement)
  return {
    v: 1,
    u: userId,
    p: location.pathname,
    w: window.innerWidth,
    h: window.innerHeight,
    at: Date.now(),
    bg: getComputedStyle(document.body).backgroundColor,
    base: resolveColor(root.getPropertyValue("--skullet-base"), "rgb(255 255 255 / 0.08)"),
    hi: resolveColor(root.getPropertyValue("--skullet-highlight"), "rgb(255 255 255 / 0.1)"),
    s: styles,
    r: shapes,
  }
}

const signedInUser = (): string | null =>
  withStorage("local", (store) => {
    try {
      const stored: unknown = JSON.parse(store.getItem(BACKEND_CONFIG_KEY) ?? "null")
      return typeof stored === "object" && stored !== null && "clerkUserId" in stored && typeof stored.clerkUserId === "string" ? stored.clerkUserId : null
    } catch {
      return null
    }
  }) ?? null

function rememberScreen(): void {
  const screen = measureScreen(signedInUser())
  if (screen) withStorage("local", (store) => store.setItem(REMEMBERED_SCREEN_KEY, JSON.stringify(screen)))
}

let installed = false
let timer: number | undefined
const QUIET_MS = 1_200

/**
 * Keeps the remembered screen current. skullet loads once the shell is idle; the screen is measured when the app has been
 * quiet for a moment (no DOM changes, scrolling or resizing), in an idle callback. Never while the page unloads: that
 * would hold the reload up by the measuring time.
 */
export function installScreenMemory(): void {
  if (installed) return
  installed = true
  const app = document.getElementById("app")
  if (!app) return
  const quiet = () => {
    window.clearTimeout(timer)
    timer = window.setTimeout(() => (window.requestIdleCallback ?? ((run: () => void) => run()))(rememberScreen, { timeout: 2_000 }), QUIET_MS)
  }
  void loadSkullet().then(() => {
    quiet()
    new MutationObserver((all) => {
      // The measuring pass flags the transcript itself; that is not a change to the screen.
      const records = all.filter((record) => record.attributeName !== "skullet-ignore")
      if (records.length === 0) return
      const transcript = app.querySelector("[data-timeline-viewport]")
      if (records.some((record) => !transcript?.contains(record.target))) chrome = null
      quiet()
    }).observe(app, { childList: true, subtree: true, characterData: true, attributes: true })
    addEventListener("scroll", quiet, { capture: true, passive: true })
    addEventListener("resize", quiet)
  })
}
