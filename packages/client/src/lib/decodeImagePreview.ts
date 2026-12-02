// Ported from t3code:apps/web/src/components/files/decodeImagePreview.ts and readBinaryPreview.ts: the browser cannot
// show HEIC or TIFF itself, so their bytes go to a worker that hands back a PNG blob.
const BINARY_PREVIEW_MAX_BYTES = 50 * 1024 * 1024

async function readBinaryPreview(src: string, signal: AbortSignal) {
  const response = await fetch(src, { signal })
  if (!response.ok) throw new Error("This file could not be loaded.")
  if (Number(response.headers.get("content-length")) > BINARY_PREVIEW_MAX_BYTES) throw new Error("This image is too large to preview.")
  const reader = response.body?.getReader()
  if (!reader) throw new Error("This file could not be loaded.")
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.length
      if (size > BINARY_PREVIEW_MAX_BYTES) throw new Error("This image is too large to preview.")
      chunks.push(value)
    }
  } finally {
    await reader.cancel()
  }
  return new Blob(chunks).arrayBuffer()
}

export async function decodeImagePreview(src: string, heif: boolean, signal: AbortSignal) {
  const worker = new Worker(new URL("./imageDecode.worker.ts", import.meta.url), { type: "module" })
  const controller = new AbortController()
  try {
    return await new Promise<Blob>((resolve, reject) => {
      const fail = (message: string) => reject(new Error(message))
      const abort = () => fail("Image decoding cancelled.")
      signal.addEventListener("abort", abort, { signal: controller.signal })
      if (signal.aborted) return abort()
      const timer = setTimeout(() => fail("This image took too long to decode."), 30_000)
      controller.signal.addEventListener("abort", () => clearTimeout(timer), { once: true })
      worker.addEventListener("error", () => fail("Could not load the image decoder."))
      worker.addEventListener("message", (event: MessageEvent<{ blob?: Blob; message?: string }>) => {
        if (event.data.blob) resolve(event.data.blob)
        else fail(event.data.message ?? "Could not decode this image.")
      })
      void readBinaryPreview(src, controller.signal).then((bytes) => worker.postMessage({ bytes, heif }, [bytes]), reject)
    })
  } finally {
    controller.abort()
    worker.terminate()
  }
}
