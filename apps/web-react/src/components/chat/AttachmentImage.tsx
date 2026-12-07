import { useEffect, useRef, useState, type SyntheticEvent } from "react"
import { isHeicImageFile } from "@tock/client/timeline/lib/imageCompression"
import { lazyModule } from "~/lib/lazy"

const loadDecodePreview = lazyModule(() => import("@tock/client/lib/decodeImagePreview"))

/**
 * Ported from t3code:apps/web/src/components/media/AttachmentImage.tsx: the browser cannot show HEIC or TIFF itself,
 * so the picture element's load error starts a worker decode and the img then paints the PNG it hands back.
 */
export interface AttachmentImageProps {
  readonly name: string
  readonly mimeType?: string
  readonly src?: string
  readonly alt?: string
  readonly className?: string
  readonly onError?: (event?: SyntheticEvent<HTMLImageElement>) => void
}

export function AttachmentImage(props: AttachmentImageProps) {
  const decodable =
    isHeicImageFile({ name: props.name, type: props.mimeType ?? "" }) ||
    /\.tiff?$/i.test(props.name) ||
    /^image\/tiff$/i.test(props.mimeType ?? "")

  if (!decodable) {
    return (
      <img
        src={props.src}
        alt={props.alt ?? ""}
        className={props.className}
        draggable={false}
        onError={props.onError}
      />
    )
  }

  return <DecodedImage key={props.src ?? props.name} {...props} />
}

type DecodeAttempt = { readonly controller: AbortController; objectUrl?: string }

function DecodedImage({ name, mimeType, src, alt, className, onError }: AttachmentImageProps) {
  const [previewUrl, setPreviewUrl] = useState<string | undefined>(undefined)
  const attemptRef = useRef<DecodeAttempt | null>(null)

  useEffect(() => {
    return () => {
      const current = attemptRef.current
      if (!current) return
      current.controller.abort()
      if (current.objectUrl) URL.revokeObjectURL(current.objectUrl)
      attemptRef.current = null
    }
  }, [])

  const decode = (event: SyntheticEvent<HTMLImageElement>) => {
    if (attemptRef.current !== null || !src) {
      onError?.(event)
      return
    }
    const started: DecodeAttempt = { controller: new AbortController() }
    attemptRef.current = started
    const { signal } = started.controller
    void loadDecodePreview()
      .then(async ({ decodeImagePreview }) => {
        if (signal.aborted) return
        const isHeic = /\.hei[cf]$/i.test(name) || /^image\/hei[cf]$/i.test(mimeType ?? "")
        const blob = await decodeImagePreview(src, isHeic, signal)
        if (signal.aborted) return
        started.objectUrl = URL.createObjectURL(blob)
        setPreviewUrl(started.objectUrl)
      })
      .catch(() => {
        if (!signal.aborted) onError?.(event)
      })
  }

  return (
    <img
      src={previewUrl ?? src}
      alt={alt ?? ""}
      className={className}
      draggable={false}
      onError={decode}
    />
  )
}
