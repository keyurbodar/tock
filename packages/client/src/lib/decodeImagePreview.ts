// Ported from t3code:apps/web/src/components/files/decodeImagePreview.ts and readBinaryPreview.ts: the browser cannot
// show HEIC or TIFF itself, so their bytes go to a worker that hands back a PNG blob.
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"

const BINARY_PREVIEW_MAX_BYTES = 50 * 1024 * 1024

export class ImagePreviewError extends Schema.TaggedError<ImagePreviewError, { readonly brand: unique symbol }>()(
  "ImagePreviewError",
  { message: Schema.String },
) {}

async function readBinaryPreview(src: string, signal: AbortSignal) {
  const response = await fetch(src, { signal })
  if (!response.ok) throw new ImagePreviewError({ message: "This file could not be loaded." })
  if (Number(response.headers.get("content-length")) > BINARY_PREVIEW_MAX_BYTES) {
    throw new ImagePreviewError({ message: "This image is too large to preview." })
  }
  const reader = response.body?.getReader()
  if (!reader) throw new ImagePreviewError({ message: "This file could not be loaded." })
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.length
      if (size > BINARY_PREVIEW_MAX_BYTES) {
        throw new ImagePreviewError({ message: "This image is too large to preview." })
      }
      chunks.push(value)
    }
  } finally {
    await reader.cancel()
  }
  return new Blob(chunks).arrayBuffer()
}

/**
 * Decodes a HEIC/HEIF or TIFF image into a PNG blob in a worker. Run it through the app runtime; interrupting the
 * effect (e.g. `runtime.runPromise(decodeImagePreview(src, heif), { signal })`) aborts the download and stops the worker.
 */
export const decodeImagePreview = (src: string, heif: boolean): Effect.Effect<Blob, ImagePreviewError> =>
  Effect.acquireUseRelease(
    Effect.sync(() => ({
      worker: new Worker(new URL("./imageDecode.worker.ts", import.meta.url), { type: "module" }),
      controller: new AbortController(),
    })),
    ({ worker, controller }) =>
      Effect.callback<Blob, ImagePreviewError>((resume) => {
        const fail = (message: string) => resume(Effect.fail(new ImagePreviewError({ message })))
        worker.addEventListener("error", () => fail("Could not load the image decoder."), { signal: controller.signal })
        worker.addEventListener(
          "message",
          (event: MessageEvent<{ blob?: Blob; message?: string }>) => {
            if (event.data.blob) resume(Effect.succeed(event.data.blob))
            else fail(event.data.message ?? "Could not decode this image.")
          },
          { signal: controller.signal },
        )
        void readBinaryPreview(src, controller.signal).then(
          (bytes) => worker.postMessage({ bytes, heif }, [bytes]),
          (err) => fail(err instanceof Error ? err.message : String(err)),
        )
      }).pipe(
        Effect.timeoutOrElse({
          duration: "30 seconds",
          orElse: () => Effect.fail(new ImagePreviewError({ message: "This image took too long to decode." })),
        }),
      ),
    ({ worker, controller }) =>
      Effect.sync(() => {
        controller.abort()
        worker.terminate()
      }),
  ).pipe(Effect.withSpan("ImagePreview.decode"))
