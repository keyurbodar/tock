import { cn } from "~/lib/utils"
import { createSignal, For, Show } from "solid-js"
import { Button, Pressable } from "~/components/ui/button"
import { createStore } from "solid-js"
import { Icon } from "~/components/ui/icon"
import { fileUrl, isImage, isVideo } from "./attachments"
import { PierreEntryIcon } from "~/components/chat/PierreEntryIcon"
import { previewKind } from "./preview-kind"
import { openLightbox, type LightboxItem } from "./lightbox-state"
import { TooltipLabel } from "~/components/ui/tooltip"
import { formatBytes } from "@tock/client/formatBytes"

/**
 * Files in a sent message, ported from t3code:apps/web/src/components/chat/TimelineUserMessageRow.tsx @66526def:
 * UserFileCard (112-194), the media block (785-905) and the bubble's file rows (1077-1150). t3code reads structured
 * attachments; Tock's ride in the text as tock-file links, so the size comes from the file itself (fileMeta).
 */
export interface SentFile {
  readonly id: string
  readonly name: string
}

/**
 * Each sent picture's shape once it has decoded, kept across reloads, so a bubble that mounts again (a chat switch, the
 * list paging it back in, a reload) reserves the picture's width before its bytes arrive.
 */
const SHAPES = "tock.file.shapes"
const shapes: Map<string, number> = (() => {
  try {
    return new Map(JSON.parse(localStorage.getItem(SHAPES) ?? "[]") as [string, number][])
  } catch {
    return new Map()
  }
})()
const rememberShape = (id: string, img: HTMLImageElement) => {
  if (!img.naturalWidth || !img.naturalHeight || shapes.has(id)) return
  shapes.set(id, img.naturalWidth / img.naturalHeight)
  localStorage.setItem(SHAPES, JSON.stringify([...shapes].slice(-500)))
}

/** Every file t3code has a preview kind for opens in the lightbox; the rest open in a new tab. */
export const opensInViewer = (name: string) => previewKind(name) !== "unsupported"
export const isSentMedia = (file: SentFile) => isImage(file.name) || isVideo(file.name)

interface Meta {
  readonly state: "loading" | "ready" | "missing"
  readonly size: number | null
}

const [metas, setMetas] = createStore<Record<string, Meta>>({})
const requested = new Set<string>()

async function load(id: string) {
  setMetas((all) => void (all[id] = { state: "loading", size: null }))
  try {
    const response = await fetch(fileUrl(id), { method: "HEAD", signal: AbortSignal.timeout(15_000) })
    if (!response.ok) {
      if (response.status !== 404) requested.delete(id)
      return setMetas((all) => void (all[id] = { state: "missing", size: null }))
    }
    const size = Number(response.headers.get("x-file-size") || response.headers.get("content-length")) || null
    setMetas((all) => void (all[id] = { state: "ready", size }))
  } catch {
    requested.delete(id)
    setMetas((all) => void (all[id] = { state: "missing", size: null }))
  }
}

/** A sent file's size, read once from the file itself and shared by every card and chip that shows it. */
export function fileMeta(id: string): Meta | undefined {
  if (!requested.has(id)) {
    requested.add(id)
    queueMicrotask(() => void load(id))
  }
  return metas[id]
}

/** t3code's onFileDownload: the file saved under its own name. */
export function downloadFile(file: SentFile) {
  const link = document.createElement("a")
  link.href = fileUrl(file.id)
  link.download = file.name
  link.click()
}

/** t3code's onFileOpen: the file's preview where Tock has one, else the file itself in a new tab. */
export function openFile(file: SentFile, from: HTMLElement, list: readonly SentFile[] = [file]) {
  if (!opensInViewer(file.name)) return void window.open(fileUrl(file.id), "_blank", "noopener")
  const viewable = list.filter((entry) => opensInViewer(entry.name))
  openLightbox(viewable.map((entry): LightboxItem => ({ id: entry.id, name: entry.name })), Math.max(0, viewable.findIndex((entry) => entry.id === file.id)), from)
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`

/** A picture that won't decode: a quiet placeholder instead of the browser's broken-image glyph and its alt text. */
export function MediaBroken() {
  return (
    <span class="flex size-full min-h-[72px] flex-col items-center justify-center gap-1 px-2 py-3 text-center text-2xs text-secondary">
      <Icon class="size-4" name="image" />
      <span>Can’t show this image</span>
    </span>
  )
}

/** t3code's Download button beside a file (ghost-muted icon-xs, "Download <label>" tooltip). */
function DownloadButton(props: { file: SentFile }) {
  return (
    <TooltipLabel
      label={`Download ${props.file.name}`}
      render={(trigger) => (
        <Button size="icon-xs" variant="ghost-muted" aria-label={`Download ${props.file.name}`} onClick={() => downloadFile(props.file)} {...trigger}>
          <Icon name="download-simple" />
        </Button>
      )}
    />
  )
}

/** t3code:TimelineUserMessageRow.tsx:112-194 (UserFileCard): a file sent without words, as a card instead of a bubble. */
export function UserFileCard(props: { file: SentFile; list?: readonly SentFile[] }) {
  const meta = () => fileMeta(props.file.id)
  const ext = () => (/\.([a-z0-9]{1,8})$/i.exec(props.file.name)?.[1]?.toUpperCase() ?? "File")
  return (
    <div class="flex w-64 max-w-full items-center gap-1 rounded-2xl bg-bubble py-2 ps-2 pe-1 text-primary" data-file={props.file.id} data-react={`file:${props.file.id}`} data-react-label={props.file.name} data-state={meta()?.state ?? "loading"}>
      <Pressable aria-label={`Preview ${props.file.name}`} class="group/file flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-fill-accent" onClick={(event) => openFile(props.file, event.currentTarget, props.list)}>
        <span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-backdrop">
          <PierreEntryIcon pathValue={props.file.name} kind="file" />
        </span>
        <span class="min-w-0 flex-1">
          <span class="block truncate text-body font-medium group-hover/file:underline">{props.file.name}</span>
          <span class="block text-caption text-secondary tabular-nums">{meta()?.size != null ? `${ext()} · ${formatBytes(meta()!.size!)}` : ext()}</span>
        </span>
      </Pressable>
      <DownloadButton file={props.file} />
    </div>
  )
}

/** t3code:TimelineUserMessageRow.tsx:1077-1150: a file sent beside words, as a row inside the bubble above them. */
export function UserFileRow(props: { file: SentFile; list?: readonly SentFile[] }) {
  return (
    <div class="flex min-w-0 items-center gap-1" data-file={props.file.id}>
      <Pressable aria-label={`Preview ${props.file.name}`} class="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md py-1 text-left text-body hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-fill-accent" onClick={(event) => openFile(props.file, event.currentTarget, props.list)}>
        <PierreEntryIcon pathValue={props.file.name} kind="file" />
        <span class="min-w-0 flex-1">
          <span class="block truncate">{props.file.name}</span>
        </span>
        <Icon class="size-4 shrink-0" name="eye" />
      </Pressable>
      <DownloadButton file={props.file} />
    </div>
  )
}

function VideoTile(props: { file: SentFile; class?: string; onOpen: (el: HTMLElement) => void }) {
  const [duration, setDuration] = createSignal<number | null>(null)
  return (
    <Pressable class={cn("relative block aspect-[4/3] w-full cursor-zoom-in overflow-hidden rounded-2xl bg-scrim [&_video]:block [&_video]:size-full [&_video]:object-cover", props.class)} data-kind="video" data-file={props.file.id} data-react={`file:${props.file.id}`} data-react-label={props.file.name} aria-label={`Play ${props.file.name}`} onClick={(event) => props.onOpen(event.currentTarget)}>
      <video src={`${fileUrl(props.file.id)}#t=0.1`} preload="metadata" muted playsinline onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)} />
      <span class="pointer-events-none absolute inset-0 grid place-items-center bg-gradient-to-t from-(--cds-backdrop) via-(--background-color-scrim-wash) to-(--background-color-scrim-wash) text-on-scrim" aria-hidden="true">
        <Icon class="relative z-10 size-4" name="play:fill" />
      </span>
      <Show when={duration()}>{(seconds) => <span class="pointer-events-none absolute inset-x-0 bottom-0 bg-backdrop px-1 text-center text-3xs text-primary tabular-nums">{clock(seconds())}</span>}</Show>
    </Pressable>
  )
}

/**
 * t3code:TimelineUserMessageRow.tsx:785-905 (mediaBlock), standalone: one picture keeps its own shape, several share one
 * rounded collage split by hairlines, and videos sit in 4:3 frames. Corners that touch the bubble or a neighbouring
 * message tighten like the bubble's.
 */
export function MediaBlock(props: { images: readonly SentFile[]; videos: readonly SentFile[]; groupedWithPrev?: boolean; tightBottom?: boolean }) {
  const loneImage = () => props.videos.length === 0 && props.images.length === 1
  const collage = () => props.videos.length === 0 && props.images.length > 1
  const corner = () => cn(props.groupedWithPrev && "rounded-tr-(--bubble-radius-joined)", props.tightBottom && "rounded-br-(--bubble-radius-joined)")
  const openImage = (index: number, el: HTMLElement) => openLightbox(props.images.map((file): LightboxItem => ({ id: file.id, name: file.name })), index, el)
  return (
    <div
      class={cn(
        "grid",
        loneImage()
          ? "max-w-full"
          : collage()
            ? cn("w-80 max-w-full gap-px overflow-hidden rounded-2xl bg-scrim-wash dark:bg-on-scrim-wash", corner(), props.images.length === 2 ? "auto-rows-[12rem] grid-cols-2" : props.images.length === 3 ? "auto-rows-[calc(6rem-0.5px)] grid-cols-[3fr_2fr]" : "auto-rows-[6rem] grid-cols-2")
            : props.images.length + props.videos.length === 1
              ? "w-80 max-w-full"
              : "w-80 max-w-full grid-cols-2 gap-2",
      )}
      data-layout={loneImage() ? "single" : collage() ? "collage" : "grid"}
      data-count={props.images.length + props.videos.length}
    >
      <For each={props.images} keyed={(file) => file.id}>
        {(file, index) => {
          const [broken, setBroken] = createSignal(false)
          return (
            <div
              class={cn(
                "bg-backdrop",
                loneImage()
                  ? cn("overflow-hidden rounded-2xl", corner())
                  : collage()
                    ? cn("overflow-hidden bg-page", props.images.length === 3 && index() === 0 && "row-span-2", props.images.length > 3 && props.images.length % 2 === 1 && index() === props.images.length - 1 && "col-span-2")
                    : "aspect-[4/3] overflow-hidden rounded-2xl",
              )}
            >
              <Pressable class="block h-full w-full cursor-zoom-in" data-kind="image" data-broken={broken() ? "" : undefined} data-file={file().id} data-react={`file:${file().id}`} data-react-label={file().name} aria-label={broken() ? `${file().name} can’t be shown` : `Preview ${file().name}`} onClick={(event) => openImage(index(), event.currentTarget)}>
                <Show when={!broken()} fallback={<MediaBroken />}>
                  <img src={fileUrl(file().id)} alt={file().name} loading="lazy" decoding="async" draggable={false} class={cn("block transform-gpu", loneImage() ? "h-48 w-auto min-w-24 max-w-full object-contain" : "size-full object-cover")} style={{ "aspect-ratio": loneImage() ? shapes.get(file().id) : undefined }} onLoad={(event) => rememberShape(file().id, event.currentTarget)} onError={() => setBroken(true)} />
                </Show>
              </Pressable>
            </div>
          )
        }}
      </For>
      <For each={props.videos} keyed={(file) => file.id}>
        {(file) => <VideoTile file={file()} class={props.images.length + props.videos.length === 1 ? corner() : undefined} onOpen={(el) => openLightbox([{ id: file().id, name: file().name }], 0, el)} />}
      </For>
    </div>
  )
}

/**
 * The agent's files under its text (a paragraph of nothing but tock-file links). t3code's assistant has no file group,
 * so it borrows the user's pieces: the media block, and a card per file.
 */
export function Attachments(props: { files: readonly SentFile[]; side: "me" | "agent" }) {
  const images = () => props.files.filter((file) => isImage(file.name))
  const videos = () => props.files.filter((file) => !isImage(file.name) && isVideo(file.name))
  const docs = () => props.files.filter((file) => !isSentMedia(file))
  return (
    <div class="flex max-w-full flex-col gap-1 data-[side=agent]:mt-1.5 data-[side=agent]:items-start data-[side=agent]:self-start data-[side=me]:items-end data-[side=me]:self-end" data-side={props.side}>
      <Show when={images().length + videos().length > 0}>
        <MediaBlock images={images()} videos={videos()} />
      </Show>
      <For each={docs()} keyed={(file) => file.id}>
        {(file) => <UserFileCard file={file()} list={docs()} />}
      </For>
    </div>
  )
}
