import { createSignal, onCleanup, Show } from "solid-js"
import { isHeicImageFile } from "@tock/client/timeline/lib/imageCompression"
import { lazyModule } from "~/lib/lazy"

const loadDecodePreview = lazyModule(() => import("@tock/client/lib/decodeImagePreview"))

/**
 * Ported from t3code:apps/web/src/components/media/AttachmentImage.tsx: the browser cannot show HEIC or TIFF itself,
 * so the picture element's load error starts a worker decode and the img then paints the PNG it hands back.
 * t3code's `key={src}` remount becomes a decode keyed on src, cancelled and revoked with the component.
 */
export function AttachmentImage(props: {
  readonly name: string
  readonly mimeType?: string | undefined
  readonly src?: string
  readonly alt?: string
  readonly class?: string
  readonly onError?: (event?: Event) => void
}) {
  const decodable = () =>
    isHeicImageFile({ name: props.name, type: props.mimeType ?? "" }) || /\.tiff?$/i.test(props.name) || /^image\/tiff$/i.test(props.mimeType ?? "")
  return (
    <Show when={decodable()} fallback={<img src={props.src} alt={props.alt} class={props.class} draggable={false} onError={props.onError} />}>
      <DecodedImage {...props} />
    </Show>
  )
}

type DecodeAttempt = { readonly controller: AbortController; objectUrl?: string }

function DecodedImage(props: { name: string; mimeType?: string | undefined; src?: string; alt?: string; class?: string; onError?: (event?: Event) => void }) {
  const [previewUrl, setPreviewUrl] = createSignal<string>()
  let attempt: DecodeAttempt | null = null
  onCleanup(() => {
    if (!attempt) return
    attempt.controller.abort()
    if (attempt.objectUrl) URL.revokeObjectURL(attempt.objectUrl)
  })

  // The browser cannot show HEIC or TIFF itself, so its load error starts the decode.
  const decode = (event?: Event) => {
    if (attempt !== null || !props.src) return props.onError?.(event)
    const started: DecodeAttempt = { controller: new AbortController() }
    attempt = started
    const { signal } = started.controller
    void loadDecodePreview()
      .then(async ({ decodeImagePreview }) => {
        if (signal.aborted) return
        const blob = await decodeImagePreview(props.src!, /\.hei[cf]$/i.test(props.name) || /^image\/hei[cf]$/i.test(props.mimeType ?? ""), signal)
        if (signal.aborted) return
        started.objectUrl = URL.createObjectURL(blob)
        setPreviewUrl(started.objectUrl)
      })
      .catch(() => {
        if (!signal.aborted) props.onError?.(event)
      })
  }

  return <img src={previewUrl() ?? props.src} alt={props.alt} class={props.class} draggable={false} onError={decode} />
}
