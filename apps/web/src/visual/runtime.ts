// oxlint-disable tock/no-values, tock/no-animate -- the visual frame runtime is serialised into a sandboxed iframe that has no packages; its CSS and animations are written here on purpose
/**
 * The runtime inside a visual's sandboxed frame. The host owns everything around the drawing: the title row, even
 * spacing, the display pieces (app-stat, app-table, app-legend), state from the ui-sdk controls the model composes, hover (series dimming and one tooltip per label), tweened redraws and the bridge out. visualRuntime is
 * serialised into the frame, so it must stay self-contained: no imports, no closures over module scope.
 */

/** Values the host hands the frame: the title row and the motion timings from tokens. */
export interface VisualConfig {
  readonly title: string
  readonly expandable: boolean
  readonly tween: number
  readonly fade: number
  readonly ease: string
  /** The reader asked for reduced motion: redraws and fades land at once. */
  readonly reduced: boolean
  /** Control values saved from an earlier visit (or an earlier version of this visual), restored on load. */
  readonly saved?: Readonly<Record<string, unknown>>
}

/** The frame's base sheet. Only theme variables: the host sets them from Tock's tokens on :root. */
export const VISUAL_CSS = "*,*::before,*::after{box-sizing:border-box}html{padding:0 var(--bleed);color-scheme:dark;background:transparent;-webkit-text-size-adjust:100%}body{margin:0;padding:2px 0 4px;background:transparent;color:var(--text);font:13px/1.5 var(--font);-webkit-font-smoothing:antialiased;overflow:hidden}body>*+*{margin-top:16px}body>*{max-width:100%}body>app-stat{display:flex}svg,canvas,img{display:block;max-width:100%}svg{overflow:visible;font-family:var(--font);touch-action:pan-y}svg text{font-family:var(--mono)}svg text:not([fill]){fill:var(--faint)}svg text:not([font-size]){font-size:11px}p{margin:0;color:var(--muted);font-size:12.5px;line-height:1.55}h1,h2,h3,h4{margin:0;font-weight:500;font-size:13px;color:var(--text)}div:has(>app-stat){display:flex;flex-wrap:wrap;gap:12px 32px}div:has(>ui-select,>ui-slider,>ui-button,>ui-number-input,>ui-input,>ui-combobox,>label>ui-switch,>label>ui-checkbox){display:flex;flex-wrap:wrap;align-items:flex-end;gap:12px 20px}div>ui-slider{flex:1 1 160px;min-width:140px;max-width:280px}div>ui-select,div>ui-slider,div>ui-number-input{display:flex;flex-direction:column;gap:6px}ui-select-label,ui-slider-label,ui-slider-value{color:var(--muted);font-size:12px}.vx-head{display:flex;align-items:center;gap:12px;min-height:28px}.vx-title{flex:1;min-width:0;color:var(--muted);font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.vx-expand{display:grid;place-items:center;width:24px;height:24px;border:0;border-radius:var(--radius-sm);background:transparent;color:var(--faint);cursor:pointer;opacity:0;transition:opacity var(--dur) var(--ease),background-color var(--dur) var(--ease)}body:hover .vx-expand,.vx-expand:focus-visible{opacity:1}.vx-expand:hover{background:var(--surface);color:var(--text)}button{font:inherit;color:inherit}:focus{outline:none}:focus-visible{outline:1.5px solid var(--accent);outline-offset:2px}.vx-label{display:block;margin-bottom:6px;color:var(--muted);font-size:12px}.vx-head app-stat{display:inline-flex;flex-direction:column;gap:2px;min-width:72px}.vx-stat-label{color:var(--muted);font-size:12px}.vx-stat-value{color:var(--text);font-size:20px;font-weight:500;line-height:1.25;font-variant-numeric:tabular-nums;letter-spacing:-.01em}.vx-roll{display:inline-block;height:1lh;overflow:hidden;vertical-align:top}.vx-roll>span{display:flex;flex-direction:column}:where([data-slot=button],[data-slot=select-trigger],[data-slot=input-group],[data-slot=number-input-group],[data-slot=slider-track]){border:0;background:var(--surface)}:where([data-slot=slider-indicator]){background:var(--accent)}:where([data-slot=slider-thumb]){border:0;border-radius:50%;background:var(--accent)}.vx-stat-delta{font-size:12px;font-variant-numeric:tabular-nums}.vx-stat-delta[data-tone=up]{color:var(--positive)}.vx-stat-delta[data-tone=down]{color:var(--negative)}.vx-stat-note{color:var(--faint);font-size:11.5px}app-table{display:block;overflow-x:auto}app-table table{width:100%;border-collapse:collapse;font-size:12.5px}app-table th{height:28px;padding:0 12px 0 0;color:var(--faint);font-weight:400;font-size:11.5px;text-align:left;border-bottom:1px solid var(--border)}app-table td{height:32px;padding:0 12px 0 0;border-bottom:1px solid var(--grid);white-space:nowrap}app-table tr:last-child td{border-bottom:0}app-table [data-align=end]{text-align:right;padding-right:0;font-variant-numeric:tabular-nums}app-table tbody tr{transition:background-color var(--dur) var(--ease)}app-table tbody tr:hover{background:var(--grid)}app-legend{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:12px;color:var(--muted)}.vx-key{display:inline-flex;align-items:center;gap:6px;cursor:default}.vx-swatch{width:8px;height:8px;border-radius:2px}[data-series],[data-label]{transition:opacity var(--dur) var(--ease),fill-opacity var(--dur) var(--ease),stroke-width var(--dur) var(--ease)}.vx-off{opacity:.3}:is(rect,path[fill-opacity]).vx-off{opacity:.6}[data-hot]{fill-opacity:.9}circle[data-hot]{r:4px;stroke:var(--bg);stroke-width:2;fill-opacity:1}.vx-guide{stroke:var(--border);stroke-width:1;pointer-events:none}.vx-dot{stroke:var(--bg);stroke-width:2;pointer-events:none}@media (prefers-reduced-motion:reduce){*{transition:none!important}}"

export function visualRuntime(cfg: VisualConfig) {
  type Listener = (state: Record<string, unknown>, name: string) => void
  const doc = document
  const state: Record<string, unknown> = {}
  const listeners: Listener[] = []
  const reflectors = new WeakMap<Element, (value: unknown) => void>()
  const built = new WeakSet<Element>()
  const post = (message: Record<string, unknown>) => parent.postMessage(Object.assign({ vx: 1 }, message), "*")
  const report = (error: unknown) => post({ type: "error", message: String(error instanceof Error ? error.message : error) })
  const json = (raw: string | null, fallback: unknown): unknown => {
    if (!raw) return fallback
    try {
      return JSON.parse(raw)
    } catch {
      return fallback
    }
  }
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
    const el = doc.createElement(tag)
    if (cls) el.className = cls
    if (text !== undefined) el.textContent = text
    return el
  }
  const nameOf = (el: Element) => el.getAttribute("name") ?? ""
  const kept = (name: string): unknown => (cfg.saved && Object.prototype.hasOwnProperty.call(cfg.saved, name) ? cfg.saved[name] : undefined)

  /** A control changed: store it, sync every other control with that name, and tell the visual. */
  const emit = (name: string, value: unknown, from?: Element) => {
    state[name] = value
    post({ type: "state", state: JSON.parse(JSON.stringify(state)) as unknown })
    for (const el of doc.querySelectorAll("[name]")) if (el !== from && nameOf(el) === name) reflectors.get(el)?.(value)
    for (const listener of listeners)
      try {
        listener(state, name)
      } catch (error) {
        report(error)
      }
  }


  const builders: Record<string, (el: HTMLElement) => void> = {
    "app-stat"(el) {
      el.textContent = ""
      el.append(make("span", "vx-stat-label", el.getAttribute("label") ?? ""), make("span", "vx-stat-value", el.getAttribute("value") ?? ""))
      const delta = el.getAttribute("delta")
      if (delta) {
        const d = make("span", "vx-stat-delta", delta)
        d.dataset.tone = /^[-−]/.test(delta.trim()) ? "down" : /^\+|^[0-9]/.test(delta.trim()) && !/^0(\.0+)?%?$/.test(delta.trim()) ? "up" : "flat"
        el.append(d)
      }
      const note = el.getAttribute("note")
      if (note) el.append(make("span", "vx-stat-note", note))
    },
    "app-table"(el) {
      type Column = { key: string; label: string; align: string }
      const columns: Column[] = (json(el.getAttribute("columns"), []) as unknown[]).map((c, i) =>
        typeof c === "object" && c !== null ? { key: String((c as Record<string, unknown>).key ?? i), label: String((c as Record<string, unknown>).label ?? (c as Record<string, unknown>).key ?? ""), align: String((c as Record<string, unknown>).align ?? "") } : { key: String(i), label: String(c), align: "" },
      )
      const rows = json(el.getAttribute("rows"), []) as unknown[]
      const cell = (row: unknown, column: Column, i: number): unknown => (Array.isArray(row) ? row[i] : typeof row === "object" && row !== null ? (row as Record<string, unknown>)[column.key] : row)
      const numeric = columns.map((column, i) => column.align === "end" || (i > 0 && column.align !== "start" && rows.length > 0 && rows.every((row) => typeof cell(row, column, i) === "number" || /^[-+$€£]?[\d.,]+[%kKmMbB]?$/.test(String(cell(row, column, i) ?? "")))))
      const table = make("table")
      const head = table.createTHead().insertRow()
      columns.forEach((column, i) => {
        const th = make("th", undefined, column.label)
        if (numeric[i]) th.dataset.align = "end"
        head.append(th)
      })
      const body = table.createTBody()
      for (const row of rows) {
        const tr = body.insertRow()
        columns.forEach((column, i) => {
          const td = tr.insertCell()
          const value = cell(row, column, i)
          td.textContent = typeof value === "number" ? value.toLocaleString("en-US") : String(value ?? "")
          if (numeric[i]) td.dataset.align = "end"
        })
      }
      el.textContent = ""
      el.append(table)
    },
    "app-legend"(el) {
      const items = json(el.getAttribute("items"), []) as { label?: unknown; color?: unknown }[]
      el.textContent = ""
      for (const item of items) {
        const key = make("span", "vx-key")
        const swatch = make("i", "vx-swatch")
        swatch.style.background = "var(--chart-" + (Number(item.color) || 1) + ")"
        key.append(swatch, make("span", undefined, String(item.label ?? "")))
        key.onpointerenter = () => focusSeries(String(item.label ?? ""), doc)
        key.onpointerleave = () => clear()
        el.append(key)
      }
    },
  }

  const OBSERVED = ["label", "value", "delta", "note", "options", "rows", "columns", "items", "checked", "min", "max", "step", "format", "variant"]
  for (const tag of Object.keys(builders))
    customElements.define(
      tag,
      class extends HTMLElement {
        static get observedAttributes() {
          return OBSERVED
        }
        connectedCallback() {
          if (built.has(this)) return
          built.add(this)
          try {
            builders[tag]!(this)
          } catch (error) {
            report(error)
          }
        }
        attributeChangedCallback(attr: string, was: string | null, now: string | null) {
          if (!built.has(this) || was === now) return
          const reflect = reflectors.get(this)
          if (attr === "value" && reflect && tag !== "app-stat") return reflect(now)
          if (attr === "checked" && reflect) return reflect(now !== null && now !== "false")
          builders[tag]!(this)
          if (tag === "app-stat" && attr === "value") roll(this.querySelector(".vx-stat-value"), was ?? "", now ?? "")
        }
      },
    )

  // Tweened redraws: shapes matched by id or data-key glide from their last drawn numbers to the new ones.
  const NUM = /-?\d*\.?\d+(?:e[-+]?\d+)?/gi
  const TWEENED = ["x", "y", "width", "height", "cx", "cy", "r", "rx", "ry", "x1", "y1", "x2", "y2", "d", "points", "opacity", "fill-opacity", "stroke-opacity", "transform"]
  const drawn = new WeakSet<Element>()
  const keyOf = (el: Element) => el.getAttribute("data-key") || el.id
  /** cfg.ease as a function of time: its cubic-bezier's four control points, solved for x with a few Newton steps. */
  const ease = ((css: string) => {
    const [x1, y1, x2, y2] = (css.match(/-?\d*\.?\d+/g) ?? []).map(Number)
    if (y2 === undefined) return (t: number) => t
    const at = (a: number, b: number, s: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3
    const slope = (s: number) => 3 * x1! * (1 - s) ** 2 + 6 * (x2! - x1!) * s * (1 - s) + 3 * (1 - x2!) * s * s
    return (t: number) => {
      let s = t
      for (let i = 0; i < 8; i++) {
        const off = at(x1!, x2!, s) - t
        if (Math.abs(off) < 1e-4 || !slope(s)) break
        s = Math.min(1, Math.max(0, s - off / slope(s)))
      }
      return at(y1!, y2, s)
    }
  })(cfg.ease)
  /**
   * A bar or point that only moved or resized glides on the compositor: its final attributes are already set, so it
   * animates a transform from where it was. Anything else (a path's d, a colour) tweens its attributes. Null when the
   * mark can't move that way (it carries its own transform, or collapsed to nothing).
   */
  const shiftOf = (el: Element, old: Record<string, string>): { transform: string; origin: string } | null => {
    if (el.hasAttribute("transform")) return null
    const now = (attr: string) => Number(el.getAttribute(attr) ?? 0)
    const was = (attr: string) => Number(old[attr] ?? el.getAttribute(attr) ?? 0)
    if (el.hasAttribute("cx") || el.hasAttribute("cy")) return { transform: "translate(" + (was("cx") - now("cx")) + "px, " + (was("cy") - now("cy")) + "px)", origin: "0 0" }
    const w = now("width")
    const h = now("height")
    if (!w || !h) return null
    return { transform: "translate(" + (was("x") - now("x")) + "px, " + (was("y") - now("y")) + "px) scale(" + was("width") / w + ", " + was("height") / h + ")", origin: now("x") + "px " + now("y") + "px" }
  }
  const GEOMETRY = ["x", "y", "width", "height", "cx", "cy"]
  /** A stat's new value rolls in digit by digit, up when it grew and down when it shrank; other characters change at once. */
  const roll = (el: Element | null, was: string, now: string) => {
    if (!el || cfg.reduced) return
    const up = Number.parseFloat(now.replace(/[^\d.-]/g, "")) >= Number.parseFloat(was.replace(/[^\d.-]/g, ""))
    const pad = now.length - was.length
    el.textContent = ""
    for (const [i, char] of [...now].entries()) {
      const before = was[i - pad]
      if (!/\d/.test(char) || before === char) {
        el.append(char)
        continue
      }
      const cell = make("span", "vx-roll")
      const strip = make("span")
      strip.append(make("span", undefined, up ? (before ?? " ") : char), make("span", undefined, up ? char : (before ?? " ")))
      cell.append(strip)
      el.append(cell)
      strip.animate([{ transform: up ? "translateY(0)" : "translateY(-50%)" }, { transform: up ? "translateY(-50%)" : "translateY(0)" }], { duration: cfg.tween, easing: cfg.ease, fill: "forwards" }) // lint-tokens-ignore: the frame has no motion library
    }
  }
  /**
   * Never crop: an svg drawn at a fixed width with no viewBox would be cut at the frame's edge, so it gets one and scales
   * down to the frame instead, keeping its aspect.
   */
  const fitSvg = (svg: Element) => {
    if (!(svg instanceof SVGSVGElement) || svg.hasAttribute("viewBox") || svg.closest("defs")) return
    const w = Number(svg.getAttribute("width"))
    const h = Number(svg.getAttribute("height"))
    if (!(w > 0 && h > 0)) return
    svg.setAttribute("viewBox", "0 0 " + w + " " + h)
    svg.style.width = "100%"
    svg.style.maxWidth = w + "px"
    svg.style.height = "auto"
  }
  const render = (target: Element | string, markup: string) => {
    const svg = typeof target === "string" ? doc.querySelector(target) : target
    if (!svg) return report("visual.render: no element " + String(target))
    const before = new Map<string, Record<string, string>>()
    for (const el of svg.querySelectorAll("[id],[data-key]")) {
      const record: Record<string, string> = {}
      for (const attr of TWEENED) {
        const value = el.getAttribute(attr)
        if (value !== null) record[attr] = value
      }
      before.set(keyOf(el), record)
    }
    const first = !drawn.has(svg)
    svg.innerHTML = markup
    fitSvg(svg)
    drawn.add(svg)
    // A redraw replaces the marks, so the hover reattaches on the next move; the readout itself stays up (a chart that
    // redraws every frame would otherwise blink it).
    unmark()
    lastKey = null
    if (first || cfg.reduced) return
    for (const el of svg.querySelectorAll("[id],[data-key]")) {
      const old = before.get(keyOf(el))
      if (!old) {
        el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: cfg.fade, easing: cfg.ease }) // lint-tokens-ignore: the frame has no motion library
        continue
      }
      const moves: { attr: string; to: string; from: number[]; end: number[] }[] = []
      for (const attr of Object.keys(old)) {
        const to = el.getAttribute(attr)
        const was = old[attr]!
        if (to === null || to === was) continue
        const from = (was.match(NUM) ?? []).map(Number)
        const end = (to.match(NUM) ?? []).map(Number)
        if (from.length !== end.length || was.replace(NUM, "#") !== to.replace(NUM, "#")) continue
        moves.push({ attr, to, from, end })
      }
      if (!moves.length) continue
      const shift = moves.every((move) => GEOMETRY.includes(move.attr)) ? shiftOf(el, old) : null
      if (shift) {
        ;(el as SVGElement).style.transformBox = "view-box"
        el.animate([{ transform: shift.transform, transformOrigin: shift.origin }, { transform: "none", transformOrigin: shift.origin }], { duration: cfg.tween, easing: cfg.ease }) // lint-tokens-ignore: the frame has no motion library
        continue
      }
      const start = performance.now()
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / cfg.tween)
        const k = ease(t)
        for (const move of moves) {
          let i = 0
          el.setAttribute(move.attr, t >= 1 ? move.to : move.to.replace(NUM, () => String(Math.round((move.from[i]! + (move.end[i]! - move.from[i]!) * k) * 100) / 100) + (i++, "")))
        }
        if (t < 1 && el.isConnected) requestAnimationFrame(step)
      }
      step(start)
    }
  }

  // Hover. The readout is drawn by the app above the frame (never cut by the frame's edge); the frame only finds what
  // the pointer is on and sends it out. It finds marks the model never tagged point by point: the nearest column or row
  // of bars across their gaps, the nearest tagged point along x (a crosshair), or the nearest stroke of a line.
  type Row = { color: string; series: string; value: string }
  let guide: SVGElement | undefined
  let dot: SVGCircleElement | undefined
  let hovered: string | null = null
  let lastKey: string | null = null
  let lastSvg: Element | null = null
  let shown: { title: string; rows: Row[] } | null = null
  let hiding: ReturnType<typeof setTimeout> | undefined
  const SVG_NS = "http://www.w3.org/2000/svg"
  const unmark = () => {
    for (const el of doc.querySelectorAll("[data-hot]")) el.removeAttribute("data-hot")
    for (const el of doc.querySelectorAll(".vx-off")) el.classList.remove("vx-off")
    guide?.remove()
    guide = undefined
    dot?.remove()
    dot = undefined
  }
  const clear = () => {
    clearTimeout(hiding)
    if (hovered !== null) post({ type: "hover", label: (hovered = null) })
    lastKey = null
    lastSvg = null
    shown = null
    unmark()
    post({ type: "tip", on: false })
  }
  const later = () => {
    clearTimeout(hiding)
    hiding = setTimeout(clear, cfg.fade)
  }
  const focusSeries = (series: string | null, scope: ParentNode) => {
    for (const el of scope.querySelectorAll("[data-series]")) el.classList.toggle("vx-off", series !== null && el.getAttribute("data-series") !== series)
  }
  const swatchOf = (el: Element): string => {
    const style = getComputedStyle(el)
    // A patterned fill (the host's dither) reads its colour from the pattern's own mark.
    const ref = /url\("?#([^")]+)/.exec(style.fill)?.[1]
    const mark = ref ? doc.getElementById(ref)?.querySelector("[fill]") : null
    if (mark) return getComputedStyle(mark).fill
    return style.stroke && style.stroke !== "none" && !el.matches("rect,circle:not([r='0'])") ? style.stroke : style.fill && style.fill !== "none" ? style.fill : style.stroke
  }
  const boxOf = (el: Element) => el.getBoundingClientRect()
  /** Bars whose marks of different labels never share a span on this axis: a column chart (x) or a row chart (y). */
  const separated = (rects: Element[], axis: "x" | "y") => {
    const spans = new Map<string, [number, number]>()
    for (const r of rects) {
      const b = boxOf(r)
      const lo = axis === "x" ? b.left : b.top
      const hi = axis === "x" ? b.right : b.bottom
      const key = r.getAttribute("data-label") ?? ""
      const was = spans.get(key)
      spans.set(key, was ? [Math.min(was[0], lo), Math.max(was[1], hi)] : [lo, hi])
    }
    const list = [...spans.values()].sort((a, b) => a[0] - b[0])
    return list.length > 1 && list.every((s, i) => i === 0 || s[0] >= list[i - 1]![1] - 1)
  }
  /** Points along a line, sampled once per drawn path, in the svg's own units. */
  const samples = new WeakMap<Element, { d: string; pts: { x: number; y: number }[] }>()
  const pointsOf = (path: SVGGeometryElement) => {
    const d = path.getAttribute("d") ?? path.getAttribute("points") ?? ""
    const kept = samples.get(path)
    if (kept && kept.d === d) return kept.pts
    const total = path.getTotalLength()
    const n = Math.min(400, Math.max(24, Math.round(total / 3)))
    const pts: { x: number; y: number }[] = []
    for (let i = 0; i <= n; i++) {
      const p = path.getPointAtLength((total * i) / n)
      pts.push({ x: p.x, y: p.y })
    }
    samples.set(path, { d, pts })
    return pts
  }
  const pick = (svg: SVGSVGElement, event: PointerEvent): { hit: Element; scrub: boolean; at?: { x: number; y: number } } | null => {
    const marks = [...svg.querySelectorAll("[data-label]")]
    const rects = marks.filter((m) => m.matches("rect"))
    const columns = rects.length > 1 && separated(rects, "x")
    const rows = !columns && rects.length > 1 && separated(rects, "y")
    if (columns || rows) {
      const p = columns ? event.clientX : event.clientY
      let best: Element | undefined
      let gap = Infinity
      for (const r of rects) {
        const b = boxOf(r)
        const lo = columns ? b.left : b.top
        const hi = columns ? b.right : b.bottom
        const d = p < lo ? lo - p : p > hi ? p - hi : 0
        if (d < gap) (gap = d), (best = r)
      }
      if (best && gap <= 24) return { hit: best, scrub: true }
    }
    const small = marks.filter((m) => !m.matches("rect") || boxOf(m).width < 24)
    if (small.length > 1) {
      const cx = (el: Element) => {
        const b = boxOf(el)
        return b.left + b.width / 2
      }
      let best = small[0]!
      let gap = Infinity
      for (const mark of small) {
        const d = Math.abs(cx(mark) - event.clientX)
        if (d < gap) (gap = d), (best = mark)
      }
      const spread = Math.abs(cx(small[small.length - 1]!) - cx(small[0]!)) / Math.max(1, small.length - 1)
      if (gap <= Math.max(24, spread)) return { hit: best, scrub: true }
    }
    // A line drawn as one stroke: the nearest stroke within a few pixels, and the point on it nearest the pointer.
    const matrix = svg.getScreenCTM()
    if (!matrix) return null
    const local = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
    const reach = 12 / (matrix.a || 1)
    let near: { hit: Element; at: { x: number; y: number }; d: number } | undefined
    for (const path of svg.querySelectorAll<SVGGeometryElement>("path[data-series], polyline[data-series]")) {
      if (getComputedStyle(path).fill !== "none" && path.getAttribute("fill") !== "none") continue
      for (const p of pointsOf(path)) {
        const d = Math.hypot(p.x - local.x, p.y - local.y)
        if (d <= reach && (!near || d < near.d)) near = { hit: path, at: p, d }
      }
    }
    return near ? { hit: near.hit, scrub: false, at: near.at } : null
  }
  const show = (event: PointerEvent, title: string, rows: Row[], label: string | null) => {
    shown = { title, rows }
    if (hovered !== label) post({ type: "hover", label: (hovered = label) })
    post({ type: "tip", on: true, x: event.clientX, y: event.clientY, title, rows })
  }
  const move = (event: PointerEvent) => shown && post({ type: "tip", on: true, x: event.clientX, y: event.clientY, title: shown.title, rows: shown.rows })
  const point = (event: PointerEvent) => {
    const target = event.target instanceof Element ? event.target : null
    const svg = target?.closest("svg") ?? null
    let hit = target?.closest("[data-label],[data-series]") ?? null
    let scrub = false
    let at: { x: number; y: number } | undefined
    if (svg instanceof SVGSVGElement && !hit?.hasAttribute("data-label")) {
      const found = pick(svg, event)
      if (found) ({ hit, scrub, at } = found)
    }
    // Steady, not choppy: between marks of one chart the readout stays and follows the pointer; it goes a beat after you
    // leave, and an unchanged mark only moves it (no rebuild, no fade restart).
    if (!hit) {
      if (svg && svg === lastSvg && lastKey !== null) return void move(event)
      return later()
    }
    clearTimeout(hiding)
    const label = hit.getAttribute("data-label")
    const series = scrub ? null : hit.getAttribute("data-series")
    const scope: ParentNode = svg ?? doc
    const key = (label ?? "") + "|" + (series ?? "") + "|" + (scrub ? 1 : 0)
    if (at && dot) {
      dot.setAttribute("cx", String(at.x))
      dot.setAttribute("cy", String(at.y))
    }
    if (key === lastKey && svg === lastSvg) return void move(event)
    lastKey = key
    lastSvg = svg
    unmark()
    focusSeries(series, scope)
    if (label === null) {
      // A line or area that names only its series: its name (and value, when it has one), with a dot riding the line.
      const named = hit.getAttribute("data-series")
      if (!named) return
      if (at && svg) {
        dot = doc.createElementNS(SVG_NS, "circle")
        dot.setAttribute("class", "vx-dot")
        dot.setAttribute("r", "3.5")
        dot.setAttribute("cx", String(at.x))
        dot.setAttribute("cy", String(at.y))
        dot.style.fill = swatchOf(hit)
        svg.append(dot)
      }
      return show(event, named, hit.getAttribute("data-value") ? [{ color: swatchOf(hit), series: "", value: hit.getAttribute("data-value")! }] : [], null)
    }
    const group = [...scope.querySelectorAll("[data-label]")].filter((m) => m.getAttribute("data-label") === label)
    for (const el of scrub ? group : [hit]) el.setAttribute("data-hot", "")
    if (scrub && svg instanceof SVGSVGElement && !hit.matches("rect")) {
      const matrix = svg.getScreenCTM()
      const b = boxOf(hit)
      const x = matrix ? new DOMPoint(b.left + b.width / 2, 0).matrixTransform(matrix.inverse()).x : 0
      guide = doc.createElementNS(SVG_NS, "line")
      guide.setAttribute("class", "vx-guide")
      guide.setAttribute("x1", String(x))
      guide.setAttribute("x2", String(x))
      guide.setAttribute("y1", String(insets.top))
      guide.setAttribute("y2", String((svg.viewBox.baseVal?.height || svg.getBoundingClientRect().height) - insets.bottom))
      svg.insertBefore(guide, svg.firstChild)
    }
    // One row per series: a mark drawn in several pieces (bands, stacked tiles) reads out once.
    const seen = new Set<string>()
    const rows: Row[] = []
    for (const el of series === null ? group : group.filter((m) => !m.hasAttribute("data-series") || m.getAttribute("data-series") === series)) {
      const name = el.getAttribute("data-series") ?? ""
      if (seen.has(name)) continue
      seen.add(name)
      rows.push({ color: swatchOf(el), series: name, value: el.getAttribute("data-value") ?? "" })
    }
    show(event, label, rows, label)
  }
  addEventListener("pointermove", point)
  addEventListener("pointerdown", (event) => (event as PointerEvent).pointerType !== "mouse" && point(event as PointerEvent))
  doc.addEventListener("pointerleave", clear)
  addEventListener("blur", clear)
  addEventListener("scroll", clear, { passive: true })

  // Ordered dither (dither-kit's Bayer 8x8), only for visuals the owner asked to dither.
  const BAYER = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21]
  const color = (i: number) => getComputedStyle(doc.documentElement).getPropertyValue("--chart-" + ((((i % 8) + 8) % 8) + 1)).trim()
  const insets = { top: 8, right: 8, bottom: 22, left: 36 }

  /** A chart slot from whatever an agent passes: 1 to 8, a 0-based index, or var(--chart-n). */
  const slotOf = (given: unknown) => {
    const named = /--chart-(\d)/.exec(String(given))?.[1]
    const n = Math.round(Number(named ?? given))
    return Number.isFinite(n) ? (((Math.max(1, n) - 1) % 8) + 8) % 8 + 1 : 1
  }
  /** An SVG fill for dither: an ordered-dither tile of a chart slot at one of nine densities, defined once per frame. */
  let defs: SVGDefsElement | undefined
  const ditherFill = (given: unknown = 1, density = 0.5, cell = 2) => {
    const slot = slotOf(given)
    const level = Math.max(0, Math.min(8, Math.round(density * 8)))
    const id = "vx-dither-" + slot + "-" + level + "-" + cell
    if (!doc.getElementById(id)) {
      if (!defs) {
        const holder = doc.createElementNS("http://www.w3.org/2000/svg", "svg")
        holder.setAttribute("width", "0")
        holder.setAttribute("height", "0")
        holder.setAttribute("aria-hidden", "true")
        holder.style.position = "absolute"
        defs = doc.createElementNS("http://www.w3.org/2000/svg", "defs")
        holder.append(defs)
        doc.body.append(holder)
      }
      const pattern = doc.createElementNS("http://www.w3.org/2000/svg", "pattern")
      pattern.id = id
      pattern.setAttribute("width", String(cell * 8))
      pattern.setAttribute("height", String(cell * 8))
      pattern.setAttribute("patternUnits", "userSpaceOnUse")
      let cells = ""
      for (let i = 0; i < 64; i++) if (BAYER[i]! < level * 8) cells += "M" + (i % 8) * cell + "," + Math.floor(i / 8) * cell + "h" + cell + "v" + cell + "h-" + cell + "z"
      pattern.innerHTML = '<path d="' + cells + '" fill="var(--chart-' + slot + ')"/>'
      defs.append(pattern)
    }
    return "url(#" + id + ")"
  }


  // ui-sdk controls (any ui-* element with a name): their change events land in visual.state and wake visual.on, so a
  // visual reads a select, slider, switch, tabs or input the same way whichever component it used. Their change events
  // don't bubble, so they are caught on the way down.
  for (const type of ["valuechange", "checkedchange", "pressedchange"])
    doc.addEventListener(
      type,
      (event) => {
        const el = event.target instanceof Element ? event.target : null
        const name = el?.getAttribute("name") ?? el?.id
        if (!el || !name || !el.localName.startsWith("ui-")) return
        const detail = ((event as CustomEvent).detail ?? {}) as Record<string, unknown>
        const value = "value" in detail ? detail.value : "checked" in detail ? detail.checked : "pressed" in detail ? detail.pressed : (el as unknown as { value?: unknown }).value
        queueMicrotask(() => emit(name, value, el))
      },
      true,
    )
  // A named button (native, or the one inside a named ui-button) is an action: each press lands as a change under its name.
  doc.addEventListener(
    "click",
    (event) => {
      const el = event.target instanceof Element ? event.target.closest("button") : null
      const named = el?.closest("[name]")
      const name = el?.getAttribute("name") ?? (named?.localName === "ui-button" ? named.getAttribute("name") : null)
      if (el && name) emit(name, ((state[name] as number | undefined) ?? 0) + 1, el)
    },
    true,
  )
  // Before ui-sdk defines a control (inline scripts run first), its value is its default attribute.
  const live = (name: string): unknown => {
    const el = doc.querySelector("[name=\"" + CSS.escape(name) + "\"]") as (Element & { value?: unknown; checked?: unknown; pressed?: unknown }) | null
    if (!el || !el.localName.startsWith("ui-")) return undefined
    const value = el.value ?? el.checked ?? el.pressed
    if (value !== undefined && value !== null && customElements.get(el.localName)) return value
    if (el.hasAttribute("default-checked") || el.localName === "ui-switch" || el.localName === "ui-checkbox") return el.hasAttribute("default-checked") || el.hasAttribute("checked")
    const given = el.getAttribute("default-value") ?? el.getAttribute("value")
    return given !== null && given !== "" && !Number.isNaN(Number(given)) && /slider|number/.test(el.localName) ? Number(given) : given ?? undefined
  }

  // Remembered control values come back onto the ui-sdk controls once they are defined (setting a property fires no
  // event, so state is seeded alongside).
  const restore = () => {
    for (const el of doc.querySelectorAll("[name]")) {
      const name = el.getAttribute("name")!
      const value = kept(name)
      if (value === undefined || !el.localName.startsWith("ui-")) continue
      void customElements.whenDefined(el.localName).then(() => {
        const target = el as unknown as Record<string, unknown>
        if ("checked" in target && typeof value === "boolean") target.checked = value
        else target.value = value
        state[name] = value
      })
    }
  }
  const api = {
    state,
    get: (name: string) => (name in state ? state[name] : live(name)),
    set: (name: string, value: unknown) => emit(name, value),
    on: (event: string, listener: Listener) => void (event === "change" && listeners.push(listener)),
    render,
    inset: () => ({ ...insets }),
    color,
    send: (text: string) => post({ type: "send", text: String(text) }),
    open: (url: string) => post({ type: "open", url: String(url) }),
    ditherFill,
    dither(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, slot = 1, density: number | ((u: number, v: number) => number) = 0.5, cell = 2) {
      ctx.fillStyle = color(slotOf(slot) - 1)
      for (let py = 0; py < h; py += cell)
        for (let px = 0; px < w; px += cell) {
          const d = typeof density === "function" ? density(px / w, py / h) : density
          if (BAYER[((py / cell) % 8) * 8 + ((px / cell) % 8)]! / 64 < d) ctx.fillRect(x + px, y + py, cell, cell)
        }
    },
  }
  Object.assign(window, { visual: api })

  addEventListener("error", (event) => report((event as ErrorEvent).message))
  addEventListener("message", (event) => {
    const data = event.data as { vx?: number; type?: string; css?: string } | null
    if (event.source !== parent || !data || data.vx !== 1) return
    if (data.type === "stream" && typeof (data as { html?: unknown }).html === "string") {
      // The visual as written so far: everything but the header is replaced; the app's controls build themselves.
      for (const child of doc.body.querySelectorAll(":scope > :not(.vx-head)")) child.remove()
      doc.body.insertAdjacentHTML("beforeend", (data as { html: string }).html)
      return
    }
    if (data.type !== "theme" || !data.css) return
    const sheet = doc.getElementById("vx-theme")
    if (sheet) sheet.textContent = data.css
    dispatchEvent(new Event("themechange"))
  })

  /**
   * Export, on every visual with no work from the model: the main drawing as an image (copied, or a PNG), as an SVG with
   * its colours resolved, and the data behind its marks (or its table) as CSV. The app does the copying and downloading.
   */
  const insideControl = (el: Element): boolean => {
    for (let at = el.parentElement; at; at = at.parentElement) if (at.localName.startsWith("ui-")) return true
    return false
  }
  const mainDrawing = (): SVGSVGElement | HTMLCanvasElement | undefined => {
    let best: SVGSVGElement | HTMLCanvasElement | undefined
    let area = 0
    for (const el of doc.querySelectorAll<SVGSVGElement | HTMLCanvasElement>("body svg, body canvas")) {
      if (el.closest(".vx-head, defs") || el.parentElement?.closest("svg") || insideControl(el)) continue
      const box = el.getBoundingClientRect()
      if (box.width * box.height > area) (area = box.width * box.height), (best = el)
    }
    return best
  }
  const PAINT = ["fill", "stroke", "stroke-width", "stroke-dasharray", "opacity", "fill-opacity", "stroke-opacity", "font-family", "font-size", "font-weight"]
  const svgText = (svg: SVGSVGElement) => {
    const copy = svg.cloneNode(true) as SVGSVGElement
    const from = [svg, ...svg.querySelectorAll("*")]
    const to = [copy, ...copy.querySelectorAll("*")]
    from.forEach((el, i) => {
      const style = getComputedStyle(el)
      for (const prop of PAINT) to[i]!.setAttribute(prop, style.getPropertyValue(prop))
      to[i]!.removeAttribute("class")
    })
    const box = svg.getBoundingClientRect()
    copy.setAttribute("xmlns", "http://www.w3.org/2000/svg")
    copy.setAttribute("width", String(Math.round(box.width)))
    copy.setAttribute("height", String(Math.round(box.height)))
    if (!copy.hasAttribute("viewBox")) copy.setAttribute("viewBox", "0 0 " + Math.round(box.width) + " " + Math.round(box.height))
    return new XMLSerializer().serializeToString(copy)
  }
  const pngOf = (drawing: SVGSVGElement | HTMLCanvasElement): Promise<string> =>
    new Promise((done, fail) => {
      const scale = 2
      const box = drawing.getBoundingClientRect()
      const out = doc.createElement("canvas")
      out.width = Math.max(1, Math.round(box.width * scale))
      out.height = Math.max(1, Math.round(box.height * scale))
      const ctx = out.getContext("2d")
      if (!ctx) return fail(new Error("no canvas"))
      ctx.fillStyle = getComputedStyle(doc.documentElement).getPropertyValue("--bg").trim() || "black"
      ctx.fillRect(0, 0, out.width, out.height)
      if (drawing instanceof HTMLCanvasElement) {
        ctx.drawImage(drawing, 0, 0, out.width, out.height)
        return done(out.toDataURL("image/png"))
      }
      const image = new Image()
      image.onload = () => (ctx.drawImage(image, 0, 0, out.width, out.height), done(out.toDataURL("image/png")))
      image.onerror = () => fail(new Error("could not draw the svg"))
      image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgText(drawing))
    })
  const csvCell = (v: string) => (/[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v)
  const csvOf = () => {
    const marks = [...doc.querySelectorAll("[data-label]")]
    if (marks.length) {
      const seen = new Set<string>()
      const rows = [["label", "series", "value"]]
      for (const m of marks) {
        const row = [m.getAttribute("data-label") ?? "", m.getAttribute("data-series") ?? "", m.getAttribute("data-value") ?? ""]
        const key = row.join("\u0000")
        if (!seen.has(key)) (seen.add(key), rows.push(row))
      }
      return rows.map((r) => r.map(csvCell).join(",")).join("\n")
    }
    const table = doc.querySelector("app-table table")
    if (!table) return ""
    return [...table.querySelectorAll("tr")].map((tr) => [...tr.children].map((c) => csvCell(c.textContent ?? "")).join(",")).join("\n")
  }
  const fileName = (ext: string) => (cfg.title || "visual").replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 80) + "." + ext
  const exportAs = async (kind: "copy" | "png" | "svg" | "csv") => {
    const drawing = mainDrawing()
    if (kind === "csv") return post({ type: "export", action: "download", name: fileName("csv"), mime: "text/csv", data: csvOf() })
    if (!drawing) return
    if (kind === "svg") {
      if (!(drawing instanceof SVGSVGElement)) return
      return post({ type: "export", action: "download", name: fileName("svg"), mime: "image/svg+xml", data: svgText(drawing) })
    }
    const url = await pngOf(drawing)
    post({ type: "export", action: kind === "copy" ? "copy" : "download", name: fileName("png"), mime: "image/png", data: url })
  }
  const exportMenu = () => {
    const wrap = make("div")
    wrap.style.position = "relative"
    const button = make("button", "vx-expand")
    button.type = "button"
    button.setAttribute("aria-label", "Export")
    button.setAttribute("aria-haspopup", "menu")
    button.innerHTML = '<svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><circle cx="2.5" cy="6" r="1.1"/><circle cx="6" cy="6" r="1.1"/><circle cx="9.5" cy="6" r="1.1"/></svg>'
    wrap.append(button)
    let menu: HTMLElement | undefined
    const close = () => {
      menu?.remove()
      menu = undefined
      doc.body.style.paddingBottom = ""
      removeEventListener("pointerdown", outside, true)
    }
    const outside = (event: Event) => !wrap.contains(event.target as Node) && close()
    button.onclick = () => {
      if (menu) return close()
      menu = make("div", "vx-menu")
      menu.setAttribute("role", "menu")
      Object.assign(menu.style, {
        position: "absolute",
        top: "calc(100% + 4px)",
        left: "auto",
        right: "0",
        zIndex: "30",
        minWidth: "160px",
        padding: "4px",
        borderRadius: "var(--radius)",
        background: "var(--surface-hi)",
        boxShadow: "var(--shadow)",
        display: "flex",
        flexDirection: "column",
        gap: "2px",
      })
      const drawing = mainDrawing()
      const items: [string, "copy" | "png" | "svg" | "csv", boolean][] = [
        ["Copy image", "copy", !!drawing],
        ["Download PNG", "png", !!drawing],
        ["Download SVG", "svg", drawing instanceof SVGSVGElement],
        ["Download data (CSV)", "csv", !!doc.querySelector("[data-label], app-table")],
      ]
      for (const [label, kind, on] of items) {
        if (!on) continue
        const item = make("button", "vx-item")
        item.type = "button"
        item.setAttribute("role", "menuitem")
        Object.assign(item.style, {
          display: "flex",
          alignItems: "center",
          width: "100%",
          padding: "6px 8px",
          border: "0",
          borderRadius: "var(--radius-sm)",
          background: "transparent",
          color: "inherit",
          font: "inherit",
          fontSize: "13px",
          textAlign: "left",
          cursor: "pointer",
        })
        item.onmouseenter = () => (item.style.background = "var(--grid)")
        item.onmouseleave = () => (item.style.background = "transparent")
        const text = make("span", undefined, label)
        item.append(text)
        item.onclick = () =>
          void exportAs(kind).then(
            () => {
              // The item answers in place, then the menu goes (no toast for what you just did).
              text.textContent = kind === "copy" ? "Copied" : "Saved"
              setTimeout(close, cfg.fade * 3)
            },
            () => (text.textContent = "Could not export"),
          )
        menu.append(item)
      }
      wrap.append(menu)
      const box = menu.getBoundingClientRect()
      const room = doc.documentElement.clientHeight - box.bottom - 8
      if (room < 0) doc.body.style.paddingBottom = -room + 8 + "px"
      addEventListener("pointerdown", outside, true)
    }
    return wrap
  }

  // App shortcuts reach the app even while a visual has focus (t3code forwards them the same way).
  addEventListener("keydown", (raw) => {
    const event = raw as KeyboardEvent
    const typing = event.target instanceof HTMLElement && event.target.matches("input, textarea, [contenteditable]")
    if (event.defaultPrevented || (typing && !event.metaKey && !event.ctrlKey)) return
    if (event.key === "Escape" || event.metaKey || event.ctrlKey) post({ type: "key", key: event.key, code: event.code, meta: event.metaKey, ctrl: event.ctrlKey, shift: event.shiftKey, alt: event.altKey })
  })

  doc.addEventListener("DOMContentLoaded", () => {
    const head = make("header", "vx-head")
    head.append(make("div", "vx-title", cfg.title))
    const first = doc.body.firstElementChild
    if (first && /^(UI-TABS|UI-SEGMENTED-CONTROL)$/.test(first.tagName)) head.append(first)
    head.append(exportMenu())
    if (cfg.expandable) {
      const expand = make("button", "vx-expand")
      expand.type = "button"
      expand.setAttribute("aria-label", "Expand")
      expand.innerHTML = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M7 1.5h3.5V5M5 10.5H1.5V7M10.5 1.5 7 5M1.5 10.5 5 7"/></svg>'
      expand.onclick = () => post({ type: "expand" })
      head.append(expand)
    }
    doc.body.prepend(head)
    restore()
    for (const svg of doc.querySelectorAll("body > svg, body > div > svg")) fitSvg(svg)
    let last = 0
    const size = () => {
      const h = Math.ceil(doc.documentElement.getBoundingClientRect().height)
      if (Math.abs(h - last) > 1) (last = h), post({ type: "size", h })
    }
    new ResizeObserver(size).observe(doc.documentElement)
    size()
  })
}
