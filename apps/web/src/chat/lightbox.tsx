import { PierreEntryIcon } from "~/components/chat/PierreEntryIcon"
import { limits } from "~/lib/limits"
import { createSignal, For, onCleanup, Show, untrack } from "solid-js"
import { Icon } from "~/components/ui/icon"
import { behavior } from "~/lib/behavior"
import { buttonClass, Pressable } from "~/components/ui/button"
import { Dialog, DialogBareContent } from "~/components/ui/dialog"
import { render } from "@solidjs/web"
import { fileUrl, isImage } from "./attachments"
import { formatAttachmentSize } from "@tock/client/chat/attachmentFormat"
import { AttachmentImage } from "~/components/chat/AttachmentImage"
import { AttachmentFilePreview } from "~/components/files/AttachmentFilePreview"
import { previewDelimiter, previewKind, renderedMode } from "./preview-kind"
import { createAck } from "../lib/ack"
import { writeBlobToClipboard, writeTextToClipboard } from "~/components/ui/copy"
import { closeLightbox, opening, type LightboxItem, type Opening } from "./lightbox-state"
import { MiddleTruncate } from "~/components/ui/middle-truncate"
import { ease, speed } from "~/lib/motion"
import { lockAxis } from "~/lib/gesture"
import { createVelocityTracker, projectDistance, rubberBand } from "~/components/ui/gesture"

/** Work that waits for the viewer to be on screen (neighbour preloads), two frames on. */
const whenIdleOpen = (fn: () => void) => requestAnimationFrame(() => requestAnimationFrame(fn))

/** A picture on the stage: zooms on click (a double tap on touch), drags when zoomed (the stage carries data-dragging while it drags). */
const PICTURE = "cursor-zoom-in touch-none group-data-zoomed/lightbox:cursor-grab group-data-dragging/stage:cursor-grabbing"

/** How fast a thrown picture slows, per ms (a scroll view's rate): a flick pages even when the drag itself was short. */
const THROW_RATE = 0.998

const limit = limits
const LB = behavior.lightbox
const px = (value: number) => value + "px"
const clamp = (value: number, max: number) => Math.min(max, Math.max(-max, value))

/** An acknowledgement's check lands with a small scale and fade; the label beside it keeps its widest width. */
const ACK_ICON = "size-4 transition-[scale,opacity] duration-snap ease-out starting:scale-50 starting:opacity-0"
const LABELS = "inline-grid *:col-start-1 *:row-start-1"
const COPY_LABELS = [
  { state: undefined, text: "Copy" },
  { state: "yes", text: "Copied" },
  { state: "no", text: "Couldn’t copy" },
] as const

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
  /**
   * What each slide on the stage owns: its render root, its blob URL, its observers. A slide that leaves the stage (a
   * page to another file, a retry) gives them up then, not when the whole viewer closes: paging through a long set
   * would otherwise keep every past slide's component tree and bytes alive.
   */
  const slides = new Map<HTMLElement, (() => void)[]>()
  const drop = (slide: Element | null | undefined) => {
    if (!(slide instanceof HTMLElement)) return
    slides.get(slide)?.forEach((dispose) => dispose())
    slides.delete(slide)
  }
  const [index, setIndex] = createSignal(start)
  const [ready, setReady] = createSignal(false)
  const [closing, setClosing] = createSignal(false)
  const [zoom, setZoom] = createSignal(1)
  const [failed, setFailed] = createSignal<Record<string, string>>({})
  const [sizes, setSizes] = createSignal<Record<string, number>>({})
  const [found, setFound] = createSignal<Record<string, boolean>>({})
  const [pages, setPages] = createSignal<Record<string, number>>({})
  const [texts, setTexts] = createSignal<Record<string, { text: string; truncated: boolean }>>({})
  const [dims, setDims] = createSignal<Record<string, string>>({})
  const fail = (item: LightboxItem, message?: string) => setFailed((all) => ({ ...all, [item.id]: message ?? failure(item.name, untrack(found)[item.id]) }))
  let root!: HTMLDivElement
  let stage!: HTMLDivElement
  let veil!: HTMLDivElement
  let pan = { x: 0, y: 0 }
  let drag: { id: number; x: number; y: number; panX: number; panY: number; touch: boolean; moved: boolean; axis: "x" | "y" | undefined } | undefined

  /** Each file is fetched once; its bytes feed the size chip, the type check and the preview. */
  const blobs = new Map<string, Promise<Blob>>()
  const load = (item: LightboxItem, fresh = false) => {
    const known = blobs.get(item.id)
    if (known && !fresh) return known
    const made = fetch(sourceOf(item), { ...(fresh ? { cache: "reload" } : {}), signal: AbortSignal.timeout(15_000) }).then((response) => {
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

  /** The picture's laid-out size, read when it lands or zooms, never per move. */
  let size = { w: 0, h: 0 }
  const measure = () => {
    const img = current()
    size = img ? { w: img.offsetWidth, h: img.offsetHeight } : { w: 0, h: 0 }
  }
  const bounds = () => ({ x: (size.w * (untrack(zoom) - 1)) / 2, y: (size.h * (untrack(zoom) - 1)) / 2 })
  const settle = () => `transform ${speed("snap")}ms ${ease("out")}`
  const paint = (x: number, y: number, animate: boolean) => {
    const img = current()
    if (!img) return
    const z = untrack(zoom)
    img.style.transition = animate ? settle() : "none"
    img.style.transform = z === 1 && x === 0 && y === 0 ? "" : "translate(" + x + "px, " + y + "px) scale(" + z + ")"
  }
  /** Keys, arrows, drags and the wheel land at once; a click zoom and a settle after a drag move at --cds-dur-snap. */
  const apply = (instant = true) => {
    const edge = bounds()
    pan = { x: clamp(pan.x, edge.x), y: clamp(pan.y, edge.y) }
    paint(pan.x, pan.y, !instant)
  }
  /** Past an edge the picture follows with resistance (iOS's rubber band) instead of stopping dead. */
  const band = (value: number, max: number, dimension: number) => (value > max ? max + rubberBand(value - max, dimension) : value < -max ? -max - rubberBand(-max - value, dimension) : value)

  /** Zooms around a viewport point, so what is under the pointer stays under it. */
  const zoomTo = (next: number, at?: { x: number; y: number }, animate = false) => {
    const img = current()
    if (!img || !zoomable()) return
    const z = untrack(zoom)
    const clamped = Math.min(limit["zoom-max"], Math.max(1, next))
    if (clamped === z) return
    if (z === 1) measure()
    const box = stage.getBoundingClientRect()
    const px0 = at ? at.x - (box.x + box.width / 2) : 0
    const py0 = at ? at.y - (box.y + box.height / 2) : 0
    pan = clamped === 1 ? { x: 0, y: 0 } : { x: px0 - ((px0 - pan.x) * clamped) / z, y: py0 - ((py0 - pan.y) * clamped) / z }
    setZoom(clamped)
    apply(!animate)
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
      const own: (() => void)[] = []
      own.push(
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
      slides.set(img, own)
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
    // t3code:components/ui/dialog-styles.ts DIALOG_POPUP_CLASS (rounded-2xl, its border swapped for shadow-lg) around files/AttachmentFilePreview.tsx's body (flex min-h-0 flex-1 flex-col overflow-hidden bg-page); the sizes are the lightbox's own.
    doc.className = "relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl bg-page text-primary shadow-lg w-[min(760px,calc(100vw-152px))] h-[min(700px,calc(100dvh-192px))] data-[kind=html]:w-[min(1080px,calc(100vw-152px))] data-[kind=pdf]:w-[min(1080px,calc(100vw-152px))] data-[kind=font]:w-[min(1080px,calc(100vw-152px))] data-[kind=archive]:w-[min(1080px,calc(100vw-152px))] data-[kind=mermaid]:w-[min(1080px,calc(100vw-152px))] data-[mode=table]:w-[min(1080px,calc(100vw-152px))] data-[kind=audio]:h-auto in-data-narrow:w-[calc(100vw-32px)]"
    doc.dataset.previewable = ""
    doc.dataset.kind = named
    const own: (() => void)[] = []
    slides.set(doc, own)
    void load(item, fresh).then(
      (blob) => {
        // The slide left the stage while its bytes loaded: nothing to mount, and no URL to mint.
        if (!slides.has(doc)) return
        const kind = previewKind(item.name, blob.type)
        const delimiter = previewDelimiter(item.name, blob.type)
        const mode = renderedMode(kind, delimiter)
        doc.dataset.kind = kind
        if (mode) doc.dataset.mode = mode
        const url = URL.createObjectURL(blob)
        own.push(() => URL.revokeObjectURL(url))
        // t3code's AttachmentFilePreview owns the document: its subheader carries the name, size and actions, its body
        // the format's preview. The viewer's dark bar steps aside for it.
        own.push(
          render(
            () => (
              <AttachmentFilePreview
                name={item.name}
                sizeBytes={blob.size}
                blob={blob}
                url={kind === "pdf" ? sourceOf(item) : url}
                onClose={() => close()}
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
    const old = current()
    old?.replaceWith(next)
    drop(old)
  }

  /** Pages to another file; after a swipe the new one carries on from where the finger let go. */
  const show = (next: number, dir: -1 | 1, from?: number) => {
    if (untrack(closing)) return
    if (next < 0 || next >= items.length) return
    if (next === untrack(index)) return
    const old = current()
    const img = picture(items[next]!)
    pan = { x: 0, y: 0 }
    setZoom(1)
    setIndex(next)
    delete stage.dataset.edgeFade
    stage.scrollTo(0, 0)
    preload(items[next + dir])
    stage.append(img)
    old?.remove()
    drop(old)
    if (from !== undefined) slide(img, "translateX(" + (from + dir * stage.clientWidth) + "px)")
  }

  const close = () => {
    if (untrack(closing)) return
    setClosing(true)
    const img = current()
    const done = () => {
      if (from) from.style.visibility = ""
      closeLightbox()
      if (from?.isConnected) from.focus({ preventScroll: true, focusVisible: returnFocusVisible } as FocusOptions)
    }
    // t3code's expanded preview closes at once; so does this one.
    if (veil) veil.style.opacity = "0"
    img?.remove()
    drop(img)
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
  // A click into a previewed page or PDF hands it focus, and it keeps it: taking focus back on every blur made the
  // preview unusable (no typing, no keyboard scrolling, no selection). The close button and the veil still close.
  onCleanup(() => {
    mounted.forEach((dispose) => dispose())
    for (const own of slides.values()) own.forEach((dispose) => dispose())
    slides.clear()
    stage?.removeEventListener("wheel", onWheel)
  })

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

  /**
   * Pointers on the stage. One pointer pans a zoomed picture, and at 100% it swipes between files once lockAxis says x,
   * or pulls the picture down to close once it says y. Two pointers pinch. A click zooms with a mouse; on touch only a
   * double tap does. Every move tracks the finger 1:1; a release pages, closes or settles back at --cds-dur-snap.
   */
  const pointers = new Map<number, { x: number; y: number }>()
  let pinch: { dist: number; zoom: number } | undefined
  let lastTap: { at: number; x: number; y: number } | undefined
  const velocity = { x: createVelocityTracker(), y: createVelocityTracker() }
  const spread = () => {
    const [a, b] = [...pointers.values()]
    return { dist: Math.hypot(a!.x - b!.x, a!.y - b!.y), mid: { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 } }
  }
  const slide = (img: HTMLElement, from: string, opacity?: { veil: number }) => {
    img.animate([{ transform: from }, { transform: "none" }], { duration: speed("snap"), easing: ease("out") })
    if (opacity) veil.style.opacity = String(opacity.veil)
  }

  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || !(event.target as HTMLElement).closest("img[data-picture]:not([data-long])")) return
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    stage.setPointerCapture(event.pointerId)
    if (pointers.size === 2 && zoomable()) {
      if (drag) current()!.style.transform = ""
      pinch = { dist: spread().dist, zoom: untrack(zoom) }
      drag = undefined
      return
    }
    if (pointers.size > 1) return
    measure()
    velocity.x.reset()
    velocity.y.reset()
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y, touch: event.pointerType !== "mouse", moved: false, axis: undefined }
  }
  const onPointerMove = (event: PointerEvent) => {
    if (!pointers.has(event.pointerId)) return
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (pinch && pointers.size === 2) {
      const { dist, mid } = spread()
      return zoomTo(pinch.zoom * (dist / pinch.dist), mid)
    }
    if (!drag || drag.id !== event.pointerId) return
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    velocity.x.add(event.timeStamp, event.clientX)
    velocity.y.add(event.timeStamp, event.clientY)
    if (!drag.moved && Math.hypot(dx, dy) < limit["lightbox-drag-slop"]) return
    drag.moved = true
    stage.dataset.dragging = ""
    const img = current()
    if (!img) return
    if (untrack(zoom) > 1) {
      const edge = bounds()
      pan = { x: drag.panX + dx, y: drag.panY + dy }
      return paint(band(pan.x, edge.x, size.w), band(pan.y, edge.y, size.h), false)
    }
    drag.axis ??= lockAxis(dx, dy)
    img.style.transition = "none"
    if (drag.axis === "x") {
      const end = (dx > 0 && untrack(index) === 0) || (dx < 0 && untrack(index) === items.length - 1)
      img.style.transform = "translateX(" + (end ? Math.sign(dx) * rubberBand(Math.abs(dx), stage.clientWidth) : dx) + "px)"
    }
    if (drag.axis === "y") {
      img.style.transform = "translateY(" + dy + "px)"
      veil.style.transition = "none"
      veil.style.opacity = String(Math.max(0, 1 - Math.abs(dy) / (innerHeight / 2)))
    }
  }
  const onPointerUp = (event: PointerEvent) => {
    if (!pointers.delete(event.pointerId)) return
    if (stage.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId)
    if (pinch) {
      if (pointers.size === 0) pinch = undefined
      return
    }
    if (!drag || drag.id !== event.pointerId) return
    const held = drag
    drag = undefined
    delete stage.dataset.dragging
    const dx = event.clientX - held.x
    const dy = event.clientY - held.y
    const img = current()
    veil.style.transition = ""
    if (!held.moved) {
      if (!held.touch || !zoomable()) return
      const now = event.timeStamp
      const twice = lastTap && now - lastTap.at < behavior.doubleTapMs && Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) < limit["lightbox-drag-slop"] * 4
      lastTap = twice ? undefined : { at: now, x: event.clientX, y: event.clientY }
      if (twice) zoomTo(untrack(zoom) > 1 ? 1 : limit["zoom-toggle"], { x: event.clientX, y: event.clientY }, true)
      return
    }
    swallowClick = true
    if (!img) return
    if (untrack(zoom) > 1) return apply(false)
    if (held.axis === "x") {
      const thrown = dx + projectDistance(velocity.x.velocity(event.timeStamp), THROW_RATE)
      const dir = thrown < 0 ? 1 : -1
      const next = untrack(index) + dir
      if (Math.abs(thrown) > stage.clientWidth / 2 && next >= 0 && next < items.length) return show(next, dir, dx)
      img.style.transform = ""
      return slide(img, "translateX(" + dx + "px)")
    }
    if (held.axis === "y") {
      const thrown = dy + projectDistance(velocity.y.velocity(event.timeStamp), THROW_RATE)
      if (Math.abs(thrown) > innerHeight / 4) return close()
      img.style.transform = ""
      slide(img, "translateY(" + dy + "px)", { veil: 1 })
    }
  }
  /** A drag or a pinch ends in a click the stage must not read as a zoom. */
  let swallowClick = false
  const onStageClick = (event: MouseEvent) => {
    if (swallowClick) return void (swallowClick = false)
    if (event.detail === 0 || !zoomable() || (event as PointerEvent).pointerType === "touch") return
    zoomTo(untrack(zoom) > 1 ? 1 : limit["zoom-toggle"], { x: event.clientX, y: event.clientY }, true)
  }

  /**
   * Opening is instant: the picture appears at once over its card (t3code's instant open), in the very next frame. It no longer waits for a full decode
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
      // Anything with no size yet (a picture not cached, a document still loading) appears the moment it has one; one that
      // fails or loads slowly still reveals the veil and close bar within lightbox.revealMs instead of ever appearing blank.
      if (!grow()) {
        const reveal = () => {
          if (grown) return
          grown = true
          watch.disconnect()
          clearTimeout(revealTimer)
          root.focus({ preventScroll: true })
          veil.style.opacity = "1"
          setReady(true)
        }
        const watch = new ResizeObserver(() => grow() && (watch.disconnect(), clearTimeout(revealTimer)))
        watch.observe(img)
        const revealTimer = setTimeout(reveal, LB.revealMs)
        mounted.push(() => {
          watch.disconnect()
          clearTimeout(revealTimer)
        })
        img.addEventListener("error", reveal, { once: true })
      }
      whenIdleOpen(() => (preload(items[start + 1]), preload(items[start - 1])))
    })
  }

  const item = () => items[index()]!
  /** A picture or clip keeps the viewer's own chrome; every other kind is t3code's file surface, which brings its own. */
  const isDocument = () => {
    const kind = previewKind(item().name)
    return kind !== "image" && kind !== "video"
  }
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
        if (!(event.target as HTMLElement).closest("button, [data-picture], [data-previewable], [role=group]")) close()
      }}
    >
      <div ref={veil} class="absolute inset-0 -z-10 bg-scrim-veil opacity-0 transition-opacity duration-snap ease-out will-change-[opacity] [contain:strict]" aria-hidden="true" />
      <Show when={!isDocument()}>
      <div class="absolute inset-x-6 top-5 z-[1] flex items-center gap-2 opacity-0 transition-opacity duration-snap group-data-ready/lightbox:opacity-100 in-data-narrow:inset-x-4 in-data-narrow:gap-1.5">
        <MiddleTruncate text={item().name} class="min-w-0 font-semibold text-body text-on-scrim" />
        <em class="me-auto flex shrink-0 gap-2.5 text-on-scrim-muted text-caption not-italic tabular-nums in-data-narrow:gap-1.5 in-data-narrow:[&>span:not([data-count])]:hidden">
          <Show when={items.length > 1}>
            <span data-count="" aria-live="polite" aria-atomic="true">
              {index() + 1 + " of " + items.length}
            </span>
          </Show>
          <Show when={sizes()[item().id]}>{(bytes) => <span>{formatAttachmentSize(bytes())}</span>}</Show>
          <Show when={pages()[item().id]}>{(count) => <span>{count() === 1 ? "1 page" : count() + " pages"}</span>}</Show>
          <Show when={dims()[item().id]}>{(size) => <span data-dims="">{size()}</span>}</Show>
        </em>
        <Pressable class={buttonClass("media-close", "sm", "flex-none rounded-full in-data-narrow:size-8 in-data-narrow:px-0 in-data-narrow:*:[span]:hidden")} data-action="download" data-ack={downloaded()} aria-label={downloaded() ? "Saved" : "Download"} onClick={(event) => download(event.currentTarget)}>
          <Show when={downloaded()} fallback={<Icon class="size-4" name="download-simple" />}>
            <Icon class={ACK_ICON} name="check" />
          </Show>
          <span class={LABELS}>
            <span class={downloaded() ? "invisible" : undefined}>Download</span>
            <span class={downloaded() ? undefined : "invisible"} aria-hidden={downloaded() ? undefined : "true"}>Saved</span>
          </span>
        </Pressable>
        <Pressable class={buttonClass("media-close", "sm", "flex-none rounded-full in-data-narrow:size-8 in-data-narrow:px-0 in-data-narrow:*:[span]:hidden")} data-action="copy" data-ack={copied()} aria-label={copied() === "yes" ? "Copied" : "Copy"} title={texts()[item().id]?.truncated ? "Copy preview" : texts()[item().id] ? "Copy contents" : "Copy file"} onClick={(event) => void copy(event.currentTarget)}>
          <Show when={copied() === "yes"} fallback={<Icon class="size-4" name="copy" />}>
            <Icon class={ACK_ICON} name="check" />
          </Show>
          <span class={LABELS}>
            <For each={COPY_LABELS}>{(label) => <span class={label.state === copied() ? undefined : "invisible"} aria-hidden={label.state === copied() ? undefined : "true"}>{label.text}</span>}</For>
          </span>
        </Pressable>
        <Pressable class={buttonClass("media-close", "icon", "flex-none rounded-full")} data-action="close" aria-label="Close" onClick={() => close()}>
          <Icon class="size-4" name="x" />
        </Pressable>
      </div>
      </Show>
      <div
        ref={(el) => {
          stage = el
          el.addEventListener("wheel", onWheel, { passive: false })
        }}
        data-stage=""
        class="group/stage relative grid max-h-[calc(100dvh-160px)] max-w-[calc(100vw-64px)] place-items-center group-data-failed/lightbox:[&>:last-child]:invisible [&>img]:block [&>img]:max-h-[min(700px,calc(100dvh-(--spacing(48))))] [&>img]:max-w-[min(1080px,calc(100vw-(--spacing(32))))] [&>img]:rounded-lg [&>img]:shadow-lg [&>img]:select-none [&>video]:block [&>video]:max-h-[min(700px,calc(100dvh-(--spacing(48))))] [&>video]:max-w-[min(1080px,calc(100vw-(--spacing(32))))] [&>video]:rounded-lg [&>video]:shadow-lg"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onClick={onStageClick}
      />
      <Show when={isImage(item().name) && !failed()[item().id]}>
        <div class="absolute bottom-4 left-4 z-[1] flex items-center gap-0.5 rounded-xl bg-scrim-control p-1 opacity-0 transition-opacity duration-snap group-data-ready/lightbox:opacity-100 *:[button]:relative *:[button]:hit-coarse *:[button]:grid *:[button]:h-7 *:[button]:min-w-7 *:[button]:place-items-center *:[button]:rounded-md *:[button]:px-2 *:[button]:text-on-scrim-muted *:[button]:text-body *:[button]:hover:bg-on-scrim-wash *:[button]:hover:text-on-scrim *:[button]:aria-pressed:text-on-scrim *:[button]:disabled:opacity-40 *:[span]:min-w-11 *:[span]:text-center *:[span]:text-body *:[span]:text-on-scrim-muted *:[span]:tabular-nums" role="group" aria-label="Zoom">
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
        <div class="absolute flex max-w-[calc(100vw-(--spacing(16)))] flex-col items-center gap-3 text-center text-body text-on-scrim-muted" role="alert">
          <span class="grid size-10 place-items-center rounded-lg bg-on-scrim-wash text-on-scrim-muted"><Icon class="size-4" name={isImage(item().name) ? "image" : "file"} /></span>
          <p>{failed()[item().id]}</p>
          <Pressable class={buttonClass("media-close", "sm", "rounded-full text-on-scrim")} data-action="retry" onClick={() => retry()}>Try again</Pressable>
        </div>
      </Show>
      <Show when={items.length > 1}>
        <Pressable class={buttonClass("media-navigation", "icon", "left-7 opacity-0 group-data-ready/lightbox:opacity-100")} data-dir="prev" aria-label="Previous image" onClick={() => show(untrack(index) - 1, -1)}>
          <Icon class="size-4" name="caret-left" />
        </Pressable>
        <Pressable class={buttonClass("media-navigation", "icon", "right-7 opacity-0 group-data-ready/lightbox:opacity-100")} data-dir="next" aria-label="Next image" onClick={() => show(untrack(index) + 1, 1)}>
          <Icon class="size-4" name="caret-right" />
        </Pressable>
        <div class="absolute bottom-5.5 z-[1] flex max-w-[calc(100vw-(--spacing(8)))] gap-1.5 overflow-x-auto overscroll-x-contain rounded-xl bg-scrim-control p-1.5 [scrollbar-width:none] *:[button]:flex-none opacity-0 transition-opacity duration-snap group-data-ready/lightbox:opacity-100 *:[button]:relative *:[button]:hit-coarse *:[button]:size-11 *:[button]:overflow-hidden *:[button]:rounded-lg *:[button]:opacity-50 *:[button]:transition-opacity *:[button]:data-on:opacity-100 *:[button]:data-on:ring-2 *:[button]:data-on:ring-on-scrim [&_img]:block [&_img]:size-full [&_img]:object-cover" data-edge-fade="x">
          <For each={items} keyed={(entry) => entry.id}>
            {(entry, i) => (
              <Pressable data-on={i() === index() ? "" : undefined} aria-label={entry().name} aria-current={i() === index() ? "true" : undefined} onClick={() => show(untrack(i), untrack(i) > untrack(index) ? 1 : -1)}>
                <Show when={isImage(entry().name) && !failed()[entry().id]} fallback={<span class="grid size-full place-items-center bg-fill-card"><PierreEntryIcon pathValue={entry().name} class="m-auto size-3.5" /></span>}>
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
