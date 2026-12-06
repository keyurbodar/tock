// oxlint-disable tock/no-values -- builds sandboxed preview frame documents (HTML and font specimens) as strings
import { createSignal, For, onCleanup, Show, untrack, type Accessor } from "solid-js"
import { cn } from "~/lib/utils"
import { Slider } from "~/components/ui/slider"
import { IconButton } from "~/components/ui/button"
import type { JSX } from "@solidjs/web"
import { Icon } from "~/components/ui/icon"
import { lang } from "sugar-high/lang"
import { formatAttachmentSize } from "@tock/client/chat/attachmentFormat"
import { CodeBlock, highlightCode } from "./code"
import { SUGAR_HIGH } from "~/components/chat/MarkdownCodeBlock"
import { ChatMarkdown } from "~/components/ChatMarkdown"
import type { PreviewKind, RenderedMode } from "./preview-kind"
import { archiveEntries, decodeText, maskFrontmatter, parseDelimited, type ArchiveEntry } from "./preview-read"
import { openPdf, renderPage } from "../lib/pdf"
import { PeleDiagram } from "./diagram"

export type View = "preview" | "source"

export interface BodyProps {
  readonly name: string
  readonly kind: PreviewKind
  readonly mode: RenderedMode | null
  readonly delimiter: "," | "\t" | null
  readonly blob: Blob
  readonly url: string
  readonly view: Accessor<View>
  readonly onFail: (message: string) => void
  readonly onText: (text: string, truncated: boolean) => void
  readonly onPages: (pages: number) => void
}

/**
 * Scripts may run, as in t3code, but only inside an opaque origin (no allow-same-origin), so the page can never reach
 * Tock's session, storage or DOM. The policy keeps it from loading remote scripts or stylesheets (a remote stylesheet
 * can read the page out through selectors and url() requests), from calling out, from framing anything and from
 * submitting or navigating a form.
 */
const PAGE_POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob: https:; font-src data: https:; media-src data: blob: https:; connect-src 'none'; frame-src 'none'; object-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'"
const withPolicy = (html: string, policy = PAGE_POLICY) => {
  const meta = '<meta http-equiv="Content-Security-Policy" content="' + policy + '">'
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)
  return doctype ? doctype[0] + meta + html.slice(doctype[0].length) : meta + html
}
const escapeHtml = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
const sourceLang = (props: BodyProps) => {
  if (props.kind === "markdown") return "md"
  if (props.kind === "html") return "html"
  if (props.kind === "mermaid" || props.delimiter) return "text"
  const ext = props.name.split(".").pop()?.toLowerCase() ?? ""
  return lang(ext) && lang(ext) !== "plaintext" ? ext : "text"
}

export function Loading() {
  return <div class="flex min-h-0 flex-1 items-center justify-center px-6 text-caption text-secondary" role="status" aria-label="Loading file">Loading…</div>
}

/** What t3code shows for a format it has no viewer for, with the way out. */
export function Unsupported(props: { name: string; reason?: string }) {
  const ext = () => /\.([^./]+)$/.exec(props.name)?.[1] ?? null
  return (
    <div class="flex min-h-0 flex-1 flex-col items-center justify-center gap-1 px-6 text-center" role="status">
      <p class="text-body font-medium">No preview for this file</p>
      <p class="max-w-sm text-caption leading-relaxed text-secondary">{props.reason ? props.reason + " Save it to open in another app." : ext() ? "Save it to open in an app that supports " + ext() + " files." : "Save it to open in an app that supports this format."}</p>
    </div>
  )
}

/** The sandbox grants scripts and nothing else: no popups (a popup escapes the policy), no form submission, no downloads, no top navigation. */
function Page(props: { html: string; title: string }) {
  return <iframe class="block h-full min-h-0 w-full flex-1 border-0 bg-paper" title={props.title} sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc={withPolicy(props.html)} />
}

/**
 * A Mermaid file draws with the app's own Pele renderer, the one chat diagrams use: local code, sanitized SVG, no
 * frame and no script fetched from a CDN at view time. A diagram that fails says so in place, over its source.
 */
function Diagram(props: { text: string }) {
  return (
    <div class="[scrollbar-gutter:stable_both-edges] min-h-0 flex-1 overflow-auto bg-paper p-6">
      <PeleDiagram source={props.text} embedded />
    </div>
  )
}

function Table(props: { text: string; delimiter: "," | "\t"; name: string }) {
  const { rows, truncated } = untrack(() => parseDelimited(props.text, props.delimiter))
  const [head, ...body] = rows
  return (
    <div /* lint-border-ok: row rules between table cells in a file preview */ class="[scrollbar-gutter:stable_both-edges] min-h-0 flex-1 overflow-auto [&_table]:min-w-full [&_table]:border-separate [&_table]:border-spacing-0 [&_table]:text-caption [&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:min-w-32 [&_th]:max-w-80 [&_th]:border-b [&_th]:border-line [&_th]:bg-fill-card [&_th]:px-3 [&_th]:py-1.5 [&_th]:text-left [&_th]:font-medium [&_th]:whitespace-nowrap [&_th]:backdrop-blur-(--glass-blur) [&_td]:max-w-80 [&_td]:border-b [&_td]:px-3 [&_td]:py-1.5 [&_td]:whitespace-pre-wrap [&_td]:break-words [&_td]:tabular-nums">
      <Show when={truncated}>
        <p class="bg-fill-card px-3 py-1.5 text-caption text-secondary" role="status">Showing the first {body.length} rows. Save the file to read it in full.</p>
      </Show>
      <table aria-label={untrack(() => props.name)}>
        <thead><tr><th class="w-14 min-w-14! text-secondary" aria-label="Row" /><For each={head ?? []} keyed={false}>{(cell) => <th>{cell()}</th>}</For></tr></thead>
        <tbody>
          <For each={body} keyed={false}>
            {(row, i) => <tr><td class="w-14 text-secondary">{i + 1}</td><For each={row()} keyed={false}>{(cell) => <td>{cell()}</td>}</For></tr>}
          </For>
        </tbody>
      </table>
    </div>
  )
}

function Font(props: { blob: Blob; name: string; onFail: (message: string) => void }) {
  const [doc, setDoc] = createSignal<string>()
  const { blob, onFail } = untrack(() => ({ blob: props.blob, onFail: props.onFail }))
  const timer = setTimeout(() => onFail("The font took too long to load."), 30_000)
  let gone = false
  onCleanup(() => {
    gone = true
    clearTimeout(timer)
  })
  void (async () => {
    if (blob.size > 10 * 1024 * 1024) throw new Error("Font previews are limited to 10 MB.")
    await new FontFace("tock-file-preview", await blob.arrayBuffer()).load()
    const data = await new Promise<string>((done, fail) => {
      const reader = new FileReader()
      reader.onload = () => done(String(reader.result))
      reader.onerror = () => fail(new Error("The font could not be decoded."))
      reader.readAsDataURL(blob)
    })
    if (gone) return
    const style = getComputedStyle(document.documentElement)
    const sample = "The quick brown fox jumps over the lazy dog."
    setDoc(
      '<!doctype html><html><head><meta charset="utf-8"><style>@font-face{font-family:preview;src:url(\'' + data + "')}html{background:" + style.getPropertyValue("--cds-surface-panel") + ";color:" + style.getPropertyValue("--cds-text-primary") +
        "}body{margin:0;padding:32px;font-family:preview;overflow-wrap:anywhere}h1{font-size:40px;font-weight:normal}p{line-height:1.4}small{font:12px monospace;display:block;opacity:.6;margin-bottom:8px}</style></head><body><h1>Font preview</h1><p style=\"font-size:24px\">ABCDEFGHIJKLMNOPQRSTUVWXYZ<br>abcdefghijklmnopqrstuvwxyz<br>0123456789 !?&amp;@#%(){}[]</p>" +
        [12, 16, 24, 40, 64].map((size) => '<p style="font-size:' + size + 'px"><small>' + size + " px</small>" + escapeHtml(sample) + "</p>").join("") + "</body></html>",
    )
    clearTimeout(timer)
  })().catch((cause: unknown) => {
    clearTimeout(timer)
    if (gone) return
    onFail(cause instanceof Error && /limited|decoded/.test(cause.message) ? cause.message : "The font is damaged or unsupported.")
  })
  return (
    <Show when={doc()} fallback={<Loading />}>
      {(html) => <iframe class="block h-full min-h-0 w-full flex-1 border-0 bg-paper" title={untrack(() => props.name)} sandbox="" srcdoc={withPolicy(html(), "default-src 'none'; font-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'")} />}
    </Show>
  )
}

function Archive(props: { blob: Blob; name: string; onFail: (message: string) => void }) {
  const [entries, setEntries] = createSignal<ArchiveEntry[]>()
  const { blob, name, onFail } = untrack(() => ({ blob: props.blob, name: props.name, onFail: props.onFail }))
  let gone = false
  onCleanup(() => (gone = true))
  void blob.arrayBuffer().then((buffer) => archiveEntries(name, new Uint8Array(buffer))).then(
    (list) => gone || setEntries(list),
    (cause: unknown) => gone || onFail(cause instanceof Error ? cause.message : "This archive could not be read."),
  )
  return (
    <Show when={entries()} fallback={<Loading />}>
      {(list) => (
        <div /* lint-border-ok: row rules between table cells in a file preview */ class="[scrollbar-gutter:stable_both-edges] min-h-0 flex-1 overflow-auto [&_table]:min-w-full [&_table]:border-separate [&_table]:border-spacing-0 [&_table]:text-caption [&_th]:sticky [&_th]:top-0 [&_th]:z-10 [&_th]:min-w-32 [&_th]:max-w-80 [&_th]:border-b [&_th]:border-line [&_th]:bg-fill-card [&_th]:px-3 [&_th]:py-1.5 [&_th]:text-left [&_th]:font-medium [&_th]:whitespace-nowrap [&_th]:backdrop-blur-(--glass-blur) [&_td]:max-w-80 [&_td]:border-b [&_td]:px-3 [&_td]:py-1.5 [&_td]:whitespace-pre-wrap [&_td]:break-words [&_td]:tabular-nums">
          <p class="bg-fill-card px-3 py-1.5 text-caption text-secondary" role="status">{list().filter((e) => !e.directory).length} files · listed without extracting</p>
          <table aria-label={name}>
            <thead><tr><th>Name</th><th class="text-right">Size</th></tr></thead>
            <tbody>
              <For each={list()} keyed={false}>
                {(entry) => (
                  <tr data-directory={entry().directory ? "" : undefined}>
                    <td><Icon class="me-1.5 inline-block size-3 align-middle text-secondary" name={entry().directory ? "folder-simple" : "file"} /> {entry().path}</td>
                    <td class="text-right text-secondary">{entry().directory ? "" : formatAttachmentSize(entry().size)}</td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      )}
    </Show>
  )
}

type NotebookOutput = { kind: "text"; text: string } | { kind: "image"; src: string } | { kind: "html"; html: string }
interface NotebookCell { type: "markdown" | "code" | "raw"; source: string; count: number | null; outputs: NotebookOutput[] }
const joined = (value: unknown) => (Array.isArray(value) ? value.join("") : typeof value === "string" ? value : "")

function parseNotebook(text: string): { language: string; cells: NotebookCell[] } {
  const book = JSON.parse(text) as { cells?: unknown[]; metadata?: { language_info?: { name?: string }; kernelspec?: { language?: string } } }
  if (!Array.isArray(book.cells)) throw new Error("This notebook has no cells.")
  const language = book.metadata?.language_info?.name ?? book.metadata?.kernelspec?.language ?? "python"
  const cells = book.cells.map((raw): NotebookCell => {
    const cell = raw as { cell_type?: string; source?: unknown; execution_count?: number | null; outputs?: Record<string, unknown>[] }
    const outputs = (cell.outputs ?? []).flatMap((output): NotebookOutput[] => {
      if (output.output_type === "stream") return [{ kind: "text", text: joined(output.text) }]
      if (output.output_type === "error") return [{ kind: "text", text: (output.ename as string) + ": " + (output.evalue as string) }]
      const data = (output.data ?? {}) as Record<string, unknown>
      for (const type of ["image/png", "image/jpeg", "image/gif"]) if (data[type]) return [{ kind: "image", src: "data:" + type + ";base64," + joined(data[type]).replace(/\s/g, "") }]
      // A data URL, not an object URL: nothing to revoke when the notebook closes, and an SVG in an <img> runs no script.
      if (data["image/svg+xml"]) return [{ kind: "image", src: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(joined(data["image/svg+xml"])) }]
      if (data["text/html"]) return [{ kind: "html", html: joined(data["text/html"]) }]
      if (data["text/plain"]) return [{ kind: "text", text: joined(data["text/plain"]) }]
      return []
    })
    return { type: cell.cell_type === "markdown" ? "markdown" : cell.cell_type === "code" ? "code" : "raw", source: joined(cell.source), count: cell.execution_count ?? null, outputs }
  })
  return { language, cells }
}

/** Saved cells and outputs only; nothing runs. HTML outputs sit in a script-less sandbox. */
function Notebook(props: { text: string; onFail: (message: string) => void }) {
  const parsed = untrack(() => {
    try {
      return parseNotebook(props.text)
    } catch {
      props.onFail("This notebook could not be read. Show its source to read it.")
      return undefined
    }
  })
  return (
    <Show when={parsed}>
      {(book) => (
        <div class="[scrollbar-gutter:stable_both-edges] min-h-0 flex-1 overflow-auto">
          <p class="sticky top-0 z-10 bg-fill-card px-3 py-1.5 text-caption text-secondary" role="status">Saved outputs only. Code is never executed.</p>
          <div class="mx-auto max-w-4xl space-y-5 px-5 py-6">
          <For each={book().cells} keyed={false}>
            {(cell) => (
              <section class="min-w-0 overflow-hidden rounded-md bg-neutral" data-type={cell().type}>
                <Show when={cell().type === "markdown"} fallback={<><span class="block bg-fill-ghost-hover px-3 py-2 text-caption text-secondary tabular-nums">[{cell().count ?? " "}]</span><pre class={cn("overflow-x-auto p-4 font-mono text-caption whitespace-pre-wrap break-words", SUGAR_HIGH)} innerHTML={highlightCode(cell().source, cell().type === "code" ? book().language : "text")} /></>}>
                  <div class="px-4 py-3"><ChatMarkdown text={cell().source} /></div>
                </Show>
                <For each={cell().outputs} keyed={false}>
                  {(output) => {
                    const out = untrack(output)
                    if (out.kind === "image") return <img class="box-content max-h-96 max-w-full object-contain p-4" src={out.src} alt="Cell output" />
                    if (out.kind === "html") return <iframe class="box-content block h-40 w-full border-0 bg-paper" sandbox="" title="Cell output" srcdoc={withPolicy(out.html, "default-src 'none'; style-src 'unsafe-inline'; img-src data:")} />
                    return <pre class="box-content overflow-x-auto p-4 text-caption whitespace-pre-wrap break-words">{out.text}</pre>
                  }}
                </For>
              </section>
            )}
          </For>
          </div>
        </div>
      )}
    </Show>
  )
}

const clock = (seconds: number) => (Number.isFinite(seconds) ? Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0") : "0:00")

/** t3code's AudioPreview: one play control, a progress line and the time, over a native audio element. */
function Audio(props: { url: string; name: string; onFail: (message: string) => void }) {
  const [playing, setPlaying] = createSignal(false)
  const [elapsed, setElapsed] = createSignal(0)
  const [duration, setDuration] = createSignal(0)
  let audio!: HTMLAudioElement
  return (
    <div class="flex min-h-0 flex-1 items-center justify-center gap-3 p-6">
      <IconButton size="icon-sm" variant="secondary" label={playing() ? "Pause" : "Play"} onClick={() => (audio.paused ? void audio.play() : audio.pause())}>
        <Icon class="size-4" name={playing() ? "pause" : "play"} />
      </IconButton>
      <Slider label="Seek" min={0} max={duration() || 0} step={0.1} value={elapsed()} onValueChange={(at) => (audio.currentTime = at)} />
      <span class="shrink-0 text-caption text-secondary tabular-nums">{clock(elapsed()) + " / " + clock(duration())}</span>
      <audio
        ref={audio}
        src={untrack(() => props.url)}
        preload="metadata"
        aria-label={untrack(() => props.name)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onTimeUpdate={(event) => setElapsed(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)}
        onDurationChange={(event) => setDuration(event.currentTarget.duration)}
        onError={() => untrack(() => props.onFail)("This audio can’t be played here. Download it to listen.")}
      />
    </div>
  )
}

/** Chromium and Firefox desktop bring a native PDF viewer; elsewhere pdf.js draws the pages (t3code PdfDocumentRevision). */
const nativePdf = () => navigator.pdfViewerEnabled && !/iPad|iPhone|iPod|HeadlessChrome/.test(navigator.userAgent) && !(navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)

/** A PDF starts with %PDF- within its first kilobyte (the spec allows leading junk). */
const isPdf = async (blob: Blob) => new TextDecoder("latin1").decode(await blob.slice(0, 1024).arrayBuffer()).includes("%PDF-")

/**
 * The file is a PDF because its bytes say so, not because its name does. The native viewer then reads those bytes from
 * a blob typed application/pdf, so a page named report.pdf can never load as HTML in a frame on Tock's own origin. The
 * frame carries no sandbox attribute on purpose: Chromium refuses to show a PDF in a sandboxed frame under every token
 * combination, so the type guarantee is what closes the hole.
 */
function Pdf(props: { blob: Blob; url: string; name: string; onFail: (message: string) => void; onPages: (pages: number) => void }) {
  const { blob, url, onFail, onPages } = untrack(() => ({ blob: props.blob, url: props.url, onFail: props.onFail, onPages: props.onPages }))
  const unavailable = "PDF unavailable. The file may have been moved, deleted or damaged."
  let gone = false
  let typed: string | undefined
  onCleanup(() => {
    gone = true
    if (typed) URL.revokeObjectURL(typed)
  })
  if (nativePdf()) {
    const [src, setSrc] = createSignal<string>()
    void isPdf(blob).then(
      (ok) => {
        if (gone) return
        if (!ok) return onFail(unavailable)
        typed = URL.createObjectURL(new Blob([blob], { type: "application/pdf" }))
        setSrc(typed + "#navpanes=0&view=FitH")
      },
      () => gone || onFail(unavailable),
    )
    return (
      <Show when={src()} fallback={<Loading />}>
        {(href) => <iframe class="block h-full min-h-0 w-full flex-1 border-0 bg-paper" title={untrack(() => props.name)} referrerpolicy="no-referrer" src={href()} />}
      </Show>
    )
  }
  const doc = document.createElement("div")
  doc.className = "[scrollbar-gutter:stable_both-edges] flex min-h-0 flex-1 flex-col items-center gap-3 overflow-y-auto overscroll-contain bg-fill-card p-4"
  void openPdf(url)
    .then(async (pdf) => {
      if (gone) return
      onPages(pdf.numPages)
      for (let n = 1; n <= Math.min(pdf.numPages, 40) && !gone; n++) {
        const page = await renderPage(pdf, n, 760)
        if (gone) return
        page.className = "block h-auto! max-w-full flex-none bg-paper shadow-sm"
        page.dataset.page = String(n)
        doc.append(page)
      }
    })
    .catch(() => gone || onFail(unavailable))
  return doc
}

/** The body for one file: the port of t3code's AttachmentFilePreview switch, inside our lightbox box. */
export function FileBody(props: BodyProps): JSX.Element {
  const p = untrack(() => props)
  if (p.kind === "pdf") return <Pdf blob={p.blob} url={p.url} name={p.name} onFail={(m) => p.onFail(m)} onPages={(n) => p.onPages(n)} />
  if (p.kind === "audio") return <Audio url={p.url} name={p.name} onFail={(m) => p.onFail(m)} />
  if (p.kind === "font") return <Font blob={p.blob} name={p.name} onFail={(m) => p.onFail(m)} />
  if (p.kind === "archive") return <Archive blob={p.blob} name={p.name} onFail={(m) => p.onFail(m)} />
  if (p.kind !== "text" && p.kind !== "markdown" && p.kind !== "mermaid" && p.kind !== "html" && p.kind !== "ipynb") return <Unsupported name={p.name} />
  const [content, setContent] = createSignal<{ text: string; truncated: boolean }>()
  let gone = false
  onCleanup(() => (gone = true))
  void p.blob
    .arrayBuffer()
    .then((buffer) => {
      if (gone) return
      const read = decodeText(new Uint8Array(buffer))
      p.onText(read.text, read.truncated)
      setContent(read)
    })
    .catch((cause: unknown) => gone || p.onFail(cause instanceof Error ? cause.message : "Could not load this file."))
  return (
    <Show when={content()} fallback={<Loading />}>
      {(read) => (
        <>
          <Show when={read().truncated}>
            <p class="bg-fill-card px-3 py-1.5 text-caption text-secondary" role="status">{"Preview limited to the first 1 MB of a " + p.blob.size.toLocaleString() + " byte file. Save the file to read it in full."}</p>
          </Show>
          <Show when={!(p.mode || p.kind === "ipynb") || props.view() === "source"} fallback={<div class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" data-mode={p.mode ?? "notebook"}>{
            p.kind === "ipynb" ? <Notebook text={read().text} onFail={(m) => p.onFail(m)} />
            : p.mode === "html" ? <Page html={read().text} title={p.name} />
            : p.mode === "mermaid" ? <Diagram text={read().text} />
            : p.mode === "table" ? <Table text={read().text} delimiter={p.delimiter!} name={p.name} />
            : <div class="[scrollbar-gutter:stable_both-edges] min-h-0 flex-1 overflow-auto"><div class="mx-auto max-w-4xl px-6 py-5"><ChatMarkdown text={maskFrontmatter(read().text)} /></div></div>
          }</div>}>
            <div class="flex min-h-0 min-w-0 flex-1 flex-col"><CodeBlock class="[scrollbar-gutter:stable_both-edges] min-h-0 flex-1 overflow-auto p-4" code={read().text} lang={p.kind === "ipynb" ? "json" : sourceLang(p)} /></div>
          </Show>
        </>
      )}
    </Show>
  )
}
