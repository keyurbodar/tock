import { BACKEND_CONFIG_KEY } from "~/backend/BackendConfig"
import { L0_HOLD_ATTRIBUTE, REMEMBERED_SCREEN_KEY } from "./l0"
import { measureBones, SKELETON_KEEP } from "./skeleton-bones"
import { withStorage } from "./web-storage"

const MAX_SHAPES = 900

/**
 * One painted shape, in viewport px: [x, y, width, height, radius, style, main]. `style` -1 is a skeleton bar; any other
 * index names an entry of `s`: a surface's CSS, or `img:<path>` for art that stays (the mascot). `main` 1 marks the
 * route's own content, painted only when the page opens on the same path.
 */
type Shape = [number, number, number, number, string, number, 0 | 1]

/** The last settled screen as the loading skeleton draws it (design: Yuki-skeleton), painted by index.html before any JS. */
export interface RememberedScreen {
  readonly v: 2
  /** The Clerk user whose screen this is; the painter refuses it for anyone else's session cookie. */
  readonly u: string | null
  readonly p: string
  readonly w: number
  readonly h: number
  readonly at: number
  /** The page colour and the skeleton tokens, resolved: bar fill, sweep, sweep duration, reveal duration, easing. */
  readonly bg: string
  readonly base: string
  readonly hi: string
  readonly sweep: string
  readonly reveal: string
  readonly ease: string
  readonly s: readonly string[]
  readonly r: readonly Shape[]
}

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

/** A probe resolves a token (a custom property may hold var() or color-mix) to a value the painter can use as is. */
function resolve(property: "color" | "border-radius" | "transition-duration" | "transition-timing-function", token: string): string {
  const probe = document.createElement("i")
  probe.style.setProperty(property, `var(${token})`)
  document.body.appendChild(probe)
  const value = getComputedStyle(probe).getPropertyValue(property)
  probe.remove()
  return value
}

/** Surfaces keep their real colour: every visible background and border, clipped as it is on screen, in skeleton state. */
function surfaces(app: HTMLElement, viewport: Box, main: Element | null, styles: string[], shapes: Shape[]): void {
  const index = new Map<string, number>()
  const styleOf = (css: string) => {
    let at = index.get(css)
    if (at === undefined) {
      at = styles.push(css) - 1
      index.set(css, at)
    }
    return at
  }
  const walk = (parent: Element, clip: Box, inMain: boolean) => {
    for (const element of parent.children) {
      if (shapes.length >= MAX_SHAPES) return
      const style = getComputedStyle(element)
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") continue
      const box = intersect(element.getBoundingClientRect(), clip)
      if (!box) continue
      const isMain = inMain || element === main
      const at = [Math.round(box.left), Math.round(box.top), Math.round(box.right - box.left), Math.round(box.bottom - box.top)] as const
      if (element.hasAttribute(SKELETON_KEEP) && element instanceof HTMLImageElement) {
        const path = new URL(element.src, location.href)
        if (path.origin === location.origin) shapes.push([...at, style.borderRadius || "0", styleOf(`img:${path.pathname}`), isMain ? 1 : 0])
        continue
      }
      // Avatars and images are bones, not surfaces.
      if (element.hasAttribute("data-sk") || element instanceof HTMLImageElement || element instanceof SVGElement) continue
      const fill = invisible(style.backgroundColor) ? "" : `background:${style.backgroundColor}`
      const width = parseFloat(style.borderTopWidth) || 0
      const edge = width > 0 && style.borderTopStyle !== "none" && !invisible(style.borderTopColor) ? `box-shadow:inset 0 0 0 ${width}px ${style.borderTopColor}` : ""
      if (fill || edge) shapes.push([...at, style.borderRadius || "0", styleOf([fill, edge].filter(Boolean).join(";")), isMain ? 1 : 0])
      const clips = style.overflowX !== "visible" || style.overflowY !== "visible"
      walk(element, clips ? box : clip, isMain)
    }
  }
  walk(app, viewport, false)
}

/** Measures what is on screen now into the screen index.html paints on the next load. */
function measureScreen(userId: string | null): RememberedScreen | null {
  const app = document.getElementById("app")
  if (!app || window.__kikoL0) return null
  const viewport = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }
  // Only a settled screen is worth remembering: nothing on screen loading, no dialog over it.
  const loading = [...app.querySelectorAll(`[aria-busy="true"], [${L0_HOLD_ATTRIBUTE}]`)].some((element) => intersect(element.getBoundingClientRect(), viewport))
  if (loading || document.querySelector("[role=dialog], [role=alertdialog]")) return null
  const main = app.querySelector("main")
  const mainBox = main?.getBoundingClientRect() ?? null
  const bones = measureBones(app, { left: 0, top: 0 }, viewport)
  const styles: string[] = []
  const shapes: Shape[] = []
  // In skeleton state a primary button's accent gives way to the bar fill; read the surfaces as they are then.
  app.setAttribute("data-skeleton", "on")
  surfaces(app, viewport, main, styles, shapes)
  app.removeAttribute("data-skeleton")
  const radius: Record<string, string> = {
    text: resolve("border-radius", "--yk-radius-control"),
    icon: resolve("border-radius", "--yk-radius-card"),
    round: resolve("border-radius", "--yk-radius-full"),
  }
  for (const bone of bones) {
    if (shapes.length >= MAX_SHAPES) break
    const cx = bone.x + bone.w / 2
    const cy = bone.y + bone.h / 2
    const isMain = mainBox !== null && cx >= mainBox.left && cx <= mainBox.right && cy >= mainBox.top && cy <= mainBox.bottom
    shapes.push([Math.round(bone.x), Math.round(bone.y), Math.round(bone.w), Math.max(2, Math.round(bone.h)), radius[bone.radius] ?? bone.radius, -1, isMain ? 1 : 0])
  }
  if (shapes.length === 0) return null
  return {
    v: 2,
    u: userId,
    p: location.pathname,
    w: window.innerWidth,
    h: window.innerHeight,
    at: Date.now(),
    bg: getComputedStyle(document.body).backgroundColor,
    base: resolve("color", "--yk-skeleton"),
    hi: resolve("color", "--yk-skeleton-shimmer"),
    sweep: resolve("transition-duration", "--yk-dur-skeleton-sweep"),
    reveal: resolve("transition-duration", "--yk-dur-base"),
    ease: resolve("transition-timing-function", "--yk-ease-out"),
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
 * Keeps the remembered screen current: it is measured in an idle callback once the app has been quiet for a moment (no
 * DOM changes, scrolling or resizing). Never while the page unloads: that would hold the reload up by the measuring.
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
  quiet()
  new MutationObserver((records) => {
    // The measuring pass flags the app for skeleton state; that is not a change to the screen.
    if (records.some((record) => record.attributeName !== "data-skeleton")) quiet()
  }).observe(app, { childList: true, subtree: true, characterData: true, attributes: true })
  addEventListener("scroll", quiet, { capture: true, passive: true })
  addEventListener("resize", quiet)
}
