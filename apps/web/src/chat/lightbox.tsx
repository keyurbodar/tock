import { createSignal, For, onCleanup, Show, untrack } from "solid-js"
import { TextMorph } from "@tock/ui/text-morph"
import { Icon } from "@tock/ui/icon"
import { tokens } from "@tock/tokens"
import { animate, prefersReducedMotion } from "@tock/ui/motion"
import { render } from "@solidjs/web"
import { fileUrl, formatSize, isImage } from "./attachments"
import { FileBody, type View } from "./previews"
import { previewDelimiter, previewKind, renderedMode, type PreviewKind, type RenderedMode } from "./preview-kind"
import { MorphIcon } from "@tock/ui/morph-icon"
import { createAck } from "../lib/ack"
import { opening, setOpening, type LightboxItem, type Opening } from "./lightbox-state"

const d = tokens.motion.duration
const ease = tokens.motion.curve
const limit = tokens.limit
const px = (value: number) => value + "px"
const flip = (from: DOMRect, to: DOMRect) => "translate(" + (from.x - to.x) + "px, " + (from.y - to.y) + "px) scale(" + from.width / to.width + ", " + from.height / to.height + ")"
const slide = (dir: number) => "translateX(" + dir * tokens.size["lightbox-slide"] + "px) scale(" + tokens.motion.press + ")"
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

/** Warms the browser cache so the next arrow press lands on a decoded picture (as T3Code preloads neighbours). */
function preload(item: LightboxItem | undefined) {
  if (!item) return
  const img = new Image()
  img.src = fileUrl(item.id)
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
    const made = fetch(fileUrl(item.id), fresh ? { cache: "reload" } : undefined).then((response) => {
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
    const url = new URL(fileUrl(item.id), location.href).href
    // The card already downloaded it: the browser knows its size without asking again.
    const timing = performance.getEntriesByName(url).at(-1) as PerformanceResourceTiming | undefined
    if (timing?.decodedBodySize) return void setSizes((all) => ({ ...all, [item.id]: timing.decodedBodySize }))
    void fetch(fileUrl(item.id), { method: "HEAD" }).then(
      (response) => {
        setFound((all) => ({ ...all, [item.id]: response.ok }))
        const bytes = Number(response.headers.get("content-length"))
        if (bytes > 0) setSizes((all) => ({ ...all, [item.id]: bytes }))
        // A server that answers HEAD without a length: read the bytes once, after the open has played.
        else if (response.ok) setTimeout(() => void load(item), d["lightbox-open"])
      },
      () => undefined,
    )
  }

  const current = () => stage.lastElementChild as HTMLElement | null
  const zoomable = () => current() instanceof HTMLImageElement

  const apply = (instant = false) => {
    const img = current()
    if (!img) return
    const z = untrack(zoom)
    const w = (img.offsetWidth * (z - 1)) / 2
    const h = (img.offsetHeight * (z - 1)) / 2
    pan = { x: clamp(pan.x, w), y: clamp(pan.y, h) }
    img.style.transition = instant || prefersReducedMotion() ? "none" : ""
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
    if (doc?.classList.contains("tds-lightbox-previewable")) doc.dataset.view = next
  }

  /**
   * A picture smaller than the minimum box grows to it (crisp pixels when it is tiny), and a strip too thin to read
   * keeps its short side and scrolls along its long one instead of shrinking to a sliver.
   */
  const fitSmall = (img: HTMLImageElement, w = img.naturalWidth, h = img.naturalHeight) => {
    if (!w || !h) return
    const gutter = tokens.size["lightbox-nav-x"] + tokens.size["lightbox-nav"]
    const boxW = Math.min(tokens.size["lightbox-w"], innerWidth - gutter * 2)
    const boxH = Math.min(tokens.size["lightbox-h"], innerHeight - gutter * 3)
    const min = tokens.size["lightbox-min"]
    const fit = Math.min(1, boxW / w, boxH / h)
    if (Math.max(w, h) < min) {
      const grow = min / Math.max(w, h)
      img.style.width = px(w * grow)
      img.style.height = px(h * grow)
      if (Math.max(w, h) < tokens.size["lightbox-pixelated"]) img.dataset.pixelated = ""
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
      video.src = fileUrl(item.id)
      video.controls = true
      video.autoplay = true
      video.playsInline = true
      video.className = "tds-lightbox-picture tds-lightbox-video"
      video.onerror = () => fail(item)
      return video
    }
    if (named === "image") {
      const img = document.createElement("img")
      img.src = fileUrl(item.id)
      img.alt = item.name
      img.draggable = false
      img.className = "tds-lightbox-picture"
      // Paint it in the frame it is first composited in: the bytes are already in the cache from the card.
      img.decoding = "sync"
      // Whether the file is there decides the message ("unavailable" or "not a valid image"), so ask before saying.
      img.onerror = () =>
        void fetch(fileUrl(item.id), { method: "HEAD" }).then(
          (response) => (setFound((all) => ({ ...all, [item.id]: response.ok })), fail(item)),
          () => fail(item),
        )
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
    doc.className = "tds-lightbox-doc tds-lightbox-previewable"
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
                url={kind === "pdf" ? fileUrl(item.id) : url}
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
    if (next < 0 || next >= items.length) {
      animate(stage, [{ transform: "none" }, { transform: "translateX(" + dir * tokens.size["lightbox-bounce"] + "px)" }, { transform: "none" }], { duration: d.swap, easing: ease.std })
      return
    }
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
    if (old) {
      old.style.position = "absolute"
      animate(old, [{ opacity: 1, transform: old.style.transform || "none" }, { opacity: 0, transform: slide(-dir) }], { duration: d.layout, easing: ease.std }).onfinish = () => old.remove()
    }
    stage.append(img)
    animate(img, [{ opacity: 0, transform: slide(dir) }, { opacity: 1, transform: "none" }], { duration: d.swap, easing: ease.std })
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
    animate(veil, [{ opacity: 1 }, { opacity: 0 }], { duration: d["lightbox-fade"], fill: "forwards" })
    if (!img) return done()
    const settled = img.style.transform
    img.style.transform = ""
    if (!from.isConnected || untrack(index) !== start) {
      animate(img, [{ opacity: 1, transform: settled || "none" }, { opacity: 0, transform: "scale(" + tokens.motion.press + ")" }], { duration: d.exit, easing: ease.out, fill: "forwards" }).onfinish = done
      return
    }
    animate(img, [{ transform: settled || "none", transformOrigin: "50% 50%" }, { transform: flip(from.getBoundingClientRect(), img.getBoundingClientRect()), transformOrigin: "0 0", borderRadius: px(tokens.radius["lightbox-from"]) }], { duration: d["lightbox-close"], easing: ease.sheet, fill: "forwards" }).onfinish = done
  }

  const trap = (event: KeyboardEvent) => {
    const stops = [...root.querySelectorAll<HTMLElement>("button")]
    if (!stops.length) return
    const at = stops.indexOf(document.activeElement as HTMLElement)
    const next = event.shiftKey ? (at <= 0 ? stops.length - 1 : at - 1) : (at + 1) % stops.length
    stops[next]!.focus()
  }

  const onKey = (event: KeyboardEvent) => {
    const key = event.key
    const zoomed = untrack(zoom) > 1
    const step = limit["lightbox-pan"]
    const handled = (() => {
      if (key === "Escape") return close(), true
      if (key === "Tab") return trap(event), true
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
    if (event.button !== 0 || !(event.target as HTMLElement).closest("img.tds-lightbox-picture:not([data-long])")) return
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
        const begin = flip(from.getBoundingClientRect(), box)
        root.focus({ preventScroll: true })
        from.style.visibility = "hidden"
        animate(veil, [{ opacity: 0 }, { opacity: 1 }], { duration: d["lightbox-open"], easing: ease.sheet, fill: "forwards" })
        animate(img, [{ transform: begin, transformOrigin: "0 0", borderRadius: px(tokens.radius["lightbox-from"]) }, { transform: "none", transformOrigin: "0 0", borderRadius: px(tokens.radius.lightbox) }], { duration: d["lightbox-open"], easing: ease.sheet })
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
            animate(veil, [{ opacity: 0 }, { opacity: 1 }], { duration: d["lightbox-open"], easing: ease.sheet, fill: "forwards" })
            setReady(true)
          },
          { once: true },
        )
      }
      whenIdleOpen(() => (preload(items[start + 1]), preload(items[start - 1])))
    })
  }
  /** Neighbours warm after the open has played, so they never compete with the picture you clicked. */
  const whenIdleOpen = (fn: () => void) => setTimeout(fn, d["lightbox-open"])

  const item = () => items[index()]!
  // Download and Copy answer on their own buttons ("Saved", "Copied" with a check), not with a toast behind the viewer.
  const [downloaded, ackDownload] = createAck()
  const [copied, ackCopy] = createAck()
  const download = (button: Element) => {
    const current = untrack(item)
    const link = document.createElement("a")
    link.href = fileUrl(current.id)
    link.download = current.name
    link.click()
    ackDownload(button, "yes", "Saved " + current.name + " to Downloads")
  }
  const copy = async (button: Element) => {
    const current = untrack(item)
    const read = untrack(texts)[current.id]
    try {
      if (read) await navigator.clipboard.writeText(read.text)
      else {
        try {
          const blob = await (await fetch(fileUrl(current.id))).blob()
          await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })])
        } catch {
          await navigator.clipboard.writeText(new URL(fileUrl(current.id), location.href).href)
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
    <div
      ref={mount}
      class="tds-lightbox"
      data-material="solid"
      tabindex="-1"
      role="dialog"
      aria-modal="true"
      aria-label={item().name}
      data-ready={ready() && !closing() ? "" : undefined}
      data-zoomed={zoom() > 1 ? "" : undefined}
      data-failed={failed()[item().id] ? "" : undefined}
      onClick={(event) => {
        if (!(event.target as HTMLElement).closest("button, .tds-lightbox-stage")) close()
      }}
    >
      <div ref={veil} class="tds-lightbox-scrim tds-backdrop" aria-hidden="true" />
      <div class="tds-lightbox-bar">
        <b>{item().name}</b>
        <em class="num">
          <Show when={items.length > 1}>
            <span class="tds-lightbox-count" aria-live="polite" aria-atomic="true">
              <TextMorph value={index() + 1 + " of " + items.length} mode="calm" />
            </span>
          </Show>
          <Show when={sizes()[item().id]}>{(bytes) => <span><TextMorph value={formatSize(bytes())} mode="calm" /></span>}</Show>
          <Show when={pages()[item().id]}>{(count) => <span>{count() === 1 ? "1 page" : count() + " pages"}</span>}</Show>
          <Show when={dims()[item().id]}>{(size) => <span data-dims="">{size()}</span>}</Show>
        </em>
        <Show when={!failed()[item().id] && toggle(item().id)}>
          {(labels) => (
          <div class="tds-lightbox-views tds-over" role="group" aria-label="View">
            <button type="button" aria-label="Preview" title={labels().preview} aria-pressed={view() === "preview" ? "true" : "false"} onClick={() => choose("preview")}>
              <Icon name="eye" size="chip" />
              <span>{labels().name}</span>
            </button>
            <button type="button" aria-label="Source" title={labels().source} aria-pressed={view() === "source" ? "true" : "false"} onClick={() => choose("source")}>
              <Icon name="code" size="chip" />
              <span>Source</span>
            </button>
          </div>
          )}
        </Show>
        <button type="button" class="tds-lightbox-button tds-over" data-action="download" data-ack={downloaded()} aria-label={downloaded() ? "Saved" : "Download"} onClick={(event) => download(event.currentTarget)}>
          <MorphIcon name={downloaded() ? "check" : "download-simple"} size="menu" />
          <span><TextMorph value={downloaded() ? "Saved" : "Download"} mode="calm" /></span>
        </button>
        <button type="button" class="tds-lightbox-button tds-over" data-action="copy" data-ack={copied()} aria-label={copied() === "yes" ? "Copied" : "Copy"} title={texts()[item().id]?.truncated ? "Copy preview" : texts()[item().id] ? "Copy contents" : "Copy file"} onClick={(event) => void copy(event.currentTarget)}>
          <MorphIcon name={copied() === "yes" ? "check" : "copy"} size="menu" />
          <span><TextMorph value={copied() === "yes" ? "Copied" : copied() === "no" ? "Couldn’t copy" : "Copy"} mode="calm" /></span>
        </button>
        <button type="button" class="tds-lightbox-button tds-over" data-action="close" aria-label="Close" onClick={() => close()}>
          <Icon name="x" size="menu" />
        </button>
      </div>
      <div
        ref={(el) => {
          stage = el
          el.addEventListener("wheel", onWheel, { passive: false })
        }}
        class="tds-lightbox-stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onClick={onStageClick}
      />
      <Show when={isImage(item().name) && !failed()[item().id]}>
        <div class="tds-lightbox-zoom tds-over" role="group" aria-label="Zoom">
          <button type="button" aria-label="Zoom out" disabled={zoom() <= 1} onClick={() => zoomTo(untrack(zoom) / limit["zoom-step"])}>
            <Icon name="minus" size="chip" />
          </button>
          <span class="num"><TextMorph value={Math.round(zoom() * 100) + "%"} mode="calm" /></span>
          <button type="button" aria-label="Zoom in" onClick={() => zoomTo(untrack(zoom) * limit["zoom-step"])}>
            <Icon name="plus" size="chip" />
          </button>
          <button type="button" data-preset="" aria-pressed={zoom() === 1 ? "true" : "false"} onClick={() => zoomTo(1)}>100%</button>
          <button type="button" data-preset="" aria-pressed={zoom() === 2 ? "true" : "false"} onClick={() => zoomTo(2)}>200%</button>
          <button type="button" aria-label="Reset zoom" onClick={() => zoomTo(1)}>
            <Icon name="arrow-counter-clockwise" size="chip" />
          </button>
        </div>
      </Show>
      <Show when={failed()[item().id]}>
        <div class="tds-lightbox-failed" role="alert">
          <span class="tds-lightbox-failed-glyph"><Icon name={isImage(item().name) ? "image" : "file"} size="menu" /></span>
          <p>{failed()[item().id]}</p>
          <button type="button" class="tds-lightbox-button tds-over" data-action="retry" onClick={() => retry()}>Try again</button>
        </div>
      </Show>
      <Show when={items.length > 1}>
        <button type="button" class="tds-lightbox-nav tds-over" data-dir="prev" aria-label="Previous image" onClick={() => show(untrack(index) - 1, -1)}>
          <Icon name="caret-left" size="lightbox-nav" />
        </button>
        <button type="button" class="tds-lightbox-nav tds-over" data-dir="next" aria-label="Next image" onClick={() => show(untrack(index) + 1, 1)}>
          <Icon name="caret-right" size="lightbox-nav" />
        </button>
        <div class="tds-lightbox-film tds-over" data-edge-fade="x">
          <For each={items} keyed={(entry) => entry.id}>
            {(entry, i) => (
              <button type="button" data-on={i() === index() ? "" : undefined} aria-label={entry().name} aria-current={i() === index() ? "true" : undefined} onClick={() => show(untrack(i), untrack(i) > untrack(index) ? 1 : -1)}>
                <Show when={isImage(entry().name) && !failed()[entry().id]} fallback={<span class="tds-lightbox-film-doc">{entry().name.split(".").pop()?.toUpperCase()}</span>}>
                  <img src={fileUrl(entry().id)} alt="" draggable={false} onError={() => fail(untrack(entry))} />
                </Show>
              </button>
            )}
          </For>
        </div>
      </Show>
    </div>
  )
}

export function Lightbox() {
  return <Show when={opening()}>{(current) => <Viewer opening={current()} />}</Show>
}
