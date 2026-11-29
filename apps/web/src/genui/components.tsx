import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js"
import { Visual } from "./visual"
import { resolve, texture, type Fill } from "./dither"
import type { JSX } from "@solidjs/web"
import { Icon, type IconName } from "@tock/ui/icon"
import { TextMorph } from "@tock/ui/text-morph"
import { ack } from "@tock/ui/motion"
import { fileUrl } from "../chat/attachments"
import type { ElementProps } from "./render"

/**
 * The catalog drawn in Tock's materials. Every piece reads its props already resolved ($state, $format, $math...) and
 * writes back through set() when it is bound with $bindState. Layout pieces only place their children; data pieces
 * draw from props alone, so a streaming patch that fills one more row only adds that row.
 */

type P = ElementProps
const str = (value: unknown) => (value === null || value === undefined ? "" : String(value))
const num = (value: unknown) => (typeof value === "number" ? value : Number(value) || 0)
const fmt = (value: number) => (Math.abs(value) >= 1000 ? value.toLocaleString("en-US", { maximumFractionDigits: 1 }) : String(Math.round(value * 100) / 100))

/** **bold**, *italic* and `code` inside a Text, nothing else (no HTML ever reaches the page). */
function Inline(props: { text: string }) {
  const parts = createMemo(() => {
    const out: { kind: "b" | "i" | "c" | "t"; text: string }[] = []
    const re = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g
    let at = 0
    for (const match of props.text.matchAll(re)) {
      if (match.index! > at) out.push({ kind: "t", text: props.text.slice(at, match.index) })
      const raw = match[0]
      out.push(raw.startsWith("**") ? { kind: "b", text: raw.slice(2, -2) } : raw.startsWith("`") ? { kind: "c", text: raw.slice(1, -1) } : { kind: "i", text: raw.slice(1, -1) })
      at = match.index! + raw.length
    }
    if (at < props.text.length) out.push({ kind: "t", text: props.text.slice(at) })
    return out
  })
  return (
    <For each={parts()} keyed={false}>
      {(part) => (part().kind === "b" ? <b>{part().text}</b> : part().kind === "i" ? <em>{part().text}</em> : part().kind === "c" ? <code>{part().text}</code> : <>{part().text}</>)}
    </For>
  )
}

const Stack = (p: P) => (
  <div class="tds-gen-stack" data-dir={str(p.props.direction) || "vertical"} data-gap={str(p.props.gap) || "md"} data-align={str(p.props.align) || undefined} data-wrap={p.props.wrap ? "" : undefined}>
    {p.children}
  </div>
)
const Grid = (p: P) => (
  <div class="tds-gen-grid" data-gap={str(p.props.gap) || "md"} style={{ "--cols": String(Math.min(4, Math.max(1, num(p.props.columns) || 2))) }}>
    {p.children}
  </div>
)
const Card = (p: P) => (
  <section class="tds-gen-card" data-tone={str(p.props.tone) || undefined} data-accent={str(p.props.accent) || undefined} data-dither={p.props.dither ? "" : undefined} ref={(el) => p.props.dither && requestAnimationFrame(() => el.style.setProperty("--wash", "url(" + texture(resolve("var(--acc)", el), "dither", false, 64) + ")"))}>
    <Show when={p.props.title || p.props.aside}>
      <header class="tds-gen-card-head">
        <div class="tds-gen-card-titles">
          <Show when={p.props.title}>
            <h3 class="tds-gen-card-title">{str(p.props.title)}</h3>
          </Show>
          <Show when={p.props.subtitle}>
            <p class="tds-gen-card-sub">{str(p.props.subtitle)}</p>
          </Show>
        </div>
        <Show when={p.props.aside}>
          <span class="tds-gen-aside">{str(p.props.aside)}</span>
        </Show>
      </header>
    </Show>
    <div class="tds-gen-card-body">{p.children}</div>
  </section>
)
const Section = (p: P) => {
  const [open, setOpen] = createSignal(p.props.open !== false)
  return (
    <section class="tds-gen-section" data-open={open() ? "" : undefined}>
      <header class="tds-gen-section-head">
        <Show when={p.props.collapsible} fallback={<h4 class="tds-gen-section-title">{str(p.props.title)}</h4>}>
          <button type="button" class="tds-gen-section-title tds-press" aria-expanded={open() ? "true" : "false"} onClick={() => setOpen((now) => !now)}>
            <Icon name={open() ? "caret-down" : "caret-right"} size="chip" />
            {str(p.props.title)}
          </button>
        </Show>
        <Show when={p.props.aside}>
          <span class="tds-gen-aside">{str(p.props.aside)}</span>
        </Show>
      </header>
      <Show when={open()}>
        <div class="tds-gen-section-body">{p.children}</div>
      </Show>
    </section>
  )
}
const Divider = () => <hr class="tds-gen-rule" />
const Heading = (p: P) => (
  <div class="tds-gen-heading" role="heading" aria-level={num(p.props.level) || 2} data-level={num(p.props.level) || 2}>
    {str(p.props.text)}
  </div>
)
const Text = (p: P) => (
  <p class="tds-gen-text" data-tone={str(p.props.tone) || undefined} data-size={str(p.props.size) || undefined} dir="auto">
    <Inline text={str(p.props.text)} />
  </p>
)
const Badge = (p: P) => (
  <span class="tds-gen-badge" data-tone={str(p.props.tone) || undefined}>
    {str(p.props.label)}
  </span>
)
const Callout = (p: P) => (
  <aside class="tds-gen-callout" data-tone={str(p.props.tone) || "info"}>
    <Icon name={p.props.tone === "danger" || p.props.tone === "warning" ? "warning-circle" : p.props.tone === "success" ? "check-circle" : "sparkle"} size="chip" />
    <div>
      <Show when={p.props.title}>
        <b>{str(p.props.title)}</b>
      </Show>
      <p dir="auto">
        <Inline text={str(p.props.text)} />
      </p>
    </div>
  </aside>
)
const Metric = (p: P) => (
  <div class="tds-gen-metric" data-accent={str(p.props.accent) || undefined}>
    <span class="tds-gen-metric-label">{str(p.props.label)}</span>
    <span class="tds-gen-metric-value num">
      <TextMorph value={str(p.props.value)} mode="roll" />
      <Show when={p.props.unit}>
        <span class="tds-gen-metric-unit">{str(p.props.unit)}</span>
      </Show>
    </span>
    <Show when={Array.isArray(p.props.spark) && (p.props.spark as unknown[]).length > 1}>
      <Spark values={(p.props.spark as unknown[]).map(num)} />
    </Show>
    <Show when={p.props.delta || p.props.hint}>
      <span class="tds-gen-metric-foot" data-trend={str(p.props.trend) || undefined}>
        {str(p.props.delta)}
        <Show when={p.props.delta && p.props.hint}> · </Show>
        {str(p.props.hint)}
      </span>
    </Show>
  </div>
)
const KeyValue = (p: P) => (
  <dl class="tds-gen-kv">
    <For each={(p.props.rows as { label: unknown; value: unknown }[] | undefined) ?? []} keyed={false}>
      {(row) => (
        <div class="tds-gen-kv-row">
          <dt>{str(row().label)}</dt>
          <dd dir="auto">{str(row().value)}</dd>
        </div>
      )}
    </For>
  </dl>
)
const Table = (p: P) => {
  const columns = () => (p.props.columns as { key: string; label: string; align?: string | null }[] | undefined) ?? []
  const rows = () => (p.props.rows as Record<string, unknown>[] | undefined) ?? []
  return (
    <div class="tds-gen-table-wrap tds-scroll" data-edge-fade="x">
      <table class="tds-gen-table">
        <thead>
          <tr>
            <For each={columns()} keyed={false}>
              {(col) => <th data-align={col().align ?? undefined}>{col().label}</th>}
            </For>
          </tr>
        </thead>
        <tbody>
          <For each={rows()} keyed={false}>
            {(row) => (
              <tr>
                <For each={columns()} keyed={false}>
                  {(col) => <td data-align={col().align ?? (typeof row()[col().key] === "number" ? "end" : undefined)}>{str(row()[col().key])}</td>}
                </For>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </div>
  )
}
const List = (p: P) => {
  const items = () => (p.props.items as unknown[] | undefined) ?? []
  const body = () => <For each={items()} keyed={false}>{(item) => <li dir="auto"><Inline text={str(item())} /></li>}</For>
  return <Show when={p.props.ordered} fallback={<ul class="tds-gen-list">{body()}</ul>}><ol class="tds-gen-list">{body()}</ol></Show>
}
const Checklist = (p: P) => {
  const items = () => (p.props.items as { id: string; label: string; done?: boolean | null }[] | undefined) ?? []
  const [local, setLocal] = createSignal<Record<string, boolean>>({})
  const done = (id: string, fallback: boolean) => local()[id] ?? fallback
  return (
    <ul class="tds-gen-check">
      <For each={items()} keyed={(item) => item.id}>
        {(item) => (
          <li>
            <label>
              <input
                type="checkbox"
                checked={done(item().id, !!item().done)}
                onChange={(event) => {
                  const on = event.currentTarget.checked
                  setLocal((all) => ({ ...all, [item().id]: on }))
                  if (typeof p.props.statePath === "string" && p.props.statePath.startsWith("/")) p.write(p.props.statePath + "/" + item().id, on)
                  p.emit("change", event.currentTarget)
                }}
              />
              <span dir="auto">{item().label}</span>
            </label>
          </li>
        )}
      </For>
    </ul>
  )
}
const Progress = (p: P) => {
  const share = () => Math.max(0, Math.min(1, num(p.props.value) / (num(p.props.max) || 100)))
  return (
    <div class="tds-gen-progress" data-tone={str(p.props.tone) || undefined}>
      <Show when={p.props.label}>
        <div class="tds-gen-progress-head">
          <span>{str(p.props.label)}</span>
          <span class="num">{Math.round(share() * 100)}%</span>
        </div>
      </Show>
      <div class="tds-gen-progress-track" role="progressbar" aria-valuetext={Math.round(share() * 100) + "%"}>
        <i style={{ scale: share() + " 1" }} />
      </div>
    </div>
  )
}
const Timeline = (p: P) => (
  <ol class="tds-gen-timeline">
    <For each={(p.props.items as { time?: string | null; title: string; text?: string | null }[] | undefined) ?? []} keyed={false}>
      {(item) => (
        <li>
          <Show when={item().time}>
            <span class="tds-gen-time num">{item().time}</span>
          </Show>
          <b dir="auto">{item().title}</b>
          <Show when={item().text}>
            <p dir="auto">{item().text}</p>
          </Show>
        </li>
      )}
    </For>
  </ol>
)

/** The series in order: a card's accent first, then the rest of the vibrant palette. */
const SERIES = ["violet", "cyan", "emerald", "amber", "rose", "sky", "fuchsia", "lime"] as const
/** A dithered fill (dither-kit), when the card asks for one: dither, dotted or hatched. */
const fillOf = (value: unknown): Fill | undefined => (value === "dither" || value === "dotted" || value === "hatched" ? value : undefined)
const seriesVar = (i: number, accent?: unknown) => (typeof accent === "string" && (SERIES as readonly string[]).includes(accent) ? "var(--tds-viz-" + accent + ")" : "var(--gx-s" + (i % 8) + ")")

/** Bars, vertical for short labels and horizontal for long ones; hovering a bar lifts it and shows its value. */
const BarChart = (p: P) => {
  const data = () => (p.props.data as { label: string; value: number; accent?: string | null }[] | undefined) ?? []
  const max = () => Math.max(1, ...data().map((d) => num(d.value)))
  const horizontal = () => !!p.props.horizontal || data().some((d) => d.label.length > 10) || data().length > 8
  const [hot, setHot] = createSignal<number>()
  let host!: HTMLDivElement
  const [ready, setReady] = createSignal(false)
  onSettled(() => void setReady(true))
  const tex = (color: string) => {
    const kind = fillOf(p.props.fill)
    if (!kind || !ready()) return undefined
    return "url(" + texture(resolve(color, host), kind, horizontal(), horizontal() ? 120 : 84) + ")"
  }
  return (
    <div ref={host} class="tds-gen-bars" data-fill={fillOf(p.props.fill)} data-bloom={p.props.bloom ? "" : undefined} data-horizontal={horizontal() ? "" : undefined} role="img" aria-label={data().map((d) => d.label + " " + d.value + str(p.props.unit)).join(", ")} onPointerLeave={() => setHot(undefined)}>
      <For each={data()} keyed={(d) => d.label}>
        {(d, i) => (
          <div class="tds-gen-bar" data-hot={hot() === i() ? "" : undefined} data-dim={hot() !== undefined && hot() !== i() ? "" : undefined} onPointerEnter={() => setHot(i())} style={{ "--share": String(num(d().value) / max()), "--bar": p.props.colorful || d().accent ? seriesVar(i(), d().accent) : "var(--acc)" }}>
            <span class="tds-gen-bar-value num">{fmt(num(d().value))}{str(p.props.unit)}</span>
            <span class="tds-gen-bar-track"><i style={{ "background-image": tex(p.props.colorful || d().accent ? seriesVar(i(), d().accent) : "var(--acc)") }} /></span>
            <span class="tds-gen-bar-label">{d().label}</span>
          </div>
        )}
      </For>
    </div>
  )
}

const W = 600
const H = 168
/** Lines with an optional area fill; the pointer reads off every series at the nearest label (a crosshair). */
const LineChart = (p: P) => {
  const series = () => (p.props.series as { name: string; values: number[]; accent?: string | null }[] | undefined) ?? []
  const labels = () => (p.props.labels as string[] | undefined) ?? []
  const all = () => series().flatMap((s) => s.values.map(num))
  const lo = () => Math.min(0, ...all())
  const hi = () => Math.max(1, ...all()) * 1.08
  const n = () => Math.max(labels().length, ...series().map((s) => s.values.length), 1)
  const x = (i: number) => (n() <= 1 ? W / 2 : (i / (n() - 1)) * W)
  const y = (v: number) => H - ((v - lo()) / (hi() - lo() || 1)) * H
  const line = (values: number[]) => values.map((v, i) => (i ? "L" : "M") + x(i).toFixed(1) + " " + y(num(v)).toFixed(1)).join(" ")
  const area = (values: number[]) => line(values) + " L" + x(values.length - 1).toFixed(1) + " " + H + " L0 " + H + " Z"
  const [at, setAt] = createSignal<number>()
  let svg!: SVGSVGElement
  let plot!: HTMLDivElement
  const uid = Math.random().toString(36).slice(2, 7)
  const [ready, setReady] = createSignal(false)
  onSettled(() => void setReady(true))
  const read = (event: PointerEvent) => {
    const box = svg.getBoundingClientRect()
    const share = (event.clientX - box.left) / box.width
    setAt(Math.max(0, Math.min(n() - 1, Math.round(share * (n() - 1)))))
  }
  const grid = () => [0.25, 0.5, 0.75].map((f) => H * f)
  return (
    <figure class="tds-gen-line" onPointerLeave={() => setAt(undefined)}>
      <div ref={plot} class="tds-gen-line-plot" data-bloom={p.props.bloom ? "" : undefined}>
        <svg ref={svg} viewBox={"0 -6 " + W + " " + (H + 12)} preserveAspectRatio="none" role="img" aria-label={series().map((s) => s.name).join(", ")} onPointerMove={read} onPointerDown={read}>
          <defs>
            <For each={series()} keyed={(s) => s.name}>
              {(s, i) => (
                <>
                <Show when={fillOf(p.props.fill) && ready()} fallback={<></>}>
                  <pattern id={"gx-tex-" + uid + "-" + i()} patternUnits="userSpaceOnUse" width="16" height={fillOf(p.props.fill) === "dither" ? H : 16}>
                    <image href={texture(resolve(seriesVar(i(), s().accent), plot), fillOf(p.props.fill)!, false, 84)} width="16" height={fillOf(p.props.fill) === "dither" ? H : 16} preserveAspectRatio="none" style={{ "image-rendering": "pixelated" }} />
                  </pattern>
                </Show>
                <linearGradient id={"gx-fill-" + i()} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0" stop-color={seriesVar(i(), s().accent)} stop-opacity=".32" />
                  <stop offset="1" stop-color={seriesVar(i(), s().accent)} stop-opacity="0" />
                </linearGradient>
                </>
              )}
            </For>
          </defs>
          <For each={grid()} keyed={false}>{(g) => <line class="tds-gen-grid" x1="0" x2={W} y1={g()} y2={g()} />}</For>
          <line class="tds-gen-axis" x1="0" x2={W} y1={H} y2={H} />
          <For each={series()} keyed={(s) => s.name}>
            {(s, i) => (
              <>
                <Show when={p.props.area !== false && (p.props.area || series().length === 1 || !!fillOf(p.props.fill))}>
                  <path class="tds-gen-line-area" data-fill={fillOf(p.props.fill)} d={area(s().values)} fill={fillOf(p.props.fill) && ready() ? "url(#gx-tex-" + uid + "-" + i() + ")" : "url(#gx-fill-" + i() + ")"} />
                </Show>
                <path class="tds-gen-line-path" d={line(s().values)} pathLength="1" style={{ stroke: seriesVar(i(), s().accent), color: seriesVar(i(), s().accent) }} />
              </>
            )}
          </For>
          <Show when={at() !== undefined}>
            <line class="tds-gen-cross" x1={x(at()!)} x2={x(at()!)} y1="0" y2={H} />
          </Show>
        </svg>
        <Show when={at() !== undefined}>
          <For each={series()} keyed={(s) => s.name}>
            {(s, i) => <i class="tds-gen-dot" style={{ left: (x(at()!) / W) * 100 + "%", top: (y(num(s().values[at()!] ?? 0)) / (H + 12)) * 100 + "%", background: seriesVar(i(), s().accent) }} />}
          </For>
          <div class="tds-gen-tip" style={{ left: (x(at()!) / W) * 100 + "%" }} data-end={at()! > n() / 2 ? "" : undefined}>
            <b>{labels()[at()!] ?? ""}</b>
            <For each={series()} keyed={(s) => s.name}>
              {(s, i) => (
                <span>
                  <i style={{ background: seriesVar(i(), s().accent) }} />
                  {series().length > 1 ? s().name + " " : ""}
                  <span class="num">{fmt(num(s().values[at()!] ?? 0))}{str(p.props.unit)}</span>
                </span>
              )}
            </For>
          </div>
        </Show>
      </div>
      <figcaption>
        <span class="tds-gen-line-x">
          <For each={labels().length > 7 ? [labels()[0]!, labels()[Math.floor(labels().length / 2)]!, labels()[labels().length - 1]!] : labels()} keyed={false}>
            {(label) => <span>{label()}</span>}
          </For>
        </span>
        <Show when={series().length > 1}>
          <span class="tds-gen-legend">
            <For each={series()} keyed={(s) => s.name}>
              {(s, i) => (
                <span>
                  <i style={{ background: seriesVar(i(), s().accent) }} />
                  {s().name}
                </span>
              )}
            </For>
          </span>
        </Show>
      </figcaption>
    </figure>
  )
}
/** Parts of a whole; the slice you hover thickens and the centre reads it out. */
const DonutChart = (p: P) => {
  const data = () => (p.props.data as { label: string; value: number }[] | undefined) ?? []
  const total = () => data().reduce((sum, d) => sum + Math.max(0, num(d.value)), 0) || 1
  const arcs = createMemo(() => {
    let at = 0
    return data().map((d, i) => {
      const share = Math.max(0, num(d.value)) / total()
      const arc = { label: d.label, value: num(d.value), share, start: at, i }
      at += share
      return arc
    })
  })
  const [hot, setHot] = createSignal<number>()
  const R = 15.915
  const centre = () => {
    const h = hot()
    if (h === undefined) return { big: str(p.props.center) || fmt(total()) + str(p.props.unit), small: "Total" }
    const a = arcs()[h]!
    return { big: Math.round(a.share * 100) + "%", small: a.label }
  }
  return (
    <div class="tds-gen-donut" onPointerLeave={() => setHot(undefined)}>
      <div class="tds-gen-donut-ring">
        <svg viewBox="0 0 42 42" role="img" aria-label={data().map((d) => d.label + " " + d.value).join(", ")}>
          <circle class="tds-gen-donut-track" cx="21" cy="21" r={R} />
          <For each={arcs()} keyed={(a) => a.label}>
            {(a) => <circle class="tds-gen-donut-arc" data-hot={hot() === a().i ? "" : undefined} data-dim={hot() !== undefined && hot() !== a().i ? "" : undefined} style={{ stroke: seriesVar(a().i) }} cx="21" cy="21" r={R} stroke-dasharray={Math.max(0, a().share * 100 - 0.6).toFixed(2) + " " + (100 - Math.max(0, a().share * 100 - 0.6)).toFixed(2)} stroke-dashoffset={(25 - a().start * 100).toFixed(2)} onPointerEnter={() => setHot(a().i)} />}
          </For>
        </svg>
        <div class="tds-gen-donut-centre">
          <b class="num"><TextMorph value={centre().big} mode="calm" /></b>
          <span><TextMorph value={centre().small} mode="calm" /></span>
        </div>
      </div>
      <ul class="tds-gen-legend" data-column="">
        <For each={arcs()} keyed={(a) => a.label}>
          {(a) => (
            <li data-hot={hot() === a().i ? "" : undefined} onPointerEnter={() => setHot(a().i)}>
              <i style={{ background: seriesVar(a().i) }} />
              <span>{a().label}</span>
              <span class="num">{fmt(a().value)}{str(p.props.unit)}</span>
            </li>
          )}
        </For>
      </ul>
    </div>
  )
}
const Sparkline = (p: P) => <Spark values={((p.props.values as number[] | undefined) ?? []).map(num)} />
function Spark(props: { values: number[] }) {
  const d = () => {
    const v = props.values
    const lo = Math.min(...v)
    const hi = Math.max(...v)
    return v.map((n, i) => (i ? "L" : "M") + ((i / Math.max(1, v.length - 1)) * 60).toFixed(1) + " " + (16 - ((n - lo) / (hi - lo || 1)) * 16).toFixed(1)).join(" ")
  }
  return (
    <svg class="tds-gen-spark" viewBox="-1 -2 62 20" preserveAspectRatio="none" aria-hidden="true">
      <path class="tds-gen-spark-area" d={d() + " L60 18 L0 18 Z"} />
      <path d={d()} />
    </svg>
  )
}

const ICON: Record<string, IconName> = { arrow: "arrow-right", send: "paper-plane-tilt", copy: "copy", link: "arrow-square-out", plus: "plus", check: "check" }
const Button = (p: P) => {
  const [done, setDone] = createSignal(false)
  return (
    <button
      type="button"
      class="tds-gen-button tds-press"
      data-variant={str(p.props.variant) || "secondary"}
      data-done={done() ? "" : undefined}
      disabled={!p.bound("press")}
      onClick={(event) => {
        // The button answers on itself: a squash, and its icon turns to a check (the message is on its way).
        ack.yes(event.currentTarget)
        p.emit("press", event.currentTarget)
        setDone(true)
        setTimeout(() => setDone(false), 1400)
      }}
    >
      <span>{str(p.props.label)}</span>
      <Show when={p.props.icon}>
        <Icon name={done() ? "check" : (ICON[str(p.props.icon)] ?? "arrow-right")} size="chip" />
      </Show>
    </button>
  )
}
/** A segmented switch whose highlight slides to the tab you pick (measured, transform only). */
const Tabs = (p: P) => {
  let box!: HTMLDivElement
  const [ind, setInd] = createSignal({ x: 0, w: 0 })
  const tabs = () => (p.props.tabs as { value: string; label: string }[] | undefined) ?? []
  const place = () => {
    const on = box?.querySelector<HTMLElement>("[aria-selected=true]")
    if (on) setInd({ x: on.offsetLeft, w: on.offsetWidth })
  }
  createEffect(() => [p.props.value, tabs().length] as const, () => void requestAnimationFrame(place))
  return (
    <div ref={box} class="tds-gen-tabs" role="tablist" style={{ "--x": ind().x + "px", "--w": ind().w + "px" }} data-ready={ind().w ? "" : undefined}>
      <i class="tds-gen-tabs-pill" aria-hidden="true" />
      <For each={tabs()} keyed={(t) => t.value}>
        {(tab) => (
          <button type="button" role="tab" class="tds-press" aria-selected={p.props.value === tab().value ? "true" : "false"} onClick={(event) => (p.set("value", tab().value), p.emit("change", event.currentTarget))}>
            {tab().label}
          </button>
        )}
      </For>
    </div>
  )
}
const Toggle = (p: P) => (
  <label class="tds-gen-toggle">
    <span>{str(p.props.label)}</span>
    <input type="checkbox" role="switch" checked={!!p.props.checked} onChange={(event) => (p.set("checked", event.currentTarget.checked), p.emit("change", event.currentTarget))} />
  </label>
)
/** A real slider: a thick track filled with the card's colour, a thumb with a value bubble while you drag; a native range on top keeps keyboard and screen readers. */
const Slider = (p: P) => {
  const min = () => num(p.props.min)
  const max = () => num(p.props.max) || 100
  const value = () => num(p.props.value ?? p.props.min)
  const share = () => Math.max(0, Math.min(1, (value() - min()) / (max() - min() || 1)))
  const [dragging, setDragging] = createSignal(false)
  return (
    <div class="tds-gen-slider" data-dragging={dragging() ? "" : undefined} style={{ "--p": String(share()) }}>
      <div class="tds-gen-slider-head">
        <span>{str(p.props.label)}</span>
        <span class="tds-gen-slider-value num">
          <TextMorph value={fmt(value())} mode="roll" />
          <span class="tds-gen-unit">{str(p.props.unit)}</span>
        </span>
      </div>
      <div class="tds-gen-slider-rail">
        <i class="tds-gen-slider-fill" />
        <i class="tds-gen-slider-thumb">
          <span class="tds-gen-slider-bubble num">{fmt(value())}{str(p.props.unit)}</span>
        </i>
        <input
          type="range"
          aria-label={str(p.props.label)}
          min={min()}
          max={max()}
          step={num(p.props.step) || 1}
          value={value()}
          onPointerDown={() => setDragging(true)}
          onPointerUp={() => setDragging(false)}
          onPointerCancel={() => setDragging(false)}
          onInput={(event) => p.set("value", Number(event.currentTarget.value))}
          onChange={(event) => (setDragging(false), p.emit("change", event.currentTarget))}
        />
      </div>
      <div class="tds-gen-slider-ends num">
        <span>{fmt(min())}</span>
        <span>{fmt(max())}</span>
      </div>
    </div>
  )
}
/** Synara's compare block: options side by side, the recommended one lit in its colour. */
const Compare = (p: P) => (
  <div class="tds-gen-compare">
    <For each={(p.props.options as { name: string; tag?: string | null; price?: string | null; pros?: string[] | null; cons?: string[] | null; pick?: boolean | null; accent?: string | null }[] | undefined) ?? []} keyed={(o) => o.name}>
      {(o, i) => (
        <section class="tds-gen-option" data-pick={o().pick ? "" : undefined} style={{ "--acc": o().accent ? seriesVar(i(), o().accent) : o().pick ? "var(--acc)" : seriesVar(i() + 1) }}>
          <header>
            <b dir="auto">{o().name}</b>
            <Show when={o().pick}>
              <span class="tds-gen-pick">Pick</span>
            </Show>
          </header>
          <Show when={o().tag || o().price}>
            <div class="tds-gen-option-meta">
              <span>{o().tag ?? ""}</span>
              <span class="num">{o().price ?? ""}</span>
            </div>
          </Show>
          <ul>
            <For each={o().pros ?? []} keyed={false}>{(t) => <li data-kind="pro"><Icon name="check" size="chip" /><span dir="auto">{t()}</span></li>}</For>
            <For each={o().cons ?? []} keyed={false}>{(t) => <li data-kind="con"><Icon name="minus" size="chip" /><span dir="auto">{t()}</span></li>}</For>
          </ul>
        </section>
      )}
    </For>
  </div>
)
/** Synara's choices: cards to pick from. One pick sends at once; with multiple, tick several and send once. */
const Choices = (p: P) => {
  const options = () => (p.props.options as { label: string; description?: string | null; send: string }[] | undefined) ?? []
  const [picked, setPicked] = createSignal<readonly string[]>([])
  const [sent, setSent] = createSignal(false)
  const go = (texts: readonly string[], el: Element) => {
    if (!texts.length || sent()) return
    ack.yes(el)
    setSent(true)
    p.send(texts.join("\n"))
  }
  return (
    <div class="tds-gen-choices" data-sent={sent() ? "" : undefined}>
      <Show when={p.props.question}>
        <b class="tds-gen-choices-q" dir="auto">{str(p.props.question)}</b>
      </Show>
      <div class="tds-gen-choices-grid">
        <For each={options()} keyed={(o) => o.label}>
          {(o, i) => (
            <button
              type="button"
              class="tds-gen-choice tds-press"
              style={{ "--acc": seriesVar(i()) }}
              aria-pressed={picked().includes(o().send) ? "true" : "false"}
              disabled={sent()}
              onClick={(event) => (p.props.multiple ? setPicked((all) => (all.includes(o().send) ? all.filter((x) => x !== o().send) : [...all, o().send])) : go([o().send], event.currentTarget))}
            >
              <span class="tds-gen-choice-dot" />
              <span class="tds-gen-choice-text">
                <b dir="auto">{o().label}</b>
                <Show when={o().description}>
                  <span dir="auto">{o().description}</span>
                </Show>
              </span>
            </button>
          )}
        </For>
      </div>
      <Show when={p.props.multiple}>
        <button type="button" class="tds-gen-button tds-press" data-variant="primary" disabled={!picked().length || sent()} onClick={(event) => go(picked(), event.currentTarget)}>
          <span>{sent() ? "Sent" : "Send " + (picked().length || "")}</span>
          <Icon name={sent() ? "check" : "arrow-right"} size="chip" />
        </button>
      </Show>
    </div>
  )
}
const Select = (p: P) => (
  <label class="tds-gen-field">
    <Show when={p.props.label}>
      <span>{str(p.props.label)}</span>
    </Show>
    <span class="tds-gen-select">
      <select value={str(p.props.value)} onChange={(event) => (p.set("value", event.currentTarget.value), p.emit("change", event.currentTarget))}>
        <For each={(p.props.options as { value: string; label: string }[] | undefined) ?? []} keyed={(o) => o.value}>
          {(option) => <option value={option().value}>{option().label}</option>}
        </For>
      </select>
      <Icon name="caret-down" size="chip" />
    </span>
  </label>
)
const Input = (p: P) => (
  <label class="tds-gen-field">
    <Show when={p.props.label}>
      <span>{str(p.props.label)}</span>
    </Show>
    <input type="text" aria-label={str(p.props.label) || str(p.props.placeholder)} placeholder={str(p.props.placeholder)} value={str(p.props.value)} onInput={(event) => p.set("value", event.currentTarget.value)} onKeyDown={(event) => event.key === "Enter" && p.emit("submit", event.currentTarget)} />
  </label>
)
const Image = (p: P) => {
  const src = () => {
    const raw = str(p.props.src)
    if (raw.startsWith("tock-file:")) return fileUrl(raw.slice("tock-file:".length))
    return raw.startsWith("https://") ? raw : ""
  }
  return (
    <Show when={src()}>
      <figure class="tds-gen-image">
        <img src={src()} alt={str(p.props.alt)} loading="lazy" draggable={false} />
        <Show when={p.props.caption}>
          <figcaption>{str(p.props.caption)}</figcaption>
        </Show>
      </figure>
    </Show>
  )
}

export const registry: Record<string, (props: P) => JSX.Element> = {
  Stack, Grid, Card, Section, Divider, Heading, Text, Badge, Callout, Metric, KeyValue, Table, List, Checklist, Progress, Timeline, BarChart, LineChart, DonutChart, Sparkline, Button, Tabs, Toggle, Slider, Input, Select, Image, Compare, Choices, Visual,
}
