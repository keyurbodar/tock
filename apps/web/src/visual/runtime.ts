/**
 * The runtime inside a visual's sandboxed frame. The host owns everything around the drawing: the title row, even
 * spacing, the nine controls (app-tabs, app-select, app-slider, app-toggle, app-input, app-button, app-stat, app-table,
 * app-legend), hover (series dimming and one tooltip per label), tweened redraws and the bridge out. visualRuntime is
 * serialised into the frame, so it must stay self-contained: no imports, no closures over module scope.
 */

/** Values the host hands the frame: the title row and the motion timings from tokens. */
export interface VisualConfig {
  readonly title: string
  readonly expandable: boolean
  readonly tween: number
  readonly draw: number
  readonly fade: number
  /** Control values saved from an earlier visit (or an earlier version of this visual), restored on load. */
  readonly saved?: Readonly<Record<string, unknown>>
}

/** The frame's base sheet. Only theme variables: the host sets them from Tock's tokens on :root. */
export const VISUAL_CSS = "*,*::before,*::after{box-sizing:border-box}html{padding:0 var(--bleed);color-scheme:dark;background:transparent;-webkit-text-size-adjust:100%}body{margin:0;padding:2px 0 4px;background:transparent;color:var(--text);font:13px/1.5 var(--font);-webkit-font-smoothing:antialiased;overflow:hidden}body>*+*{margin-top:16px}body>*{max-width:100%}body>:is(app-select,app-input){display:block}body>:is(app-toggle,app-button){display:flex;width:max-content}body>app-stat{display:flex}svg,canvas,img{display:block;max-width:100%}svg{overflow:visible;font-family:var(--font);touch-action:pan-y}svg text{font-family:var(--mono)}svg text:not([fill]){fill:var(--faint)}svg text:not([font-size]){font-size:11px}p{margin:0;color:var(--muted);font-size:12.5px;line-height:1.55}h1,h2,h3,h4{margin:0;font-weight:500;font-size:13px;color:var(--text)}div:has(>app-select,>app-slider,>app-toggle,>app-input,>app-button,>app-stat,>app-tabs){display:flex;flex-wrap:wrap;align-items:flex-end;gap:12px 24px}div:has(>app-stat){gap:12px 32px}div>app-slider{flex:1 1 200px;min-width:160px}.vx-head{display:flex;align-items:center;gap:12px;min-height:28px}.vx-title{flex:1;min-width:0;color:var(--muted);font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.vx-expand{display:grid;place-items:center;width:24px;height:24px;border:0;border-radius:6px;background:transparent;color:var(--faint);cursor:pointer;opacity:0;transition:opacity var(--dur) var(--ease),background-color var(--dur) var(--ease)}body:hover .vx-expand,.vx-expand:focus-visible{opacity:1}.vx-expand:hover{background:var(--surface);color:var(--text)}button{font:inherit;color:inherit}:focus{outline:none}:focus-visible{outline:1.5px solid var(--accent);outline-offset:2px}.vx-label{display:block;margin-bottom:6px;color:var(--muted);font-size:12px}app-tabs{position:relative;display:inline-flex;gap:2px;flex:none}.vx-head app-tabs{margin-left:auto}.vx-pill{position:absolute;top:0;left:0;height:100%;border-radius:6px;background:var(--surface);transition:transform var(--dur) var(--ease),width var(--dur) var(--ease)}.vx-tab{position:relative;height:28px;padding:0 10px;border:0;border-radius:6px;background:transparent;color:var(--muted);font-size:12.5px;cursor:pointer;transition:color var(--dur) var(--ease)}.vx-tab[aria-selected=true]{color:var(--text)}.vx-tab:hover{color:var(--text)}app-select{position:relative;display:inline-block}.vx-trigger{color:var(--text);display:inline-flex;align-items:center;gap:8px;height:28px;min-width:128px;padding:0 8px 0 10px;border:0;border-radius:6px;background:var(--surface);font-size:12.5px;cursor:pointer;transition:background-color var(--dur) var(--ease)}.vx-trigger span{flex:1;text-align:left}.vx-trigger svg,.vx-item svg{flex:none;stroke:currentColor;fill:none;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}.vx-trigger svg{color:var(--faint)}.vx-trigger:hover,.vx-trigger[aria-expanded=true]{background:var(--surface-hi)}.vx-menu{position:absolute;z-index:5;left:0;top:calc(100% + 4px);min-width:100%;padding:4px;border-radius:8px;background:var(--surface);box-shadow:0 0 0 1px var(--border);transform-origin:top left}.vx-menu[data-up]{top:auto;bottom:calc(100% + 4px);transform-origin:bottom left}.vx-item{display:flex;align-items:center;gap:16px;width:100%;height:28px;padding:0 8px 0 10px;border:0;border-radius:5px;background:transparent;font-size:12.5px;text-align:left;white-space:nowrap;cursor:pointer}.vx-item span{flex:1}.vx-item[data-active]{background:var(--surface-hi)}.vx-item svg{visibility:hidden}.vx-item[aria-selected=true] svg{visibility:visible}app-slider{display:block;width:100%}.vx-row{display:flex;justify-content:space-between;align-items:baseline;gap:12px}.vx-row .vx-label{margin-bottom:8px}.vx-num{color:var(--text);font-size:12px;font-variant-numeric:tabular-nums}.vx-track{position:relative;height:14px}.vx-rail,.vx-fill{position:absolute;top:6px;left:0;height:2px;border-radius:1px}.vx-rail{right:0;background:var(--border)}.vx-fill{background:var(--text)}.vx-thumb{position:absolute;top:1px;width:12px;height:12px;border-radius:50%;background:var(--text);pointer-events:none;transition:transform var(--dur) var(--ease)}.vx-track:active .vx-thumb{transform:scale(1.15)}.vx-track input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}app-toggle{display:inline-flex}.vx-switch{display:inline-flex;align-items:center;gap:8px;height:28px;padding:0;border:0;background:transparent;font-size:12.5px;cursor:pointer}.vx-knob{position:relative;width:28px;height:16px;border-radius:8px;background:var(--border);transition:background-color var(--dur) var(--ease)}.vx-knob::after{content:'';position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:var(--text);transition:transform var(--dur) var(--ease)}.vx-switch[aria-checked=true] .vx-knob{background:var(--text)}.vx-switch[aria-checked=true] .vx-knob::after{background:var(--bg)}.vx-switch[aria-checked=true] .vx-knob::after{transform:translateX(12px)}app-input{display:inline-block}.vx-field{height:28px;width:120px;padding:0 10px;border:0;border-radius:6px;background:var(--surface);color:var(--text);font:12.5px var(--font);font-variant-numeric:tabular-nums}.vx-field::placeholder{color:var(--faint)}.vx-field:hover{background:var(--surface-hi)}app-button{display:inline-flex}.vx-button{height:28px;padding:0 10px;border:0;border-radius:6px;background:var(--surface);font-size:12.5px;cursor:pointer;transition:background-color var(--dur) var(--ease),transform var(--dur) var(--ease)}.vx-button:hover{background:var(--surface-hi)}.vx-button:active{transform:scale(.97)}.vx-button[data-variant=primary]{background:var(--text);color:var(--bg)}app-stat{display:inline-flex;flex-direction:column;gap:2px;min-width:72px}.vx-stat-label{color:var(--muted);font-size:12px}.vx-stat-value{color:var(--text);font-size:20px;font-weight:500;line-height:1.25;font-variant-numeric:tabular-nums;letter-spacing:-.01em}.vx-stat-delta{font-size:12px;font-variant-numeric:tabular-nums}.vx-stat-delta[data-tone=up]{color:var(--positive)}.vx-stat-delta[data-tone=down]{color:var(--negative)}.vx-stat-note{color:var(--faint);font-size:11.5px}app-table{display:block;overflow-x:auto}app-table table{width:100%;border-collapse:collapse;font-size:12.5px}app-table th{height:28px;padding:0 12px 0 0;color:var(--faint);font-weight:400;font-size:11.5px;text-align:left;border-bottom:1px solid var(--border)}app-table td{height:32px;padding:0 12px 0 0;border-bottom:1px solid var(--grid);white-space:nowrap}app-table tr:last-child td{border-bottom:0}app-table [data-align=end]{text-align:right;padding-right:0;font-variant-numeric:tabular-nums}app-table tbody tr{transition:background-color var(--dur) var(--ease)}app-table tbody tr:hover{background:var(--grid)}app-legend{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:12px;color:var(--muted)}.vx-key{display:inline-flex;align-items:center;gap:6px;cursor:default}.vx-swatch{width:8px;height:8px;border-radius:2px}[data-series],[data-label]{transition:opacity var(--dur) var(--ease),fill-opacity var(--dur) var(--ease),stroke-width var(--dur) var(--ease)}.vx-off{opacity:.3;transition-delay:var(--dim-delay)}:is(rect,path[fill-opacity]).vx-off{opacity:.6}[data-hot]{fill-opacity:.9}circle[data-hot]{r:4px;stroke:var(--bg);stroke-width:2;fill-opacity:1}.vx-guide{stroke:var(--border);stroke-width:1;pointer-events:none}.vx-dot{stroke:var(--bg);stroke-width:2;pointer-events:none}@media (prefers-reduced-motion:reduce){*{transition:none!important}}"

export function visualRuntime(cfg: VisualConfig) {
  type Listener = (state: Record<string, unknown>, name: string) => void
  type Opt = { value: string; label: string }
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
  const optionsOf = (el: Element): Opt[] =>
    (json(el.getAttribute("options"), []) as unknown[]).map((o) =>
      typeof o === "object" && o !== null ? { value: String((o as Record<string, unknown>).value), label: String((o as Record<string, unknown>).label ?? (o as Record<string, unknown>).value) } : { value: String(o), label: String(o) },
    )
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
    const el = doc.createElement(tag)
    if (cls) el.className = cls
    if (text !== undefined) el.textContent = text
    return el
  }
  const nameOf = (el: Element) => el.getAttribute("name") ?? ""
  const kept = (name: string): unknown => (cfg.saved && Object.prototype.hasOwnProperty.call(cfg.saved, name) ? cfg.saved[name] : undefined)
  const chevron = '<svg width="10" height="10" viewBox="0 0 10 10"><path d="M2.5 3.75 5 6.25l2.5-2.5"/></svg>'
  const tick = '<svg width="12" height="12" viewBox="0 0 12 12"><path d="m2.5 6.25 2.25 2.25L9.5 3.5"/></svg>'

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

  const format = (value: number, kind: string | null, step: number) => {
    const digits = step > 0 && step < 1 ? Math.min(4, String(step).split(".")[1]?.length ?? 0) : 0
    if (kind === "percent") return (Math.abs(value) <= 1 ? value * 100 : value).toFixed(Math.max(0, digits - 2)) + "%"
    if (kind === "currency") return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: Math.abs(value) >= 10000 ? "compact" : "standard", maximumFractionDigits: digits || 0 }).format(value)
    if (kind === "compact") return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(value)
    // A year (or any whole four-digit value) reads 2025, never 2,025.
    if (!digits && Number.isInteger(value) && Math.abs(value) >= 1000 && Math.abs(value) < 10000) return String(value)
    return value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })
  }
  const labelled = (el: Element, control: HTMLElement) => {
    const label = el.getAttribute("label")
    el.textContent = ""
    if (label) el.append(make("span", "vx-label", label))
    el.append(control)
  }

  const builders: Record<string, (el: HTMLElement) => void> = {
    "app-tabs"(el) {
      const name = nameOf(el)
      const options = optionsOf(el)
      let value = String(kept(name) ?? el.getAttribute("value") ?? options[0]?.value ?? "")
      state[name] = value
      el.textContent = ""
      el.setAttribute("role", "tablist")
      const pill = make("i", "vx-pill")
      el.append(pill)
      const buttons = options.map((option) => {
        const button = make("button", "vx-tab", option.label)
        button.type = "button"
        button.setAttribute("role", "tab")
        button.dataset.value = option.value
        button.onclick = () => choose(option.value)
        button.onkeydown = (event) => {
          const at = options.findIndex((o) => o.value === value)
          const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0
          if (!step) return
          event.preventDefault()
          const next = options[(at + step + options.length) % options.length]!
          choose(next.value)
          buttons.find((b) => b.dataset.value === next.value)?.focus()
        }
        el.append(button)
        return button
      })
      const place = () => {
        const on = buttons.find((b) => b.dataset.value === value)
        for (const b of buttons) b.setAttribute("aria-selected", String(b === on))
        pill.style.width = (on?.offsetWidth ?? 0) + "px"
        pill.style.transform = "translateX(" + (on?.offsetLeft ?? 0) + "px)"
      }
      const choose = (next: string) => {
        if (next === value) return
        value = next
        place()
        emit(name, value, el)
      }
      reflectors.set(el, (next) => ((value = String(next)), place()))
      pill.style.transition = "none"
      requestAnimationFrame(() => (place(), requestAnimationFrame(() => (pill.style.transition = ""))))
      // The app's fonts arrive as data URLs a moment after the first layout, and a resize reflows the row: re-measure.
      void doc.fonts?.ready.then(place)
      new ResizeObserver(place).observe(el)
    },
    "app-select"(el) {
      const name = nameOf(el)
      const options = optionsOf(el)
      let value = String(kept(name) ?? el.getAttribute("value") ?? options[0]?.value ?? "")
      state[name] = value
      const trigger = make("button", "vx-trigger")
      trigger.type = "button"
      trigger.setAttribute("aria-haspopup", "listbox")
      trigger.setAttribute("aria-expanded", "false")
      const text = make("span")
      trigger.append(text)
      trigger.insertAdjacentHTML("beforeend", chevron)
      const wrap = make("div")
      wrap.style.position = "relative"
      wrap.style.display = "inline-block"
      wrap.append(trigger)
      labelled(el, wrap)
      let menu: HTMLElement | undefined
      let active = 0
      const show = () => (text.textContent = options.find((o) => o.value === value)?.label ?? value)
      const close = () => {
        if (!menu) return
        menu.remove()
        menu = undefined
        trigger.setAttribute("aria-expanded", "false")
        doc.body.style.paddingBottom = ""
        removeEventListener("pointerdown", outside, true)
      }
      const outside = (event: Event) => !wrap.contains(event.target as Node) && close()
      const mark = () => menu?.querySelectorAll<HTMLElement>(".vx-item").forEach((item, i) => item.toggleAttribute("data-active", i === active))
      const pick = (option: Opt) => {
        close()
        trigger.focus()
        if (option.value === value) return
        value = option.value
        show()
        emit(name, value, el)
      }
      const open = () => {
        if (menu) return close()
        menu = make("div", "vx-menu")
        menu.setAttribute("role", "listbox")
        active = Math.max(0, options.findIndex((o) => o.value === value))
        options.forEach((option, i) => {
          const item = make("button", "vx-item")
          item.type = "button"
          item.setAttribute("role", "option")
          item.setAttribute("aria-selected", String(option.value === value))
          item.append(make("span", undefined, option.label))
          item.insertAdjacentHTML("beforeend", tick)
          item.onpointerenter = () => ((active = i), mark())
          item.onclick = () => pick(option)
          menu!.append(item)
        })
        wrap.append(menu)
        trigger.setAttribute("aria-expanded", "true")
        mark()
        const box = menu.getBoundingClientRect()
        const room = doc.documentElement.clientHeight - box.bottom - 8
        if (room < 0 && wrap.getBoundingClientRect().top - box.height - 8 > 0) menu.setAttribute("data-up", "")
        else if (room < 0) doc.body.style.paddingBottom = -room + 8 + "px"
        menu.animate([{ opacity: 0, transform: "scale(.97)" }, { opacity: 1, transform: "none" }], { duration: cfg.fade, easing: "ease-out" }) // lint-tokens-ignore: the frame has no motion library
        addEventListener("pointerdown", outside, true)
      }
      trigger.onclick = open
      trigger.onkeydown = (event) => {
        if (!menu && (event.key === "ArrowDown" || event.key === "ArrowUp")) return event.preventDefault(), open()
        if (!menu) return
        if (event.key === "Escape") return event.preventDefault(), event.stopPropagation(), close()
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault()
          active = (active + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length
          mark()
        }
        if (event.key === "Enter" || event.key === " ") event.preventDefault(), pick(options[active]!)
      }
      reflectors.set(el, (next) => ((value = String(next)), show()))
      show()
    },
    "app-slider"(el) {
      const name = nameOf(el)
      const min = Number(el.getAttribute("min") ?? 0)
      const max = Number(el.getAttribute("max") ?? 100)
      const step = Number(el.getAttribute("step") ?? ((max - min) / 100 >= 1 ? 1 : (max - min) / 100))
      const kind = el.getAttribute("format")
      let value = Number(kept(name) ?? el.getAttribute("value") ?? min)
      state[name] = value
      el.textContent = ""
      const row = make("div", "vx-row")
      row.append(make("span", "vx-label", el.getAttribute("label") ?? ""))
      const readout = make("span", "vx-num")
      row.append(readout)
      const track = make("div", "vx-track")
      const fill = make("i", "vx-fill")
      const thumb = make("i", "vx-thumb")
      const input = make("input")
      input.type = "range"
      input.min = String(min)
      input.max = String(max)
      input.step = String(step)
      input.value = String(value)
      input.setAttribute("aria-label", el.getAttribute("label") ?? name)
      track.append(make("i", "vx-rail"), fill, thumb, input)
      el.append(row, track)
      const show = () => {
        const at = max === min ? 0 : ((value - min) / (max - min)) * 100
        // The thumb travels inside the track (its centre from 6px to width - 6px), so at either end it is whole, never cut.
        fill.style.width = "calc((100% - 12px) * " + at / 100 + " + 6px)"
        thumb.style.left = "calc((100% - 12px) * " + at / 100 + ")"
        readout.textContent = format(value, kind, step)
      }
      input.oninput = () => {
        value = Number(input.value)
        show()
        emit(name, value, el)
      }
      reflectors.set(el, (next) => ((value = Number(next)), (input.value = String(value)), show()))
      show()
    },
    "app-toggle"(el) {
      const name = nameOf(el)
      let on = kept(name) !== undefined ? Boolean(kept(name)) : el.hasAttribute("checked") && el.getAttribute("checked") !== "false"
      state[name] = on
      el.textContent = ""
      const button = make("button", "vx-switch")
      button.type = "button"
      button.setAttribute("role", "switch")
      button.append(make("i", "vx-knob"), make("span", undefined, el.getAttribute("label") ?? ""))
      const show = () => button.setAttribute("aria-checked", String(on))
      button.onclick = () => ((on = !on), show(), emit(name, on, el))
      el.append(button)
      reflectors.set(el, (next) => ((on = Boolean(next)), show()))
      show()
    },
    "app-input"(el) {
      const name = nameOf(el)
      const numeric = el.getAttribute("type") === "number"
      const input = make("input", "vx-field")
      input.type = numeric ? "number" : "text"
      input.value = String(kept(name) ?? el.getAttribute("value") ?? "")
      input.placeholder = el.getAttribute("placeholder") ?? ""
      input.setAttribute("aria-label", el.getAttribute("label") ?? name)
      const read = () => (numeric ? (input.value === "" ? null : Number(input.value)) : input.value)
      state[name] = read()
      input.oninput = () => emit(name, read(), el)
      labelled(el, input)
      reflectors.set(el, (next) => (input.value = next === null || next === undefined ? "" : String(next)))
    },
    "app-button"(el) {
      const name = nameOf(el)
      const button = make("button", "vx-button", el.getAttribute("label") ?? name)
      button.type = "button"
      button.dataset.variant = el.getAttribute("variant") ?? "secondary"
      let presses = 0
      state[name] = presses
      button.onclick = () => emit(name, ++presses, el)
      el.textContent = ""
      el.append(button)
    },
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
          if (attr === "value" && reflect && tag !== "app-stat") return reflect(tag === "app-slider" ? Number(now) : now)
          if (attr === "checked" && reflect) return reflect(now !== null && now !== "false")
          builders[tag]!(this)
          if (tag === "app-stat" && attr === "value") this.querySelector(".vx-stat-value")?.animate([{ opacity: 0.35, transform: "translateY(2px)" }, { opacity: 1, transform: "none" }], { duration: cfg.fade, easing: "ease-out" }) // lint-tokens-ignore: the frame has no motion library
        }
      },
    )

  // Tweened redraws: shapes matched by id or data-key glide from their last drawn numbers to the new ones.
  const NUM = /-?\d*\.?\d+(?:e[-+]?\d+)?/gi
  const TWEENED = ["x", "y", "width", "height", "cx", "cy", "r", "rx", "ry", "x1", "y1", "x2", "y2", "d", "points", "opacity", "fill-opacity", "stroke-opacity", "transform"]
  const drawn = new WeakSet<Element>()
  const keyOf = (el: Element) => el.getAttribute("data-key") || el.id
  const ease = (t: number) => 1 - Math.pow(1 - t, 3)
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
    if (first) {
      svg.animate([{ clipPath: "inset(0 100% 0 0)", opacity: 0.4 }, { clipPath: "inset(0 0 0 0)", opacity: 1 }], { duration: cfg.draw, easing: "cubic-bezier(.2,.7,.2,1)" }) // lint-tokens-ignore: runs inside the frame
      return
    }
    for (const el of svg.querySelectorAll("[id],[data-key]")) {
      const old = before.get(keyOf(el))
      if (!old) {
        el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: cfg.fade, easing: "ease-out" }) // lint-tokens-ignore: the frame has no motion library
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

  const api = {
    state,
    get: (name: string) => (name in state ? state[name] : undefined),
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
  const mainDrawing = (): SVGSVGElement | HTMLCanvasElement | undefined => {
    let best: SVGSVGElement | HTMLCanvasElement | undefined
    let area = 0
    for (const el of doc.querySelectorAll<SVGSVGElement | HTMLCanvasElement>("body svg, body canvas")) {
      if (el.closest(".vx-head, app-select, app-tabs, defs") || el.parentElement?.closest("svg")) continue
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
      menu.style.left = "auto"
      menu.style.right = "0"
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
    if (first?.tagName === "APP-TABS") head.append(first)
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
