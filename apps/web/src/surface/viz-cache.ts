import { createSignal } from "solid-js"
import { createHeightStore } from "~/chat/visual-heights"

/**
 * Shared LRU render & height cache + viewport observer + scroll-settle coordinator for all
 * visualization lanes (Pele Mermaid, Rough.js Sketch, EvilCharts SVG snapshots, SurfaceCard).
 *
 * Eliminates scroll jank when virtua unmounts/remounts rows by restoring cached SVGs and
 * measured pixel heights synchronously (< 0.5 ms) and deferring heavy interactive hydration
 * until near the viewport and scroll momentum settles.
 */

export interface CachedSvgEntry {
  readonly markup: string
  readonly height: number
}

const MAX_SVG_CACHE = 80
const MAX_HEIGHT_CACHE = 160

const svgCache = new Map<string, CachedSvgEntry>()
/** Heights outlive a reload (a bounded sessionStorage LRU keyed by stable key and width); SVG markup is too large to and stays in memory. */
const heightCache = createHeightStore("viz", MAX_HEIGHT_CACHE)

export function readCachedSvg(key: string): CachedSvgEntry | undefined {
  const hit = svgCache.get(key)
  if (!hit) return undefined
  svgCache.delete(key)
  svgCache.set(key, hit)
  return hit
}

export function writeCachedSvg(key: string, entry: CachedSvgEntry): void {
  if (!entry.markup || entry.height <= 0) return
  svgCache.delete(key)
  svgCache.set(key, entry)
  if (svgCache.size > MAX_SVG_CACHE) {
    const oldest = svgCache.keys().next().value
    if (oldest !== undefined) svgCache.delete(oldest)
  }
}

/** With a width, the height measured at that width; without one (before layout), the most recent height at any width. */
export function readCachedHeight(key: string, width?: number): number | undefined {
  return heightCache.read(key, width)
}

/** `width` is the width the height was measured at: a card is a different height in a narrower column. */
export function writeCachedHeight(key: string, height: number, width = 0): void {
  if (!Number.isFinite(height) || height < 24) return
  heightCache.write(key, width, height)
}

/** Fast 64-bit dual-lane FNV-1a hash for collision-resistant visualization cache keys. */
export function cacheHash(input: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 16777619)
    h2 = Math.imul(h2 ^ (c + i), 2246822519)
  }
  return `${(h1 >>> 0).toString(36)}-${(h2 >>> 0).toString(36)}`
}

const [timelineScrolling, setTimelineScrolling] = createSignal(false)
let scrollIdleTimer: ReturnType<typeof setTimeout> | undefined

/** Reactive signal: true while the user is actively scrolling/flinging the chat transcript. */
export const isTimelineScrolling = timelineScrolling

/** Clears scrolling state immediately (e.g. on native scrollend). */
export function clearTimelineScrolling(): void {
  if (scrollIdleTimer !== undefined) {
    clearTimeout(scrollIdleTimer)
    scrollIdleTimer = undefined
  }
  if (timelineScrolling()) setTimelineScrolling(false)
}

/** Marks the transcript as actively scrolling from user input; clears after 120ms idle or on scrollend. */
export function markTimelineScrolling(): void {
  if (!timelineScrolling()) setTimelineScrolling(true)
  if (scrollIdleTimer !== undefined) clearTimeout(scrollIdleTimer)
  scrollIdleTimer = setTimeout(() => {
    scrollIdleTimer = undefined
    setTimelineScrolling(false)
  }, 120)
}

const ioCallbacks = new WeakMap<Element, (visible: boolean) => void>()
let sharedObserver: IntersectionObserver | null = null

function getSharedObserver(): IntersectionObserver | null {
  if (typeof IntersectionObserver === "undefined") return null
  if (!sharedObserver) {
    sharedObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const cb = ioCallbacks.get(entry.target)
          if (cb) cb(entry.isIntersecting)
        }
      },
      { rootMargin: "360px 0px" },
    )
  }
  return sharedObserver
}

/** Observe whether an element is within 360px of the viewport; returns an unsubscribe function. */
export function observeNearViewport(el: Element, onChange: (near: boolean) => void): () => void {
  const obs = getSharedObserver()
  if (!obs) {
    onChange(true)
    return () => undefined
  }
  ioCallbacks.set(el, onChange)
  obs.observe(el)
  return () => {
    ioCallbacks.delete(el)
    obs.unobserve(el)
  }
}
