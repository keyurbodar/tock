import { createMemo, createSignal, For, Show } from "solid-js"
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
  <section class="tds-gen-card" data-tone={str(p.props.tone) || undefined}>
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
  <div class="tds-gen-metric">
    <span class="tds-gen-metric-label">{str(p.props.label)}</span>
    <span class="tds-gen-metric-value num">
      <TextMorph value={str(p.props.value)} mode="roll" />
      <Show when={p.props.unit}>
        <span class="tds-gen-metric-unit">{str(p.props.unit)}</span>
      </Show>
    </span>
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

const BarChart = (p: P) => {
  const data = () => (p.props.data as { label: string; value: number }[] | undefined) ?? []
  const max = () => Math.max(1, ...data().map((d) => num(d.value)))
  return (
    <div class="tds-gen-bars" data-horizontal={p.props.horizontal ? "" : undefined} role="img" aria-label={data().map((d) => d.label + " " + d.value + str(p.props.unit)).join(", ")}>
      <For each={data()} keyed={(d) => d.label}>
        {(d) => (
          <div class="tds-gen-bar">
            <span class="tds-gen-bar-label">{d().label}</span>
            <span class="tds-gen-bar-track">
              <i style={{ "--share": String(num(d().value) / max()) }} />
            </span>
            <span class="tds-gen-bar-value num">{fmt(num(d().value))}{str(p.props.unit)}</span>
          </div>
        )}
      </For>
    </div>
  )
}
const W = 320
const H = 120
const LineChart = (p: P) => {
  const series = () => (p.props.series as { name: string; values: number[] }[] | undefined) ?? []
  const labels = () => (p.props.labels as string[] | undefined) ?? []
  const all = () => series().flatMap((s) => s.values.map(num))
  const lo = () => Math.min(0, ...all())
  const hi = () => Math.max(1, ...all())
  const x = (i: number, n: number) => (n <= 1 ? W / 2 : (i / (n - 1)) * W)
  const y = (v: number) => H - ((v - lo()) / (hi() - lo() || 1)) * H
  const path = (values: number[]) => values.map((v, i) => (i ? "L" : "M") + x(i, values.length).toFixed(1) + " " + y(num(v)).toFixed(1)).join(" ")
  return (
    <figure class="tds-gen-line">
      <svg viewBox={"-4 -4 " + (W + 8) + " " + (H + 8)} preserveAspectRatio="none" role="img" aria-label={series().map((s) => s.name).join(", ")}>
        <line class="tds-gen-axis" x1="0" x2={W} y1={y(0)} y2={y(0)} />
        <For each={series()} keyed={(s) => s.name}>
          {(s, i) => <path class="tds-gen-line-path" data-i={i()} d={path(s().values)} pathLength="1" />}
        </For>
      </svg>
      <figcaption>
        <span class="tds-gen-line-x">
          <For each={labels().length > 6 ? [labels()[0]!, labels()[labels().length - 1]!] : labels()} keyed={false}>
            {(label) => <span>{label()}</span>}
          </For>
        </span>
        <Show when={series().length > 1}>
          <span class="tds-gen-legend">
            <For each={series()} keyed={(s) => s.name}>
              {(s, i) => (
                <span data-i={i()}>
                  <i />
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
  const R = 15.915
  return (
    <div class="tds-gen-donut">
      <svg viewBox="0 0 42 42" role="img" aria-label={data().map((d) => d.label + " " + d.value).join(", ")}>
        <circle class="tds-gen-donut-track" cx="21" cy="21" r={R} />
        <For each={arcs()} keyed={(a) => a.label}>
          {(a) => <circle class="tds-gen-donut-arc" data-i={a().i % 6} cx="21" cy="21" r={R} stroke-dasharray={(a().share * 100).toFixed(2) + " " + (100 - a().share * 100).toFixed(2)} stroke-dashoffset={(25 - a().start * 100).toFixed(2)} />}
        </For>
        <Show when={p.props.center}>
          <text x="21" y="22.5" class="tds-gen-donut-center">{str(p.props.center)}</text>
        </Show>
      </svg>
      <ul class="tds-gen-legend" data-column="">
        <For each={arcs()} keyed={(a) => a.label}>
          {(a) => (
            <li data-i={a().i % 6}>
              <i />
              <span>{a().label}</span>
              <span class="num">{fmt(a().value)}{str(p.props.unit)}</span>
            </li>
          )}
        </For>
      </ul>
    </div>
  )
}
const Sparkline = (p: P) => {
  const values = () => ((p.props.values as number[] | undefined) ?? []).map(num)
  const d = () => {
    const v = values()
    const lo = Math.min(...v)
    const hi = Math.max(...v)
    return v.map((n, i) => (i ? "L" : "M") + ((i / Math.max(1, v.length - 1)) * 60).toFixed(1) + " " + (16 - ((n - lo) / (hi - lo || 1)) * 16).toFixed(1)).join(" ")
  }
  return (
    <svg class="tds-gen-spark" data-tone={str(p.props.tone) || undefined} viewBox="-1 -1 62 18" aria-hidden="true">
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
        // The button answers on itself: a squash, and a send turns to a check (the message is on its way).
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
const Tabs = (p: P) => (
  <div class="tds-gen-tabs" role="tablist">
    <For each={(p.props.tabs as { value: string; label: string }[] | undefined) ?? []} keyed={(t) => t.value}>
      {(tab) => (
        <button type="button" role="tab" class="tds-press" aria-selected={p.props.value === tab().value ? "true" : "false"} onClick={(event) => (p.set("value", tab().value), p.emit("change", event.currentTarget))}>
          {tab().label}
        </button>
      )}
    </For>
  </div>
)
const Toggle = (p: P) => (
  <label class="tds-gen-toggle">
    <span>{str(p.props.label)}</span>
    <input type="checkbox" role="switch" checked={!!p.props.checked} onChange={(event) => (p.set("checked", event.currentTarget.checked), p.emit("change", event.currentTarget))} />
  </label>
)
const Slider = (p: P) => (
  <label class="tds-gen-slider">
    <span class="tds-gen-slider-head">
      <span>{str(p.props.label)}</span>
      <span class="num">
        <TextMorph value={fmt(num(p.props.value ?? p.props.min))} mode="roll" />
        {str(p.props.unit)}
      </span>
    </span>
    <input type="range" min={num(p.props.min)} max={num(p.props.max)} step={num(p.props.step) || 1} value={num(p.props.value ?? p.props.min)} onInput={(event) => p.set("value", Number(event.currentTarget.value))} onChange={(event) => p.emit("change", event.currentTarget)} />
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
const Select = (p: P) => (
  <label class="tds-gen-field">
    <Show when={p.props.label}>
      <span>{str(p.props.label)}</span>
    </Show>
    <select value={str(p.props.value)} onChange={(event) => (p.set("value", event.currentTarget.value), p.emit("change", event.currentTarget))}>
      <For each={(p.props.options as { value: string; label: string }[] | undefined) ?? []} keyed={(o) => o.value}>
        {(option) => <option value={option().value}>{option().label}</option>}
      </For>
    </select>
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
  Stack, Grid, Card, Section, Divider, Heading, Text, Badge, Callout, Metric, KeyValue, Table, List, Checklist, Progress, Timeline, BarChart, LineChart, DonutChart, Sparkline, Button, Tabs, Toggle, Slider, Input, Select, Image,
}
