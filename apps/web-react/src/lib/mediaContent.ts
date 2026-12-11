// Ported from t3code:apps/web/src/components/media/mediaContent.ts (@29426f3f).
import { lazyModule } from "~/lib/lazy"

const MAX_COPY_IMAGE_PIXELS = 64_000_000
import { runtime } from "~/lib/runtime"
import { isFetchFailure, unless } from "~/lib/expected"

const loadDecodePreview = lazyModule(() => import("@kiko/client/lib/decodeImagePreview"))

export type AttachPreviewFile = (readFile: () => Promise<File>) => Promise<void>

/** Resolves protocol-relative web references without inheriting an unusual document scheme. */
function resolveProtocolRelativeMediaUrl(src: string): string {
  if (!src.startsWith("//")) return src
  const protocol =
    typeof window !== "undefined" && window.location.protocol === "http:" ? "http:" : "https:"
  return `${protocol}${src}`
}

// Data URL escapes are raw bytes, not UTF-8, so `%89` must stay one byte.
function decodePercentBytes(payload: string): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder()
  const bytes = payload
    .split(/(%[0-9a-f]{2})/i)
    .flatMap((part) =>
      /^%[0-9a-f]{2}$/i.test(part)
        ? [Number.parseInt(part.slice(1), 16)]
        : [...encoder.encode(part)],
    )
  return Uint8Array.from(bytes)
}

/** Decodes inline `data:` media locally without relying on fetch(). */
function readDataUrlBlob(src: string): Blob {
  // A fragment is never part of the payload; a literal `#` in data must be escaped as `%23`.
  const url = src.split("#", 1)[0] ?? src
  const comma = url.indexOf(",")
  const header = url.slice("data:".length, comma)
  const mimeType = (header.split(";", 1)[0] ?? "").trim()
  const payload = url.slice(comma + 1)
  try {
    if (comma < 0) throw new Error("Missing data URL payload.")
    const isBase64 = /;\s*base64\s*$/i.test(header)
    // Base64 text is ASCII, so any escape that is not valid UTF-8 is malformed anyway.
    const bytes = isBase64
      ? Uint8Array.from(atob(decodeURIComponent(payload)), (char) => char.charCodeAt(0))
      : decodePercentBytes(payload)
    return new Blob([bytes], { type: mimeType || "text/plain" })
  } catch (cause) {
    throw new Error("This inline media could not be decoded.", { cause })
  }
}

async function fetchMediaBlob(src: string): Promise<Blob> {
  const response = await fetch(src).catch(unless(isFetchFailure))
  if (response?.ok) return response.blob()
  const status = response?.status
  if (status !== undefined) {
    throw new Error(`The file could not be fetched (HTTP ${status}).`)
  }
  throw new Error(
    "The file could not be fetched. The host may block browser access (CORS), or the connection may be unavailable.",
  )
}

export async function readMediaBlob(src: string): Promise<Blob> {
  const resolved = resolveProtocolRelativeMediaUrl(src)
  if (/^data:/i.test(resolved)) return readDataUrlBlob(resolved)
  const blob = await fetchMediaBlob(resolved)
  if (blob.type.split(";", 1)[0] === "text/html") {
    throw new Error("This link returned a web page instead of media. Open the original URL.")
  }
  return blob
}

export async function downloadMedia(src: string, name: string, existingBlob?: Blob): Promise<void> {
  const blob = existingBlob ?? (await readMediaBlob(src))
  const url = URL.createObjectURL(blob)
  try {
    const anchor = document.createElement("a")
    anchor.href = url
    anchor.download = name
    anchor.click()
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
  }
}

export async function readMediaPng(src: string, existingBlob?: Blob): Promise<Blob> {
  const blob = existingBlob ?? (await readMediaBlob(src))
  const mime = blob.type.split(";", 1)[0]?.trim().toLowerCase() ?? ""
  if (mime === "image/png") return blob

  const url = URL.createObjectURL(blob)
  const image = new Image()
  image.src = url
  try {
    try {
      await image.decode()
    } catch (cause) {
      // Browsers without native HEIC/TIFF decode can transcode via the preview worker.
      const isHeic = /^image\/hei[cf]$/i.test(mime) || /\.hei[cf](?:$|[?#])/i.test(src)
      const isTiff = /^image\/tiff$/i.test(mime) || /\.tiff?(?:$|[?#])/i.test(src)
      if (isHeic || isTiff) {
        const controller = new AbortController()
        const { decodeImagePreview } = await loadDecodePreview()
        const transcoded = await runtime
          .runPromise(decodeImagePreview(url, isHeic), { signal: controller.signal })
          .then(
            (value) => ({ ok: true as const, value }),
            (transcodeCause: unknown) => ({ ok: false as const, transcodeCause }),
          )
        if (transcoded.ok) return transcoded.value
        throw new Error("The browser could not decode this image for copying. Try saving it instead.", {
          cause: new AggregateError([cause, transcoded.transcodeCause]),
        })
      }
      throw new Error(
        "The browser could not decode this image for copying. Try saving it instead.",
        { cause },
      )
    }

    const { naturalWidth: width, naturalHeight: height } = image
    if (width <= 0 || height <= 0 || width * height > MAX_COPY_IMAGE_PIXELS) {
      throw new Error("This image is too large or has no usable dimensions. Try saving it instead.")
    }
    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext("2d")
    if (!context) throw new Error("Image copying is unavailable in this browser.")
    context.drawImage(image, 0, 0)
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (png) =>
          png
            ? resolve(png)
            : reject(new Error("The image could not be converted to PNG.")),
        "image/png",
      )
    })
  } finally {
    URL.revokeObjectURL(url)
  }
}
