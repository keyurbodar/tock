import { compileSpecStream, resolvePropValue } from "@json-render/core"
import {
  VISUAL_ACTION_NAMES,
  VISUAL_COMPONENT_NAMES,
  visualCatalog,
  type VisualComponentName,
} from "./catalog"
import {
  applyVisualSpecPatches,
  applyVisualStatePatches,
  isVisualDocument,
  isVisualSpec,
  type VisualDocument,
  type VisualElement,
  type VisualSpec,
  type VisualSpecPatch,
  type VisualStatePatch,
} from "./patch"

export {
  applyVisualSpecPatches,
  applyVisualStatePatches,
  isVisualDocument,
  isVisualSpec,
  type VisualDocument,
  type VisualElement,
  type VisualSpec,
  type VisualSpecPatch,
  type VisualStatePatch,
}

export interface VisualProblem {
  readonly path: string
  readonly message: string
}

export type VisualValidationResult =
  | { readonly ok: true; readonly spec: VisualSpec; readonly warnings: readonly string[] }
  | { readonly ok: false; readonly problems: readonly VisualProblem[] }

const MAX_ELEMENTS = 180
const MAX_DEPTH = 14
const BUILTIN_ACTIONS = new Set(["setState", "pushState", "removeState", ...VISUAL_ACTION_NAMES])
const FORBIDDEN_KEYS = new Set(["__proto__", "prototype", "constructor"])

const COMPONENT_SET = new Set<string>(VISUAL_COMPONENT_NAMES)

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isDynamicExpression(value: unknown): boolean {
  if (!isRecord(value)) return false
  return (
    typeof value.$state === "string" ||
    typeof value.$bindState === "string" ||
    typeof value.$item === "string" ||
    typeof value.$bindItem === "string" ||
    value.$index === true ||
    "$cond" in value ||
    typeof value.$template === "string" ||
    typeof value.$computed === "string"
  )
}

function closestComponentName(raw: string): string | undefined {
  const lower = raw.toLowerCase()
  const aliases: Record<string, VisualComponentName> = {
    stats: "StatGrid",
    metric: "AnimatedMetric",
    kpi: "AnimatedMetric",
    table: "DataTable",
    steps: "StepPipeline",
    pipeline: "StepPipeline",
    progress: "ProgressBar",
    chart: "BarChart",
    pie: "PieChart",
    donut: "DonutChart",
    line: "LineChart",
    area: "AreaChart",
    bar: "BarChart",
    scatter: "ScatterChart",
    radar: "RadarChart",
    funnel: "FunnelChart",
    heatmap: "HeatmapChart",
    sankey: "SankeyChart",
    gantt: "GanttChart",
    section: "Card",
    disclosure: "Accordion",
    toggle: "Switch",
    input: "TextInput",
    textfield: "TextInput",
    code: "CodeSnippet",
    actions: "ActionBar",
    list: "KeyValueList",
    status: "StatusCard",
  }
  if (aliases[lower]) return aliases[lower]
  return VISUAL_COMPONENT_NAMES.find((name) => name.toLowerCase() === lower)
}

function resolvePropsForValidation(
  props: Record<string, unknown>,
  state: Record<string, unknown>,
): { readonly resolved: Record<string, unknown>; readonly hasDynamicOnly: Set<string> } {
  const resolved: Record<string, unknown> = {}
  const hasDynamicOnly = new Set<string>()
  const ctx = { stateModel: state }
  for (const [key, rawVal] of Object.entries(props)) {
    if (isDynamicExpression(rawVal)) {
      const value = resolvePropValue(rawVal, ctx)
      if (value !== undefined) {
        resolved[key] = value
      } else {
        hasDynamicOnly.add(key)
      }
    } else {
      resolved[key] = rawVal
    }
  }
  return { resolved, hasDynamicOnly }
}

function validateActionBinding(
  binding: unknown,
  path: string,
  problems: VisualProblem[],
): void {
  if (Array.isArray(binding)) {
    binding.forEach((item, idx) => validateActionBinding(item, `${path}/${idx}`, problems))
    return
  }
  if (!isRecord(binding) || typeof binding.action !== "string") {
    problems.push({ path, message: "Action binding must be { action: string, params?: object }." })
    return
  }
  if (!BUILTIN_ACTIONS.has(binding.action)) {
    problems.push({
      path,
      message: `Unknown action "${binding.action}". Valid actions: ${Array.from(BUILTIN_ACTIONS).join(", ")}.`,
    })
    return
  }
  const actionDef = (visualCatalog.data.actions as Record<string, { params?: { safeParse: (v: unknown) => { success: boolean; error?: { issues: readonly { path: PropertyKey[]; message: string }[] } } } }>)[binding.action]
  if (actionDef?.params && binding.params !== undefined) {
    // Allow dynamic params ($state/$template/$item) through at validation time
    if (isRecord(binding.params) && Object.values(binding.params).some(isDynamicExpression)) {
      return
    }
    const parsed = actionDef.params.safeParse(binding.params)
    if (!parsed.success && parsed.error) {
      for (const issue of parsed.error.issues) {
        problems.push({
          path: `${path}/params/${issue.path.map(String).join("/")}`,
          message: issue.message,
        })
      }
    }
  }
}

export function validateVisualSpec(raw: unknown): VisualValidationResult {
  const problems: VisualProblem[] = []
  const warnings: string[] = []

  if (!isRecord(raw)) {
    return {
      ok: false,
      problems: [{ path: "/", message: "Visual spec must be an object with { root, elements, state? }." }],
    }
  }

  const root = typeof raw.root === "string" ? raw.root.trim() : ""
  if (!root) {
    problems.push({ path: "/root", message: "Missing non-empty root element key." })
  }

  if (!isRecord(raw.elements)) {
    problems.push({ path: "/elements", message: "Missing elements map." })
    return { ok: false, problems }
  }

  const elementEntries = Object.entries(raw.elements)
  if (elementEntries.length === 0) {
    problems.push({ path: "/elements", message: "elements must contain at least one element." })
    return { ok: false, problems }
  }
  if (elementEntries.length > MAX_ELEMENTS) {
    problems.push({
      path: "/elements",
      message: `Too many elements (${elementEntries.length}). Maximum allowed is ${MAX_ELEMENTS}.`,
    })
    return { ok: false, problems }
  }

  if (root && !(root in raw.elements)) {
    problems.push({ path: "/root", message: `Root key "${root}" does not exist in elements.` })
  }

  const state: Record<string, unknown> = isRecord(raw.state) ? raw.state : {}
  const validatedElements: Record<string, VisualElement> = {}
  const componentsMap = visualCatalog.data.components as Record<
    string,
    {
      props: {
        safeParse: (v: unknown) => {
          success: boolean
          error?: { issues: readonly { path: PropertyKey[]; message: string }[] }
        }
      }
    }
  >

  for (const [key, el] of elementEntries) {
    if (FORBIDDEN_KEYS.has(key)) {
      problems.push({ path: `/elements/${key}`, message: "Forbidden element key." })
      continue
    }
    if (!isRecord(el)) {
      problems.push({ path: `/elements/${key}`, message: "Element must be an object." })
      continue
    }
    const type = typeof el.type === "string" ? el.type.trim() : ""
    if (!type || !COMPONENT_SET.has(type)) {
      const suggestion = type ? closestComponentName(type) : undefined
      problems.push({
        path: `/elements/${key}/type`,
        message: suggestion
          ? `Unknown component "${type}". Did you mean "${suggestion}"?`
          : `Unknown component "${type || "(empty)"}". Valid components include: ${VISUAL_COMPONENT_NAMES.slice(0, 16).join(", ")}...`,
      })
      continue
    }

    const rawProps = isRecord(el.props) ? el.props : {}
    const { resolved, hasDynamicOnly } = resolvePropsForValidation(rawProps, state)
    const compDef = componentsMap[type]
    if (compDef) {
      const parsed = compDef.props.safeParse(resolved)
      if (!parsed.success && parsed.error) {
        for (const issue of parsed.error.issues) {
          const topKey = issue.path[0]
          if (typeof topKey === "string" && hasDynamicOnly.has(topKey)) {
            continue
          }
          problems.push({
            path: `/elements/${key}/props/${issue.path.map(String).join("/")}`,
            message: `${type}: ${issue.message}`,
          })
        }
      }
    }

    let children: string[] | undefined
    if (el.children !== undefined) {
      if (!Array.isArray(el.children) || el.children.some((c) => typeof c !== "string")) {
        problems.push({ path: `/elements/${key}/children`, message: "children must be an array of element keys." })
      } else {
        children = el.children as string[]
        for (const childKey of children) {
          if (!(childKey in raw.elements)) {
            problems.push({
              path: `/elements/${key}/children`,
              message: `Child element "${childKey}" not found in elements.`,
            })
          }
        }
      }
    }

    if (el.on !== undefined) {
      if (!isRecord(el.on)) {
        problems.push({ path: `/elements/${key}/on`, message: "on must be an object mapping event names to action bindings." })
      } else {
        for (const [ev, binding] of Object.entries(el.on)) {
          validateActionBinding(binding, `/elements/${key}/on/${ev}`, problems)
        }
      }
    }

    validatedElements[key] = {
      type,
      props: rawProps,
      ...(children ? { children } : {}),
      ...(el.visible !== undefined ? { visible: el.visible as VisualElement["visible"] } : {}),
      ...(el.repeat !== undefined ? { repeat: el.repeat as VisualElement["repeat"] } : {}),
      ...(isRecord(el.on) ? { on: el.on as VisualElement["on"] } : {}),
    }
  }

  // Check tree cycles and depth starting from root
  if (root && validatedElements[root]) {
    const visiting = new Set<string>()
    const visited = new Set<string>()
    const walk = (key: string, depth: number) => {
      if (depth > MAX_DEPTH) {
        problems.push({ path: `/elements/${key}`, message: `Tree exceeds maximum nesting depth (${MAX_DEPTH}).` })
        return
      }
      if (visiting.has(key)) {
        problems.push({ path: `/elements/${key}`, message: `Cycle detected at element "${key}".` })
        return
      }
      if (visited.has(key)) return
      visiting.add(key)
      const node = validatedElements[key]
      for (const childKey of node?.children ?? []) {
        walk(childKey, depth + 1)
      }
      visiting.delete(key)
      visited.add(key)
    }
    walk(root, 0)
    if (visited.size < Object.keys(validatedElements).length) {
      warnings.push(
        `${Object.keys(validatedElements).length - visited.size} unreachable element(s) not linked from root "${root}".`,
      )
    }
  }

  if (problems.length > 0) {
    return { ok: false, problems }
  }

  return {
    ok: true,
    spec: {
      root,
      elements: validatedElements,
      ...(Object.keys(state).length > 0 ? { state } : {}),
    },
    warnings,
  }
}

/**
 * Parses an inline ```visual or ```json-render block.
 * Accepts either a complete JSON VisualSpec object OR a JSONL SpecStream of RFC 6902 patches.
 */
export function parseInlineVisualBlock(raw: string): {
  readonly spec: VisualSpec | null
  readonly error?: string
} {
  const trimmed = raw.trim()
  if (!trimmed) return { spec: null }

  // Attempt direct JSON object first
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (isVisualSpec(parsed)) {
        return { spec: parsed }
      }
      // Might be single-line JSONL patch (`{"op":"add",...}`)
    } catch {
      // Fall through to JSONL compiler (handles multi-line patches or partial streams)
    }
  }

  try {
    const compiled = compileSpecStream(trimmed)
    if (isVisualSpec(compiled)) {
      return { spec: compiled }
    }
    return { spec: null, error: "Incomplete or invalid visual spec." }
  } catch (err) {
    return {
      spec: null,
      error: err instanceof Error ? err.message : "Unable to parse visual spec.",
    }
  }
}
