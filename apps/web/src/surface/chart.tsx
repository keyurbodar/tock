import { createMemo, createSignal, For, Show } from "solid-js"
import type { BreakdownItem, ChartSeries } from "@tock/protocol/surface"
import { Morph } from "~/components/ui/morph"
import { Input } from "~/components/ui/field"

const SERIES_COLORS = [
  "var(--color-hue-blue-solid)",
  "var(--color-hue-teal-solid)",
  "var(--color-hue-purple-solid)",
  "var(--color-hue-orange-solid)",
  "var(--color-hue-green-solid)",
  "var(--color-hue-yellow-solid)",
  "var(--color-hue-red-solid)",
  "var(--color-fg-muted)",
] as const

const colorAt = (index: number) => SERIES_COLORS[index % SERIES_COLORS.length]!

const formatVal = (v: number, unit?: string) => {
  const formatted = Number.isInteger(v) ? v.toLocaleString() : v.toLocaleString(undefined, { maximumFractionDigits: 2 })
  return unit ? `${formatted} ${unit}` : formatted
}

export function SurfaceChart(props: {
  title?: string
  variant: "bar" | "line" | "area" | "sparkline"
  labels: readonly string[]
  series: readonly ChartSeries[]
  unit?: string
}) {
  const [hoveredIndex, setHoveredIndex] = createSignal<number | null>(null)

  const dims = createMemo(() => {
    const isSpark = props.variant === "sparkline"
    const w = 640
    const h = isSpark ? 84 : 210
    const pad = isSpark ? { top: 8, right: 8, bottom: 8, left: 8 } : { top: 14, right: 14, bottom: 26, left: 44 }
    const plotW = w - pad.left - pad.right
    const plotH = h - pad.top - pad.bottom
    const allVals = props.series.flatMap((s) => s.values)
    const minRaw = Math.min(0, ...allVals)
    const maxRaw = Math.max(1, ...allVals)
    const span = maxRaw - minRaw || 1
    const count = Math.max(props.labels.length, ...props.series.map((s) => s.values.length), 1)
    return { w, h, pad, plotW, plotH, min: minRaw, max: maxRaw, span, count, isSpark }
  })

  const xOf = (index: number) => {
    const d = dims()
    if (d.count <= 1) return d.pad.left + d.plotW / 2
    if (props.variant === "bar") {
      const step = d.plotW / d.count
      return d.pad.left + step * index + step / 2
    }
    return d.pad.left + (index / (d.count - 1)) * d.plotW
  }

  const yOf = (value: number) => {
    const d = dims()
    return d.pad.top + d.plotH - ((value - d.min) / d.span) * d.plotH
  }

  const yTicks = createMemo(() => {
    const d = dims()
    if (d.isSpark) return []
    return [0, 0.5, 1].map((t) => {
      const val = d.min + d.span * t
      return { val, y: yOf(val) }
    })
  })

  const activePoint = createMemo(() => {
    const idx = hoveredIndex()
    if (idx === null) return null
    return {
      label: props.labels[idx] ?? String(idx + 1),
      rows: props.series.map((s, i) => ({
        name: s.name,
        color: colorAt(i),
        value: formatVal(s.values[idx] ?? 0, props.unit),
      })),
    }
  })

  return (
    <div class="flex flex-col gap-2">
      <Show when={props.title || props.series.length > 1 || activePoint()}>
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
          <Show when={props.title}>
            <span class="font-medium text-fg-strong">{props.title}</span>
          </Show>
          <Show
            when={activePoint()}
            fallback={
              <Show when={props.series.length > 1}>
                <div class="flex flex-wrap items-center gap-3 text-fg-muted">
                  <For each={props.series}>
                    {(s, i) => (
                      <span class="inline-flex items-center gap-1.5">
                        <span class="size-2 rounded-2" style={{ background: colorAt(i()) }} />
                        <span>{s.name}</span>
                      </span>
                    )}
                  </For>
                </div>
              </Show>
            }
          >
            {(pt) => (
              <div class="flex flex-wrap items-center gap-3 rounded-6 bg-surface-sunken px-2 py-0.5 text-fg-muted">
                <span class="font-medium text-fg-strong">{pt().label}</span>
                <For each={pt().rows}>
                  {(row) => (
                    <span class="inline-flex items-center gap-1 tabular-nums">
                      <span class="size-2 rounded-2" style={{ background: row.color }} />
                      <span>{row.name}:</span>
                      <span class="font-medium text-fg">{row.value}</span>
                    </span>
                  )}
                </For>
              </div>
            )}
          </Show>
        </div>
      </Show>

      <svg
        viewBox={`0 0 ${dims().w} ${dims().h}`}
        class="block w-full select-none overflow-visible"
        role="img"
        aria-label={props.title ?? "Chart"}
        onMouseLeave={() => setHoveredIndex(null)}
      >
        <For each={yTicks()}>
          {(tick) => (
            <g>
              <line
                x1={dims().pad.left}
                x2={dims().w - dims().pad.right}
                y1={tick.y}
                y2={tick.y}
                stroke="var(--color-border-faint)"
                stroke-width="1"
              />
              <text
                x={dims().pad.left - 8}
                y={tick.y + 3}
                text-anchor="end"
                fill="var(--color-fg-faint)"
                class="font-mono text-2xs tabular-nums"
              >
                {formatVal(tick.val)}
              </text>
            </g>
          )}
        </For>

        <Show when={props.variant === "bar"}>
          <For each={Array.from({ length: dims().count }, (_, idx) => idx)}>
            {(idx) => {
              const groupW = (dims().plotW / dims().count) * 0.72
              const barW = Math.max(4, groupW / Math.max(1, props.series.length) - 2)
              const startX = xOf(idx) - groupW / 2
              const baseY = yOf(0)
              return (
                <g onMouseEnter={() => setHoveredIndex(idx)}>
                  <For each={props.series}>
                    {(s, si) => {
                      const val = s.values[idx] ?? 0
                      const y = yOf(Math.max(0, val))
                      const h = Math.max(2, Math.abs(baseY - yOf(val)))
                      return (
                        <rect
                          x={startX + si() * (barW + 2)}
                          y={y}
                          width={barW}
                          height={h}
                          rx="3"
                          fill={colorAt(si())}
                          opacity={hoveredIndex() === null || hoveredIndex() === idx ? 0.92 : 0.45}
                        />
                      )
                    }}
                  </For>
                </g>
              )
            }}
          </For>
        </Show>

        <Show when={props.variant !== "bar"}>
          <For each={props.series}>
            {(s, si) => {
              const points = () => s.values.map((v, idx) => `${xOf(idx)},${yOf(v)}`).join(" ")
              const areaPath = () => {
                if (s.values.length === 0) return ""
                const firstX = xOf(0)
                const lastX = xOf(s.values.length - 1)
                const baseY = dims().pad.top + dims().plotH
                const line = s.values.map((v, idx) => `${idx === 0 ? "M" : "L"}${xOf(idx)},${yOf(v)}`).join(" ")
                return `${line} L${lastX},${baseY} L${firstX},${baseY} Z`
              }
              return (
                <g>
                  <Show when={props.variant === "area"}>
                    <path d={areaPath()} fill={colorAt(si())} opacity="0.16" />
                  </Show>
                  <polyline
                    points={points()}
                    fill="none"
                    stroke={colorAt(si())}
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                  <For each={s.values}>
                    {(v, idx) => (
                      <circle
                        cx={xOf(idx())}
                        cy={yOf(v)}
                        r={hoveredIndex() === idx() ? 4 : 2.5}
                        fill={colorAt(si())}
                      />
                    )}
                  </For>
                </g>
              )
            }}
          </For>
          <For each={Array.from({ length: dims().count }, (_, idx) => idx)}>
            {(idx) => {
              const slotW = dims().plotW / Math.max(1, dims().count)
              return (
                <rect
                  x={xOf(idx) - slotW / 2}
                  y={dims().pad.top}
                  width={slotW}
                  height={dims().plotH}
                  fill="transparent"
                  onMouseEnter={() => setHoveredIndex(idx)}
                />
              )
            }}
          </For>
        </Show>

        <Show when={!dims().isSpark}>
          <For each={props.labels}>
            {(label, idx) => {
              const step = Math.max(1, Math.ceil(props.labels.length / 8))
              return (
                <Show when={idx() % step === 0 || idx() === props.labels.length - 1}>
                  <text
                    x={xOf(idx())}
                    y={dims().h - 6}
                    text-anchor="middle"
                    fill="var(--color-fg-faint)"
                    class="font-mono text-2xs"
                  >
                    {label}
                  </text>
                </Show>
              )
            }}
          </For>
        </Show>
      </svg>
    </div>
  )
}

export function SurfaceBreakdown(props: {
  title?: string
  unit?: string
  items: readonly BreakdownItem[]
  disabled?: boolean
  readValue: (field: string, fallback: number) => number
  onChangeValue: (field: string, value: number) => void
}) {
  const resolved = createMemo(() =>
    props.items.map((item, i) => ({
      ...item,
      color: colorAt(i),
      current: item.field ? props.readValue(item.field, item.value) : item.value,
    })),
  )

  const total = createMemo(() => resolved().reduce((sum, item) => sum + Math.max(0, item.current), 0))

  return (
    <div class="flex flex-col gap-2.5">
      <div class="flex items-baseline justify-between gap-2">
        <Show when={props.title}>
          <span class="text-xs font-medium text-fg-strong">{props.title}</span>
        </Show>
        <span class="font-mono text-sm font-medium text-fg-strong tabular-nums">
          <Morph text={formatVal(total(), props.unit)} numbers />
        </span>
      </div>

      <div class="flex h-2.5 w-full overflow-hidden rounded-rounded bg-surface-sunken">
        <For each={resolved()}>
          {(item) => {
            const pct = () => (total() > 0 ? (Math.max(0, item.current) / total()) * 100 : 0)
            return (
              <div
                class="h-full transition-[width] duration-(--speed-feedback) ease-out-quint"
                style={{ width: `${pct()}%`, background: item.color }}
                title={`${item.label}: ${formatVal(item.current, props.unit)}`}
              />
            )
          }}
        </For>
      </div>

      <div class="flex flex-col gap-1.5">
        <For each={resolved()}>
          {(item) => {
            const pct = () => (total() > 0 ? Math.round((Math.max(0, item.current) / total()) * 100) : 0)
            return (
              <div class="flex items-center justify-between gap-2 rounded-6 bg-wash-faint px-2.5 py-1.5 text-sm">
                <div class="flex min-w-0 items-center gap-2">
                  <span class="size-2 shrink-0 rounded-2" style={{ background: item.color }} />
                  <span class="truncate text-fg">{item.label}</span>
                  <Show when={item.note}>
                    <span class="truncate text-xs text-fg-muted">{item.note}</span>
                  </Show>
                </div>
                <div class="flex shrink-0 items-center gap-2 tabular-nums">
                  <span class="font-mono text-xs text-fg-faint">{pct()}%</span>
                  <Show
                    when={item.field && !props.disabled}
                    fallback={<span class="font-mono text-xs font-medium text-fg-strong">{formatVal(item.current, props.unit)}</span>}
                  >
                    <Input
                      type="number"
                      min="0"
                      value={String(item.current)}
                      aria-label={item.label}
                      onInput={(e) => {
                        const next = Number(e.currentTarget.value)
                        if (Number.isFinite(next) && next >= 0 && item.field) props.onChangeValue(item.field, next)
                      }}
                      class="w-22 text-right font-mono"
                    />
                  </Show>
                </div>
              </div>
            )
          }}
        </For>
      </div>
    </div>
  )
}
