import type { JSX } from "@solidjs/web"
import { createEffect, createSignal, Show } from "solid-js"
import { cn } from "~/lib/utils"
import { createComposerImageThumbnail, isHeicImageFile, MAX_COMPRESSIBLE_SOURCE_BYTES, readComposerImageThumbnail } from "@tock/client/timeline/lib/imageCompression"

/**
 * Ported from t3code:apps/web/src/components/chat/ComposerImageThumbnail.tsx:8-79. The tile paints a local object URL at
 * once, then swaps to the 256px thumbnail once it decodes, and keeps the local preview when the thumbnail fails. React's
 * memo has no Solid counterpart: a Solid component body runs once, so only the effect re-runs.
 */
export function ComposerImageThumbnail(props: {
  file: File
  alt: string
  className: string
  fallback: JSX.Element
}) {
  const [preview, setPreview] = createSignal({ file: props.file, src: readComposerImageThumbnail(props.file) })
  const [loadedSrc, setLoadedSrc] = createSignal<string | null>(null)
  const [failedSrc, setFailedSrc] = createSignal<string | null>(null)
  const src = () => {
    const current = preview()
    return current.file === props.file ? current.src : readComposerImageThumbnail(props.file)
  }
  const shown = () => {
    const source = src()
    return source && failedSrc() !== source ? source : null
  }

  createEffect(
    () => props.file,
    (file) => {
      let disposed = false
      let localUrl: string | undefined
      const cached = readComposerImageThumbnail(file)
      if (file.size <= MAX_COMPRESSIBLE_SOURCE_BYTES && !isHeicImageFile(file) && !cached) {
        localUrl = URL.createObjectURL(file)
        setPreview({ file, src: localUrl })
      }
      if (cached === undefined) {
        void createComposerImageThumbnail(file).then(async (thumbnail) => {
          if (disposed) return
          if (!thumbnail) {
            if (!localUrl) setPreview({ file, src: null })
            return
          }
          const image = new Image()
          image.src = thumbnail
          try {
            await image.decode()
            if (!disposed) setPreview({ file, src: thumbnail })
          } catch {
            // Keep the local preview if the thumbnail cannot be decoded.
          }
        })
      }
      return () => {
        disposed = true
        if (localUrl) URL.revokeObjectURL(localUrl)
      }
    },
  )

  return (
    <Show when={shown()} fallback={props.fallback}>
      {(source) => (
        <span class="relative block size-full">
          <Show when={loadedSrc() !== source()}>{props.fallback}</Show>
          <img
            ref={(image) => {
              if (image.complete && image.naturalWidth > 0) setLoadedSrc(source())
            }}
            src={source()}
            alt={props.alt}
            onLoad={() => setLoadedSrc(source())}
            onError={() => setFailedSrc(source())}
            class={cn(props.className, loadedSrc() !== source() && "invisible absolute inset-0")}
          />
        </span>
      )}
    </Show>
  )
}
