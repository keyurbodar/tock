import * as Predicate from "effect/Predicate"
import { VIZ_PALETTE_PRESETS } from "./palettes"
import { isBinding, normalizePointer as normalizePointerRaw } from "./pointer"
import type {
  ActionButton,
  Bindable,
  BreakdownItem,
  ChartSeries,
  ChartVariant,
  ChoiceOption,
  ListItem,
  SketchColor,
  SketchElement,
  SketchFillStyle,
  StatItem,
  StepItem,
  StepState,
  SurfaceAction,
  SurfaceCondition,
  SurfaceEventAction,
  SurfaceNode,
  SurfacePalette,
  SurfaceProblem,
  SurfaceTone,
  SurfaceValidationResult,
  TabItem,
  TableCell,
  TableColumn,
} from "./types"

/** `""` and `"/"` (the root pointer) are not valid binding/field pointers in a surface. */
function normalizePointer(raw: string): string {
  const ptr = normalizePointerRaw(raw)
  return ptr === "/" ? "" : ptr
}

/** A `$bind` object with a valid (non-empty, non-root) pointer, or undefined when the pointer is `""`/`"/"`. */
function bindableBinding(raw: { readonly $bind: string }): { readonly $bind: string } | undefined {
  const ptr = normalizePointer(raw.$bind)
  return ptr ? { $bind: ptr } : undefined
}

const MAX_NODES = 48
const MAX_DEPTH = 4
const MAX_LAYOUT_BYTES = 24_000
const MAX_DATA_BYTES = 48_000
const EVENT_NAME = /^[a-z][a-z0-9_-]{0,39}$/
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/
const TONES = new Set<SurfaceTone>(["neutral", "good", "warn", "bad"])
const STEP_STATES = new Set<StepState>(["pending", "active", "done", "failed", "skipped"])
const CHART_VARIANTS = new Set<ChartVariant>([
  "bar",
  "stacked-bar",
  "horizontal-bar",
  "line",
  "area",
  "stacked-area",
  "pie",
  "donut",
  "radial-bar",
  "radar",
  "scatter",
  "funnel",
  "gauge",
  "treemap",
  "sparkline",
])
const SKETCH_FILL_STYLES = new Set<SketchFillStyle>(["hachure", "solid", "zigzag", "cross-hatch", "dots", "dashed", "zigzag-line"])
const INPUT_KINDS = new Set(["text", "email", "number", "url"] as const)

const str = (v: unknown, max = 400): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined)
const bool = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : undefined)

function safeUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined
  const trimmed = raw.trim()
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  if (trimmed.startsWith("/api/files/") || trimmed.startsWith("/api/v1/files/")) return trimmed
  return undefined
}

function toneOf(raw: unknown): SurfaceTone {
  return typeof raw === "string" && TONES.has(raw as SurfaceTone) ? (raw as SurfaceTone) : "neutral"
}

const PRESET_LIST = Object.keys(VIZ_PALETTE_PRESETS).join(", ")

export function normalizePalette(raw: unknown): SurfacePalette | undefined {
  if (typeof raw === "string") {
    const slug = raw.trim().toLowerCase().replace(/\s+/g, "-")
    return Object.hasOwn(VIZ_PALETTE_PRESETS, slug) ? slug : undefined
  }
  if (Array.isArray(raw)) {
    const hexes = raw
      .filter((c): c is string => typeof c === "string" && HEX_COLOR.test(c.trim()))
      .map((c) => c.trim().toLowerCase())
      .slice(0, 10)
    return hexes.length > 0 ? hexes : undefined
  }
  return undefined
}

function bindablePalette(raw: unknown, path?: string, problems?: SurfaceProblem[]): Bindable<SurfacePalette> | undefined {
  if (raw === undefined || raw === null) return undefined
  if (isBinding(raw)) {
    const ptr = normalizePointer(raw.$bind)
    return ptr ? { $bind: ptr } : undefined
  }
  const resolved = normalizePalette(raw)
  if (!resolved && path && problems) {
    problems.push({
      path,
      message: `Invalid palette. Use a preset (${PRESET_LIST}) or an array of #rrggbb hex colors.`,
    })
  }
  return resolved
}

function bindableStr(raw: unknown, max = 400): Bindable<string> | undefined {
  if (isBinding(raw)) {
    const ptr = normalizePointer(raw.$bind)
    return ptr ? { $bind: ptr } : undefined
  }
  return str(raw, max)
}

function sketchColor(raw: unknown): SketchColor | undefined {
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw <= 15) return raw
  if (typeof raw === "string") {
    const trimmed = raw.trim()
    if (HEX_COLOR.test(trimmed)) return trimmed.toLowerCase()
    if (trimmed === "fg" || trimmed === "muted" || trimmed === "accent") return trimmed
  }
  return undefined
}

function clampCoord(n: number | undefined): number | undefined {
  if (n === undefined) return undefined
  return Math.max(-10_000, Math.min(10_000, n))
}

function clampExtent(n: number | undefined): number | undefined {
  if (n === undefined || n <= 0) return undefined
  return Math.min(10_000, n)
}

function sketchPoints(raw: unknown): readonly (readonly [number, number])[] | undefined {
  if (!Array.isArray(raw) || raw.length < 2) return undefined
  const pts: [number, number][] = []
  for (const entry of raw.slice(0, 64)) {
    if (!Array.isArray(entry) || entry.length < 2) continue
    const x = clampCoord(num(entry[0]))
    const y = clampCoord(num(entry[1]))
    if (x !== undefined && y !== undefined) pts.push([x, y])
  }
  return pts.length >= 2 ? pts : undefined
}

function pairCoords(raw: unknown): readonly [number, number] | undefined {
  if (Array.isArray(raw) && raw.length >= 2) {
    const x = clampCoord(num(raw[0]))
    const y = clampCoord(num(raw[1]))
    if (x !== undefined && y !== undefined) return [x, y]
  }
  if (Predicate.isObject(raw)) {
    const x = clampCoord(num(raw.x))
    const y = clampCoord(num(raw.y))
    if (x !== undefined && y !== undefined) return [x, y]
  }
  return undefined
}

function normalizeSketchElement(raw: unknown): SketchElement | undefined {
  if (!Predicate.isObject(raw) || typeof raw.kind !== "string") return undefined
  const stroke = sketchColor(raw.stroke)
  const fill = sketchColor(raw.fill)
  const fillStyle =
    typeof raw.fillStyle === "string" && SKETCH_FILL_STYLES.has(raw.fillStyle as SketchFillStyle)
      ? (raw.fillStyle as SketchFillStyle)
      : undefined
  const strokeWidth = num(raw.strokeWidth)
  const roughness = num(raw.roughness)
  const style = {
    ...(stroke !== undefined ? { stroke } : {}),
    ...(fill !== undefined ? { fill } : {}),
    ...(fillStyle ? { fillStyle } : {}),
    ...(strokeWidth !== undefined && strokeWidth > 0 && strokeWidth <= 12 ? { strokeWidth } : {}),
    ...(roughness !== undefined && roughness >= 0 && roughness <= 5 ? { roughness } : {}),
  }
  const label = str(raw.label ?? raw.text, 120)
  switch (raw.kind) {
    case "rect": {
      const x = clampCoord(num(raw.x))
      const y = clampCoord(num(raw.y))
      const w = clampExtent(num(raw.w ?? raw.width))
      const h = clampExtent(num(raw.h ?? raw.height))
      if (x === undefined || y === undefined || w === undefined || h === undefined) return undefined
      return { kind: "rect", x, y, w, h, ...style, ...(label ? { label } : {}) }
    }
    case "circle": {
      const x = clampCoord(num(raw.x ?? raw.cx))
      const y = clampCoord(num(raw.y ?? raw.cy))
      const r = num(raw.r ?? raw.radius)
      const d = clampExtent(num(raw.d ?? raw.diameter) ?? (r !== undefined ? r * 2 : undefined))
      if (x === undefined || y === undefined || d === undefined) return undefined
      return { kind: "circle", x, y, d, ...style, ...(label ? { label } : {}) }
    }
    case "ellipse": {
      const x = clampCoord(num(raw.x ?? raw.cx))
      const y = clampCoord(num(raw.y ?? raw.cy))
      const rx = num(raw.rx)
      const ry = num(raw.ry)
      const w = clampExtent(num(raw.w ?? raw.width) ?? (rx !== undefined ? rx * 2 : undefined))
      const h = clampExtent(num(raw.h ?? raw.height) ?? (ry !== undefined ? ry * 2 : undefined))
      if (x === undefined || y === undefined || w === undefined || h === undefined) return undefined
      return { kind: "ellipse", x, y, w, h, ...style, ...(label ? { label } : {}) }
    }
    case "line": {
      const from = pairCoords(raw.from)
      const to = pairCoords(raw.to)
      const x1 = clampCoord(num(raw.x1) ?? from?.[0])
      const y1 = clampCoord(num(raw.y1) ?? from?.[1])
      const x2 = clampCoord(num(raw.x2) ?? to?.[0])
      const y2 = clampCoord(num(raw.y2) ?? to?.[1])
      if (x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined) return undefined
      return { kind: "line", x1, y1, x2, y2, ...style, ...(bool(raw.dashed) ? { dashed: true } : {}) }
    }
    case "arrow": {
      const from = pairCoords(raw.from)
      const to = pairCoords(raw.to)
      const x1 = clampCoord(num(raw.x1) ?? from?.[0])
      const y1 = clampCoord(num(raw.y1) ?? from?.[1])
      const x2 = clampCoord(num(raw.x2) ?? to?.[0])
      const y2 = clampCoord(num(raw.y2) ?? to?.[1])
      if (x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined) return undefined
      return { kind: "arrow", x1, y1, x2, y2, ...style, ...(bool(raw.dashed) ? { dashed: true } : {}), ...(label ? { label } : {}) }
    }
    case "polygon": {
      const points = sketchPoints(raw.points)
      if (!points || points.length < 3) return undefined
      return { kind: "polygon", points, ...style, ...(label ? { label } : {}) }
    }
    case "curve": {
      const points = sketchPoints(raw.points)
      if (!points) return undefined
      return { kind: "curve", points, ...style, ...(bool(raw.closed) ? { closed: true } : {}) }
    }
    case "path": {
      const d = str(raw.d, 2000)
      if (!d || !/^[MmLlHhVvCcSsQqTtAaZz0-9.,\s+-]+$/.test(d)) return undefined
      return { kind: "path", d, ...style }
    }
    case "text": {
      const x = clampCoord(num(raw.x)), y = clampCoord(num(raw.y)), text = str(raw.text ?? raw.label, 200)
      if (x === undefined || y === undefined || !text) return undefined
      const size = num(raw.size)
      const align = raw.align === "start" || raw.align === "middle" || raw.align === "end" ? raw.align : undefined
      const weight = raw.weight === "normal" || raw.weight === "medium" || raw.weight === "bold" ? raw.weight : undefined
      const color = sketchColor(raw.color)
      return {
        kind: "text",
        x,
        y,
        text,
        ...(size !== undefined && size >= 8 && size <= 64 ? { size } : {}),
        ...(align ? { align } : {}),
        ...(weight ? { weight } : {}),
        ...(color !== undefined ? { color } : {}),
      }
    }
    default:
      return undefined
  }
}

function normalizeCondition(raw: unknown): SurfaceCondition | undefined {
  if (!Predicate.isObject(raw) || typeof raw.path !== "string" || !raw.path.trim()) return undefined
  const path = normalizePointer(raw.path)
  if (!path) return undefined
  const hasEquals = "equals" in raw && raw.equals !== undefined
  const hasNotEquals = "notEquals" in raw && raw.notEquals !== undefined
  const hasTruthy = typeof raw.truthy === "boolean"
  if (!hasEquals && !hasNotEquals && !hasTruthy) return { path, truthy: true }
  return {
    path,
    ...(hasEquals ? { equals: raw.equals } : {}),
    ...(hasNotEquals ? { notEquals: raw.notEquals } : {}),
    ...(hasTruthy ? { truthy: raw.truthy as boolean } : {}),
  }
}

function normalizeAction(
  raw: unknown,
  path: string,
  problems: SurfaceProblem[],
): SurfaceAction | undefined {
  if (!Predicate.isObject(raw)) {
    problems.push({ path, message: "Action must be an object: { say }, { event }, { link }, { set, value }, { toggle }, or { copy }." })
    return undefined
  }
  const hasSay = typeof raw.say === "string" || (raw.kind === "say" && typeof raw.text === "string")
  const hasEvent = typeof raw.event === "string"
  const hasLink = typeof raw.link === "string" || (raw.kind === "link" && typeof raw.url === "string")
  const hasSet = typeof raw.set === "string" || (raw.kind === "set" && typeof raw.path === "string")
  const hasToggle = typeof raw.toggle === "string" || (raw.kind === "toggle" && typeof raw.path === "string")
  const hasCopy = typeof raw.copy === "string" || (raw.kind === "copy" && typeof raw.text === "string")
  const count = Number(hasSay) + Number(hasEvent) + Number(hasLink) + Number(hasSet) + Number(hasToggle) + Number(hasCopy)
  if (count !== 1) {
    problems.push({ path, message: "Action must have exactly one of say, event, link, set, toggle, or copy." })
    return undefined
  }
  if (hasSet) {
    const ptr = normalizePointer(String(raw.set ?? raw.path))
    if (!ptr) {
      problems.push({ path, message: "set action needs a non-empty JSON pointer path." })
      return undefined
    }
    if (!("value" in raw) || raw.value === undefined) {
      problems.push({ path, message: "set action needs a defined value." })
      return undefined
    }
    return { kind: "set", path: ptr, value: raw.value }
  }
  if (hasToggle) {
    const ptr = normalizePointer(String(raw.toggle ?? raw.path))
    if (!ptr) {
      problems.push({ path, message: "toggle action needs a non-empty JSON pointer path." })
      return undefined
    }
    return { kind: "toggle", path: ptr }
  }
  if (hasCopy) {
    const text = str(raw.copy ?? raw.text, 4000)
    if (!text) {
      problems.push({ path, message: "copy action text cannot be empty." })
      return undefined
    }
    return { kind: "copy", text }
  }
  if (hasSay) {
    const text = str(raw.say ?? raw.text, 500)
    if (!text) {
      problems.push({ path, message: "say text cannot be empty." })
      return undefined
    }
    if (/[:…]$|\.\.\.$/.test(text)) {
      problems.push({ path, message: "say must be a complete message; use a Form with a TextField if the user should type." })
      return undefined
    }
    return { kind: "say", text }
  }
  if (hasLink) {
    const url = safeUrl(raw.link ?? raw.url)
    if (!url) {
      problems.push({ path, message: "link must be an http:// or https:// URL." })
      return undefined
    }
    return { kind: "link", url }
  }
  const event = typeof raw.event === "string" ? raw.event.trim() : ""
  if (!EVENT_NAME.test(event)) {
    problems.push({ path, message: "event name must match /^[a-z][a-z0-9_-]{0,39}$/." })
    return undefined
  }
  const fields = Array.isArray(raw.fields)
    ? raw.fields.filter((f): f is string => typeof f === "string" && f.trim().length > 0).map(normalizePointer).filter((p) => p.length > 0)
    : undefined
  const confirm = str(raw.confirm, 160)
  return { kind: "event", event, ...(fields?.length ? { fields } : {}), ...(confirm ? { confirm } : {}) }
}

interface Ctx {
  nodes: number
  forms: number
  callouts: number
  ids: Set<string>
  problems: SurfaceProblem[]
  warnings: string[]
}

function normalizeNode(raw: unknown, path: string, fallbackId: string, depth: number, ctx: Ctx): SurfaceNode | undefined {
  if (!Predicate.isObject(raw)) {
    ctx.problems.push({ path, message: "Node must be an object with a type." })
    return undefined
  }
  if (depth > MAX_DEPTH) {
    ctx.problems.push({ path, message: `Max nesting depth (${MAX_DEPTH}) exceeded.` })
    return undefined
  }
  ctx.nodes += 1
  if (ctx.nodes > MAX_NODES) {
    ctx.problems.push({ path, message: `Max node count (${MAX_NODES}) exceeded.` })
    return undefined
  }
  const rawId = typeof raw.id === "string" && /^[a-zA-Z0-9._-]{1,40}$/.test(raw.id.trim()) ? raw.id.trim() : fallbackId
  const id = ctx.ids.has(rawId) ? `${rawId}_${ctx.nodes}` : rawId
  ctx.ids.add(id)
  const visibleWhen = normalizeCondition(raw.visibleWhen)
  const attachBase = <T extends SurfaceNode>(node: T | undefined): T | undefined =>
    node && visibleWhen ? ({ ...node, visibleWhen } as T) : node

  const type = typeof raw.type === "string" ? raw.type : ""
  const inner = ((): SurfaceNode | undefined => {
  switch (type) {
    case "Stats": {
      if (isBinding(raw.items)) {
        const ptr = normalizePointer(raw.items.$bind)
        if (!ptr) {
          ctx.problems.push({ path: `${path}/items`, message: "Stats binding needs a non-empty pointer." })
          return undefined
        }
        return { id, type, items: { $bind: ptr } }
      }
      if (!Array.isArray(raw.items) || raw.items.length === 0) {
        ctx.problems.push({ path: `${path}/items`, message: "Stats needs 1-4 items." })
        return undefined
      }
      const items: StatItem[] = []
      raw.items.slice(0, 4).forEach((entry, i) => {
        if (!Predicate.isObject(entry)) return
        const label = str(entry.label, 80)
        const value = bindableStr(entry.value, 60)
        if (!label || value === undefined) {
          ctx.problems.push({ path: `${path}/items/${i}`, message: "Stat item needs label and value." })
          return
        }
        const detail = bindableStr(entry.detail, 120)
        const hint = str(entry.hint, 200)
        items.push({ label, value, ...(detail !== undefined ? { detail } : {}), ...(hint ? { hint } : {}), ...(entry.tone ? { tone: toneOf(entry.tone) } : {}) })
      })
      return items.length ? { id, type, items } : undefined
    }

    case "Chart": {
      const variant: ChartVariant =
        typeof raw.variant === "string" && CHART_VARIANTS.has(raw.variant as ChartVariant)
          ? (raw.variant as ChartVariant)
          : "bar"
      const labels: Bindable<readonly string[]> | undefined = isBinding(raw.labels)
        ? (() => {
            const ptr = normalizePointer(raw.labels.$bind)
            return ptr ? { $bind: ptr } : undefined
          })()
        : Array.isArray(raw.labels)
          ? raw.labels.slice(0, 48).map((l) => String(l ?? "").slice(0, 40))
          : undefined
      const series: Bindable<readonly ChartSeries[]> | undefined = isBinding(raw.series)
        ? (() => {
            const ptr = normalizePointer(raw.series.$bind)
            return ptr ? { $bind: ptr } : undefined
          })()
        : Array.isArray(raw.series)
          ? raw.series
              .slice(0, 8)
              .filter(Predicate.isObject)
              .map((s, i) => ({
                name: str(s.name, 48) ?? `Series ${i + 1}`,
                values: Array.isArray(s.values) ? s.values.slice(0, 48).map((n) => (typeof n === "number" && Number.isFinite(n) ? n : 0)) : [],
              }))
              .filter((s) => s.values.length > 0)
          : undefined
      if (!labels || !series || (!isBinding(labels) && labels.length === 0) || (!isBinding(series) && series.length === 0)) {
        ctx.problems.push({ path, message: "Chart needs labels and at least one series with numeric values." })
        return undefined
      }
      if (!isBinding(labels) && !isBinding(series) && series.some((s) => s.values.length !== labels.length)) {
        ctx.problems.push({ path, message: "Chart series values must align with labels: each series needs exactly one value per label." })
        return undefined
      }
      const palette = bindablePalette(raw.palette, `${path}/palette`, ctx.problems)
      return {
        id,
        type,
        variant,
        labels,
        series,
        ...(str(raw.title, 100) ? { title: str(raw.title, 100) } : {}),
        ...(str(raw.unit, 16) ? { unit: str(raw.unit, 16) } : {}),
        ...(palette !== undefined ? { palette } : {}),
      }
    }

    case "Breakdown": {
      const items: Bindable<readonly BreakdownItem[]> | undefined = isBinding(raw.items)
        ? (() => {
            const ptr = normalizePointer(raw.items.$bind)
            return ptr ? { $bind: ptr } : undefined
          })()
        : Array.isArray(raw.items)
          ? raw.items
              .slice(0, 12)
              .filter(Predicate.isObject)
              .flatMap((entry) => {
                const label = str(entry.label, 80)
                const value = num(entry.value)
                if (!label || value === undefined || value < 0) return []
                const field = typeof entry.field === "string" && entry.field.trim() ? normalizePointer(entry.field) : undefined
                return [{ label, value, ...(str(entry.note, 100) ? { note: str(entry.note, 100) } : {}), ...(field ? { field } : {}) }]
              })
          : undefined
      if (!items || (!isBinding(items) && items.length === 0)) {
        ctx.problems.push({ path: `${path}/items`, message: "Breakdown needs at least one item with label and non-negative value." })
        return undefined
      }
      const palette = bindablePalette(raw.palette, `${path}/palette`, ctx.problems)
      return {
        id,
        type,
        items,
        ...(str(raw.title, 100) ? { title: str(raw.title, 100) } : {}),
        ...(str(raw.unit, 16) ? { unit: str(raw.unit, 16) } : {}),
        ...(palette !== undefined ? { palette } : {}),
      }
    }

    case "List": {
      const items: Bindable<readonly ListItem[]> | undefined = isBinding(raw.items)
        ? (() => {
            const ptr = normalizePointer(raw.items.$bind)
            return ptr ? { $bind: ptr } : undefined
          })()
        : Array.isArray(raw.items)
          ? raw.items
              .slice(0, 24)
              .filter(Predicate.isObject)
              .flatMap((entry, i) => {
                const label = str(entry.label, 140)
                if (!label) {
                  ctx.problems.push({ path: `${path}/items/${i}`, message: "List item needs a label." })
                  return []
                }
                const url = safeUrl(entry.url)
                const image = safeUrl(entry.image)
                const action = entry.action ? normalizeAction(entry.action, `${path}/items/${i}/action`, ctx.problems) : undefined
                return [
                  {
                    label,
                    ...(str(entry.value, 60) ? { value: str(entry.value, 60) } : {}),
                    ...(str(entry.detail, 180) ? { detail: str(entry.detail, 180) } : {}),
                    ...(url ? { url } : {}),
                    ...(str(entry.tag, 32) ? { tag: str(entry.tag, 32) } : {}),
                    ...(entry.tone ? { tone: toneOf(entry.tone) } : {}),
                    ...(image ? { image } : {}),
                    ...(action ? { action } : {}),
                  },
                ]
              })
          : undefined
      if (!items || (!isBinding(items) && items.length === 0)) {
        ctx.problems.push({ path: `${path}/items`, message: "List needs items (array or $bind)." })
        return undefined
      }
      return {
        id,
        type,
        items,
        ...(str(raw.title, 100) ? { title: str(raw.title, 100) } : {}),
        ...(bool(raw.searchable) !== undefined ? { searchable: bool(raw.searchable) } : {}),
      }
    }

    case "Table": {
      if (!Array.isArray(raw.columns) || raw.columns.length < 2 || raw.columns.length > 6) {
        ctx.problems.push({ path: `${path}/columns`, message: "Table needs 2-6 columns." })
        return undefined
      }
      const columns: TableColumn[] = raw.columns.map((c, i) =>
        typeof c === "string"
          ? { label: c.slice(0, 60) }
          : Predicate.isObject(c)
            ? { label: str(c.label, 60) ?? `Col ${i + 1}`, ...(c.align === "end" ? { align: "end" as const } : { align: "start" as const }) }
            : { label: `Col ${i + 1}` },
      )
      const rows: Bindable<readonly (readonly TableCell[])[]> | undefined = isBinding(raw.rows)
        ? (() => {
            const ptr = normalizePointer(raw.rows.$bind)
            return ptr ? { $bind: ptr } : undefined
          })()
        : Array.isArray(raw.rows)
          ? raw.rows
              .slice(0, 50)
              .filter(Array.isArray)
              .map((row) =>
                (row as unknown[]).slice(0, columns.length).map((cell): TableCell => {
                  if (Predicate.isObject(cell)) {
                    const text = String(cell.text ?? "").slice(0, 140)
                    const url = safeUrl(cell.url)
                    return { text, ...(url ? { url } : {}), ...(cell.tone ? { tone: toneOf(cell.tone) } : {}) }
                  }
                  return String(cell ?? "").slice(0, 140)
                }),
              )
          : undefined
      if (!rows || (!isBinding(rows) && rows.length === 0)) {
        ctx.problems.push({ path: `${path}/rows`, message: "Table needs rows (array or $bind)." })
        return undefined
      }
      return {
        id,
        type,
        columns,
        rows,
        ...(str(raw.title, 100) ? { title: str(raw.title, 100) } : {}),
        ...(bool(raw.searchable) !== undefined ? { searchable: bool(raw.searchable) } : {}),
      }
    }

    case "Steps": {
      const items: Bindable<readonly StepItem[]> | undefined = isBinding(raw.items)
        ? (() => {
            const ptr = normalizePointer(raw.items.$bind)
            return ptr ? { $bind: ptr } : undefined
          })()
        : Array.isArray(raw.items)
          ? raw.items
              .slice(0, 16)
              .filter(Predicate.isObject)
              .flatMap((entry) => {
                const label = str(entry.label, 140)
                if (!label) return []
                const state = typeof entry.state === "string" && STEP_STATES.has(entry.state as StepState) ? (entry.state as StepState) : "pending"
                return [{ label, state, ...(str(entry.detail, 160) ? { detail: str(entry.detail, 160) } : {}) }]
              })
          : undefined
      if (!items || (!isBinding(items) && items.length === 0)) {
        ctx.problems.push({ path: `${path}/items`, message: "Steps needs items." })
        return undefined
      }
      const tick =
        typeof raw.tick === "string" && EVENT_NAME.test(raw.tick.trim())
          ? raw.tick.trim()
          : Predicate.isObject(raw.tick) && typeof raw.tick.event === "string" && EVENT_NAME.test(raw.tick.event.trim())
            ? raw.tick.event.trim()
            : undefined
      return { id, type, items, ...(tick ? { tick } : {}) }
    }

    case "Progress": {
      const label = str(raw.label, 120)
      if (!label) {
        ctx.problems.push({ path: `${path}/label`, message: "Progress needs a label." })
        return undefined
      }
      const value: Bindable<number> | undefined = isBinding(raw.value)
        ? bindableBinding(raw.value)
        : num(raw.value) !== undefined
          ? Math.max(0, Math.min(1, num(raw.value)!))
          : undefined
      const detail = bindableStr(raw.detail, 140)
      const state: Bindable<"active" | "done" | "failed"> | undefined = isBinding(raw.state)
        ? bindableBinding(raw.state)
        : raw.state === "active" || raw.state === "done" || raw.state === "failed"
          ? raw.state
          : undefined
      return { id, type, label, ...(value !== undefined ? { value } : {}), ...(detail !== undefined ? { detail } : {}), ...(state !== undefined ? { state } : {}) }
    }

    case "Callout": {
      const text = bindableStr(raw.text, 600)
      if (!text) {
        ctx.problems.push({ path: `${path}/text`, message: "Callout needs text." })
        return undefined
      }
      ctx.callouts += 1
      if (ctx.callouts > 2) ctx.warnings.push(`Dropped extra Callout at ${path}.`)
      return ctx.callouts <= 2 ? { id, type, text, tone: toneOf(raw.tone), ...(str(raw.title, 100) ? { title: str(raw.title, 100) } : {}) } : undefined
    }

    case "Code": {
      const code = bindableStr(raw.code, 8000)
      if (!code) {
        ctx.problems.push({ path: `${path}/code`, message: "Code needs code string." })
        return undefined
      }
      return { id, type, code, ...(str(raw.language, 32) ? { language: str(raw.language, 32) } : {}) }
    }

    case "Text": {
      const text = bindableStr(raw.text, 600)
      if (!text) {
        ctx.problems.push({ path: `${path}/text`, message: "Text needs text." })
        return undefined
      }
      const role = raw.role === "subtle" || raw.role === "label" ? raw.role : "body"
      return { id, type, text, role }
    }

    case "Media": {
      const src: Bindable<string> | undefined = isBinding(raw.src)
        ? bindableBinding(raw.src)
        : safeUrl(raw.src)
      const alt = str(raw.alt, 160)
      if (!src || !alt) {
        ctx.problems.push({ path, message: "Media needs a safe https:// or /api/files/ src and alt text." })
        return undefined
      }
      return { id, type, src, alt, ...(str(raw.caption, 160) ? { caption: str(raw.caption, 160) } : {}) }
    }

    case "Section": {
      if (!Array.isArray(raw.children) || raw.children.length === 0) {
        ctx.problems.push({ path: `${path}/children`, message: "Section needs 1-8 children." })
        return undefined
      }
      const children = raw.children
        .slice(0, 8)
        .map((c, i) => normalizeNode(c, `${path}/children/${i}`, `${id}.${i}`, depth + 1, ctx))
        .filter((n): n is SurfaceNode => n !== undefined)
      return children.length ? { id, type, children, ...(str(raw.title, 100) ? { title: str(raw.title, 100) } : {}) } : undefined
    }

    case "Split": {
      if (!Array.isArray(raw.children) || raw.children.length !== 2) {
        ctx.problems.push({ path: `${path}/children`, message: "Split needs exactly 2 children." })
        return undefined
      }
      const left = normalizeNode(raw.children[0], `${path}/children/0`, `${id}.0`, depth + 1, ctx)
      const right = normalizeNode(raw.children[1], `${path}/children/1`, `${id}.1`, depth + 1, ctx)
      return left && right ? { id, type, children: [left, right] } : undefined
    }

    case "Tabs": {
      if (!Array.isArray(raw.items) || raw.items.length < 2 || raw.items.length > 6) {
        ctx.problems.push({ path: `${path}/items`, message: "Tabs needs 2-6 tab items." })
        return undefined
      }
      const items: TabItem[] = []
      raw.items.slice(0, 6).forEach((entry, i) => {
        if (!Predicate.isObject(entry)) return
        const label = str(entry.label, 48)
        if (!label || !Array.isArray(entry.children) || entry.children.length === 0) {
          ctx.problems.push({ path: `${path}/items/${i}`, message: "Each tab needs label and 1-8 children." })
          return
        }
        const tabId = str(entry.id ?? entry.value, 40) ?? `tab-${i}`
        const children = entry.children
          .slice(0, 8)
          .map((c, ci) => normalizeNode(c, `${path}/items/${i}/children/${ci}`, `${id}.${i}.${ci}`, depth + 1, ctx))
          .filter((n): n is SurfaceNode => n !== undefined)
        if (children.length > 0) {
          items.push({ id: tabId, label, ...(str(entry.badge, 24) ? { badge: str(entry.badge, 24) } : {}), children })
        }
      })
      if (items.length < 2) return undefined
      const field = typeof raw.field === "string" && raw.field.trim() ? normalizePointer(raw.field) : undefined
      return { id, type, items, ...(field ? { field } : {}) }
    }

    case "Disclosure": {
      const title = str(raw.title ?? raw.label, 120)
      if (!title || !Array.isArray(raw.children) || raw.children.length === 0) {
        ctx.problems.push({ path, message: "Disclosure needs title and 1-8 children." })
        return undefined
      }
      const children = raw.children
        .slice(0, 8)
        .map((c, i) => normalizeNode(c, `${path}/children/${i}`, `${id}.${i}`, depth + 1, ctx))
        .filter((n): n is SurfaceNode => n !== undefined)
      return children.length
        ? {
            id,
            type,
            title,
            ...(str(raw.subtitle, 140) ? { subtitle: str(raw.subtitle, 140) } : {}),
            ...(bool(raw.defaultOpen) ? { defaultOpen: true } : {}),
            children,
          }
        : undefined
    }

    case "Modal": {
      const triggerLabel = str(raw.triggerLabel ?? raw.label, 60)
      const title = str(raw.title, 120) ?? triggerLabel
      if (!triggerLabel || !title || !Array.isArray(raw.children) || raw.children.length === 0) {
        ctx.problems.push({ path, message: "Modal needs triggerLabel, title, and 1-8 children." })
        return undefined
      }
      const children = raw.children
        .slice(0, 8)
        .map((c, i) => normalizeNode(c, `${path}/children/${i}`, `${id}.${i}`, depth + 1, ctx))
        .filter((n): n is SurfaceNode => n !== undefined)
      const emphasis = raw.emphasis === "primary" || raw.emphasis === "quiet" ? raw.emphasis : undefined
      return children.length
        ? {
            id,
            type,
            triggerLabel,
            title,
            ...(str(raw.description, 180) ? { description: str(raw.description, 180) } : {}),
            ...(emphasis ? { emphasis } : {}),
            children,
          }
        : undefined
    }

    case "Form": {
      ctx.forms += 1
      if (ctx.forms > 2) {
        ctx.problems.push({ path, message: "At most 2 Forms per surface." })
        return undefined
      }
      if (!Array.isArray(raw.children) || raw.children.length === 0) {
        ctx.problems.push({ path: `${path}/children`, message: "Form needs 1-12 children." })
        return undefined
      }
      const submitRaw = Predicate.isObject(raw.submit) ? raw.submit : undefined
      const submitLabel = submitRaw ? str(submitRaw.label, 60) : undefined
      const submitAction = submitRaw ? normalizeAction(submitRaw.action, `${path}/submit/action`, ctx.problems) : undefined
      if (!submitLabel || !submitAction || submitAction.kind !== "event") {
        ctx.problems.push({ path: `${path}/submit`, message: "Form submit needs { label, action: { event } }." })
        return undefined
      }
      let secondary: { readonly label: string; readonly action: SurfaceAction } | undefined
      if (Predicate.isObject(raw.secondary)) {
        const sLabel = str(raw.secondary.label, 60)
        const sAction = normalizeAction(raw.secondary.action, `${path}/secondary/action`, ctx.problems)
        if (sLabel && sAction) secondary = { label: sLabel, action: sAction }
      }
      const children = raw.children
        .slice(0, 12)
        .map((c, i) => normalizeNode(c, `${path}/children/${i}`, `${id}.${i}`, depth + 1, ctx))
        .filter((n): n is SurfaceNode => n !== undefined)
      return children.length
        ? {
            id,
            type,
            children,
            submit: { label: submitLabel, action: submitAction },
            ...(secondary ? { secondary } : {}),
            ...(str(raw.title, 100) ? { title: str(raw.title, 100) } : {}),
          }
        : undefined
    }

    case "TextField": {
      const label = str(raw.label, 100)
      const field = typeof raw.field === "string" && raw.field.trim() ? normalizePointer(raw.field) : ""
      if (!label || !field) {
        ctx.problems.push({ path, message: "TextField needs label and field pointer." })
        return undefined
      }
      const inputKindRaw = raw.inputKind ?? raw.kind
      const inputKind = typeof inputKindRaw === "string" && INPUT_KINDS.has(inputKindRaw as "text") ? (inputKindRaw as "text" | "email" | "number" | "url") : undefined
      return {
        id,
        type,
        label,
        field,
        ...(str(raw.placeholder, 120) ? { placeholder: str(raw.placeholder, 120) } : {}),
        ...(inputKind ? { inputKind } : {}),
        ...(bool(raw.multiline) ? { multiline: true } : {}),
        ...(bool(raw.required) ? { required: true } : {}),
        ...(num(raw.max) ? { max: Math.min(4000, Math.max(1, Math.floor(num(raw.max)!))) } : {}),
      }
    }

    case "Choice":
    case "Select": {
      const label = str(raw.label, 100)
      const field = typeof raw.field === "string" && raw.field.trim() ? normalizePointer(raw.field) : ""
      const options: Bindable<readonly ChoiceOption[]> | undefined = isBinding(raw.options)
        ? (() => {
            const ptr = normalizePointer(raw.options.$bind)
            return ptr ? { $bind: ptr } : undefined
          })()
        : Array.isArray(raw.options)
          ? raw.options.slice(0, 16).flatMap((opt): ChoiceOption[] => {
              if (typeof opt === "string" && opt.trim()) return [{ label: opt.trim().slice(0, 80), value: opt.trim().slice(0, 80) }]
              if (!Predicate.isObject(opt)) return []
              const optLabel = str(opt.label, 80)
              const optVal = str(opt.value ?? opt.label, 80)
              if (!optLabel || !optVal) return []
              return [{ label: optLabel, value: optVal, ...(str(opt.detail, 140) ? { detail: str(opt.detail, 140) } : {}) }]
            })
          : undefined
      if (!label || !field || !options || (!isBinding(options) && options.length < 2)) {
        ctx.problems.push({ path, message: `${type} needs label, field, and at least 2 options.` })
        return undefined
      }
      if (type === "Choice") {
        return {
          id,
          type,
          label,
          field,
          options,
          ...(bool(raw.multiple) ? { multiple: true } : {}),
          ...(bool(raw.required) ? { required: true } : {}),
        }
      }
      return {
        id,
        type,
        label,
        field,
        options,
        ...(str(raw.placeholder, 80) ? { placeholder: str(raw.placeholder, 80) } : {}),
        ...(bool(raw.required) ? { required: true } : {}),
      }
    }

    case "Toggle": {
      const label = str(raw.label, 100)
      const field = typeof raw.field === "string" && raw.field.trim() ? normalizePointer(raw.field) : ""
      if (!label || !field) {
        ctx.problems.push({ path, message: "Toggle needs label and field." })
        return undefined
      }
      return { id, type, label, field, ...(str(raw.detail, 140) ? { detail: str(raw.detail, 140) } : {}) }
    }

    case "Slider": {
      const label = str(raw.label, 100)
      const field = typeof raw.field === "string" && raw.field.trim() ? normalizePointer(raw.field) : ""
      const min = num(raw.min)
      const max = num(raw.max)
      if (!label || !field || min === undefined || max === undefined || max <= min) {
        ctx.problems.push({ path, message: "Slider needs label, field, and min < max." })
        return undefined
      }
      const step = num(raw.step)
      return {
        id,
        type,
        label,
        field,
        min,
        max,
        ...(step !== undefined && step > 0 ? { step } : {}),
        ...(str(raw.unit, 16) ? { unit: str(raw.unit, 16) } : {}),
      }
    }

    case "DateField": {
      const label = str(raw.label, 100)
      const field = typeof raw.field === "string" && raw.field.trim() ? normalizePointer(raw.field) : ""
      if (!label || !field) {
        ctx.problems.push({ path, message: "DateField needs label and field." })
        return undefined
      }
      return { id, type, label, field, ...(bool(raw.time) ? { time: true } : {}), ...(bool(raw.required) ? { required: true } : {}) }
    }

    case "Diagram": {
      const source = bindableStr(raw.source, 12_000)
      if (!source) {
        ctx.problems.push({ path: `${path}/source`, message: "Diagram needs Mermaid source string." })
        return undefined
      }
      const palette = bindablePalette(raw.palette, `${path}/palette`, ctx.problems)
      let handDrawn: Bindable<boolean> | undefined
      if (isBinding(raw.handDrawn)) {
        const ptr = normalizePointer(raw.handDrawn.$bind)
        if (!ptr) {
          ctx.problems.push({ path: `${path}/handDrawn`, message: "handDrawn binding needs a non-empty pointer." })
        } else {
          handDrawn = { $bind: ptr }
        }
      } else {
        handDrawn = bool(raw.handDrawn)
      }
      return {
        id,
        type,
        source,
        ...(str(raw.title, 100) ? { title: str(raw.title, 100) } : {}),
        ...(palette !== undefined ? { palette } : {}),
        ...(handDrawn !== undefined ? { handDrawn } : {}),
      }
    }

    case "Sketch": {
      let elements: Bindable<readonly SketchElement[]> | undefined
      if (isBinding(raw.elements)) {
        const ptr = normalizePointer(raw.elements.$bind)
        if (!ptr) {
          ctx.problems.push({ path: `${path}/elements`, message: "Sketch elements binding needs a non-empty pointer." })
          return undefined
        }
        elements = { $bind: ptr }
      } else if (Array.isArray(raw.elements)) {
        if (raw.elements.length > 80) {
          ctx.warnings.push(`${path}/elements had ${raw.elements.length} items; truncated to 80.`)
        }
        const valid: SketchElement[] = []
        raw.elements.slice(0, 80).forEach((entry, idx) => {
          const parsed = normalizeSketchElement(entry)
          if (parsed) {
            valid.push(parsed)
          } else {
            ctx.problems.push({
              path: `${path}/elements/${idx}`,
              message: "Invalid Sketch element; use rect(x,y,w,h), circle(x,y,d), ellipse(x,y,w,h), line/arrow(x1,y1,x2,y2), polygon/curve(points), path(d), or text(x,y,text).",
            })
          }
        })
        elements = valid
      }
      if (!elements || (!isBinding(elements) && elements.length === 0)) {
        ctx.problems.push({ path: `${path}/elements`, message: "Sketch needs 1-80 valid elements (rect, circle, ellipse, line, arrow, polygon, curve, path, text)." })
        return undefined
      }
      const width = num(raw.width)
      const height = num(raw.height)
      const roughness = num(raw.roughness)
      const bowing = num(raw.bowing)
      const seed = num(raw.seed)
      const palette = bindablePalette(raw.palette, `${path}/palette`, ctx.problems)
      return {
        id,
        type,
        elements,
        ...(str(raw.title, 100) ? { title: str(raw.title, 100) } : {}),
        ...(width !== undefined ? { width: Math.max(200, Math.min(1200, Math.round(width))) } : {}),
        ...(height !== undefined ? { height: Math.max(120, Math.min(900, Math.round(height))) } : {}),
        ...(roughness !== undefined ? { roughness: Math.max(0, Math.min(4, roughness)) } : {}),
        ...(bowing !== undefined ? { bowing: Math.max(0, Math.min(4, bowing)) } : {}),
        ...(seed !== undefined && Number.isInteger(seed) ? { seed } : {}),
        ...(palette !== undefined ? { palette } : {}),
      }
    }

    case "Actions": {
      if (!Array.isArray(raw.items) || raw.items.length === 0) {
        ctx.problems.push({ path: `${path}/items`, message: "Actions needs 1-4 buttons." })
        return undefined
      }
      const items: ActionButton[] = []
      raw.items.slice(0, 4).forEach((entry, i) => {
        if (!Predicate.isObject(entry)) return
        const label = str(entry.label, 60)
        const action = normalizeAction(entry.action, `${path}/items/${i}/action`, ctx.problems)
        if (!label || !action) return
        const emphasis = entry.emphasis === "primary" || entry.emphasis === "quiet" ? entry.emphasis : undefined
        items.push({ label, action, ...(emphasis ? { emphasis } : {}) })
      })
      return items.length ? { id, type, items } : undefined
    }

    default: {
      const suggestion = type === "Card" || type === "Box" ? ' Use "Section".' : ""
      ctx.problems.push({ path: `${path}/type`, message: `Unknown component "${type}".${suggestion}` })
      return undefined
    }
  }
  })()
  return attachBase(inner)
}

export function validateSurface(rawLayout: unknown, rawData?: unknown): SurfaceValidationResult {
  const ctx: Ctx = { nodes: 0, forms: 0, callouts: 0, ids: new Set(), problems: [], warnings: [] }
  if (!Array.isArray(rawLayout) || rawLayout.length === 0) {
    ctx.problems.push({ path: "/layout", message: "layout must be a non-empty array of component nodes." })
    return { ok: false, layout: [], data: {}, problems: ctx.problems, warnings: ctx.warnings }
  }
  const layoutJson = JSON.stringify(rawLayout)
  if (layoutJson.length > MAX_LAYOUT_BYTES) {
    ctx.problems.push({ path: "/layout", message: `layout exceeds ${MAX_LAYOUT_BYTES} bytes.` })
    return { ok: false, layout: [], data: {}, problems: ctx.problems, warnings: ctx.warnings }
  }
  const data: Record<string, unknown> = Predicate.isObject(rawData) ? { ...rawData } : {}
  if (JSON.stringify(data).length > MAX_DATA_BYTES) {
    ctx.problems.push({ path: "/data", message: `data exceeds ${MAX_DATA_BYTES} bytes.` })
    return { ok: false, layout: [], data: {}, problems: ctx.problems, warnings: ctx.warnings }
  }

  const layout = rawLayout
    .map((node, i) => normalizeNode(node, `/layout/${i}`, `n${i}`, 0, ctx))
    .filter((n): n is SurfaceNode => n !== undefined)

  return {
    ok: ctx.problems.length === 0 && layout.length > 0,
    layout,
    data,
    problems: ctx.problems,
    warnings: ctx.warnings,
  }
}

const STREAM_HEAVY_TYPES = new Set<SurfaceNode["type"]>(["Chart", "Diagram", "Sketch", "Split"])

/** Lenient normalization for partial/streaming tool arguments: renders settled nodes and flags an incomplete trailing heavy node for a shaped skullet blueprint. */
export function parseStreamingSurface(args: Record<string, unknown>): {
  readonly id?: string
  readonly title?: string
  readonly palette?: SurfacePalette
  readonly layout: readonly SurfaceNode[]
  readonly data: Readonly<Record<string, unknown>>
  readonly pendingTail?: SurfaceNode["type"]
} {
  const rawLayout = Array.isArray(args.layout) ? args.layout : []
  const data: Record<string, unknown> = Predicate.isObject(args.data) ? { ...args.data } : {}
  const ctx: Ctx = { nodes: 0, forms: 0, callouts: 0, ids: new Set(), problems: [], warnings: [] }
  const layout: SurfaceNode[] = []
  let pendingTail: SurfaceNode["type"] | undefined

  rawLayout.forEach((rawNode, i) => {
    const isLast = i === rawLayout.length - 1
    const rawType = Predicate.isObject(rawNode) && typeof rawNode.type === "string" ? (rawNode.type as SurfaceNode["type"]) : undefined
    // Hold the trailing heavy node (Diagram/Sketch/Chart/Split) behind a shaped skullet blueprint while its JSON tokens are still streaming.
    if (isLast && rawType && STREAM_HEAVY_TYPES.has(rawType)) {
      pendingTail = rawType
      return
    }
    const normalized = normalizeNode(rawNode, `/layout/${i}`, `n${i}`, 0, ctx)
    if (normalized) {
      layout.push(normalized)
    } else if (isLast && rawType) {
      pendingTail = rawType
    }
  })

  const palette = normalizePalette(args.palette)
  return {
    id: str(args.id, 64),
    title: str(args.title, 120),
    ...(palette !== undefined ? { palette } : {}),
    layout,
    data,
    ...(pendingTail ? { pendingTail } : {}),
  }
}

/** Formats `[surface-action] {...}` internal prompts into a clean, human-readable summary for user bubbles and timeline rows. */
export function formatSurfaceActionMessage(raw: string): string {
  if (!raw.startsWith("[surface-action] ")) return raw
  const cleanPlain = (s: string, max: number) =>
    s
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/[*_`~#<>]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, max)
  try {
    const parsed = JSON.parse(raw.slice("[surface-action] ".length)) as {
      title?: string
      event?: string
      values?: Record<string, unknown>
    }
    const title = typeof parsed.title === "string" ? cleanPlain(parsed.title, 80) : ""
    const rawLabel =
      typeof parsed.values?.label === "string"
        ? cleanPlain(parsed.values.label, 80)
        : typeof parsed.event === "string"
          ? cleanPlain(parsed.event.replaceAll("_", " ").replaceAll("-", " "), 80)
          : ""
    const label = rawLabel ? rawLabel[0]!.toUpperCase() + rawLabel.slice(1) : ""
    if (title && label) return `${title} · ${label}`
    return label || title || "Submitted card action"
  } catch {
    return "Submitted card action"
  }
}

function collectFieldPointers(nodes: readonly SurfaceNode[]): string[] {
  const out: string[] = []
  const visit = (node: SurfaceNode) => {
    switch (node.type) {
      case "TextField":
      case "Choice":
      case "Select":
      case "Toggle":
      case "Slider":
      case "DateField":
        out.push(node.field)
        return
      case "Breakdown":
        if (!isBinding(node.items)) {
          for (const item of node.items) if (item.field) out.push(item.field)
        }
        return
      case "Section":
      case "Split":
      case "Form":
      case "Disclosure":
      case "Modal":
        for (const child of node.children) visit(child)
        return
      case "Tabs":
        if (node.field) out.push(node.field)
        for (const tab of node.items) for (const child of tab.children) visit(child)
        return
      default:
        return
    }
  }
  for (const node of nodes) visit(node)
  return out
}

export function resolveActionTarget(
  layout: readonly SurfaceNode[],
  target: string,
): { readonly action: SurfaceEventAction; readonly allowedFields: readonly string[] } | undefined {
  const [nodeId, slot] = target.split("#")
  if (!nodeId || !slot) return undefined
  const find = (nodes: readonly SurfaceNode[]): { readonly action: SurfaceEventAction; readonly allowedFields: readonly string[] } | undefined => {
    for (const node of nodes) {
      if (node.id === nodeId) {
        if (node.type === "Form") {
          const formFields = collectFieldPointers(node.children)
          if (slot === "submit") {
            return { action: node.submit.action, allowedFields: node.submit.action.fields ?? formFields }
          }
          if (slot === "secondary" && node.secondary?.action.kind === "event") {
            return { action: node.secondary.action, allowedFields: node.secondary.action.fields ?? formFields }
          }
          return undefined
        }
        if (node.type === "Actions") {
          const idx = Number(slot)
          const item = Number.isInteger(idx) ? node.items[idx] : undefined
          if (item?.action.kind === "event") {
            return { action: item.action, allowedFields: item.action.fields ?? [] }
          }
          return undefined
        }
        if (node.type === "List" && !isBinding(node.items)) {
          const idx = Number(slot)
          const item = Number.isInteger(idx) ? node.items[idx] : undefined
          if (item?.action?.kind === "event") {
            return { action: item.action, allowedFields: item.action.fields ?? [] }
          }
          return undefined
        }
        if (node.type === "Steps" && node.tick) {
          return { action: { kind: "event", event: node.tick }, allowedFields: [] }
        }
      }
      if (node.type === "Section" || node.type === "Split" || node.type === "Form" || node.type === "Disclosure" || node.type === "Modal") {
        const hit = find(node.children)
        if (hit) return hit
      }
      if (node.type === "Tabs") {
        for (const tab of node.items) {
          const hit = find(tab.children)
          if (hit) return hit
        }
      }
    }
    return undefined
  }
  return find(layout)
}

export function describeSurfaceCatalog(): string {
  const presetNames = Object.keys(VIZ_PALETTE_PRESETS).map((name) => `"${name}"`).join(", ")
  return [
    "## Structured Server Forms (`show_surface` / `update_surface`)",
    "Prefer `show_visual` cards for dashboards, charts, reactive calculators, comparisons, scoreboards, diagrams, sketches, tabs, modals, tables, and checklists. Use `show_surface` ONLY when you need a persistent server-side form whose typed values are posted back to you via `surface.action` and patched in place via `update_surface`.",
    "Write a nested `layout` array and optional `data` object. Any bindable prop accepts a literal or `{ \"$bind\": \"/pointer\" }`. Pass a readable slug `id` (e.g. \"deploy-config\") so `update_surface` can patch `data` or replace `layout` in place. Note: `show_surface` replaces the full layout and data; use `update_surface` to patch specific pointers or change `palette` in place.",
    "Never use `show_surface` for approvals, secrets, or permissions; use `ask_owner` and `request_secret`. When a `Steps` checklist with `tick` fires an event, call `update_surface` to reflect the ticked state.",
    `Chart, Breakdown, Sketch, and Diagram colors default to a rich Gruvbox palette. Pass \`palette\` on any chart/sketch/diagram or top-level surface to harmonize the entire card: preset names (${presetNames}) or a custom array of 1-10 \`#rrggbb\` hex colors. Bind \`palette\` to \`/palette\` for instant palette swaps via \`update_surface\`.`,
    "",
    "Components (semantic layout only, no raw CSS/className props; ANY node accepts `visibleWhen: { path, equals?, notEquals?, truthy? }` for instant 0ms client-side branching!):",
    "- `Stats`: `{ items: [{ label, value, detail?, hint?, tone? }] }` (1-4 headline metrics; `hint` adds native hover Tooltip; numbers roll on update)",
    "- `Chart`: `{ title?, variant: \"bar\"|\"stacked-bar\"|\"horizontal-bar\"|\"line\"|\"area\"|\"stacked-area\"|\"pie\"|\"donut\"|\"radial-bar\"|\"radar\"|\"scatter\"|\"funnel\"|\"gauge\"|\"treemap\"|\"sparkline\", labels: string[], series: [{ name, values: number[] }], unit?, palette? }` (use `horizontal-bar` for rankings, `radial-bar` for polar rings, `gauge` for single KPI progress, `funnel` for conversion stages, `treemap` for hierarchical shares, `scatter` for correlations)",
    "- `Breakdown`: `{ title?, unit?, palette?, items: [{ label, value, note?, field? }] }` (stacked split bar; `field` makes rows editable and collects inside `Form`)",
    "- `Diagram`: `{ title?, source: \"flowchart LR ...\", palette?, handDrawn?: boolean }` (rendered via Pele Mermaid engine with optional Rough.js sketch style)",
    "- `Sketch`: `{ title?, width?, height?, roughness?, bowing?, seed?, palette?, elements: [...] }` (direct Rough.js SVG whiteboard; primitives: `rect { kind:\"rect\", x, y, w, h, label? }`, `circle { kind:\"circle\", x, y, d, label? }`, `ellipse { kind:\"ellipse\", x, y, w, h, label? }`, `line { kind:\"line\", x1, y1, x2, y2, dashed? }`, `arrow { kind:\"arrow\", x1, y1, x2, y2, dashed?, label? }`, `polygon { kind:\"polygon\", points:[[x,y],...], label? }`, `curve { kind:\"curve\", points:[[x,y],...], closed? }`, `path { kind:\"path\", d }`, `text { kind:\"text\", x, y, text, size?, align? }`; `stroke`/`fill`/`color` accept palette index `0..7`, `\"fg\"`, `\"muted\"`, `\"accent\"`, or `#rrggbb` hex; `fillStyle`: `\"hachure\"|\"solid\"|\"zigzag\"|\"cross-hatch\"|\"dots\"|\"dashed\"`)",
    "- `Tabs`: `{ field?, items: [{ id, label, badge?, children }] }` (native `@ui-sdk/solid` segmented tabs for 0ms multi-view switching — prefer `Tabs` + `Disclosure` + `Modal` + `visibleWhen` over just sliders!)",
    "- `Disclosure`: `{ title, subtitle?, defaultOpen?, children }` (native `@ui-sdk/solid` collapsible drill-down panel)",
    "- `Modal`: `{ triggerLabel, title, description?, emphasis?, children }` (native `@ui-sdk/solid` modal dialog for deep details/inspectors)",
    "- `List`: `{ title?, searchable?, items: [{ label, value?, detail?, url?, tag?, tone?, image?, action? }] }` (client-side searchable + clickable row actions)",
    "- `Table`: `{ title?, searchable?, columns: [{ label, align?: \"start\"|\"end\" }], rows: (string|{ text, url?, tone? })[][] }` (0ms client-side column sort + search)",
    "- `Steps`: `{ tick?: \"event_name\", items: [{ label, state: \"pending\"|\"active\"|\"done\"|\"failed\"|\"skipped\", detail? }] }` (always locally tickable in 0ms; optional `tick` also notifies you)",
    "- `Progress`: `{ label, value?: 0..1, detail?, state?: \"active\"|\"done\"|\"failed\" }`",
    "- `Callout`: `{ title?, text, tone: \"neutral\"|\"good\"|\"warn\"|\"bad\" }`",
    "- `Code`: `{ language?, code }` (includes native Copy button) | `Text`: `{ text, role?: \"body\"|\"subtle\"|\"label\" }` | `Media`: `{ src, alt, caption? }`",
    "- `Section`: `{ title?, children }` | `Split`: `{ children: [left, right] }`",
    "- `Form`: `{ title?, children, submit: { label, action: { event, fields?, confirm? } }, secondary? }`",
    "- Inputs (write to `field` pointer in `data` at 0ms locally): `TextField` (`label`, `field`, `placeholder?`, `inputKind?`, `multiline?`, `required?`), `Choice` (`label`, `field`, `options: [{ label, value, detail? }]`, `multiple?`, `required?`), `Select` (`label`, `field`, `options`, `placeholder?`, `required?`), `Toggle` (`label`, `field`, `detail?`), `Slider` (`label`, `field`, `min`, `max`, `step?`, `unit?`), `DateField` (`label`, `field`, `time?`, `required?`)",
    "- `Actions`: `{ items: [{ label, emphasis?: \"primary\"|\"quiet\", action: { set: \"/ptr\", value } | { toggle: \"/ptr\" } | { copy: \"...\" } | { say } | { event, fields?, confirm? } | { link } }] }` (`set`/`toggle`/`copy` execute locally in 0ms with zero server round-trip!)",
  ].join("\n")
}
