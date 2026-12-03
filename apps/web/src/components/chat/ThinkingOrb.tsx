import { createEffect, createSignal, onCleanup, onSettled } from "solid-js"
import type { OrbSize, OrbState } from "thinking-orbs/engine"
import { lazyModule } from "~/lib/lazy"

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
 * SolidJS wrapper around `thinking-orbs/engine`, lazy-loaded so the 2D canvas orb
 * engine stays out of the initial JS bundle. Pauses offscreen and on hidden tabs.
 */
export function ThinkingOrb(props: { state: OrbState; size?: OrbSize; class?: string; "aria-label"?: string }) {
  void loadEngine()
  let canvas: HTMLCanvasElement | undefined
  const [dark, setDark] = createSignal(isDocumentDark())

  onSettled(() => {
    const observer = new MutationObserver(() => setDark(isDocumentDark()))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
    onCleanup(() => observer.disconnect())
  })

  createEffect(
    () => [engine(), props.state, props.size ?? 20, dark()] as const,
    ([mod, state, size, isDark]) => {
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

      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false
      if (reduced) {
        draw(0.6)
        return
      }

      let raf = 0
      let running = false
      let visible = true
      const loop = () => {
        draw(performance.now() / 1000)
        if (running) raf = requestAnimationFrame(loop)
      }
      const start = () => {
        if (running) return
        running = true
        raf = requestAnimationFrame(loop)
      }
      const stop = () => {
        running = false
        cancelAnimationFrame(raf)
      }

      draw(performance.now() / 1000)
      const io =
        typeof IntersectionObserver !== "undefined"
          ? new IntersectionObserver(([entry]) => {
              visible = entry?.isIntersecting ?? true
              if (visible && document.visibilityState !== "hidden") start()
              else stop()
            })
          : null
      io?.observe(el)
      const onVis = () => {
        if (document.visibilityState === "hidden") stop()
        else if (visible) start()
      }
      document.addEventListener("visibilitychange", onVis)
      if (!io) start()

      onCleanup(() => {
        stop()
        io?.disconnect()
        document.removeEventListener("visibilitychange", onVis)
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
