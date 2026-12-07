import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { formatAttachmentSize } from "@tock/client/chat/attachmentFormat"
import {
  AlertCircle,
  Check,
  ChevronRight,
  Code2,
  Copy,
  Download,
  Eye,
  File as FileIcon,
  Folder,
  Pause,
  Play,
  Table2,
  Trash2,
  X,
} from "lucide-react"
import { lang } from "sugar-high/lang"
import {
  previewDelimiter,
  previewKind,
  renderedMode,
  type PreviewKind,
  type RenderedMode,
} from "~/chat/composer/preview-kind"
import { ChatMarkdown } from "~/chat/markdown"
import {
  archiveEntries,
  decodeText,
  maskFrontmatter,
  parseDelimited,
  type ArchiveEntry,
} from "~/chat/preview-read"
import { PierreEntryIcon } from "~/components/chat/PierreEntryIcon"
import { Button, IconButton } from "~/components/ui/button"
import { Slider } from "~/components/ui/controls"
import { behavior } from "~/lib/behavior"
import { writeTextToClipboard } from "~/lib/clipboard"
import { highlightCode, SUGAR_HIGH } from "~/lib/code-highlight"
import { limits } from "~/lib/limits"
import { openPdf, renderPage } from "~/lib/pdf"
import { cn } from "~/lib/utils"

export const FILE_SURFACE_SUBHEADER_CLASS =
  "flex h-10 min-h-10 shrink-0 items-center gap-2 border-b border-hairline bg-page px-3"

function FileSurfaceAction({
  label,
  pressed,
  disabled,
  onPress,
  children,
}: {
  readonly label: string
  readonly pressed?: boolean
  readonly disabled?: boolean
  readonly onPress: () => void
  readonly children: ReactNode
}) {
  return (
    <IconButton
      type="button"
      className="shrink-0"
      label={label}
      disabled={disabled ?? false}
      aria-pressed={pressed === undefined ? undefined : pressed ? "true" : "false"}
      onClick={onPress}
      variant={pressed === undefined ? "ghost" : "ghost-muted"}
      size="icon-sm"
    >
      {children}
    </IconButton>
  )
}

const PAGE_POLICY =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob: https:; font-src data: https:; media-src data: blob: https:; connect-src 'none'; frame-src 'none'; object-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'"

const withPolicy = (html: string, policy = PAGE_POLICY): string => {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${policy}">`
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)
  return doctype ? doctype[0] + meta + html.slice(doctype[0].length) : meta + html
}

const escapeHtml = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

function isJsonFile(name: string, mimeType?: string): boolean {
  const lower = (mimeType ?? "").split(";", 1)[0]?.trim().toLowerCase() ?? ""
  if (lower === "application/json" || lower.endsWith("+json")) return true
  return /\.json$/i.test(name)
}

function formatJsonIfValid(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2)
  } catch {
    return text
  }
}

function sourceLangFor(name: string, kind: PreviewKind, delimiter: "," | "\t" | null): string {
  if (kind === "markdown") return "md"
  if (kind === "html") return "html"
  if (kind === "ipynb") return "json"
  if (kind === "mermaid" || delimiter) return "text"
  const ext = name.split(".").pop()?.toLowerCase() ?? ""
  return lang(ext) && lang(ext) !== "plaintext" ? ext : "text"
}

function LoadingBand() {
  return (
    <div
      className="flex min-h-0 flex-1 items-center justify-center px-6 text-caption text-secondary"
      role="status"
      aria-label="Loading file"
    >
      Loading…
    </div>
  )
}

function UnsupportedBand({ name, reason }: { readonly name: string; readonly reason?: string }) {
  const ext = /\.([^./]+)$/.exec(name)?.[1] ?? null
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 px-6 text-center" role="status">
      <p className="text-body font-medium text-primary">No preview for this file</p>
      <p className="max-w-sm text-caption leading-relaxed text-secondary">
        {reason
          ? `${reason} Save it to open in another app.`
          : ext
            ? `Save it to open in an app that supports ${ext} files.`
            : "Save it to open in an app that supports this format."}
      </p>
    </div>
  )
}

function FileFailureBand({
  message,
  onRetry,
}: {
  readonly message: string
  readonly onRetry: () => void
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center" role="alert">
      <span className="grid size-10 place-items-center rounded-lg bg-neutral text-secondary">
        <AlertCircle className="size-4" aria-hidden="true" />
      </span>
      <p className="max-w-md text-body text-secondary wrap-anywhere">{message}</p>
      <Button type="button" size="xs" variant="ghost" onClick={onRetry}>
        Try again
      </Button>
    </div>
  )
}

/** Sugar-high highlighted code surface with aligned tabular line numbers. */
function HighlightedCodeSurface({
  code,
  language,
}: {
  readonly code: string
  readonly language: string
}) {
  const normalized = code.replace(/\r\n?/g, "\n")
  const lineCount = useMemo(() => normalized.split("\n").length, [normalized])
  const highlighted = useMemo(() => {
    if (normalized.length > limits["code-highlight"]) return null
    return highlightCode(normalized, language, false)
  }, [normalized, language])

  const lineNumbers = useMemo(
    () => Array.from({ length: lineCount }, (_, i) => i + 1),
    [lineCount],
  )

  return (
    <div
      dir="ltr"
      data-preview-code=""
      data-language={language}
      className="tk-scroll [scrollbar-gutter:stable_both-edges] flex min-h-0 min-w-0 flex-1 overflow-auto bg-page p-4 font-mono text-caption leading-6"
    >
      <div
        aria-hidden="true"
        className="me-4 flex shrink-0 select-none flex-col text-right text-muted tabular-nums"
      >
        {lineNumbers.map((num) => (
          <span key={num} className="leading-6">
            {num}
          </span>
        ))}
      </div>
      {highlighted !== null ? (
        <pre className="m-0 min-w-0 flex-1 overflow-visible bg-transparent p-0 font-mono text-caption leading-6">
          <code
            className={cn("block whitespace-pre", SUGAR_HIGH)}
            dangerouslySetInnerHTML={{ __html: highlighted }}
          />
        </pre>
      ) : (
        <pre className="m-0 min-w-0 flex-1 overflow-visible bg-transparent p-0 font-mono text-caption leading-6 text-primary">
          <code className="block whitespace-pre">{normalized}</code>
        </pre>
      )}
    </div>
  )
}

function TablePreview({
  text,
  delimiter,
  name,
}: {
  readonly text: string
  readonly delimiter: "," | "\t"
  readonly name: string
}) {
  const { rows, truncated } = useMemo(() => parseDelimited(text, delimiter), [text, delimiter])
  const [head, ...body] = rows
  return (
    <div className="tk-scroll [scrollbar-gutter:stable_both-edges] min-h-0 flex-1 overflow-auto [&_table]:min-w-full [&_table]:border-separate [&_table]:border-spacing-0 [&_table]:text-caption [&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:min-w-32 [&_th]:max-w-80 [&_th]:border-b [&_th]:border-line [&_th]:bg-fill-card [&_th]:px-3 [&_th]:py-1.5 [&_th]:text-left [&_th]:font-medium [&_th]:whitespace-nowrap [&_td]:max-w-80 [&_td]:border-b [&_td]:border-hairline [&_td]:px-3 [&_td]:py-1.5 [&_td]:whitespace-pre-wrap [&_td]:break-words [&_td]:tabular-nums">
      {truncated ? (
        <p className="bg-fill-card px-3 py-1.5 text-caption text-secondary" role="status">
          Showing the first {body.length} rows. Save the file to read it in full.
        </p>
      ) : null}
      <table aria-label={name}>
        <thead>
          <tr>
            <th className="w-14 min-w-14! text-secondary" aria-label="Row" />
            {(head ?? []).map((cell, idx) => (
              <th key={idx}>{cell}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((row, rowIdx) => (
            <tr key={rowIdx}>
              <td className="w-14 text-secondary">{rowIdx + 1}</td>
              {row.map((cell, cellIdx) => (
                <td key={cellIdx}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function HtmlPagePreview({ html, title }: { readonly html: string; readonly title: string }) {
  return (
    <iframe
      className="block h-full min-h-0 w-full flex-1 border-0 bg-paper"
      title={title}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      srcDoc={withPolicy(html)}
    />
  )
}

function FontPreview({
  blob,
  name,
  onFail,
}: {
  readonly blob: Blob
  readonly name: string
  readonly onFail: (message: string) => void
}) {
  const [doc, setDoc] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const timer = window.setTimeout(() => {
      if (!cancelled) onFail("The font took too long to load.")
    }, limits["font-timeout"])

    void (async () => {
      if (blob.size > limits["font-bytes"]) throw new Error("Font previews are limited to 10 MB.")
      await new FontFace("tock-file-preview", await blob.arrayBuffer()).load()
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(new Error("The font could not be decoded."))
        reader.readAsDataURL(blob)
      })
      if (cancelled) return
      const style = getComputedStyle(document.documentElement)
      const sample = "The quick brown fox jumps over the lazy dog."
      setDoc(
        `<!doctype html><html><head><meta charset="utf-8"><style>@font-face{font-family:preview;src:url('${data}')}html{background:${style.getPropertyValue("--cds-surface-panel")};color:${style.getPropertyValue("--cds-text-primary")}}body{margin:0;padding:32px;font-family:preview;overflow-wrap:anywhere}h1{font-size:40px;font-weight:normal}p{line-height:1.4}small{font:12px monospace;display:block;opacity:.6;margin-bottom:8px}</style></head><body><h1>Font preview</h1><p style="font-size:24px">ABCDEFGHIJKLMNOPQRSTUVWXYZ<br>abcdefghijklmnopqrstuvwxyz<br>0123456789 !?&amp;@#%(){}[]</p>${[
          12, 16, 24, 40, 64,
        ]
          .map((sz) => `<p style="font-size:${sz}px"><small>${sz} px</small>${escapeHtml(sample)}</p>`)
          .join("")}</body></html>`,
      )
      window.clearTimeout(timer)
    })().catch((cause: unknown) => {
      window.clearTimeout(timer)
      if (cancelled) return
      onFail(
        cause instanceof Error && /limited|decoded/.test(cause.message)
          ? cause.message
          : "The font is damaged or unsupported.",
      )
    })

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [blob, onFail])

  if (!doc) return <LoadingBand />
  return (
    <iframe
      className="block h-full min-h-0 w-full flex-1 border-0 bg-paper"
      title={name}
      sandbox=""
      srcDoc={withPolicy(
        doc,
        "default-src 'none'; font-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
      )}
    />
  )
}

function ArchivePreview({
  blob,
  name,
  onFail,
}: {
  readonly blob: Blob
  readonly name: string
  readonly onFail: (message: string) => void
}) {
  const [entries, setEntries] = useState<ArchiveEntry[] | null>(null)

  useEffect(() => {
    let cancelled = false
    void blob
      .arrayBuffer()
      .then((buffer) => archiveEntries(name, new Uint8Array(buffer)))
      .then(
        (list) => {
          if (!cancelled) setEntries(list)
        },
        (cause: unknown) => {
          if (!cancelled) onFail(cause instanceof Error ? cause.message : "This archive could not be read.")
        },
      )
    return () => {
      cancelled = true
    }
  }, [blob, name, onFail])

  if (!entries) return <LoadingBand />
  return (
    <div className="tk-scroll [scrollbar-gutter:stable_both-edges] min-h-0 flex-1 overflow-auto [&_table]:min-w-full [&_table]:border-separate [&_table]:border-spacing-0 [&_table]:text-caption [&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:min-w-32 [&_th]:max-w-80 [&_th]:border-b [&_th]:border-line [&_th]:bg-fill-card [&_th]:px-3 [&_th]:py-1.5 [&_th]:text-left [&_th]:font-medium [&_th]:whitespace-nowrap [&_td]:max-w-80 [&_td]:border-b [&_td]:border-hairline [&_td]:px-3 [&_td]:py-1.5 [&_td]:whitespace-pre-wrap [&_td]:break-words [&_td]:tabular-nums">
      <p className="bg-fill-card px-3 py-1.5 text-caption text-secondary" role="status">
        {entries.filter((e) => !e.directory).length} files · listed without extracting
      </p>
      <table aria-label={name}>
        <thead>
          <tr>
            <th>Name</th>
            <th className="text-right">Size</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry, idx) => (
            <tr key={`${entry.path}:${idx}`} data-directory={entry.directory ? "" : undefined}>
              <td>
                {entry.directory ? (
                  <Folder className="me-1.5 inline-block size-3 align-middle text-secondary" aria-hidden="true" />
                ) : (
                  <FileIcon className="me-1.5 inline-block size-3 align-middle text-secondary" aria-hidden="true" />
                )}
                {entry.path}
              </td>
              <td className="text-right text-secondary">
                {entry.directory ? "" : formatAttachmentSize(entry.size)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

type NotebookOutput =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "image"; readonly src: string }
  | { readonly kind: "html"; readonly html: string }

interface NotebookCell {
  readonly type: "markdown" | "code" | "raw"
  readonly source: string
  readonly count: number | null
  readonly outputs: readonly NotebookOutput[]
}

const joined = (value: unknown) =>
  Array.isArray(value) ? value.join("") : typeof value === "string" ? value : ""

function parseNotebook(text: string): { readonly language: string; readonly cells: readonly NotebookCell[] } {
  const book = JSON.parse(text) as {
    cells?: unknown[]
    metadata?: { language_info?: { name?: string }; kernelspec?: { language?: string } }
  }
  if (!Array.isArray(book.cells)) throw new Error("This notebook has no cells.")
  const language = book.metadata?.language_info?.name ?? book.metadata?.kernelspec?.language ?? "python"
  const cells = book.cells.map((raw): NotebookCell => {
    const cell = raw as {
      cell_type?: string
      source?: unknown
      execution_count?: number | null
      outputs?: Record<string, unknown>[]
    }
    const outputs = (cell.outputs ?? []).flatMap((output): NotebookOutput[] => {
      if (output.output_type === "stream") return [{ kind: "text", text: joined(output.text) }]
      if (output.output_type === "error") {
        return [{ kind: "text", text: `${String(output.ename ?? "Error")}: ${String(output.evalue ?? "")}` }]
      }
      const data = (output.data ?? {}) as Record<string, unknown>
      for (const type of ["image/png", "image/jpeg", "image/gif"]) {
        if (data[type]) {
          return [{ kind: "image", src: `data:${type};base64,${joined(data[type]).replace(/\s/g, "")}` }]
        }
      }
      if (data["image/svg+xml"]) {
        return [{ kind: "image", src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(joined(data["image/svg+xml"]))}` }]
      }
      if (data["text/html"]) return [{ kind: "html", html: joined(data["text/html"]) }]
      if (data["text/plain"]) return [{ kind: "text", text: joined(data["text/plain"]) }]
      return []
    })
    return {
      type: cell.cell_type === "markdown" ? "markdown" : cell.cell_type === "code" ? "code" : "raw",
      source: joined(cell.source),
      count: cell.execution_count ?? null,
      outputs,
    }
  })
  return { language, cells }
}

function NotebookPreview({
  text,
  onFail,
}: {
  readonly text: string
  readonly onFail: (message: string) => void
}) {
  const parsed = useMemo(() => {
    try {
      return { ok: true as const, book: parseNotebook(text) }
    } catch {
      return { ok: false as const }
    }
  }, [text])

  useEffect(() => {
    if (!parsed.ok) onFail("This notebook could not be read. Show its source to read it.")
  }, [parsed.ok, onFail])

  if (!parsed.ok) return null

  return (
    <div className="tk-scroll [scrollbar-gutter:stable_both-edges] min-h-0 flex-1 overflow-auto">
      <p className="sticky top-0 z-10 bg-fill-card px-3 py-1.5 text-caption text-secondary" role="status">
        Saved outputs only. Code is never executed.
      </p>
      <div className="mx-auto max-w-4xl space-y-5 px-5 py-6">
        {parsed.book.cells.map((cell, idx) => (
          <section
            key={idx}
            className="min-w-0 overflow-hidden rounded-md bg-neutral"
            data-type={cell.type}
          >
            {cell.type === "markdown" ? (
              <div className="px-4 py-3">
                <ChatMarkdown text={cell.source} />
              </div>
            ) : (
              <>
                <span className="block bg-fill-ghost-hover px-3 py-2 text-caption text-secondary tabular-nums">
                  [{cell.count ?? " "}]
                </span>
                <pre
                  className={cn(
                    "overflow-x-auto p-4 font-mono text-caption whitespace-pre-wrap break-words",
                    SUGAR_HIGH,
                  )}
                  dangerouslySetInnerHTML={{
                    __html: highlightCode(
                      cell.source,
                      cell.type === "code" ? parsed.book.language : "text",
                      false,
                    ),
                  }}
                />
              </>
            )}
            {cell.outputs.map((out, outIdx) => {
              if (out.kind === "image") {
                return (
                  <img
                    key={outIdx}
                    className="box-content max-h-96 max-w-full object-contain p-4"
                    src={out.src}
                    alt="Cell output"
                  />
                )
              }
              if (out.kind === "html") {
                return (
                  <iframe
                    key={outIdx}
                    className="box-content block h-40 w-full border-0 bg-paper"
                    sandbox=""
                    title="Cell output"
                    srcDoc={withPolicy(out.html, "default-src 'none'; style-src 'unsafe-inline'; img-src data:")}
                  />
                )
              }
              return (
                <pre
                  key={outIdx}
                  className="box-content overflow-x-auto p-4 text-caption whitespace-pre-wrap break-words"
                >
                  {out.text}
                </pre>
              )
            })}
          </section>
        ))}
      </div>
    </div>
  )
}

const clock = (seconds: number): string =>
  Number.isFinite(seconds)
    ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`
    : "0:00"

function AudioPreview({
  url,
  name,
  onFail,
}: {
  readonly url: string
  readonly name: string
  readonly onFail: (message: string) => void
}) {
  const [playing, setPlaying] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [duration, setDuration] = useState(0)
  const audioRef = useRef<HTMLAudioElement | null>(null)

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center gap-3 p-6">
      <IconButton
        size="icon-sm"
        variant="secondary"
        label={playing ? "Pause" : "Play"}
        onClick={() => {
          const el = audioRef.current
          if (!el) return
          if (el.paused) void el.play()
          else el.pause()
        }}
      >
        {playing ? <Pause className="size-4" aria-hidden="true" /> : <Play className="size-4" aria-hidden="true" />}
      </IconButton>
      <Slider
        label="Seek"
        min={0}
        max={duration || 1}
        step={0.1}
        value={elapsed}
        onValueChange={(at) => {
          if (audioRef.current) audioRef.current.currentTime = at
        }}
      />
      <span className="shrink-0 text-caption text-secondary tabular-nums">
        {clock(elapsed)} / {clock(duration)}
      </span>
      <audio
        ref={audioRef}
        src={url}
        preload="metadata"
        aria-label={name}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onTimeUpdate={(event) => setElapsed(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)}
        onDurationChange={(event) => setDuration(event.currentTarget.duration)}
        onError={() => onFail("This audio can’t be played here. Download it to listen.")}
      />
    </div>
  )
}

function VideoPreview({
  url,
  name,
  onFail,
}: {
  readonly url: string
  readonly name: string
  readonly onFail: (message: string) => void
}) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center bg-scrim p-4">
      <video
        src={url}
        aria-label={name}
        controls
        playsInline
        className="max-h-full max-w-full rounded-lg shadow-lg"
        onError={() => onFail("This video can’t be played here. Download it to watch it.")}
      />
    </div>
  )
}

/** Chromium and Firefox desktop bring a native PDF viewer; elsewhere pdf.js draws the pages (t3code PdfDocumentRevision). */
const nativePdf = (): boolean =>
  typeof navigator !== "undefined" &&
  Boolean(navigator.pdfViewerEnabled) &&
  !/iPad|iPhone|iPod|HeadlessChrome/.test(navigator.userAgent) &&
  !(navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)

const isPdfBytes = async (blob: Blob): Promise<boolean> =>
  new TextDecoder("latin1").decode(await blob.slice(0, 1024).arrayBuffer()).includes("%PDF-")

function PdfPreview({
  blob,
  url,
  name,
  onFail,
  onPages,
}: {
  readonly blob: Blob
  readonly url: string
  readonly name: string
  readonly onFail: (message: string) => void
  readonly onPages: (pages: number) => void
}) {
  const unavailable = "PDF unavailable. The file may have been moved, deleted or damaged."
  const useNative = useMemo(() => nativePdf(), [])
  const [iframeSrc, setIframeSrc] = useState<string | null>(null)
  const [canvasReady, setCanvasReady] = useState(false)
  const canvasHostRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    let cancelled = false
    let typedUrl: string | undefined

    if (useNative) {
      void isPdfBytes(blob).then(
        (ok) => {
          if (cancelled) return
          if (!ok) {
            onFail(unavailable)
            return
          }
          typedUrl = URL.createObjectURL(new Blob([blob], { type: "application/pdf" }))
          setIframeSrc(`${typedUrl}#navpanes=0&view=FitH`)
        },
        () => {
          if (!cancelled) onFail(unavailable)
        },
      )
      return () => {
        cancelled = true
        if (typedUrl) URL.revokeObjectURL(typedUrl)
      }
    }

    const host = canvasHostRef.current
    if (!host) return
    host.replaceChildren()
    setCanvasReady(false)

    void isPdfBytes(blob)
      .then(async (ok) => {
        if (cancelled) return
        if (!ok) throw new Error("not-pdf")
        const pdf = await openPdf(url)
        if (cancelled) return
        onPages(pdf.numPages)
        const maxPages = Math.min(pdf.numPages, limits["pdf-pages"])
        for (let n = 1; n <= maxPages && !cancelled; n++) {
          const canvas = await renderPage(pdf, n, behavior.lightboxDocPx)
          if (cancelled) return
          canvas.className = "block h-auto! max-w-full flex-none bg-paper shadow-sm"
          canvas.dataset.page = String(n)
          host.append(canvas)
        }
        if (!cancelled) setCanvasReady(true)
      })
      .catch(() => {
        if (cancelled) return
        // Fall back to a typed application/pdf iframe if pdf.js cannot initialize (e.g. worker blocked)
        void isPdfBytes(blob).then(
          (ok) => {
            if (cancelled) return
            if (!ok) {
              onFail(unavailable)
              return
            }
            typedUrl = URL.createObjectURL(new Blob([blob], { type: "application/pdf" }))
            setIframeSrc(`${typedUrl}#navpanes=0&view=FitH`)
          },
          () => {
            if (!cancelled) onFail(unavailable)
          },
        )
      })

    return () => {
      cancelled = true
      if (typedUrl) URL.revokeObjectURL(typedUrl)
    }
  }, [blob, url, useNative, onFail, onPages])

  if (iframeSrc) {
    return (
      <iframe
        className="block h-full min-h-0 w-full flex-1 border-0 bg-paper"
        title={name}
        referrerPolicy="no-referrer"
        src={iframeSrc}
      />
    )
  }

  if (useNative) return <LoadingBand />

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {!canvasReady ? <LoadingBand /> : null}
      <div
        ref={canvasHostRef}
        className={cn(
          "tk-scroll [scrollbar-gutter:stable_both-edges] flex min-h-0 flex-1 flex-col items-center gap-3 overflow-y-auto overscroll-contain bg-fill-card p-4",
          !canvasReady && "hidden",
        )}
      />
    </div>
  )
}

function TextBackedBody({
  name,
  mimeType,
  kind,
  mode,
  delimiter,
  blob,
  view,
  onFail,
  onText,
}: {
  readonly name: string
  readonly mimeType?: string
  readonly kind: PreviewKind
  readonly mode: RenderedMode | null
  readonly delimiter: "," | "\t" | null
  readonly blob: Blob
  readonly view: "preview" | "source"
  readonly onFail: (message: string) => void
  readonly onText: (text: string, truncated: boolean) => void
}) {
  const [content, setContent] = useState<{ readonly text: string; readonly truncated: boolean } | null>(null)

  useEffect(() => {
    let cancelled = false
    setContent(null)
    void blob
      .arrayBuffer()
      .then((buffer) => {
        if (cancelled) return
        const decoded = decodeText(new Uint8Array(buffer))
        onText(decoded.text, decoded.truncated)
        setContent(decoded)
      })
      .catch((cause: unknown) => {
        if (!cancelled) onFail(cause instanceof Error ? cause.message : "Could not load this file.")
      })
    return () => {
      cancelled = true
    }
  }, [blob, onFail, onText])

  const formattedCode = useMemo(() => {
    if (!content) return ""
    if (kind === "text" && !delimiter && isJsonFile(name, mimeType)) {
      return formatJsonIfValid(content.text)
    }
    return content.text
  }, [content, delimiter, kind, mimeType, name])

  if (!content) return <LoadingBand />

  const showRendered = Boolean((mode || kind === "ipynb") && view === "preview")

  return (
    <>
      {content.truncated ? (
        <p className="bg-fill-card px-3 py-1.5 text-caption text-secondary" role="status">
          Preview limited to the first 1 MB of a {blob.size.toLocaleString()} byte file. Save the file to read it in full.
        </p>
      ) : null}
      {showRendered ? (
        <div
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          data-mode={mode ?? "notebook"}
        >
          {kind === "ipynb" ? (
            <NotebookPreview text={content.text} onFail={onFail} />
          ) : mode === "html" ? (
            <HtmlPagePreview html={content.text} title={name} />
          ) : mode === "table" && delimiter ? (
            <TablePreview text={content.text} delimiter={delimiter} name={name} />
          ) : mode === "markdown" ? (
            <div className="tk-scroll [scrollbar-gutter:stable_both-edges] min-h-0 flex-1 overflow-auto">
              <div className="mx-auto max-w-4xl px-6 py-5">
                <ChatMarkdown text={maskFrontmatter(content.text)} />
              </div>
            </div>
          ) : (
            <HighlightedCodeSurface code={content.text} language="text" />
          )}
        </div>
      ) : (
        <HighlightedCodeSurface
          code={formattedCode}
          language={sourceLangFor(name, kind, delimiter)}
        />
      )}
    </>
  )
}

export interface AttachmentFilePreviewProps {
  readonly name: string
  readonly mimeType?: string
  readonly sizeBytes?: number
  readonly blob: Blob
  readonly url: string
  readonly origin?: string
  readonly onRemove?: () => void
  readonly onClose?: () => void
  readonly onText?: (text: string, truncated: boolean) => void
  readonly onPages?: (pages: number) => void
}

/**
 * Ported from t3code:apps/web/src/components/files/AttachmentFilePreview.tsx:
 * renders an attachment's subheader (Pierre icon, breadcrumb, size, view toggle, copy, download, close)
 * above the format-specific preview body (Code, JSON, Markdown, CSV/TSV, PDF, Video, Audio, HTML, Font, Archive, Notebook, Plain Text).
 */
export function AttachmentFilePreview({
  name,
  mimeType,
  sizeBytes,
  blob,
  url,
  origin,
  onRemove,
  onClose,
  onText,
  onPages,
}: AttachmentFilePreviewProps) {
  const kind = useMemo(() => previewKind(name, mimeType ?? blob.type), [name, mimeType, blob.type])
  const delimiter = useMemo(() => previewDelimiter(name, mimeType ?? blob.type), [name, mimeType, blob.type])
  const mode = useMemo(() => renderedMode(kind, delimiter), [kind, delimiter])

  const [rendered, setRendered] = useState(true)
  const [failure, setFailure] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [content, setContent] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [saving, setSaving] = useState(false)
  const copyTimerRef = useRef<number | undefined>(undefined)

  useEffect(() => {
    setRendered(true)
    setFailure(null)
    setContent(null)
  }, [name, url, blob])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  const handleFail = useCallback((message: string) => {
    setFailure(message)
  }, [])

  const handleText = useCallback(
    (text: string, truncated: boolean) => {
      setContent(text)
      onText?.(text, truncated)
    },
    [onText],
  )

  const handlePages = useCallback(
    (pages: number) => {
      onPages?.(pages)
    },
    [onPages],
  )

  const renderedToggleLabel = () => {
    if (mode === "mermaid") return rendered ? "Show Mermaid source" : "Show rendered diagram"
    if (mode === "markdown") return rendered ? "Show markdown source" : "Show rendered markdown"
    if (mode === "table") return rendered ? "Show source" : "Show table"
    if (kind === "ipynb") return rendered ? "Show notebook source" : "Show rendered notebook"
    return rendered ? "Show HTML source" : "Show rendered page"
  }

  const handleCopy = () => {
    if (content === null) return
    void writeTextToClipboard(content, {
      target: name,
      unavailable: "Copying needs a secure page (https) or a newer browser.",
      failure: `Couldn’t copy ${name}`,
    }).then(
      () => {
        setCopied(true)
        if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = window.setTimeout(() => setCopied(false), behavior.ackMs)
      },
      () => undefined,
    )
  }

  const handleSave = () => {
    setSaving(true)
    const href = URL.createObjectURL(blob)
    window.setTimeout(() => URL.revokeObjectURL(href), 30_000)
    const anchor = document.createElement("a")
    anchor.href = href
    anchor.download = name
    anchor.click()
    setSaving(false)
  }

  const hasToggle = Boolean(mode || kind === "ipynb")
  const displaySize = sizeBytes ?? blob.size

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-page">
      <div className={FILE_SURFACE_SUBHEADER_CLASS} data-surface-subheader="">
        <div className="flex min-w-0 flex-1 items-center gap-1 text-caption">
          <PierreEntryIcon pathValue={name} kind="file" className="me-1 size-4 shrink-0" />
          <span className="shrink-0 px-0.5 text-secondary">{origin ?? "Attachment"}</span>
          <ChevronRight className="mx-0.5 size-3.5 shrink-0 text-secondary" aria-hidden="true" />
          <span aria-current="page" className="min-w-0 truncate px-0.5 font-medium text-primary">
            {name}
          </span>
          {displaySize > 0 ? (
            <span className="ms-2 shrink-0 text-secondary tabular-nums">
              {formatAttachmentSize(displaySize)}
            </span>
          ) : null}
        </div>
        {!failure && hasToggle ? (
          <FileSurfaceAction
            label={renderedToggleLabel()}
            pressed={rendered}
            onPress={() => setRendered((value) => !value)}
          >
            {rendered ? (
              <Code2 className="size-3.5" aria-hidden="true" />
            ) : mode === "table" ? (
              <Table2 className="size-3.5" aria-hidden="true" />
            ) : (
              <Eye className="size-3.5" aria-hidden="true" />
            )}
          </FileSurfaceAction>
        ) : null}
        {!failure && content !== null ? (
          <FileSurfaceAction label={copied ? "Copied" : "Copy contents"} onPress={handleCopy}>
            {copied ? (
              <Check className="size-3.5 text-success" aria-hidden="true" />
            ) : (
              <Copy className="size-3.5" aria-hidden="true" />
            )}
          </FileSurfaceAction>
        ) : null}
        <FileSurfaceAction label={saving ? "Preparing file…" : "Save file"} disabled={saving} onPress={handleSave}>
          <Download className="size-3.5" aria-hidden="true" />
        </FileSurfaceAction>
        {onRemove ? (
          <FileSurfaceAction label="Remove from draft" onPress={onRemove}>
            <Trash2 className="size-3.5" aria-hidden="true" />
          </FileSurfaceAction>
        ) : null}
        {onClose ? (
          <FileSurfaceAction label="Close" onPress={onClose}>
            <X className="size-3.5" aria-hidden="true" />
          </FileSurfaceAction>
        ) : null}
      </div>

      {failure ? (
        <FileFailureBand
          message={failure}
          onRetry={() => {
            setFailure(null)
            setAttempt((n) => n + 1)
          }}
        />
      ) : kind === "pdf" ? (
        <PdfPreview
          key={attempt}
          blob={blob}
          url={url}
          name={name}
          onFail={handleFail}
          onPages={handlePages}
        />
      ) : kind === "video" ? (
        <VideoPreview key={attempt} url={url} name={name} onFail={handleFail} />
      ) : kind === "audio" ? (
        <AudioPreview key={attempt} url={url} name={name} onFail={handleFail} />
      ) : kind === "font" ? (
        <FontPreview key={attempt} blob={blob} name={name} onFail={handleFail} />
      ) : kind === "archive" ? (
        <ArchivePreview key={attempt} blob={blob} name={name} onFail={handleFail} />
      ) : kind === "text" || kind === "markdown" || kind === "mermaid" || kind === "html" || kind === "ipynb" ? (
        <TextBackedBody
          key={attempt}
          name={name}
          mimeType={mimeType ?? blob.type}
          kind={kind}
          mode={mode}
          delimiter={delimiter}
          blob={blob}
          view={rendered ? "preview" : "source"}
          onFail={handleFail}
          onText={handleText}
        />
      ) : (
        <UnsupportedBand name={name} />
      )}
    </div>
  )
}
