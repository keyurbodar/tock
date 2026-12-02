import { PierreEntryIcon } from "~/components/chat/PierreEntryIcon"
import { limits } from "~/lib/limits"
import { createSignal, For, onCleanup, Show, untrack } from "solid-js"
import { Icon } from "~/components/ui/icon"
import { behavior } from "~/lib/behavior"
import { buttonClass, Pressable } from "~/components/ui/button"
import { Dialog, DialogBareContent } from "~/components/ui/dialog"
import { render } from "@solidjs/web"
import { fileUrl, formatSize, isImage } from "./attachments"
import { FileBody, type View } from "./previews"
import { AttachmentImage } from "~/components/chat/AttachmentImage"
import { previewDelimiter, previewKind, renderedMode, type PreviewKind, type RenderedMode } from "./preview-kind"
import { createAck } from "../lib/ack"
import { writeBlobToClipboard, writeTextToClipboard } from "~/components/ui/copy"
import { opening, setOpening, type LightboxItem, type Opening } from "./lightbox-state"

/** Work that waits for the viewer to be on screen (neighbour preloads), two frames on. */
const whenIdleOpen = (fn: () => void) => requestAnimationFrame(() => requestAnimationFrame(fn))

/** A picture on the stage: zooms on click, drags when zoomed (the stage carries data-dragging while it drags). */
const PICTURE = "cursor-zoom-in touch-none transition-transform duration-200 ease-out group-data-zoomed/lightbox:cursor-grab group-data-dragging/stage:cursor-grabbing group-data-dragging/stage:transition-none motion-reduce:transition-none"

const limit = limits
const LB = behavior.lightbox
const px = (value: number) => value + "px"
const clamp = (value: number, max: number) => Math.min(max, Math.max(-max, value))

/** What to say when an item will not show, in the words of its kind. */
const failure = (name: string, found: boolean | undefined) => {
  if (/\.(mp4|mov|webm|m4v)$/i.test(name) && found === false) return "Video unavailable. The file may have been moved or deleted."
  if (/\.(mp4|mov|webm|m4v)$/i.test(name)) return "This video can’t be played here. Download it to watch it."
  if (/\.(mp3|wav|m4a|ogg|aac|flac)$/i.test(name)) return "This audio can’t be played here. Download it to listen."
  if (/\.pdf$/i.test(name)) return "PDF unavailable. The file may have been moved, deleted or damaged."
  if (isImage(name)) return found ? "This file isn’t a valid image. Download it to open it elsewhere." : "Image unavailable. The file may have been moved or deleted."
  return "Document unavailable. The file may have been moved or deleted."
}

/** A draft tile's object URL, or the uploaded file's own address (t3code's ExpandedImageItem.src). */
const sourceOf = (item: LightboxItem) => item.src ?? fileUrl(item.id)

/** Warms the browser cache so the next arrow press lands on a decoded picture (as T3Code preloads neighbours). */
function preload(item: LightboxItem | undefined) {
  if (!item) return
  const img = new Image()
  img.src = sourceOf(item)
  void img.decode().catch(() => undefined)
}

function Viewer(props: { opening: Opening }) {
  const { items, from, index: start } = untrack(() => props.opening)
  const returnFocusVisible = from.matches(":focus-visible")
  const mounted: (() => void)[] = []
  const [index, setIndex] = createSignal(start)
  const [ready, setReady] = createSignal(false)
  const [closing, setClosing] = createSignal(false)
  const [zoom, setZoom] = createSignal(1)
  const [failed, setFailed] = createSignal<Record<string, string>>({})
  const [sizes, setSizes] = createSignal<Record<string, number>>({})
  const [found, setFound] = createSignal<Record<string, boolean>>({})
  const [pages, setPages] = createSignal<Record<string, number>>({})
  const [view, setView] = createSignal<View>("preview")
  const [kinds, setKinds] = createSignal<Record<string, { kind: PreviewKind; mode: RenderedMode | null }>>({})
  const [texts, setTexts] = createSignal<Record<string, { text: string; truncated: boolean }>>({})
  const [dims, setDims] = createSignal<Record<string, string>>({})
  const fail = (item: LightboxItem, message?: string) => setFailed((all) => ({ ...all, [item.id]: message ?? failure(item.name, untrack(found)[item.id]) }))
  let root!: HTMLDivElement
  let stage!: HTMLDivElement
  let veil!: HTMLDivElement
  let pan = { x: 0, y: 0 }
  let drag: { id: number; x: number; y: number; panX: number; panY: number; touch: boolean; moved: boolean } | undefined

  /** Each file is fetched once; its bytes feed the size chip, the type check and the preview. */
  const blobs = new Map<string, Promise<Blob>>()
  const load = (item: LightboxItem, fresh = false) => {
    const known = blobs.get(item.id)
    if (known && !fresh) return known
    const made = fetch(sourceOf(item), fresh ? { cache: "reload" } : undefined).then((response) => {
      setFound((all) => ({ ...all, [item.id]: response.ok }))
      if (!response.ok) throw new Error("missing")
      return response.blob()
    })
    made.then((blob) => setSizes((all) => ({ ...all, [item.id]: blob.size })), () => undefined)
    blobs.set(item.id, made)
    return made
  }
  /**
   * A picture's size chip comes from a HEAD request, not its bytes: opening used to download every file in the set as a
   * blob at once (each image twice, beside its picture element), and that queue held back the picture you had just clicked.
   */
  const sizeOf = (item: LightboxItem) => {
    if (untrack(sizes)[item.id] !== undefined || blobs.has(item.id)) return
    const url = new URL(sourceOf(item), location.href).href
    // The card already downloaded it: the browser knows its size without asking again.
    const timing = performance.getEntriesByName(url).at(-1) as PerformanceResourceTiming | undefined
    if (timing?.decodedBodySize) return void setSizes((all) => ({ ...all, [item.id]: timing.decodedBodySize }))
    void fetch(sourceOf(item), { method: "HEAD" }).then(
      (response) => {
        setFound((all) => ({ ...all, [item.id]: response.ok }))
        const bytes = Number(response.headers.get("content-length"))
        if (bytes > 0) setSizes((all) => ({ ...all, [item.id]: bytes }))
        // A server that answers HEAD without a length: read the bytes once, after the open has played.
        else if (response.ok) whenIdleOpen(() => void load(item))
      },
      () => undefined,
    )
  }

  const current = () => stage.lastElementChild as HTMLElement | null
  const zoomable = () => current() instanceof HTMLImageElement

  const apply = (_instant = false) => {
    const img = current()
    if (!img) return
    const z = untrack(zoom)
    const w = (img.offsetWidth * (z - 1)) / 2
    const h = (img.offsetHeight * (z - 1)) / 2
    pan = { x: clamp(pan.x, w), y: clamp(pan.y, h) }
    img.style.transition = "none"
    img.style.transform = z === 1 && pan.x === 0 ? "" : "translate(" + pan.x + "px, " + pan.y + "px) scale(" + z + ")"
  }

  /** Zooms around a viewport point, so what is under the pointer stays under it. */
  const zoomTo = (next: number, at?: { x: number; y: number }) => {
    const img = current()
    if (!img || !zoomable()) return
    const z = untrack(zoom)
    const clamped = Math.min(limit["zoom-max"], Math.max(1, next))
    if (clamped === z) return
    const box = stage.getBoundingClientRect()
    const px0 = at ? at.x - (box.x + box.width / 2) : 0
    const py0 = at ? at.y - (box.y + box.height / 2) : 0
    pan = clamped === 1 ? { x: 0, y: 0 } : { x: px0 - ((px0 - pan.x) * clamped) / z, y: py0 - ((py0 - pan.y) * clamped) / z }
    setZoom(clamped)
    apply()
  }

  const choose = (next: View) => {
    setView(next)
    const doc = current()
    if (doc?.dataset.previewable !== undefined) doc.dataset.view = next
  }

  /**
   * A picture smaller than the minimum box grows to it (crisp pixels when it is tiny), and a strip too thin to read
   * keeps its short side and scrolls along its long one instead of shrinking to a sliver.
   */
  const fitSmall = (img: HTMLImageElement, w = img.naturalWidth, h = img.naturalHeight) => {
    if (!w || !h) return
    const gutter = LB.navX + LB.nav
    const boxW = Math.min(LB.w, innerWidth - gutter * 2)
    const boxH = Math.min(LB.h, innerHeight - gutter * 3)
    const min = LB.min
    const fit = Math.min(1, boxW / w, boxH / h)
    if (Math.max(w, h) < min) {
      const grow = min / Math.max(w, h)
      img.style.width = px(w * grow)
      img.style.height = px(h * grow)
      if (Math.max(w, h) < LB.pixelated) img.dataset.pixelated = ""
      return
    }
    if (Math.min(w, h) * fit >= min) return
    const keep = Math.min(1, (w < h ? boxW : boxH) / Math.min(w, h))
    img.dataset.long = w < h ? "y" : "x"
    stage.dataset.edgeFade = img.dataset.long
    img.style.width = px(w * keep)
    img.style.height = px(h * keep)
  }

  /** One file's view: pictures and clips stay bare so they can zoom and grow from the card; every other kind is t3code's preview in a box. */
  const picture = (item: LightboxItem, fresh = false): HTMLElement => {
    const named = previewKind(item.name)
    if (named === "video") {
      const video = document.createElement("video")
      video.src = sourceOf(item)
      video.controls = true
      video.autoplay = true
      video.playsInline = true
      video.className = PICTURE
      video.dataset.picture = ""
      video.onerror = () => fail(item)
      return video
    }
    if (named === "image") {
      // t3code's AttachmentImage: HEIC and TIFF never paint natively, so their load error starts the decode worker.
      const holder = document.createElement("div")
      mounted.push(
        render(
          () => (
            <AttachmentImage
              name={item.name}
              src={sourceOf(item)}
              alt={item.name}
              class={PICTURE}
              // Whether the file is there decides the message ("unavailable" or "not a valid image"), so ask before saying.
              onError={() =>
                void fetch(sourceOf(item), { method: "HEAD" }).then(
                  (response) => (setFound((all) => ({ ...all, [item.id]: response.ok })), fail(item)),
                  () => fail(item),
                )
              }
            />
          ),
          holder,
        ),
      )
      const img = holder.firstElementChild as HTMLImageElement
      img.dataset.picture = ""
      // Paint it in the frame it is first composited in: the bytes are already in the cache from the card.
      img.decoding = "sync"
      const known = () => {
        setDims((all) => ({ ...all, [item.id]: img.naturalWidth.toLocaleString() + " × " + img.naturalHeight.toLocaleString() }))
        fitSmall(img)
      }
      if (img.complete && img.naturalWidth) known()
      else img.addEventListener("load", known, { once: true })
      void sizeOf(item)
      return img
    }
    const doc = document.createElement("div")
    // t3code:components/ui/dialog-styles.ts DIALOG_POPUP_CLASS (rounded-2xl border) around files/AttachmentFilePreview.tsx's body (flex min-h-0 flex-1 flex-col overflow-hidden bg-background); the sizes are the lightbox's own.
    doc.className = "relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border bg-background text-popover-foreground w-[min(760px,calc(100vw-152px))] h-[min(700px,calc(100dvh-192px))] data-[kind=html]:w-[min(1080px,calc(100vw-152px))] data-[kind=pdf]:w-[min(1080px,calc(100vw-152px))] data-[kind=font]:w-[min(1080px,calc(100vw-152px))] data-[kind=archive]:w-[min(1080px,calc(100vw-152px))] data-[kind=mermaid]:w-[min(1080px,calc(100vw-152px))] data-[mode=table]:w-[min(1080px,calc(100vw-152px))] data-[kind=audio]:h-auto in-data-narrow:w-[calc(100vw-32px)]"
    doc.dataset.previewable = ""
    doc.dataset.kind = named
    doc.dataset.view = untrack(view)
    void load(item, fresh).then(
      (blob) => {
        if (!doc.isConnected && untrack(closing)) return
        const kind = previewKind(item.name, blob.type)
        const delimiter = previewDelimiter(item.name, blob.type)
        const mode = renderedMode(kind, delimiter)
        doc.dataset.kind = kind
        if (mode) doc.dataset.mode = mode
        setKinds((all) => ({ ...all, [item.id]: { kind, mode } }))
        const url = URL.createObjectURL(blob)
        mounted.push(() => URL.revokeObjectURL(url))
        mounted.push(
          render(
            () => (
              <FileBody
                name={item.name}
                kind={kind}
                mode={mode}
                delimiter={delimiter}
                blob={blob}
                url={kind === "pdf" ? sourceOf(item) : url}
                view={view}
                onFail={(message) => fail(item, message)}
                onText={(text, truncated) => setTexts((all) => ({ ...all, [item.id]: { text, truncated } }))}
                onPages={(count) => setPages((all) => ({ ...all, [item.id]: count }))}
              />
            ),
            doc,
          ),
        )
      },
      () => fail(item),
    )
    return doc
  }

  /** Try again, as t3code's failure offers: refetch the file and rebuild its view in place. */
  const retry = () => {
    const now = untrack(item)
    setFailed((all) => {
      const { [now.id]: _, ...rest } = all
      return rest
    })
    const next = picture(now, true)
    current()?.replaceWith(next)
  }

  const show = (next: number, dir: -1 | 1) => {
    if (untrack(closing)) return
    if (next < 0 || next >= items.length) return
    if (next === untrack(index)) return
    const old = current()
    const img = picture(items[next]!)
    pan = { x: 0, y: 0 }
    setZoom(1)
    setView("preview")
    setIndex(next)
    delete stage.dataset.edgeFade
    stage.scrollTo(0, 0)
    preload(items[next + dir])
    stage.append(img)
    old?.remove()
  }

  const close = () => {
    if (untrack(closing)) return
    setClosing(true)
    const img = current()
    const done = () => {
      from.style.visibility = ""
      setOpening(undefined)
      if (from.isConnected) from.focus({ preventScroll: true, focusVisible: returnFocusVisible } as FocusOptions)
    }
    // t3code's expanded preview closes at once; so does this one.
    veil.style.opacity = "0"
    img?.remove()
    done()
  }



  const onKey = (event: KeyboardEvent) => {
    const key = event.key
    const zoomed = untrack(zoom) > 1
    const step = limit["lightbox-pan"]
    const handled = (() => {
      if (key === "Escape") return close(), true
      if (key === "+" || key === "=") return zoomTo(untrack(zoom) * limit["zoom-step"]), true
      if (key === "-") return zoomTo(untrack(zoom) / limit["zoom-step"]), true
      if (key === "0") return zoomTo(1), true
      if (!key.startsWith("Arrow")) return false
      if (zoomed) {
        pan = { x: pan.x + (key === "ArrowLeft" ? step : key === "ArrowRight" ? -step : 0), y: pan.y + (key === "ArrowUp" ? step : key === "ArrowDown" ? -step : 0) }
        return apply(), true
      }
      if (key !== "ArrowLeft" && key !== "ArrowRight") return false
      const dir = key === "ArrowLeft" ? -1 : 1
      return show(untrack(index) + dir, dir), true
    })()
    if (!handled) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  window.addEventListener("keydown", onKey, true)
  onCleanup(() => window.removeEventListener("keydown", onKey, true))
  /** A click into a previewed page hands it focus, and its keys never reach this window; take focus back so Escape and the arrows keep working. */
  const onBlur = () => queueMicrotask(() => {
    if (document.activeElement instanceof HTMLIFrameElement && root.contains(document.activeElement)) root.focus({ preventScroll: true })
  })
  window.addEventListener("blur", onBlur)
  onCleanup(() => window.removeEventListener("blur", onBlur))
  onCleanup(() => mounted.forEach((dispose) => dispose()))

  const onWheel = (event: WheelEvent) => {
    if (event.ctrlKey) {
      event.preventDefault()
      return zoomTo(untrack(zoom) * Math.exp(-event.deltaY * limit["zoom-wheel"]), { x: event.clientX, y: event.clientY })
    }
    if (untrack(zoom) === 1) return
    event.preventDefault()
    pan = { x: pan.x - event.deltaX, y: pan.y - event.deltaY }
    apply(true)
  }

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || !(event.target as HTMLElement).closest("img[data-picture]:not([data-long])")) return
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y, touch: event.pointerType !== "mouse", moved: false }
    stage.setPointerCapture(event.pointerId)
  }
  const onPointerMove = (event: PointerEvent) => {
    if (!drag || drag.id !== event.pointerId) return
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    if (!drag.moved && Math.hypot(dx, dy) < limit["lightbox-drag-slop"]) return
    drag.moved = true
    stage.dataset.dragging = ""
    if (untrack(zoom) > 1) {
      pan = { x: drag.panX + dx, y: drag.panY + dy }
      return apply(true)
    }
    if (drag.touch) {
      const img = current()
      if (img) img.style.transform = "translateX(" + dx * limit["lightbox-follow"] + "px)"
    }
  }
  const onPointerUp = (event: PointerEvent) => {
    if (!drag || drag.id !== event.pointerId) return
    const dx = event.clientX - drag.x
    const swiped = drag.touch && drag.moved && untrack(zoom) === 1
    if (stage.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId)
    delete stage.dataset.dragging
    if (swiped) {
      const img = current()
      if (img) img.style.transform = ""
      if (Math.abs(dx) > limit["lightbox-swipe"]) show(untrack(index) + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1)
    }
    setTimeout(() => (drag = undefined))
  }
  const onStageClick = (event: MouseEvent) => {
    if (!drag || drag.moved || !zoomable()) return
    zoomTo(untrack(zoom) > 1 ? 1 : limit["zoom-toggle"], { x: event.clientX, y: event.clientY })
  }

  /**
   * Opening is instant: the picture grows out of the card in the very next frame. It no longer waits for a full decode
   * (the card's bytes are cached, so it paints in that frame), nor for a ResizeObserver to report its box; the card's
   * own natural size gives the picture its box before its bytes are read again.
   */
  const mount = (el: HTMLDivElement) => {
    root = el
    requestAnimationFrame(() => {
      const img = picture(items[start]!)
      const thumb = from instanceof HTMLImageElement ? from : from.querySelector("img")
      if (img instanceof HTMLImageElement && !img.naturalWidth && thumb?.naturalWidth) {
        img.width = thumb.naturalWidth
        img.height = thumb.naturalHeight
        fitSmall(img, thumb.naturalWidth, thumb.naturalHeight)
      }
      stage.append(img)
      let grown = false
      const grow = () => {
        if (grown) return true
        const box = img.getBoundingClientRect()
        if (!box.width || !box.height) return false
        grown = true
        root.focus({ preventScroll: true })
        veil.style.opacity = "1"
        setReady(true)
        return true
      }
      // Anything with no size yet (a picture not cached, a document still loading) grows the moment it has one; one that
      // fails opens on its failure message instead of never opening.
      if (!grow()) {
        const watch = new ResizeObserver(() => grow() && watch.disconnect())
        watch.observe(img)
        mounted.push(() => watch.disconnect())
        img.addEventListener(
          "error",
          () => {
            if (grown) return
            grown = true
            watch.disconnect()
            root.focus({ preventScroll: true })
            veil.style.opacity = "1"
            setReady(true)
          },
          { once: true },
        )
      }
      whenIdleOpen(() => (preload(items[start + 1]), preload(items[start - 1])))
    })
  }

  const item = () => items[index()]!
  // Download and Copy answer on their own buttons ("Saved", "Copied" with a check), not with a toast behind the viewer.
  const [downloaded, ackDownload] = createAck()
  const [copied, ackCopy] = createAck()
  const download = (button: Element) => {
    const current = untrack(item)
    const link = document.createElement("a")
    link.href = sourceOf(current)
    link.download = current.name
    link.click()
    ackDownload(button, "yes", "Saved " + current.name + " to Downloads")
  }
  const copy = async (button: Element) => {
    const current = untrack(item)
    const read = untrack(texts)[current.id]
    const target = { target: current.name, unavailable: "Copying needs a secure page (https) or a newer browser.", failure: "Couldn’t copy " + current.name }
    try {
      if (read) await writeTextToClipboard(read.text, target)
      else {
        try {
          await writeBlobToClipboard(await (await fetch(sourceOf(current))).blob(), target)
        } catch {
          await writeTextToClipboard(new URL(sourceOf(current), location.href).href, target)
        }
      }
      ackCopy(button, "yes", "Copied " + current.name)
    } catch {
      ackCopy(button, "no", "Couldn’t copy " + current.name)
    }
  }

  /** The Preview / Source toggle and its labels, for the kinds t3code renders: Markdown, Mermaid, HTML, CSV/TSV and notebooks. */
  const toggle = (id: string) => {
    const known = kinds()[id]
    if (!known || (!known.mode && known.kind !== "ipynb")) return undefined
    const mode = known.mode ?? "notebook"
    const name = { markdown: "Preview", mermaid: "Diagram", html: "Page", table: "Table", notebook: "Notebook" }[mode]
    const what = { markdown: "markdown", mermaid: "Mermaid", html: "HTML", table: "table", notebook: "notebook" }[mode]
    return { name, preview: mode === "mermaid" ? "Show rendered diagram" : mode === "markdown" ? "Show rendered markdown" : mode === "table" ? "Show table" : mode === "html" ? "Show rendered page" : "Show notebook", source: "Show " + what + " source" }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
    <DialogBareContent
      ref={mount}
      initialFocus="none"
      class="group/lightbox fixed inset-0 z-50 flex flex-col items-center justify-center bg-transparent outline-none"
      data-material="solid"
      tabindex="-1"
      aria-label={item().name}
      data-ready={ready() && !closing() ? "" : undefined}
      data-zoomed={zoom() > 1 ? "" : undefined}
      data-failed={failed()[item().id] ? "" : undefined}
      onClick={(event) => {
        if (!(event.target as HTMLElement).closest("button, [data-stage]")) close()
      }}
    >
      <div ref={veil} class="absolute inset-0 -z-10 bg-black/75 opacity-0 will-change-[opacity] [contain:strict]" aria-hidden="true" />
      <div class="absolute inset-x-6 top-5 z-[1] flex items-center gap-2 opacity-0 transition-opacity duration-200 group-data-ready/lightbox:opacity-100 in-data-narrow:inset-x-4 in-data-narrow:gap-1.5 motion-reduce:transition-none">
        <b class="font-semibold text-sm text-white">{item().name}</b>
        <em class="me-auto flex gap-2.5 text-white/75 text-xs not-italic tabular-nums in-data-narrow:gap-1.5 in-data-narrow:[&>span:not([data-count])]:hidden">
          <Show when={items.length > 1}>
            <span data-count="" aria-live="polite" aria-atomic="true">
              {index() + 1 + " of " + items.length}
            </span>
          </Show>
          <Show when={sizes()[item().id]}>{(bytes) => <span>{formatSize(bytes())}</span>}</Show>
          <Show when={pages()[item().id]}>{(count) => <span>{count() === 1 ? "1 page" : count() + " pages"}</span>}</Show>
          <Show when={dims()[item().id]}>{(size) => <span data-dims="">{size()}</span>}</Show>
        </em>
        <Show when={!failed()[item().id] && toggle(item().id)}>
          {(labels) => (
          <div class="flex flex-none items-center gap-0.5 rounded-full bg-black/65 p-0.5 ring-1 ring-white/20 *:[button]:inline-flex *:[button]:h-7 *:[button]:items-center *:[button]:gap-1.5 *:[button]:rounded-full *:[button]:px-2.5 *:[button]:text-white/70 *:[button]:text-xs *:[button]:hover:text-white *:[button]:aria-pressed:bg-white/15 *:[button]:aria-pressed:text-white in-data-narrow:*:[button]:px-2 in-data-narrow:[&_span]:hidden" role="group" aria-label="View">
            <Pressable aria-label="Preview" title={labels().preview} aria-pressed={view() === "preview" ? "true" : "false"} onClick={() => choose("preview")}>
              <Icon class="size-3" name="eye" />
              <span>{labels().name}</span>
            </Pressable>
            <Pressable aria-label="Source" title={labels().source} aria-pressed={view() === "source" ? "true" : "false"} onClick={() => choose("source")}>
              <Icon class="size-3" name="code" />
              <span>Source</span>
            </Pressable>
          </div>
          )}
        </Show>
        <Pressable class={buttonClass("media-close", "sm", "flex-none rounded-full in-data-narrow:size-8 in-data-narrow:px-0 in-data-narrow:*:[span]:hidden")} data-action="download" data-ack={downloaded()} aria-label={downloaded() ? "Saved" : "Download"} onClick={(event) => download(event.currentTarget)}>
          <Icon class="size-4" name={downloaded() ? "check" : "download-simple"} />
          <span>{downloaded() ? "Saved" : "Download"}</span>
        </Pressable>
        <Pressable class={buttonClass("media-close", "sm", "flex-none rounded-full in-data-narrow:size-8 in-data-narrow:px-0 in-data-narrow:*:[span]:hidden")} data-action="copy" data-ack={copied()} aria-label={copied() === "yes" ? "Copied" : "Copy"} title={texts()[item().id]?.truncated ? "Copy preview" : texts()[item().id] ? "Copy contents" : "Copy file"} onClick={(event) => void copy(event.currentTarget)}>
          <Icon class="size-4" name={copied() === "yes" ? "check" : "copy"} />
          <span>{copied() === "yes" ? "Copied" : copied() === "no" ? "Couldn’t copy" : "Copy"}</span>
        </Pressable>
        <Pressable class={buttonClass("media-close", "icon", "flex-none rounded-full")} data-action="close" aria-label="Close" onClick={() => close()}>
          <Icon class="size-4" name="x" />
        </Pressable>
      </div>
      <div
        ref={(el) => {
          stage = el
          el.addEventListener("wheel", onWheel, { passive: false })
        }}
        data-stage=""
        class="group/stage relative grid max-h-[700px] max-w-[1080px] place-items-center group-data-failed/lightbox:[&>:last-child]:invisible [&>img]:block [&>img]:max-h-[min(700px,calc(100dvh-(--spacing(48))))] [&>img]:max-w-[min(1080px,calc(100vw-(--spacing(32))))] [&>img]:rounded-lg [&>img]:shadow-2xl [&>img]:select-none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onClick={onStageClick}
      />
      <Show when={isImage(item().name) && !failed()[item().id]}>
        <div class="absolute bottom-4 left-4 z-[1] flex items-center gap-0.5 rounded-xl bg-black/65 p-1 opacity-0 ring-1 ring-white/20 transition-opacity duration-200 group-data-ready/lightbox:opacity-100 *:[button]:grid *:[button]:h-7 *:[button]:min-w-7 *:[button]:place-items-center *:[button]:rounded-md *:[button]:px-2 *:[button]:text-white/80 *:[button]:text-sm *:[button]:hover:bg-white/10 *:[button]:hover:text-white *:[button]:aria-pressed:text-white *:[button]:disabled:opacity-40 *:[span]:min-w-11 *:[span]:text-center *:[span]:text-sm *:[span]:text-white/70 *:[span]:tabular-nums" role="group" aria-label="Zoom">
          <Pressable aria-label="Zoom out" disabled={zoom() <= 1} onClick={() => zoomTo(untrack(zoom) / limit["zoom-step"])}>
            <Icon class="size-3" name="minus" />
          </Pressable>
          <span>{Math.round(zoom() * 100) + "%"}</span>
          <Pressable aria-label="Zoom in" onClick={() => zoomTo(untrack(zoom) * limit["zoom-step"])}>
            <Icon class="size-3" name="plus" />
          </Pressable>
          <Pressable data-preset="" aria-pressed={zoom() === 1 ? "true" : "false"} onClick={() => zoomTo(1)}>100%</Pressable>
          <Pressable data-preset="" aria-pressed={zoom() === 2 ? "true" : "false"} onClick={() => zoomTo(2)}>200%</Pressable>
          <Pressable aria-label="Reset zoom" onClick={() => zoomTo(1)}>
            <Icon class="size-3" name="arrow-counter-clockwise" />
          </Pressable>
        </div>
      </Show>
      <Show when={failed()[item().id]}>
        <div class="absolute flex max-w-[calc(100vw-(--spacing(16)))] flex-col items-center gap-3 text-center text-sm text-white/80" role="alert">
          <span class="grid size-10 place-items-center rounded-lg bg-white/10 text-white/70"><Icon class="size-4" name={isImage(item().name) ? "image" : "file"} /></span>
          <p>{failed()[item().id]}</p>
          <Pressable class={buttonClass("media-close", "sm", "rounded-full text-white")} data-action="retry" onClick={() => retry()}>Try again</Pressable>
        </div>
      </Show>
      <Show when={items.length > 1}>
        <Pressable class={buttonClass("media-navigation", "icon", "left-7 opacity-0 group-data-ready/lightbox:opacity-100")} data-dir="prev" aria-label="Previous image" onClick={() => show(untrack(index) - 1, -1)}>
          <Icon class="size-4" name="caret-left" />
        </Pressable>
        <Pressable class={buttonClass("media-navigation", "icon", "right-7 opacity-0 group-data-ready/lightbox:opacity-100")} data-dir="next" aria-label="Next image" onClick={() => show(untrack(index) + 1, 1)}>
          <Icon class="size-4" name="caret-right" />
        </Pressable>
        <div class="absolute bottom-5.5 z-[1] flex gap-1.5 rounded-xl bg-black/65 p-1.5 opacity-0 ring-1 ring-white/20 transition-opacity duration-200 group-data-ready/lightbox:opacity-100 *:[button]:size-11 *:[button]:overflow-hidden *:[button]:rounded-lg *:[button]:opacity-50 *:[button]:transition-opacity *:[button]:data-on:opacity-100 *:[button]:data-on:ring-2 *:[button]:data-on:ring-white [&_img]:block [&_img]:size-full [&_img]:object-cover" data-edge-fade="x">
          <For each={items} keyed={(entry) => entry.id}>
            {(entry, i) => (
              <Pressable data-on={i() === index() ? "" : undefined} aria-label={entry().name} aria-current={i() === index() ? "true" : undefined} onClick={() => show(untrack(i), untrack(i) > untrack(index) ? 1 : -1)}>
                <Show when={isImage(entry().name) && !failed()[entry().id]} fallback={<span class="grid size-full place-items-center bg-muted/60"><PierreEntryIcon pathValue={entry().name} class="m-auto size-3.5" /></span>}>
                  <img src={sourceOf(entry())} alt="" draggable={false} onError={() => fail(untrack(entry))} />
                </Show>
              </Pressable>
            )}
          </For>
        </div>
      </Show>
    </DialogBareContent>
    </Dialog>
  )
}

export function Lightbox() {
  return <Show when={opening()}>{(current) => <Viewer opening={current()} />}</Show>
}
