import { createSignal, untrack } from "solid-js"

export interface LightboxItem {
  readonly id: string
  readonly name: string
  /** A draft's object URL (t3code's ExpandedImageItem.src) for a file the composer holds but has not uploaded yet. */
  readonly src?: string
  /** Revoke `src` via URL.revokeObjectURL when the lightbox closes (used for generated SVG export blobs). */
  readonly revokeOnClose?: boolean
}

export interface Opening {
  readonly items: readonly LightboxItem[]
  readonly index: number
  readonly from: HTMLElement
}

/** The open viewer lives here, apart from the viewer itself, so callers stay light and the viewer can load as its own chunk. */
const [openingSignal, setOpening] = createSignal<Opening>()
export const opening = openingSignal

export function isLightboxOpen(): boolean {
  return Boolean(untrack(opening))
}

/** Opens the viewer grown out of the thumbnail `from` (TDS px4 Lightbox); a second open while one is up is ignored. */
export function openLightbox(items: readonly LightboxItem[], index: number, from: HTMLElement): boolean {
  if (untrack(opening)) return false
  setOpening({ items, index, from })
  return true
}

export function closeLightbox(): void {
  const current = untrack(opening)
  setOpening(undefined)
  if (!current) return
  for (const item of current.items) {
    if (item.revokeOnClose && item.src?.startsWith("blob:")) {
      URL.revokeObjectURL(item.src)
    }
  }
}
