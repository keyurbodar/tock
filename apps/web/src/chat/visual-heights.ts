/**
 * Port of t3code:apps/web/src/components/chat/HtmlRenderFrame.tsx @ 66526def (measuredContentHeights): the height each
 * visual last reported, so a card that mounts again lays out at its real height before its page loads instead of growing
 * after the first paint and moving the chat under the reader.
 *
 * Tock keeps the heights across a reload too: each store is a bounded LRU mirrored to sessionStorage, keyed by the
 * visual's stable key and the width it was measured at (a card is a different height in a narrow column). A reload
 * of a long chat then lays its cards out at the heights they had, not at their defaults.
 */
const WIDTH_BUCKET_PX = 4
const PERSIST_DELAY_MS = 400
const STORAGE_PREFIX = "tock:heights:"

const bucketOf = (width: number) => Math.round(width / WIDTH_BUCKET_PX)

export interface HeightStore {
  /** The height last measured for `key` at this width; with no width yet (before layout), the most recent one at any width. */
  read(key: string | undefined, width?: number): number | undefined
  write(key: string | undefined, width: number, height: number): void
}

/** `name` is the store's sessionStorage slot; `max` bounds its entries, least recently used first out. */
export function createHeightStore(name: string, max: number): HeightStore {
  /** `${key}\u0001${bucket}` -> height, least recently used first. */
  const entries = new Map<string, number>()
  /** key -> the width bucket it was last measured at. */
  const latest = new Map<string, number>()
  const id = (key: string, bucket: number) => `${key}\u0001${bucket}`
  let loaded = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const load = () => {
    if (loaded) return
    loaded = true
    try {
      const raw = sessionStorage.getItem(STORAGE_PREFIX + name)
      const rows: unknown = raw ? JSON.parse(raw) : []
      if (!Array.isArray(rows)) return
      for (const row of rows.slice(-max)) {
        if (!Array.isArray(row)) continue
        const [key, bucket, height] = row as unknown[]
        if (typeof key !== "string" || typeof bucket !== "number" || typeof height !== "number" || !(height > 0)) continue
        entries.set(id(key, bucket), height)
        latest.set(key, bucket)
      }
    } catch {
      // Storage is unavailable or holds something else: the store works in memory.
    }
  }

  const persist = () => {
    timer = undefined
    try {
      const rows = [...entries].map(([composite, height]) => {
        const at = composite.lastIndexOf("\u0001")
        return [composite.slice(0, at), Number(composite.slice(at + 1)), height]
      })
      sessionStorage.setItem(STORAGE_PREFIX + name, JSON.stringify(rows))
    } catch {
      // Over quota or unavailable: the heights stay in memory for this page.
    }
  }
  const schedule = () => {
    if (timer === undefined) timer = setTimeout(persist, PERSIST_DELAY_MS)
  }
  if (typeof addEventListener === "function")
    addEventListener("pagehide", () => {
      if (timer === undefined) return
      clearTimeout(timer)
      persist()
    })

  const touch = (composite: string, height: number) => {
    entries.delete(composite)
    entries.set(composite, height)
  }

  return {
    read(key, width = 0) {
      if (key === undefined) return undefined
      load()
      const bucket = width > 0 ? bucketOf(width) : latest.get(key)
      if (bucket === undefined) return undefined
      const composite = id(key, bucket)
      const height = entries.get(composite)
      if (height === undefined) return undefined
      touch(composite, height)
      return height
    },
    write(key, width, height) {
      if (key === undefined || !Number.isFinite(height) || height <= 0) return
      load()
      const bucket = width > 0 ? bucketOf(width) : 0
      const composite = id(key, bucket)
      const rounded = Math.round(height)
      const known = entries.get(composite)
      latest.set(key, bucket)
      touch(composite, rounded)
      if (known === rounded) return
      for (const oldest of entries.keys()) {
        if (entries.size <= max) break
        entries.delete(oldest)
        const at = oldest.lastIndexOf("\u0001")
        const owner = oldest.slice(0, at)
        if (latest.get(owner) === Number(oldest.slice(at + 1))) latest.delete(owner)
      }
      schedule()
    },
  }
}

const measuredVisualHeights = createHeightStore("visual", 200)

export function readVisualHeight(key: string | undefined, width: number) {
  return measuredVisualHeights.read(key, width)
}

export function rememberVisualHeight(key: string | undefined, width: number, height: number) {
  if (width <= 0) return
  measuredVisualHeights.write(key, width, height)
}

/** The shape a picture in a card takes before its bytes say otherwise. */
export const DEFAULT_ASPECT_RATIO = 16 / 9
const RATIO_SCALE = 1000
const aspectRatios = createHeightStore("aspect", 300)

/**
 * A picture's width over its height, as it was last seen, so its box is reserved at the right shape before it loads.
 * A picture never seen gets the default shape and keeps it for that mount (it is drawn contained), so nothing moves
 * when it arrives; its real shape is used from the next mount on.
 */
export function readAspectRatio(src: string | undefined): number {
  const stored = aspectRatios.read(src)
  return stored ? stored / RATIO_SCALE : DEFAULT_ASPECT_RATIO
}

export function rememberAspectRatio(src: string | undefined, width: number, height: number) {
  if (width > 0 && height > 0) aspectRatios.write(src, 0, (width / height) * RATIO_SCALE)
}
