import type { Attachment } from "./attachments"

/**
 * Ported from t3code:apps/web/src/components/chat/ExpandedImagePreview.tsx:19-40 (the item and preview shapes),
 * :162-166 (expandedImageKey) and :176-219 (buildExpandedImagePreview). t3code's items also carry snap-shot sources,
 * video sources and asset actions; Tock has no snap-shots and opens its own lightbox for the rest, so an item is the
 * source a viewer can paint plus the name it shows. `onCopySnapshot` and the video branch go with them (NOT DONE).
 */
export interface ExpandedImageItem {
  src: string | null
  name: string
  mimeType?: string
}

export interface ExpandedImagePreview {
  images: ExpandedImageItem[]
  index: number
}

export function expandedImageKey(preview: ExpandedImagePreview): string {
  const item = preview.images[preview.index]
  return `${item?.src ?? "image"}:${preview.index}`
}

export function buildExpandedImagePreview(images: ReadonlyArray<Attachment>, selectedImageKey: string): ExpandedImagePreview | null {
  const previewableImages = images.flatMap((image) =>
    image.preview ? [{ key: image.key, src: image.preview, name: image.name, mimeType: image.mime }] : [],
  )
  if (previewableImages.length === 0) return null
  const selectedIndex = previewableImages.findIndex((image) => image.key === selectedImageKey)
  if (selectedIndex < 0) return null
  return {
    images: previewableImages.map((image) => ({ src: image.src, name: image.name, mimeType: image.mimeType })),
    index: selectedIndex,
  }
}
