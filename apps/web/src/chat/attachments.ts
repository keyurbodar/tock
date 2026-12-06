import { limits } from "~/lib/limits"
import { createStore, untrack } from "solid-js"
import { previewKind } from "./preview-kind"
import { classifyComposerAttachmentFile, composerImageDedupKey, readComposerImageBytes } from "@tock/client/chat/composerAttachmentFiles"
import { videoMimeType } from "@tock/client/shared/video"
import { prepareImageForAttachment } from "@tock/client/timeline/lib/imageCompression"
import type { FileMeta } from "@tock/protocol"
import { formatAttachmentSize } from "@tock/client/chat/attachmentFormat"

/**
 * t3code's attachment lifecycle (lib/attachmentUploadState.ts AttachmentUploadState, with preparingComposerImages for the
 * step before it): preparing while prepareImageForAttachment runs, then uploading, ready or failed with its reason.
 */
export type AttachmentStatus = "preparing" | "uploading" | "ready" | "failed"

export interface Attachment {
  readonly key: string
  readonly name: string
  readonly size: number
  readonly mime: string
  preview: string | null
  status: AttachmentStatus
  progress: number
  /** t3code's failed upload reason (attachmentUploadFailureText), shown in the retry button's tooltip. */
  error: string | null
  fileId: string | null
  /** The bytes the tile thumbnails and the lightbox can paint before the upload lands (t3code's ComposerImageAttachment.file). */
  file: File | null
}

export interface Rejection {
  readonly title: string
  readonly hint: string
}

/** A tock-file link; its name escapes Markdown's [ ] * _ ` and \ (withFiles), so a name keeps every character it had. */
const LINK = /\[((?:\\.|[^\]\\\n])+)\]\(tock-file:([\w-]+)\)/g
const MB = 1024 * 1024
/** HEIC is a kind of its own here: attachments converts it to JPEG before upload (heic-to), and preview-kind's table predates it. */
const HEIC = /\.(heic|heif)$/i

/**
 * t3code's rule for what a picture is (t3code:apps/web/src/components/chat/composerAttachmentFiles.ts:
 * classifyComposerAttachmentFile): a supported image type on the image path, an SVG or a TIFF on the file path.
 */
export const isImage = (name: string, mime = "") => classifyComposerAttachmentFile({ name, type: mime }) === "image" || (mime === "" && previewKind(name, mime) === "image")
/** t3code:apps/web/src/types.ts:71-73 (isVideoAttachment) on the same attachment facts. */
export const isVideo = (name: string, mime = "") => videoMimeType({ name, mimeType: mime }) !== null
/** Photos and videos: the attachments a sent bubble draws as thumbnails. */
export const isMedia = (name: string, mime = "") => isImage(name, mime) || isVideo(name, mime)
export const extension = (name: string) => (/\.([a-z0-9]{1,8})$/i.exec(name)?.[1] ?? "file").toUpperCase()
export const fileUrl = (id: string) => `/api/files/${encodeURIComponent(id)}`

/** Files ride in the message text as tock-file links, so the model sees the id it can read with file_read. */
export const withFiles = (text: string, files: readonly { name: string; id: string }[]) =>
  [text.trim(), files.map((file) => `[${file.name.replace(/[[\]*_`\\]/g, "\\$&")}](tock-file:${file.id})`).join("\n")].filter(Boolean).join("\n\n")

const FILE_LINE = /^\s*(\[(?:\\.|[^\]\\\n])+\]\(tock-file:[\w-]+\)\s*)+$/

export function splitFiles(text: string) {
  const lines = text.split("\n")
  let cut = lines.length
  while (cut > 0) {
    const line = lines[cut - 1]!
    if (line.trim() === "" || FILE_LINE.test(line)) cut--
    else break
  }
  const tail = lines.slice(cut).join("\n")
  const files = [...tail.matchAll(LINK)].map((match) => ({ name: match[1]!.replace(/\\(.)/g, "$1"), id: match[2]! }))
  if (files.length === 0) return { text: text.trim(), files: [] }
  return { text: lines.slice(0, cut).join("\n").trim(), files }
}

/** Long enough for a full-size file on a slow link, short enough that a stalled upload fails instead of holding a send forever. */
const UPLOAD_TIMEOUT_MS = 120_000

function upload(file: File, onProgress: (fraction: number) => void): { xhr: XMLHttpRequest; done: Promise<FileMeta> } {
  const xhr = new XMLHttpRequest()
  const done = new Promise<FileMeta>((resolve, reject) => {
    xhr.open("POST", "/api/files")
    xhr.timeout = UPLOAD_TIMEOUT_MS
    xhr.setRequestHeader("content-type", file.type || "application/octet-stream")
    xhr.setRequestHeader("x-file-name", encodeURIComponent(file.name))
    xhr.upload.onprogress = (event) => event.lengthComputable && onProgress(event.loaded / event.total)
    xhr.onload = () => {
      if (xhr.status === 201) return resolve(JSON.parse(xhr.responseText) as FileMeta)
      reject(new Error(xhr.status === 413 ? "Too large" : "Upload failed. Check your connection, then attach the file again."))
    }
    xhr.onerror = () => reject(new Error(navigator.onLine ? "Upload failed" : "You’re offline. Reconnect, then attach the file again."))
    xhr.ontimeout = () => reject(new Error("Upload timed out. Check your connection, then try again."))
    xhr.onabort = () => reject(new Error("Upload cancelled"))
    xhr.send(file)
  })
  return { xhr, done }
}

/**
 * t3code's own attachment preparation (t3code:apps/web/src/lib/imageCompression.ts:623-636, prepareImageForAttachment):
 * HEIC converts to JPEG once and shares that decode with the tile's thumbnail; anything else downscales to
 * IMAGE_ATTACHMENT_MAX_EDGE and re-encodes within the upload limit. It replaces Tock's hand-rolled WebP/resize path.
 */
const isHeic = (file: File) => HEIC.test(file.name) || /^image\/hei[cf]/.test(file.type)

const prepare = async (file: File): Promise<{ ok: true; file: File } | { ok: false }> => {
  const prepared = await prepareImageForAttachment(file, limits["file-mb"] * MB)
  return prepared.ok ? { ok: true, file: prepared.file } : { ok: false }
}

export function createAttachments() {
  const [list, setList] = createStore<{ items: Attachment[] }>({ items: [] })
  /** t3code's draft drops a picture it already holds, by bytes and name (composerAttachmentFiles.ts: composerImageDedupKey). */
  const held = new Map<string, string>()
  const sources = new Map<string, File>()
  const patch = (key: string, change: Partial<Attachment>) =>
    setList((s) => {
      const item = s.items.find((entry) => entry.key === key)
      if (item) Object.assign(item, change)
    })

  /** Each attachment's upload in flight: one at a time per attachment, aborted when the attachment goes. */
  const uploads = new Map<string, XMLHttpRequest>()
  const tooLarge = (name: string, size: number) => `${name} is ${formatAttachmentSize(size)}. Files can be up to ${limits["file-mb"]} MB.`

  const start = (key: string) => {
    const file = sources.get(key)
    if (!file || uploads.has(key)) return
    if (file.size > limits["file-mb"] * MB) return patch(key, { status: "failed", error: tooLarge(file.name, file.size) })
    patch(key, { status: "uploading", progress: 0, error: null })
    const { xhr, done } = upload(file, (progress) => patch(key, { progress }))
    uploads.set(key, xhr)
    const finishUpload = () => uploads.get(key) === xhr && uploads.delete(key)
    done
      .then((meta) => {
        finishUpload()
        if (sources.get(key) === file) patch(key, { status: "ready", progress: 1, fileId: meta.id })
      })
      .catch((error: Error) => {
        finishUpload()
        if (sources.has(key) && sources.get(key) === file) patch(key, { status: "failed", error: error.message })
      })
  }

  const abort = (key: string) => {
    const xhr = uploads.get(key)
    uploads.delete(key)
    xhr?.abort()
  }

  /** Adds what Claude can read and returns why it refused the rest; refused files never reach the strip. */
  const add = (files: Iterable<File>): Rejection[] => {
    const rejected: Rejection[] = []
    for (const file of files) {
      const name = file.name || "pasted"
      // t3code attaches every file: an image its provider cannot take rides the file path instead of being refused
      // (composerAttachmentFiles.ts, classifyComposerAttachmentFile's "unsupported-image").
      // A picture is measured after it is compressed (start), since a large photo usually lands under the limit.
      if (file.size > limits["file-mb"] * MB && !isImage(name, file.type) && !isHeic(file)) {
        rejected.push({ title: `${name} is ${formatAttachmentSize(file.size)}`, hint: `Files can be up to ${limits["file-mb"]} MB. ${file.type.startsWith('video/') || /\.(mp4|mov|webm|m4v)$/i.test(name) ? "Try a shorter clip or a link." : "Try a smaller file or a link."}` })
        continue
      }
      const key = crypto.randomUUID()
      sources.set(key, file)
      setList((s) =>
        void s.items.push({ key, name, size: file.size, mime: file.type, preview: isImage(name, file.type) && !isHeic(file) ? URL.createObjectURL(file) : null, status: "preparing", progress: 0, error: null, fileId: null, file }),
      )
      void prepare(file).then(
        async (prepared) => {
          if (!sources.has(key)) return
          if (!prepared.ok) return patch(key, { status: "failed", error: "Couldn’t convert this photo. Try a JPEG or PNG." })
          const ready = prepared.file
          if (isImage(ready.name, ready.type)) {
            await readComposerImageBytes(ready)
            const dedup = composerImageDedupKey({ mimeType: ready.type, sizeBytes: ready.size, name: ready.name, file: ready })
            if ([...held.values()].includes(dedup)) return void remove(key)
            held.set(key, dedup)
          }
          if (!sources.has(key)) return
          sources.set(key, ready)
          if (ready !== file) patch(key, { name: ready.name, size: ready.size, mime: ready.type, file: ready, ...(isHeic(file) ? { preview: URL.createObjectURL(ready) } : {}) })
          start(key)
        },
        () => sources.has(key) && patch(key, { status: "failed", error: "Couldn’t convert this photo. Try a JPEG or PNG." }),
      )
    }
    return rejected
  }

  const remove = (key: string) => {
    const preview = untrack(() => list.items.find((entry) => entry.key === key)?.preview)
    if (preview) URL.revokeObjectURL(preview)
    abort(key)
    sources.delete(key)
    held.delete(key)
    setList((s) => void (s.items = s.items.filter((entry) => entry.key !== key)))
  }

  const clear = () => {
    for (const preview of untrack(() => list.items.map((item) => item.preview))) if (preview) URL.revokeObjectURL(preview)
    for (const xhr of uploads.values()) xhr.abort()
    uploads.clear()
    sources.clear()
    held.clear()
    setList((s) => void (s.items = []))
  }

  return {
    items: () => list.items,
    add,
    remove,
    clear,
    retry: start,
    files: () => list.items.flatMap((item) => (item.fileId ? [{ name: item.name, id: item.fileId }] : [])),
  }
}
