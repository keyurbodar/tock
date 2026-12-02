import { limits } from "~/lib/limits"
import { createStore, untrack } from "solid-js"
import { behavior } from "~/lib/behavior"
import { previewKind } from "./preview-kind"
import { classifyComposerAttachmentFile, composerImageDedupKey, readComposerImageBytes } from "@tock/client/chat/composerAttachmentFiles"
import type { FileMeta } from "@tock/protocol"

export type AttachmentStatus = "converting" | "uploading" | "reading" | "done" | "failed"

export interface Attachment {
  readonly key: string
  readonly name: string
  readonly size: number
  readonly mime: string
  preview: string | null
  status: AttachmentStatus
  progress: number
  error: string | null
  meta: string | null
  fileId: string | null
}

export interface Rejection {
  readonly title: string
  readonly hint: string
}

const LINK = /\[([^\]\n]+)\]\(tock-file:([\w-]+)\)/g
const MB = 1024 * 1024
const TEXTUAL = /\.(md|markdown|mdx|m?[jt]sx?|py|sql|json|css|html?|svg|go|rs|rb|swift|sh|ya?ml|toml|txt|csv|log)$/i
/** HEIC is a kind of its own here: attachments converts it to JPEG before upload (heic-to), and preview-kind's table predates it. */
const HEIC = /\.(heic|heif)$/i

/**
 * t3code's rule for what a picture is (t3code:apps/web/src/components/chat/composerAttachmentFiles.ts:
 * classifyComposerAttachmentFile): a supported image type on the image path, an SVG or a TIFF on the file path.
 */
export const isImage = (name: string, mime = "") => classifyComposerAttachmentFile({ name, type: mime }) === "image" || (mime === "" && previewKind(name, mime) === "image")
export const extension = (name: string) => (/\.([a-z0-9]{1,8})$/i.exec(name)?.[1] ?? "file").toUpperCase()
/** Lines as an editor counts them: a trailing newline ends the last line instead of starting another, and an empty file has none. */
export const lineCount = (text: string) => (text === "" ? 0 : text.replace(/\r?\n$/, "").split("\n").length)
export const fileUrl = (id: string) => `/api/files/${encodeURIComponent(id)}`

export function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < MB) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / MB).toFixed(1)} MB`
}

/** Files ride in the message text as tock-file links, so the model sees the id it can read with file_read. */
export const withFiles = (text: string, files: readonly { name: string; id: string }[]) =>
  [text.trim(), files.map((file) => `[${file.name.replace(/[[\]]/g, "")}](tock-file:${file.id})`).join("\n")].filter(Boolean).join("\n\n")

const FILE_LINE = /^\s*(\[[^\]\n]+\]\(tock-file:[\w-]+\)\s*)+$/

export function splitFiles(text: string) {
  const lines = text.split("\n")
  let cut = lines.length
  while (cut > 0) {
    const line = lines[cut - 1]!
    if (line.trim() === "" || FILE_LINE.test(line)) cut--
    else break
  }
  const tail = lines.slice(cut).join("\n")
  const files = [...tail.matchAll(LINK)].map((match) => ({ name: match[1]!, id: match[2]! }))
  if (files.length === 0) return { text: text.trim(), files: [] }
  return { text: lines.slice(0, cut).join("\n").trim(), files }
}

function upload(file: File, onProgress: (fraction: number) => void): Promise<FileMeta> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open("POST", "/api/files")
    xhr.setRequestHeader("content-type", file.type || "application/octet-stream")
    xhr.setRequestHeader("x-file-name", encodeURIComponent(file.name))
    xhr.upload.onprogress = (event) => event.lengthComputable && onProgress(event.loaded / event.total)
    xhr.onload = () => {
      if (xhr.status === 201) return resolve(JSON.parse(xhr.responseText) as FileMeta)
      reject(new Error(xhr.status === 413 ? "Too large" : "Upload failed. Check your connection, then attach the file again."))
    }
    xhr.onerror = () => reject(new Error(navigator.onLine ? "Upload failed" : "You’re offline. Reconnect, then attach the file again."))
    xhr.send(file)
  })
}

/** As T3Code's prepareImageForAttachment: big photos shrink to the longest edge we need before they upload; anything that fails stays as it was. */
const isHeic = (file: File) => HEIC.test(file.name) || /^image\/hei[cf]/.test(file.type)

async function prepare(file: File): Promise<File> {
  if (isHeic(file)) {
    const { heicTo } = await import("heic-to")
    const jpeg = await heicTo({ blob: file, type: "image/jpeg", quality: limits["image-quality"] })
    return new File([jpeg], file.name.replace(HEIC, ".jpg"), { type: "image/jpeg" })
  }
  if (!/^image\/(png|jpe?g|webp|heic|heif)$/.test(file.type) || file.size <= limits["compress-kb"] * 1024) return file
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, limits["image-edge"] / Math.max(bitmap.width, bitmap.height))
    const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale))
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const blob = await canvas.convertToBlob({ type: "image/webp", quality: limits["image-quality"] })
    if (blob.size >= file.size) return file
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".webp", { type: "image/webp" })
  } catch {
    return file
  }
}

const plurals = new Intl.PluralRules()
const plural = (count: number, forms: Record<"one" | "other", string>) => (plurals.select(count) === "one" ? forms.one : forms.other).replace("#", count.toLocaleString())

/** What the card says once the file is read (TDS px3 meta): lines for text, pages for PDFs, the size for the rest. */
async function describe(file: File): Promise<string> {
  if (file.size === 0) return "Empty"
  if (TEXTUAL.test(file.name) || file.type.startsWith("text/")) return `${formatSize(file.size)} · ${plural(lineCount(await file.text()), { one: "# line", other: "# lines" })}`
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
    const pages = ((await file.text()).match(/\/Type\s*\/Page(?!s)/g) ?? []).length
    if (pages > 0) return `${formatSize(file.size)} · ${plural(pages, { one: "# page", other: "# pages" })}`
  }
  if (file.type.startsWith("video/") || /\.(mp4|mov|webm|m4v)$/i.test(file.name)) {
    const seconds = await duration(file)
    if (seconds) return `${formatSize(file.size)} · ${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`
  }
  return formatSize(file.size)
}

function duration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const video = document.createElement("video")
    const url = URL.createObjectURL(file)
    const done = (value: number | null) => (URL.revokeObjectURL(url), resolve(value))
    video.preload = "metadata"
    video.onloadedmetadata = () => done(Number.isFinite(video.duration) ? video.duration : null)
    video.onerror = () => done(null)
    video.src = url
  })
}

/** The verb the reading line shimmers while toast looks inside (TDS px3 proc). */
export function readingLabel(name: string) {
  if (/\.pdf$/i.test(name)) return "Reading pages"
  if (/\.(mp3|wav|m4a|aac)$/i.test(name)) return "Transcribing"
  if (/\.(mp4|mov|webm)$/i.test(name)) return "Watching"
  if (/\.(zip|tar|gz)$/i.test(name)) return "Unpacking"
  return "Reading"
}

export function createAttachments() {
  const [list, setList] = createStore<{ items: Attachment[] }>({ items: [] })
  /** t3code's draft drops a picture it already holds, by bytes and name (composerAttachmentFiles.ts: composerImageDedupKey). */
  const held = new Set<string>()
  const sources = new Map<string, File>()
  const origins = new Map<string, DOMRect>()
  const patch = (key: string, change: Partial<Attachment>) =>
    setList((s) => {
      const item = s.items.find((entry) => entry.key === key)
      if (item) Object.assign(item, change)
    })

  const read = async (key: string, file: File) => {
    if (isImage(file.name, file.type)) return patch(key, { status: "done", progress: 1, meta: formatSize(file.size) })
    patch(key, { status: "reading", progress: 1 })
    const [meta] = await Promise.all([describe(file).catch(() => formatSize(file.size)), new Promise((done) => setTimeout(done, behavior.readMinMs))])
    if (sources.get(key) === file) patch(key, { status: "done", meta })
  }

  const start = (key: string) => {
    const file = sources.get(key)
    if (!file) return
    patch(key, { status: "uploading", progress: 0, error: null })
    upload(file, (progress) => patch(key, { progress }))
      .then((meta) => {
        patch(key, { fileId: meta.id })
        return read(key, file)
      })
      .catch((error: Error) => patch(key, { status: "failed", error: error.message }))
  }

  /** Adds what toast can read and returns why it refused the rest; refused files never reach the tray. */
  const add = (files: Iterable<File>, from?: DOMRect): Rejection[] => {
    const rejected: Rejection[] = []
    for (const file of files) {
      const name = file.name || "pasted"
      // t3code attaches every file: an image its provider cannot take rides the file path instead of being refused
      // (composerAttachmentFiles.ts, classifyComposerAttachmentFile's "unsupported-image").
      if (file.size > limits["file-mb"] * MB) {
        rejected.push({ title: `${name} is ${formatSize(file.size)}`, hint: `Files can be up to ${limits["file-mb"]} MB. ${file.type.startsWith('video/') || /\.(mp4|mov|webm|m4v)$/i.test(name) ? "Try a shorter clip or a link." : "Try a smaller file or a link."}` })
        continue
      }
      const key = crypto.randomUUID()
      sources.set(key, file)
      if (from) origins.set(key, from)
      setList((s) =>
        void s.items.push({ key, name, size: file.size, mime: file.type, preview: isImage(name, file.type) && !isHeic(file) ? URL.createObjectURL(file) : null, status: isHeic(file) ? "converting" : "uploading", progress: 0, error: null, meta: null, fileId: null }),
      )
      void prepare(file).then(
        async (ready) => {
          if (!sources.has(key)) return
          if (isImage(ready.name, ready.type)) {
            await readComposerImageBytes(ready)
            const dedup = composerImageDedupKey({ mimeType: ready.type, sizeBytes: ready.size, name: ready.name, file: ready })
            if (held.has(dedup)) return void remove(key)
            held.add(dedup)
          }
          if (!sources.has(key)) return
          sources.set(key, ready)
          if (ready !== file) patch(key, { name: ready.name, size: ready.size, mime: ready.type, ...(isHeic(file) ? { preview: URL.createObjectURL(ready) } : {}) })
          start(key)
        },
        () => patch(key, { status: "failed", error: "Couldn’t convert this photo. Try a JPEG or PNG." }),
      )
    }
    return rejected
  }

  const remove = (key: string) => {
    const preview = untrack(() => list.items.find((entry) => entry.key === key)?.preview)
    if (preview) URL.revokeObjectURL(preview)
    sources.delete(key)
    setList((s) => void (s.items = s.items.filter((entry) => entry.key !== key)))
  }

  const move = (key: string, to: number) =>
    setList((s) => {
      const from = s.items.findIndex((entry) => entry.key === key)
      if (from < 0 || from === to) return
      const [item] = s.items.splice(from, 1)
      s.items.splice(to, 0, item!)
    })

  const clear = () => {
    for (const preview of untrack(() => list.items.map((item) => item.preview))) if (preview) URL.revokeObjectURL(preview)
    sources.clear()
    setList((s) => void (s.items = []))
  }

  return {
    items: () => list.items,
    add,
    remove,
    move,
    clear,
    retry: start,
    /** Where a card was attached from (the plus button or the drop point), read once when it mounts. */
    origin: (key: string) => {
      const from = origins.get(key)
      origins.delete(key)
      return from
    },
    ready: () => list.items.every((item) => item.status === "done"),
    files: () => list.items.flatMap((item) => (item.fileId ? [{ name: item.name, id: item.fileId }] : [])),
  }
}
