import { useSyncExternalStore } from "react"

export interface LightboxItem {
  readonly id: string
  readonly name: string
  /** A draft's object URL (t3code's ExpandedImageItem.src) for a file the composer holds but has not uploaded yet. */
  readonly src?: string
  /** Optional MIME type hint for preview classification. */
  readonly mime?: string
  /** Optional file size in bytes (displays immediately in the header when already known). */
  readonly size?: number
  /** Optional in-memory Blob/File so composer drafts preview immediately before upload completes. */
  readonly blob?: Blob
  /** Revoke `src` via URL.revokeObjectURL when the lightbox closes (used for owned video/file/SVG export blobs). */
  readonly revokeOnClose?: boolean
}

export interface Opening {
  readonly items: readonly LightboxItem[]
  readonly index: number
  readonly from: HTMLElement | null
}

let currentOpening: Opening | undefined
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getLightboxOpening(): Opening | undefined {
  return currentOpening
}

export function isLightboxOpen(): boolean {
  return Boolean(currentOpening)
}

/**
 * Opens the shared viewer anchored to `from` (TDS px4 Lightbox).
 * A second open while one is already open, or with an empty list, is ignored.
 */
export function openLightbox(
  items: readonly LightboxItem[],
  index: number,
  from?: HTMLElement | null,
): boolean {
  if (currentOpening || items.length === 0) return false
  const safeIndex = ((Math.trunc(index) % items.length) + items.length) % items.length
  currentOpening = { items, index: safeIndex, from: from ?? null }
  emit()
  return true
}

export function closeLightbox(): void {
  const previous = currentOpening
  if (!previous) return
  currentOpening = undefined
  emit()
  if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
    for (const item of previous.items) {
      if (item.revokeOnClose && item.src?.startsWith("blob:")) {
        URL.revokeObjectURL(item.src)
      }
    }
  }
}

export function useLightboxOpening(): Opening | undefined {
  return useSyncExternalStore(subscribe, getLightboxOpening, getLightboxOpening)
}
