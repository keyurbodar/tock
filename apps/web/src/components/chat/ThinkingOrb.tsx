import { createEffect, createSignal, onCleanup } from "solid-js"
import type { OrbSize, OrbState } from "thinking-orbs/engine"
import { lazyModule } from "~/lib/lazy"
import { prefersReducedMotion } from "~/lib/motion"

type Engine = typeof import("thinking-orbs/engine")

const [engine, setEngine] = createSignal<Engine>()
const loadEngine = lazyModule(() => import("thinking-orbs/engine").then((mod) => void setEngine(() => mod)))

const LABELS: Record<OrbState, string> = {
  working: "Working…",
  searching: "Searching…",
  solving: "Solving…",
  listening: "Listening…",
  connecting: "Connecting…",
  weaving: "Weaving…",
  composing: "Composing…",
  breathing: "Thinking…",
  shaping: "Shaping…",
}

const isDocumentDark = () => document.documentElement.classList.contains("dark")

/**
 * Every orb on screen paints from one frame loop at about 30fps, and the page's theme and reduced-motion setting are
 * watched once for all of them. The loop runs only while an orb is visible, the tab is shown and motion is allowed.
 */
type Painter = { visible: boolean; draw: (seconds: number) => void }
const painters = new Map<Element, Painter>()
const FRAME_MS = 1000 / 30
let frame = 0
let painted = 0
let watching: { io: IntersectionObserver | null; reduce: MediaQueryList } | undefined
const [dark, setDark] = createSignal(isDocumentDark())
const [reduced, setReduced] = createSignal(prefersReducedMotion())

const loop = (now: number) => {
  frame = 0
  if (now - painted >= FRAME_MS) {
    painted = now
    for (const painter of painters.values()) if (painter.visible) painter.draw(now / 1000)
  }
  schedule()
}
function schedule() {
  if (frame || document.visibilityState === "hidden" || reduced()) return
  for (const painter of painters.values()) if (painter.visible) return void (frame = requestAnimationFrame(loop))
}
const watch = () => {
  if (watching) return watching
  new MutationObserver(() => setDark(isDocumentDark())).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
  document.addEventListener("visibilitychange", schedule)
  const reduce = matchMedia("(prefers-reduced-motion: reduce)")
  reduce.addEventListener("change", () => {
    setReduced(reduce.matches)
    schedule()
  })
  const io =
    typeof IntersectionObserver === "undefined"
      ? null
      : new IntersectionObserver((entries) => {
          for (const entry of entries) {
            const painter = painters.get(entry.target)
            if (painter) painter.visible = entry.isIntersecting
          }
          schedule()
        })
  return (watching = { io, reduce })
}

/**
 * SolidJS wrapper around `thinking-orbs/engine`, lazy-loaded so the 2D canvas orb
 * engine stays out of the initial JS bundle. Pauses offscreen and on hidden tabs.
 */
export function ThinkingOrb(props: { state: OrbState; size?: OrbSize; class?: string; "aria-label"?: string }) {
  void loadEngine()
  let canvas: HTMLCanvasElement | undefined
  const { io } = watch()

  createEffect(
    () => [engine(), props.state, props.size ?? 20, dark(), reduced()] as const,
    ([mod, state, size, isDark, still]) => {
      const el = canvas
      if (!mod || !el) return

      const dpr = Math.min(2, window.devicePixelRatio || 1)
      el.width = Math.round(size * dpr)
      el.height = Math.round(size * dpr)
      const ctx = el.getContext("2d")
      if (!ctx) return

      const resolved = mod.resolvePreset(state, size)
      const modeFrame = mod.MODE_FRAMES[resolved.mode]
      const draw = (tSec: number) => {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        ctx.clearRect(0, 0, size, size)
        mod.paintFrame(ctx, modeFrame(size, tSec * resolved.speed, resolved.opts), isDark)
      }

      if (still) {
        draw(0.6)
        return
      }
      draw(performance.now() / 1000)
      painters.set(el, { visible: io === null, draw })
      io?.observe(el)
      schedule()
      onCleanup(() => {
        painters.delete(el)
        io?.unobserve(el)
      })
    },
  )

  const size = () => props.size ?? 20
  return (
    <canvas
      ref={(el) => {
        canvas = el
      }}
      role="img"
      aria-label={props["aria-label"] ?? LABELS[props.state]}
      class={props.class ?? "tk-orb"}
      style={{ width: `${size()}px`, height: `${size()}px` }}
    />
  )
}
