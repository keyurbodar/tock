import { useEffect, useRef, useState } from "react"
import type { OrbSize, OrbState } from "thinking-orbs/engine"
import { lazyModule } from "~/lib/lazy"
import { prefersReducedMotion } from "~/lib/motion"

type Engine = typeof import("thinking-orbs/engine")

let cachedEngine: Engine | undefined
const engineListeners = new Set<() => void>()
const loadEngine = lazyModule(() =>
  import("thinking-orbs/engine").then((mod) => {
    cachedEngine = mod
    for (const listener of engineListeners) listener()
    return mod
  }),
)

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

const isDocumentDark = () =>
  typeof document !== "undefined" && document.documentElement.classList.contains("dark")

/**
 * Every orb on screen paints from one frame loop at about 30fps, and the page's theme and reduced-motion setting are
 * watched once for all of them. The loop runs only while an orb is visible, the tab is shown and motion is allowed.
 */
type Painter = { visible: boolean; draw: (seconds: number) => void }
const painters = new Map<Element, Painter>()
const FRAME_MS = 1000 / 30
let frame = 0
let painted = 0
let watching: { io: IntersectionObserver | null; reduce: MediaQueryList | null } | undefined
let currentDark = isDocumentDark()
let currentReduced = prefersReducedMotion()
const envListeners = new Set<() => void>()

const notifyEnv = () => {
  for (const listener of envListeners) listener()
}

const loop = (now: number) => {
  frame = 0
  if (now - painted >= FRAME_MS) {
    painted = now
    for (const painter of painters.values()) if (painter.visible) painter.draw(now / 1000)
  }
  schedule()
}

function schedule() {
  if (typeof document === "undefined") return
  if (frame || document.visibilityState === "hidden" || currentReduced) return
  for (const painter of painters.values()) {
    if (painter.visible) {
      frame = requestAnimationFrame(loop)
      return
    }
  }
}

const watch = () => {
  if (watching) return watching
  if (typeof document === "undefined") return (watching = { io: null, reduce: null })
  new MutationObserver(() => {
    const nextDark = isDocumentDark()
    if (nextDark !== currentDark) {
      currentDark = nextDark
      notifyEnv()
    }
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
  document.addEventListener("visibilitychange", schedule)
  const reduce = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null
  reduce?.addEventListener("change", () => {
    currentReduced = reduce.matches
    notifyEnv()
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
 * React 19 port of `apps/web/src/components/chat/ThinkingOrb.tsx` around `thinking-orbs/engine`,
 * lazy-loaded so the 2D canvas orb engine stays out of the initial JS bundle. Pauses offscreen and on hidden tabs.
 */
export function ThinkingOrb({
  state,
  size = 20,
  className,
  "aria-label": ariaLabel,
}: {
  readonly state: OrbState
  readonly size?: OrbSize
  readonly className?: string
  readonly "aria-label"?: string
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [mod, setMod] = useState<Engine | undefined>(() => cachedEngine)
  const [envTick, setEnvTick] = useState(0)

  useEffect(() => {
    if (!cachedEngine) {
      const onLoaded = () => setMod(cachedEngine)
      engineListeners.add(onLoaded)
      void loadEngine()
      return () => {
        engineListeners.delete(onLoaded)
      }
    }
    return undefined
  }, [])

  useEffect(() => {
    const onEnv = () => setEnvTick((t) => t + 1)
    envListeners.add(onEnv)
    return () => {
      envListeners.delete(onEnv)
    }
  }, [])

  useEffect(() => {
    const el = canvasRef.current
    if (!mod || !el) return
    const { io } = watch()

    const dpr = Math.min(2, window.devicePixelRatio || 1)
    el.width = Math.round(size * dpr)
    el.height = Math.round(size * dpr)
    const ctx = el.getContext("2d")
    if (!ctx) return

    const isDark = currentDark
    const still = currentReduced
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
    return () => {
      painters.delete(el)
      io?.unobserve(el)
    }
  }, [mod, state, size, envTick])

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={ariaLabel ?? LABELS[state]}
      className={className ?? "tk-orb"}
      style={{ width: `${size}px`, height: `${size}px` }}
    />
  )
}
