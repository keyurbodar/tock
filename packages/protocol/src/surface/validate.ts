import { VIZ_PALETTE_PRESETS } from "./palettes"
import { isBinding, normalizePointer } from "./pointer"
import type {
  ActionButton,
  Bindable,
  BreakdownItem,
  ChartSeries,
  ChartVariant,
  ChoiceOption,
  ListItem,
  StatItem,
  StepItem,
  StepState,
  SurfaceAction,
  SurfaceEventAction,
  SurfaceNode,
  SurfacePalette,
  SurfaceProblem,
  SurfaceTone,
  SurfaceValidationResult,
  TableCell,
  TableColumn,
} from "./types"

const MAX_NODES = 48
const MAX_DEPTH = 4
const MAX_LAYOUT_BYTES = 24_000
const MAX_DATA_BYTES = 48_000
const EVENT_NAME = /^[a-z][a-z0-9_-]{0,39}$/
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/
const TONES = new Set<SurfaceTone>(["neutral", "good", "warn", "bad"])
const STEP_STATES = new Set<StepState>(["pending", "active", "done", "failed", "skipped"])
const CHART_VARIANTS = new Set<ChartVariant>(["bar", "line", "area", "pie", "donut", "radar", "sparkline"])
const INPUT_KINDS = new Set(["text", "email", "number", "url"] as const)

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)
const str = (v: unknown, max = 400): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined)
const bool = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : undefined)

function safeUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined
  const trimmed = raw.trim()
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  if (trimmed.startsWith("/api/files/")) return trimmed
  return undefined
}

function toneOf(raw: unknown): SurfaceTone {
  return typeof raw === "string" && TONES.has(raw as SurfaceTone) ? (raw as SurfaceTone) : "neutral"
}

const PRESET_LIST = Object.keys(VIZ_PALETTE_PRESETS).join(", ")

export function normalizePalette(raw: unknown): SurfacePalette | undefined {
  if (typeof raw === "string") {
    const slug = raw.trim().toLowerCase().replace(/\s+/g, "-")
    return slug in VIZ_PALETTE_PRESETS ? slug : undefined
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

function normalizeAction(
  raw: unknown,
  path: string,
  problems: SurfaceProblem[],
): SurfaceAction | undefined {
  if (!isRecord(raw)) {
    problems.push({ path, message: "Action must be an object: { say }, { event }, or { link }." })
    return undefined
  }
  const hasSay = typeof raw.say === "string" || (raw.kind === "say" && typeof raw.text === "string")
  const hasEvent = typeof raw.event === "string"
  const hasLink = typeof raw.link === "string" || (raw.kind === "link" && typeof raw.url === "string")
  const count = Number(hasSay) + Number(hasEvent) + Number(hasLink)
  if (count !== 1) {
    problems.push({ path, message: "Action must have exactly one of say, event, or link." })
    return undefined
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
    ? raw.fields.filter((f): f is string => typeof f === "string" && f.trim().length > 0).map(normalizePointer)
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
  if (!isRecord(raw)) {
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

  const type = typeof raw.type === "string" ? raw.type : ""
  switch (type) {
    case "Stats": {
      if (isBinding(raw.items)) return { id, type, items: { $bind: normalizePointer(raw.items.$bind) } }
      if (!Array.isArray(raw.items) || raw.items.length === 0) {
        ctx.problems.push({ path: `${path}/items`, message: "Stats needs 1-4 items." })
        return undefined
      }
      const items: StatItem[] = []
      raw.items.slice(0, 4).forEach((entry, i) => {
        if (!isRecord(entry)) return
        const label = str(entry.label, 80)
        const value = bindableStr(entry.value, 60)
        if (!label || value === undefined) {
          ctx.problems.push({ path: `${path}/items/${i}`, message: "Stat item needs label and value." })
          return
        }
        const detail = bindableStr(entry.detail, 120)
        items.push({ label, value, ...(detail !== undefined ? { detail } : {}), ...(entry.tone ? { tone: toneOf(entry.tone) } : {}) })
      })
      return items.length ? { id, type, items } : undefined
    }

    case "Chart": {
      const variant: ChartVariant =
        typeof raw.variant === "string" && CHART_VARIANTS.has(raw.variant as ChartVariant)
          ? (raw.variant as ChartVariant)
          : "bar"
      const labels: Bindable<readonly string[]> | undefined = isBinding(raw.labels)
        ? { $bind: normalizePointer(raw.labels.$bind) }
        : Array.isArray(raw.labels)
          ? raw.labels.slice(0, 48).map((l) => String(l ?? "").slice(0, 40))
          : undefined
      const series: Bindable<readonly ChartSeries[]> | undefined = isBinding(raw.series)
        ? { $bind: normalizePointer(raw.series.$bind) }
        : Array.isArray(raw.series)
          ? raw.series
              .slice(0, 8)
              .filter(isRecord)
              .map((s, i) => ({
                name: str(s.name, 48) ?? `Series ${i + 1}`,
                values: Array.isArray(s.values) ? s.values.slice(0, 48).map((n) => (typeof n === "number" && Number.isFinite(n) ? n : 0)) : [],
              }))
              .filter((s) => s.values.length > 0)
          : undefined
      if (!labels || !series || (!isBinding(series) && series.length === 0)) {
        ctx.problems.push({ path, message: "Chart needs labels and at least one series with numeric values." })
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
        ? { $bind: normalizePointer(raw.items.$bind) }
        : Array.isArray(raw.items)
          ? raw.items
              .slice(0, 12)
              .filter(isRecord)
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
        ? { $bind: normalizePointer(raw.items.$bind) }
        : Array.isArray(raw.items)
          ? raw.items
              .slice(0, 24)
              .filter(isRecord)
              .flatMap((entry, i) => {
                const label = str(entry.label, 140)
                if (!label) {
                  ctx.problems.push({ path: `${path}/items/${i}`, message: "List item needs a label." })
                  return []
                }
                const url = safeUrl(entry.url)
                const image = safeUrl(entry.image)
                return [
                  {
                    label,
                    ...(str(entry.value, 60) ? { value: str(entry.value, 60) } : {}),
                    ...(str(entry.detail, 180) ? { detail: str(entry.detail, 180) } : {}),
                    ...(url ? { url } : {}),
                    ...(str(entry.tag, 32) ? { tag: str(entry.tag, 32) } : {}),
                    ...(entry.tone ? { tone: toneOf(entry.tone) } : {}),
                    ...(image ? { image } : {}),
                  },
                ]
              })
          : undefined
      if (!items || (!isBinding(items) && items.length === 0)) {
        ctx.problems.push({ path: `${path}/items`, message: "List needs items (array or $bind)." })
        return undefined
      }
      return { id, type, items, ...(str(raw.title, 100) ? { title: str(raw.title, 100) } : {}) }
    }

    case "Table": {
      if (!Array.isArray(raw.columns) || raw.columns.length < 2 || raw.columns.length > 6) {
        ctx.problems.push({ path: `${path}/columns`, message: "Table needs 2-6 columns." })
        return undefined
      }
      const columns: TableColumn[] = raw.columns.map((c, i) =>
        typeof c === "string"
          ? { label: c.slice(0, 60) }
          : isRecord(c)
            ? { label: str(c.label, 60) ?? `Col ${i + 1}`, ...(c.align === "end" ? { align: "end" as const } : { align: "start" as const }) }
            : { label: `Col ${i + 1}` },
      )
      const rows: Bindable<readonly (readonly TableCell[])[]> | undefined = isBinding(raw.rows)
        ? { $bind: normalizePointer(raw.rows.$bind) }
        : Array.isArray(raw.rows)
          ? raw.rows
              .slice(0, 50)
              .filter(Array.isArray)
              .map((row) =>
                (row as unknown[]).slice(0, columns.length).map((cell): TableCell => {
                  if (isRecord(cell)) {
                    const text = String(cell.text ?? "").slice(0, 140)
                    const url = safeUrl(cell.url)
                    return { text, ...(url ? { url } : {}), ...(cell.tone ? { tone: toneOf(cell.tone) } : {}) }
                  }
                  return String(cell ?? "").slice(0, 140)
                }),
              )
          : undefined
      if (!rows) {
        ctx.problems.push({ path: `${path}/rows`, message: "Table needs rows (array or $bind)." })
        return undefined
      }
      return { id, type, columns, rows, ...(str(raw.title, 100) ? { title: str(raw.title, 100) } : {}) }
    }

    case "Steps": {
      const items: Bindable<readonly StepItem[]> | undefined = isBinding(raw.items)
        ? { $bind: normalizePointer(raw.items.$bind) }
        : Array.isArray(raw.items)
          ? raw.items
              .slice(0, 16)
              .filter(isRecord)
              .flatMap((entry) => {
                const label = str(entry.label, 140)
                if (!label) return []
                const state = typeof entry.state === "string" && STEP_STATES.has(entry.state as StepState) ? (entry.state as StepState) : "pending"
                return [{ label, state, ...(str(entry.detail, 160) ? { detail: str(entry.detail, 160) } : {}) }]
              })
          : undefined
      if (!items) {
        ctx.problems.push({ path: `${path}/items`, message: "Steps needs items." })
        return undefined
      }
      const tick =
        typeof raw.tick === "string" && EVENT_NAME.test(raw.tick.trim())
          ? raw.tick.trim()
          : isRecord(raw.tick) && typeof raw.tick.event === "string" && EVENT_NAME.test(raw.tick.event.trim())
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
        ? { $bind: normalizePointer(raw.value.$bind) }
        : num(raw.value) !== undefined
          ? Math.max(0, Math.min(1, num(raw.value)!))
          : undefined
      const detail = bindableStr(raw.detail, 140)
      const state: Bindable<"active" | "done" | "failed"> | undefined = isBinding(raw.state)
        ? { $bind: normalizePointer(raw.state.$bind) }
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
        ? { $bind: normalizePointer(raw.src.$bind) }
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
      const submitRaw = isRecord(raw.submit) ? raw.submit : undefined
      const submitLabel = submitRaw ? str(submitRaw.label, 60) : undefined
      const submitAction = submitRaw ? normalizeAction(submitRaw.action, `${path}/submit/action`, ctx.problems) : undefined
      if (!submitLabel || !submitAction || submitAction.kind !== "event") {
        ctx.problems.push({ path: `${path}/submit`, message: "Form submit needs { label, action: { event } }." })
        return undefined
      }
      let secondary: { readonly label: string; readonly action: SurfaceAction } | undefined
      if (isRecord(raw.secondary)) {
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
        ? { $bind: normalizePointer(raw.options.$bind) }
        : Array.isArray(raw.options)
          ? raw.options.slice(0, 16).flatMap((opt): ChoiceOption[] => {
              if (typeof opt === "string" && opt.trim()) return [{ label: opt.trim().slice(0, 80), value: opt.trim().slice(0, 80) }]
              if (!isRecord(opt)) return []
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

    case "Actions": {
      if (!Array.isArray(raw.items) || raw.items.length === 0) {
        ctx.problems.push({ path: `${path}/items`, message: "Actions needs 1-4 buttons." })
        return undefined
      }
      const items: ActionButton[] = []
      raw.items.slice(0, 4).forEach((entry, i) => {
        if (!isRecord(entry)) return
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
  const data: Record<string, unknown> = isRecord(rawData) ? { ...rawData } : {}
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

/** Lenient normalization for partial/streaming tool arguments: renders whatever valid nodes have arrived so far. */
export function parseStreamingSurface(args: Record<string, unknown>): {
  readonly id?: string
  readonly title?: string
  readonly layout: readonly SurfaceNode[]
  readonly data: Readonly<Record<string, unknown>>
} {
  const rawLayout = Array.isArray(args.layout) ? args.layout : []
  const data: Record<string, unknown> = isRecord(args.data) ? { ...args.data } : {}
  const ctx: Ctx = { nodes: 0, forms: 0, callouts: 0, ids: new Set(), problems: [], warnings: [] }
  const layout = rawLayout
    .map((node, i) => normalizeNode(node, `/layout/${i}`, `n${i}`, 0, ctx))
    .filter((n): n is SurfaceNode => n !== undefined)
  return {
    id: str(args.id, 64),
    title: str(args.title, 120),
    layout,
    data,
  }
}

export function collectFieldPointers(nodes: readonly SurfaceNode[]): string[] {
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
        for (const child of node.children) visit(child)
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
        if (node.type === "Steps" && node.tick) {
          return { action: { kind: "event", event: node.tick }, allowedFields: [] }
        }
      }
      if (node.type === "Section" || node.type === "Split" || node.type === "Form") {
        const hit = find(node.children)
        if (hit) return hit
      }
    }
    return undefined
  }
  return find(layout)
}

export function describeSurfaceCatalog(): string {
  return [
    "## Generative Surfaces (show_surface / update_surface)",
    "Prefer `show_surface` for interactive user-input cards, forms, comparisons, KPI stats, tables, checklists, breakdowns, and data charts (`bar`, `line`, `area`, `pie`, `donut`, `radar`, `sparkline`). It renders native UI in ~1s with zero reload and sends structured values back on submit.",
    "Write a nested `layout` array and optional `data` object. Any bindable prop accepts a literal or `{ \"$bind\": \"/pointer\" }`. Pass a readable slug `id` (e.g. \"deploy-config\") so `update_surface` can patch `data` or replace `layout` in place. Note: `show_surface` replaces the full layout and data; use `update_surface` to patch specific pointers or change `palette` in place.",
    "Never use `show_surface` for approvals, secrets, or permissions; use `ask_owner` and `request_secret`. When a `Steps` checklist with `tick` fires an event, call `update_surface` to reflect the ticked state.",
    "Chart and Breakdown colors default to a rich Gruvbox palette. Pass `palette` on `Chart`, `Breakdown`, or the top-level surface to change theme on demand: either a preset name (`\"gruvbox\"`, `\"rose-pine\"`, `\"catppuccin\"`, `\"vivid\"`, `\"nord\"`, `\"tokyo-night\"`, `\"dracula\"`) or a custom array of 1-10 `#rrggbb` hex colors (e.g. when the user asks to regenerate in Rose Pine, Solarized, or any custom palette). Bind `palette` to `/palette` if you want instant palette swaps via `update_surface`.",
    "",
    "Components (semantic layout only, no raw CSS/className props):",
    "- `Stats`: `{ items: [{ label, value, detail?, tone? }] }` (1-4 headline metrics; numbers roll on update)",
    "- `Chart`: `{ title?, variant: \"bar\"|\"line\"|\"area\"|\"pie\"|\"donut\"|\"radar\"|\"sparkline\", labels: string[], series: [{ name, values: number[] }], unit?, palette? }`",
    "- `Breakdown`: `{ title?, unit?, palette?, items: [{ label, value, note?, field? }] }` (stacked split bar; `field` makes rows editable and collects inside `Form`)",
    "- `List`: `{ title?, items: [{ label, value?, detail?, url?, tag?, tone?, image? }] }`",
    "- `Table`: `{ title?, columns: [{ label, align?: \"start\"|\"end\" }], rows: (string|{ text, url?, tone? })[][] }`",
    "- `Steps`: `{ tick?: \"event_name\", items: [{ label, state: \"pending\"|\"active\"|\"done\"|\"failed\"|\"skipped\", detail? }] }`",
    "- `Progress`: `{ label, value?: 0..1, detail?, state?: \"active\"|\"done\"|\"failed\" }`",
    "- `Callout`: `{ title?, text, tone: \"neutral\"|\"good\"|\"warn\"|\"bad\" }`",
    "- `Code`: `{ language?, code }` | `Text`: `{ text, role?: \"body\"|\"subtle\"|\"label\" }` | `Media`: `{ src, alt, caption? }`",
    "- `Section`: `{ title?, children }` | `Split`: `{ children: [left, right] }`",
    "- `Form`: `{ title?, children, submit: { label, action: { event, fields?, confirm? } }, secondary? }`",
    "- Inputs (write to `field` pointer in `data`): `TextField` (`label`, `field`, `placeholder?`, `inputKind?`, `multiline?`, `required?`), `Choice` (`label`, `field`, `options: [{ label, value, detail? }]`, `multiple?`, `required?`), `Select` (`label`, `field`, `options`, `placeholder?`, `required?`), `Toggle` (`label`, `field`, `detail?`), `Slider` (`label`, `field`, `min`, `max`, `step?`, `unit?`), `DateField` (`label`, `field`, `time?`, `required?`)",
    "- `Actions`: `{ items: [{ label, emphasis?: \"primary\"|\"quiet\", action: { say } | { event, fields?, confirm? } | { link } }] }`",
  ].join("\n")
}
