import { videoMimeType } from "@tock/client/shared/video"
import type { Attachment } from "./attachments"

/**
 * Ported from t3code:apps/web/src/components/chat/ExpandedImagePreview.tsx:19-37 (the item and preview shapes),
 * :155-159 (expandedImageKey), :161-165 (attachVideoThumbnail) and :167-220 (buildExpandedImagePreview).
 * Tock has no snap-shots and no asset actions, so those fields go with them (NOT DONE); a video is a file the
 * strip can play, so its branch is t3code's.
 */
export interface ExpandedImageItem {
  src: string | null
  name: string
  mimeType?: string
  type?: "video"
  /** Revoke this owned object URL; other blob URLs belong to the draft's own preview. */
  ownsSrc?: boolean
}

export interface ExpandedImagePreview {
  images: ExpandedImageItem[]
  index: number
}

export function expandedImageKey(preview: ExpandedImagePreview): string {
  const item = preview.images[preview.index]
  return `${item?.src ?? "image"}:${preview.index}`
}

/** t3code:ExpandedImagePreview.tsx:161-165. */
export function attachVideoThumbnail(video: HTMLVideoElement, file: File): () => void {
  const url = URL.createObjectURL(file)
  video.src = url
  return () => URL.revokeObjectURL(url)
}

export function buildExpandedImagePreview(images: ReadonlyArray<Attachment>, selectedImageKey: string): ExpandedImagePreview | null {
  const selected = images.find((image) => image.key === selectedImageKey)
  if (selected?.file && videoMimeType({ name: selected.name, mimeType: selected.mime }) !== null) {
    return {
      images: [{ src: URL.createObjectURL(selected.file), name: selected.name, type: "video", ownsSrc: true }],
      index: 0,
    }
  }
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
