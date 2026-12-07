import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AlertCircle, FileText, Loader2, RotateCw, X } from "lucide-react"
import { limits } from "~/lib/limits"
import { cn } from "~/lib/utils"
import { pushAppToast } from "~/state/app-store"
import { formatFileSize } from "~/state/workspace-tree"
import type { ComposerAttachmentRef } from "./serializer"

export type StagedAttachmentStatus = "uploading" | "ready" | "failed"

export interface StagedAttachment {
  readonly key: string
  readonly name: string
  readonly size: number
  readonly mime: string
  readonly previewUrl: string | null
  readonly status: StagedAttachmentStatus
  readonly fileId: string | null
  readonly error: string | null
  readonly file: File
}

const MB = 1024 * 1024
const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|avif|bmp)$/i

export function isImageFile(name: string, mime = ""): boolean {
  if (mime.startsWith("image/") && mime !== "image/svg+xml") return true
  return IMAGE_EXT_RE.test(name)
}

export function extractClipboardFiles(dataTransfer: DataTransfer | null): File[] {
  if (!dataTransfer) return []
  const files: File[] = []
  if (dataTransfer.items && dataTransfer.items.length > 0) {
    for (const item of Array.from(dataTransfer.items)) {
      if (item.kind !== "file") continue
      const file = item.getAsFile()
      if (file) files.push(file)
    }
  } else if (dataTransfer.files && dataTransfer.files.length > 0) {
    files.push(...Array.from(dataTransfer.files))
  }
  return files
}

export function extractDroppedFiles(dataTransfer: DataTransfer | null): File[] {
  if (!dataTransfer?.files) return []
  return Array.from(dataTransfer.files)
}

function parseUploadedFileMeta(
  raw: unknown,
  fallback: File,
): ComposerAttachmentRef | null {
  if (typeof raw !== "object" || raw === null) return null
  const record = raw as Record<string, unknown>
  if (typeof record.id !== "string" || !record.id) return null
  const name = typeof record.name === "string" && record.name ? record.name : fallback.name || "attachment"
  const mime =
    typeof record.mime === "string" && record.mime
      ? record.mime
      : fallback.type || "application/octet-stream"
  return { id: record.id, name, mime }
}

export async function uploadComposerFile(
  file: File,
  sessionId?: string,
  signal?: AbortSignal,
): Promise<ComposerAttachmentRef> {
  const fileName = file.name || "attachment"
  const params = new URLSearchParams()
  if (sessionId) params.set("sessionId", sessionId)
  const query = params.toString()
  const endpoint = query ? `/api/files?${query}` : "/api/files"

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "content-type": file.type || "application/octet-stream",
      "x-file-name": encodeURIComponent(fileName),
    },
    body: file,
    signal,
  })

  if (!response.ok) {
    if (response.status === 413) {
      throw new Error(`File exceeds the ${limits["file-mb"]} MB limit`)
    }
    throw new Error(`Upload failed (${response.status})`)
  }

  const parsed = parseUploadedFileMeta(await response.json(), file)
  if (!parsed) {
    throw new Error("Server returned invalid file metadata")
  }
  return parsed
}

export function useComposerAttachments(sessionId: string) {
  const [items, setItems] = useState<readonly StagedAttachment[]>([])
  const controllersRef = useRef<Map<string, AbortController>>(new Map())
  const previewUrlsRef = useRef<Map<string, string>>(new Map())

  useEffect(() => {
    const controllers = controllersRef.current
    const previews = previewUrlsRef.current
    return () => {
      for (const ctrl of controllers.values()) ctrl.abort()
      controllers.clear()
      for (const url of previews.values()) URL.revokeObjectURL(url)
      previews.clear()
    }
  }, [])

  const startUpload = useCallback(
    (key: string, file: File) => {
      controllersRef.current.get(key)?.abort()
      const controller = new AbortController()
      controllersRef.current.set(key, controller)

      setItems((prev) =>
        prev.map((item) =>
          item.key === key ? { ...item, status: "uploading", error: null } : item,
        ),
      )

      void uploadComposerFile(file, sessionId, controller.signal)
        .then((meta) => {
          if (controllersRef.current.get(key) === controller) {
            controllersRef.current.delete(key)
          }
          setItems((prev) =>
            prev.map((item) =>
              item.key === key
                ? { ...item, status: "ready", fileId: meta.id, name: meta.name, mime: meta.mime, error: null }
                : item,
            ),
          )
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return
          if (controllersRef.current.get(key) === controller) {
            controllersRef.current.delete(key)
          }
          const message = err instanceof Error ? err.message : "Upload failed"
          setItems((prev) =>
            prev.map((item) =>
              item.key === key ? { ...item, status: "failed", error: message } : item,
            ),
          )
          pushAppToast({
            type: "error",
            title: `Couldn’t upload ${file.name || "file"}`,
            description: message,
          })
        })
    },
    [sessionId],
  )

  const addFiles = useCallback(
    (incoming: Iterable<File>) => {
      const maxBytes = limits["file-mb"] * MB
      const staged: StagedAttachment[] = []

      for (const file of incoming) {
        const name = file.name || `pasted-${Date.now()}.${file.type.split("/")[1] || "bin"}`
        if (file.size > maxBytes) {
          pushAppToast({
            type: "warning",
            title: `${name} is too large`,
            description: `Files can be up to ${limits["file-mb"]} MB (${formatFileSize(file.size)}).`,
          })
          continue
        }
        const key = crypto.randomUUID()
        const previewUrl = isImageFile(name, file.type) ? URL.createObjectURL(file) : null
        if (previewUrl) previewUrlsRef.current.set(key, previewUrl)
        staged.push({
          key,
          name,
          size: file.size,
          mime: file.type || "application/octet-stream",
          previewUrl,
          status: "uploading",
          fileId: null,
          error: null,
          file,
        })
      }

      if (staged.length === 0) return
      setItems((prev) => [...prev, ...staged])
      for (const entry of staged) {
        startUpload(entry.key, entry.file)
      }
    },
    [startUpload],
  )

  const removeAttachment = useCallback((key: string) => {
    controllersRef.current.get(key)?.abort()
    controllersRef.current.delete(key)
    const preview = previewUrlsRef.current.get(key)
    if (preview) {
      URL.revokeObjectURL(preview)
      previewUrlsRef.current.delete(key)
    }
    setItems((prev) => prev.filter((item) => item.key !== key))
  }, [])

  const retryAttachment = useCallback(
    (key: string) => {
      const found = items.find((item) => item.key === key)
      if (!found) return
      startUpload(key, found.file)
    },
    [items, startUpload],
  )

  const clearAttachments = useCallback(() => {
    for (const ctrl of controllersRef.current.values()) ctrl.abort()
    controllersRef.current.clear()
    for (const url of previewUrlsRef.current.values()) URL.revokeObjectURL(url)
    previewUrlsRef.current.clear()
    setItems([])
  }, [])

  const readyAttachments = useMemo<readonly ComposerAttachmentRef[]>(
    () =>
      items.flatMap((item) =>
        item.status === "ready" && item.fileId
          ? [{ id: item.fileId, name: item.name, mime: item.mime }]
          : [],
      ),
    [items],
  )

  const hasUploading = useMemo(() => items.some((item) => item.status === "uploading"), [items])
  const hasFailed = useMemo(() => items.some((item) => item.status === "failed"), [items])

  return {
    items,
    readyAttachments,
    hasUploading,
    hasFailed,
    addFiles,
    removeAttachment,
    retryAttachment,
    clearAttachments,
  }
}

export function AttachmentStrip({
  items,
  onRemove,
  onRetry,
}: {
  readonly items: readonly StagedAttachment[]
  readonly onRemove: (key: string) => void
  readonly onRetry: (key: string) => void
}) {
  if (items.length === 0) return null

  const images = items.filter((item) => item.previewUrl !== null)
  const files = items.filter((item) => item.previewUrl === null)

  return (
    <div data-attachment-strip="" className="mb-2 flex flex-col gap-2">
      {images.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {images.map((item) => (
            <div
              key={item.key}
              className={cn(
                "group relative size-16 shrink-0 overflow-hidden rounded-lg border bg-surface-0",
                item.status === "failed" ? "border-danger" : "border-hairline",
              )}
            >
              <img
                src={item.previewUrl ?? undefined}
                alt={item.name}
                className={cn(
                  "size-full object-cover",
                  item.status === "uploading" && "opacity-60",
                )}
              />
              {item.status === "uploading" ? (
                <span className="absolute inset-0 flex items-center justify-center bg-scrim-control">
                  <Loader2 className="size-4 animate-spin text-on-scrim" aria-label="Uploading" />
                </span>
              ) : null}
              {item.status === "failed" ? (
                <button
                  type="button"
                  onClick={() => onRetry(item.key)}
                  title={item.error ?? "Retry upload"}
                  aria-label={`Retry upload for ${item.name}`}
                  className="absolute inset-0 flex cursor-pointer items-center justify-center bg-scrim-control text-danger"
                >
                  <RotateCw className="size-4" aria-hidden="true" />
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => onRemove(item.key)}
                aria-label={`Remove ${item.name}`}
                className="absolute top-1 right-1 flex size-5 cursor-pointer items-center justify-center rounded-full bg-scrim-control text-on-scrim opacity-90 transition-colors duration-fast hover:bg-scrim-control-hover"
              >
                <X className="size-3" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {files.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {files.map((item) => (
            <div
              key={item.key}
              className={cn(
                "inline-flex max-w-64 items-center gap-1.5 rounded-lg border px-2 py-1 text-caption",
                item.status === "failed"
                  ? "border-danger bg-danger text-danger"
                  : "border-hairline bg-fill-card text-primary",
              )}
            >
              {item.status === "uploading" ? (
                <Loader2 className="size-3.5 shrink-0 animate-spin text-secondary" aria-hidden="true" />
              ) : item.status === "failed" ? (
                <AlertCircle className="size-3.5 shrink-0 text-danger" aria-hidden="true" />
              ) : (
                <FileText className="size-3.5 shrink-0 text-secondary" aria-hidden="true" />
              )}
              <span className="min-w-0 truncate font-medium" title={item.name}>
                {item.name}
              </span>
              <span className="shrink-0 text-3xs text-muted">{formatFileSize(item.size)}</span>
              {item.status === "failed" ? (
                <button
                  type="button"
                  onClick={() => onRetry(item.key)}
                  title={item.error ?? "Retry upload"}
                  aria-label={`Retry upload for ${item.name}`}
                  className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-danger hover:bg-fill-button-ghost-hover"
                >
                  <RotateCw className="size-3" aria-hidden="true" />
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => onRemove(item.key)}
                aria-label={`Remove ${item.name}`}
                className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted transition-colors duration-fast hover:bg-fill-button-ghost-hover hover:text-primary"
              >
                <X className="size-3" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
