/**
 * Port of t3code:apps/web/src/components/chat/HtmlRenderFrame.tsx @ 66526def (measuredContentHeights): the height each
 * visual last reported, so a card that mounts again lays out at its real height before its page loads instead of growing
 * after the first paint and moving the chat under the reader.
 */
const MAX_MEASURED_VISUAL_HEIGHTS = 200

const measuredVisualHeights = new Map<string, { readonly width: number; readonly height: number }>()

export function readVisualHeight(key: string | undefined, width: number) {
  if (key === undefined) return undefined
  const measured = measuredVisualHeights.get(key)
  if (measured === undefined) return undefined
  measuredVisualHeights.delete(key)
  measuredVisualHeights.set(key, measured)
  if (width <= 0) return measured.height
  return Math.abs(measured.width - width) <= 2 ? measured.height : undefined
}

export function rememberVisualHeight(key: string | undefined, width: number, height: number) {
  if (key === undefined || width <= 0 || height <= 0) return
  measuredVisualHeights.delete(key)
  measuredVisualHeights.set(key, { width, height })
  if (measuredVisualHeights.size > MAX_MEASURED_VISUAL_HEIGHTS) {
    const oldest = measuredVisualHeights.keys().next().value
    if (oldest !== undefined) measuredVisualHeights.delete(oldest)
  }
}
