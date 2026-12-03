import { cn } from "~/lib/utils"
import { createSignal, For, Show, untrack } from "solid-js"
import { Pressable } from "~/components/ui/button"
import { behavior } from "~/lib/behavior"
import { createStore } from "solid-js"
import { Icon } from "~/components/ui/icon"
import { extension, fileUrl, formatSize, lineCount } from "./attachments"
import { PierreEntryIcon } from "~/components/chat/PierreEntryIcon"
import { previewKind, readsText } from "./preview-kind"
import { openLightbox, type LightboxItem } from "./lightbox-state"
import { useSharedTooltip } from "~/components/ui/shared-tooltip"
import { pdfThumb } from "../lib/pdf"

export interface SentFile {
  readonly id: string
  readonly name: string
}

export type FileKind = "image" | "video" | "text" | "doc"

export const isPdf = (name: string) => previewKind(name) === "pdf"
/** Every file t3code has a preview kind for opens in the lightbox; the rest stay plain links. */
const opensInViewer = (name: string) => previewKind(name) !== "unsupported"
/** The tile's shape, from preview-kind: a picture, a clip, or a document read as text (code, markdown, tables) or shown as a card. */
export const kindOf = (name: string): FileKind => {
  const kind = previewKind(name)
  if (kind === "image") return "image"
  if (kind === "video") return "video"
  return readsText(kind) ? "text" : "doc"
}

interface Meta {
  readonly state: "loading" | "ready" | "missing"
  readonly size: number | null
  readonly lines: number | null
}

const [metas, setMetas] = createStore<Record<string, Meta>>({})
const requested = new Set<string>()
const TEXT_LIMIT = 2 * 1024 * 1024

async function load(id: string, name: string) {
  setMetas((all) => void (all[id] = { state: "loading", size: null, lines: null }))
  const needsBody = kindOf(name) === "text"
  try {
    const response = await fetch(fileUrl(id), { method: needsBody ? "GET" : "HEAD", signal: AbortSignal.timeout(15_000) })
    if (response.status === 404) return setMetas((all) => void (all[id] = { state: "missing", size: null, lines: null }))
    if (!response.ok) {
      requested.delete(id)
      return setMetas((all) => void (all[id] = { state: "missing", size: null, lines: null }))
    }
    let size = Number(response.headers.get("x-file-size") || response.headers.get("content-length")) || null
    let lines: number | null = null
    if (needsBody && (size ?? 0) < TEXT_LIMIT) {
      const bytes = await response.arrayBuffer()
      size = bytes.byteLength
      lines = lineCount(new TextDecoder().decode(bytes))
    }
    setMetas((all) => void (all[id] = { state: "ready", size, lines }))
  } catch {
    requested.delete(id)
    setMetas((all) => void (all[id] = { state: "missing", size: null, lines: null }))
  }
}

/** Size and line count for a sent file, read once from the file itself and shared by every card that shows it. */
export function fileMeta(id: string, name: string): Meta | undefined {
  if (!requested.has(id)) {
    requested.add(id)
    queueMicrotask(() => void load(id, name))
  }
  return metas[id]
}

export const describe = (meta: { size: number | null; lines: number | null } | undefined) =>
  meta ? [meta.size !== null ? formatSize(meta.size) : null, meta.lines !== null ? (new Intl.PluralRules().select(meta.lines) === "one" ? "# line" : "# lines").replace("#", meta.lines.toLocaleString()) : null].filter(Boolean).join(" · ") : ""

const typeName = (name: string) => {
  const ext = extension(name)
  return ({ MD: "Markdown", TXT: "Text", PDF: "PDF", JSON: "JSON", CSV: "Spreadsheet", ZIP: "Archive", HTML: "HTML" } as Record<string, string>)[ext] ?? `${ext} file`
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`

/** A picture that won't decode: a quiet placeholder instead of the browser's broken-image glyph and its alt text. */
export function MediaBroken() {
  return (
    <span class="flex size-full min-h-[72px] flex-col items-center justify-center gap-1 px-2 py-3 text-center text-2xs text-muted-foreground/70">
      <Icon class="size-4" name="image" />
      <span>Can’t show this image</span>
    </span>
  )
}

function MediaTile(props: { file: SentFile; more: number; single: boolean; count: number; index: number; onOpen: (el: HTMLElement) => void }) {
  const [duration, setDuration] = createSignal<number | null>(null)
  const [broken, setBroken] = createSignal(false)
  const video = () => kindOf(props.file.name) === "video"
  return (
    <Pressable
      class={cn(
        "relative block h-full w-full cursor-zoom-in [&_img]:block [&_img]:transform-gpu [&_video]:block",
        props.single ? "relative after:pointer-events-none after:absolute after:inset-0 after:z-10 after:rounded-[inherit] after:ring-1 after:ring-inset after:ring-black/9 dark:after:ring-white/12 overflow-hidden rounded-2xl bg-background/70 [&_img]:h-48 [&_img]:w-auto [&_img]:max-w-full [&_img]:min-w-24 [&_img]:object-contain [&_video]:h-48 [&_video]:w-auto [&_video]:max-w-full" : cn("overflow-hidden bg-background [&_img]:size-full [&_img]:object-cover [&_video]:size-full [&_video]:object-cover", props.count === 3 && props.index === 0 && "row-span-2"),
      )}
      data-kind={video() ? "video" : "image"} data-broken={broken() ? "" : undefined} data-file={props.file.id} data-react={`file:${props.file.id}`} data-react-label={props.file.name} aria-label={broken() ? `${props.file.name} can’t be shown` : `Open ${props.file.name}`} onClick={(event) => props.onOpen(event.currentTarget)}>
      <Show
        when={video()}
        fallback={
          <Show when={!broken()} fallback={<MediaBroken />}>
            <img src={fileUrl(props.file.id)} alt="" loading="lazy" draggable={false} onError={() => setBroken(true)} />
          </Show>
        }
      >
        <video src={`${fileUrl(props.file.id)}#t=0.1`} preload="metadata" muted playsinline onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)} />
        <span class="pointer-events-none absolute inset-0 grid place-items-center bg-gradient-to-t from-black/70 via-black/10 to-black/10 text-white" aria-hidden="true">
          <Icon class="relative z-10 size-4 drop-shadow-md" name="play:fill" />
        </span>
        <Show when={duration()}>{(seconds) => <span class="pointer-events-none absolute inset-x-0 bottom-0 bg-background/85 px-1 text-center text-3xs text-foreground tabular-nums">{clock(seconds())}</span>}</Show>
      </Show>
      <Show when={props.more > 0}>
        <span class="absolute inset-0 grid place-items-center bg-background/70 text-sm font-medium text-foreground tabular-nums">+{props.more}</span>
      </Show>
    </Pressable>
  )
}

/** A sent document as one compact press target: a type-tinted glyph, the name, and "Markdown · 54 B · 4 lines" in quiet tabular type. Text opens in the lightbox, anything else in a new tab. */
function DocCard(props: { file: SentFile; onOpen: (el: HTMLElement) => void }) {
  const meta = () => fileMeta(props.file.id, props.file.name)
  const [thumb, setThumb] = createSignal<string | null>(null)
  untrack(() => isPdf(props.file.name) && void pdfThumb(fileUrl(props.file.id), behavior.fileTilePx).then(setThumb))
  const line = () => (meta()?.state === "missing" ? "Unavailable" : [typeName(props.file.name), meta()?.state === "ready" ? describe(meta()) : ""].filter(Boolean).join(" · "))
  // t3code's MarkdownFileLink: the card's tooltip is the app's shared one, in the code variant, with the path's size
  // beside it (MarkdownFileLink.tsx:335-342, 402-410 with WorkspaceEntryIcon.tsx:25-41).
  const tooltip = useSharedTooltip(() => ({
    render: () => (meta()?.size != null ? `${props.file.name} · ${formatSize(meta()!.size!)}` : props.file.name),
    contentKey: `${props.file.id}\u0000${meta()?.size ?? ""}`,
    variant: "code",
    className: "pointer-events-auto",
  }))
  return (
    <a
      {...(tooltip ?? {})}
      href={fileUrl(props.file.id)}
      target="_blank"
      rel="noreferrer"
      class="group/file flex w-64 max-w-full items-center gap-3 rounded-2xl bg-message py-2 ps-2 pe-1 text-message-foreground!"
      data-file={props.file.id}
      data-react={`file:${props.file.id}`}
      data-react-label={props.file.name}
      data-state={meta()?.state ?? "loading"}
      onClick={(event) => {
        if (!opensInViewer(props.file.name) || event.metaKey || event.ctrlKey) return
        event.preventDefault()
        props.onOpen(event.currentTarget)
      }}
    >
      <span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-background/60 overflow-hidden data-thumb:bg-white [&_img]:size-full [&_img]:object-cover [&_img]:object-top" data-thumb={thumb() ? "" : undefined}>
        <Show when={thumb()} fallback={<PierreEntryIcon pathValue={props.file.name} />}>
          {(src) => <img src={src()} alt="" draggable={false} />}
        </Show>
      </span>
      <span class="min-w-0 flex-1">
        <b class="block truncate text-sm font-medium group-hover/file:underline">{props.file.name}</b>
        <span class="block text-xs text-muted-foreground tabular-nums">
          {line()}
        </span>
      </span>
    </a>
  )
}

/** Files in the chat, from either side (Claude and CDS page 22): pictures and clips as one media group, documents as cards; the user's sit above their bubble on the right, the agent's under its text on the left. */
export function Attachments(props: { files: readonly SentFile[]; side: "me" | "agent" }) {
  const media = () => props.files.filter((file) => kindOf(file.name) === "image" || kindOf(file.name) === "video")
  const docs = () => props.files.filter((file) => kindOf(file.name) === "text" || kindOf(file.name) === "doc")
  const layout = () => (media().length === 1 ? "single" : media().length <= 3 ? "row" : "grid")
  const shown = () => (layout() === "grid" ? media().slice(0, 4) : media())
  const open = (list: readonly SentFile[], index: number, el: HTMLElement) => openLightbox(list.map((file): LightboxItem => ({ id: file.id, name: file.name })), index, el)
  return (
    <div class="flex max-w-full flex-col gap-1 data-queued:opacity-55 data-[side=agent]:mt-1.5 data-[side=agent]:items-start data-[side=agent]:self-start data-[side=me]:mt-3.5 data-[side=me]:items-end data-[side=me]:self-end" data-side={props.side}>
      <Show when={media().length > 0}>
        <div
          class={cn(
            "grid",
            layout() === "single" ? "max-w-full" : cn("relative after:pointer-events-none after:absolute after:inset-0 after:z-10 after:rounded-[inherit] after:ring-1 after:ring-inset after:ring-black/9 dark:after:ring-white/12 w-80 max-w-full gap-px overflow-hidden rounded-2xl bg-black/9 dark:bg-white/12", shown().length === 2 ? "auto-rows-[12rem] grid-cols-2" : shown().length === 3 ? "auto-rows-[calc(6rem-0.5px)] grid-cols-[3fr_2fr]" : "auto-rows-[6rem] grid-cols-2"),
          )}
          data-layout={layout()}
          data-count={shown().length}
        >
          <For each={shown()} keyed={(file) => file.id}>
            {(file, index) => <MediaTile file={file()} single={layout() === "single"} count={shown().length} index={index()} more={layout() === "grid" && index() === 3 && media().length > 4 ? media().length - 3 : 0} onOpen={(el) => open(media(), index(), el)} />}
          </For>
        </div>
      </Show>
      <Show when={docs().length > 0}>
        <div class="flex flex-wrap gap-2 data-[side=agent]:flex-col data-[side=me]:justify-end" data-side={props.side}>
          <For each={docs()} keyed={(file) => file.id}>
            {(file) => {
              const text = () => docs().filter((entry) => opensInViewer(entry.name))
              const onOpen = (el: HTMLElement) => open(text(), text().findIndex((entry) => entry.id === file().id), el)
              return (
                <DocCard file={file()} onOpen={onOpen} />
              )
            }}
          </For>
        </div>
      </Show>
    </div>
  )
}
