import type { SurfacePalette } from "@tock/protocol/surface"

export type OpenUITone = "neutral" | "good" | "warn" | "bad" | "accent"

export interface OpenUITableColumn {
  readonly label: string
  readonly align?: "start" | "end"
}

export interface OpenUITableCell {
  readonly text: string
  readonly url?: string
  readonly tone?: OpenUITone
}

export interface OpenUIChartSeries {
  readonly name: string
  readonly values: readonly number[]
}

export type OpenUIStepState = "pending" | "active" | "done" | "failed" | "skipped"

export interface OpenUIStepItem {
  readonly label: string
  readonly state: OpenUIStepState
  readonly detail?: string
}

export interface OpenUIChecklistItem {
  readonly id: string
  readonly label: string
  readonly checked: boolean
  readonly detail?: string
}

export type OpenUIFormFieldKind = "text" | "email" | "number" | "textarea" | "select" | "toggle"

export interface OpenUIFormFieldOption {
  readonly label: string
  readonly value: string
}

export interface OpenUIFormField {
  readonly name: string
  readonly label: string
  readonly kind: OpenUIFormFieldKind
  readonly placeholder?: string
  readonly required?: boolean
  readonly defaultValue?: string | boolean
  readonly options?: readonly OpenUIFormFieldOption[]
}

export type OpenUIAction =
  | { readonly kind: "send"; readonly message: string }
  | { readonly kind: "copy"; readonly text: string }
  | { readonly kind: "link"; readonly url: string }
  | { readonly kind: "set"; readonly key: string; readonly value: unknown }
  | { readonly kind: "toggle"; readonly key: string }
  | { readonly kind: "none" }

export interface OpenUITabItem {
  readonly id: string
  readonly label: string
  readonly badge?: string
  readonly children: readonly OpenUINode[]
}

export type OpenUINode =
  | {
      readonly type: "Card"
      readonly id: string
      readonly title?: string
      readonly subtitle?: string
      readonly badge?: string
      readonly tone?: OpenUITone
      readonly palette?: SurfacePalette
      readonly children: readonly OpenUINode[]
    }
  | {
      readonly type: "Stack"
      readonly id: string
      readonly direction: "vertical" | "horizontal"
      readonly gap: "sm" | "md" | "lg"
      readonly align?: "start" | "center" | "end" | "stretch"
      readonly wrap?: boolean
      readonly children: readonly OpenUINode[]
    }
  | {
      readonly type: "Grid"
      readonly id: string
      readonly columns: 1 | 2 | 3 | 4
      readonly gap: "sm" | "md" | "lg"
      readonly children: readonly OpenUINode[]
    }
  | {
      readonly type: "Metric"
      readonly id: string
      readonly label: string
      readonly value: string
      readonly delta?: string
      readonly detail?: string
      readonly tone: OpenUITone
      readonly sparkline?: readonly number[]
    }
  | {
      readonly type: "Badge"
      readonly id: string
      readonly label: string
      readonly tone: OpenUITone
    }
  | {
      readonly type: "Table"
      readonly id: string
      readonly title?: string
      readonly searchable?: boolean
      readonly columns: readonly OpenUITableColumn[]
      readonly rows: readonly (readonly OpenUITableCell[])[]
    }
  | {
      readonly type: "BarChart"
      readonly id: string
      readonly title?: string
      readonly labels: readonly string[]
      readonly series: readonly OpenUIChartSeries[]
      readonly unit?: string
      readonly stacked?: boolean
      readonly horizontal?: boolean
      readonly palette?: SurfacePalette
    }
  | {
      readonly type: "LineChart"
      readonly id: string
      readonly title?: string
      readonly labels: readonly string[]
      readonly series: readonly OpenUIChartSeries[]
      readonly unit?: string
      readonly area?: boolean
      readonly smooth?: boolean
      readonly palette?: SurfacePalette
    }
  | {
      readonly type: "PieChart"
      readonly id: string
      readonly title?: string
      readonly labels: readonly string[]
      readonly values: readonly number[]
      readonly unit?: string
      readonly donut?: boolean
      readonly palette?: SurfacePalette
    }
  | {
      readonly type: "Callout"
      readonly id: string
      readonly title?: string
      readonly text: string
      readonly tone: OpenUITone
    }
  | {
      readonly type: "Steps"
      readonly id: string
      readonly title?: string
      readonly items: readonly OpenUIStepItem[]
    }
  | {
      readonly type: "Checklist"
      readonly id: string
      readonly title?: string
      readonly stateKey?: string
      readonly items: readonly OpenUIChecklistItem[]
    }
  | {
      readonly type: "Form"
      readonly id: string
      readonly title?: string
      readonly submitLabel: string
      readonly submitPrompt?: string
      readonly fields: readonly OpenUIFormField[]
    }
  | {
      readonly type: "Button"
      readonly id: string
      readonly label: string
      readonly emphasis: "primary" | "secondary" | "quiet" | "danger"
      readonly action: OpenUIAction
    }
  | {
      readonly type: "Text"
      readonly id: string
      readonly text: string
      readonly role: "title" | "heading" | "body" | "subtle" | "caption" | "code"
    }
  | {
      readonly type: "Tabs"
      readonly id: string
      readonly stateKey?: string
      readonly defaultTab?: string
      readonly items: readonly OpenUITabItem[]
    }
  | {
      readonly type: "Divider"
      readonly id: string
      readonly label?: string
    }

export interface OpenUIParseResult {
  readonly root: OpenUINode | null
  readonly stateDefaults: Readonly<Record<string, unknown>>
  readonly partial: boolean
  readonly errors: readonly string[]
}

// ── Primitive helpers ────────────────────────────────────────────────────────

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function asString(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  return fallback
}

function asOptionalString(value: unknown): string | undefined {
  const s = asString(value).trim()
  return s.length > 0 ? s : undefined
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.trim().length > 0) {
    const n = Number(value)
    if (Number.isFinite(n)) return n
  }
  return undefined
}

function asBoolean(value: unknown, fallback = false): boolean {
  if (typeof value === "boolean") return value
  if (value === "true") return true
  if (value === "false") return false
  return fallback
}

function asNumberArray(value: unknown): number[] {
  if (!Array.isArray(value)) return []
  const out: number[] = []
  for (const item of value) {
    const n = asNumber(item)
    if (n !== undefined) out.push(n)
  }
  return out
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map((item) => asString(item)).filter((s) => s.length > 0)
}

function normalizeTone(raw: unknown): OpenUITone {
  const s = asString(raw).trim().toLowerCase()
  switch (s) {
    case "good":
    case "success":
    case "positive":
    case "green":
      return "good"
    case "warn":
    case "warning":
    case "caution":
    case "amber":
    case "yellow":
      return "warn"
    case "bad":
    case "danger":
    case "error":
    case "critical":
    case "negative":
    case "red":
      return "bad"
    case "accent":
    case "info":
    case "brand":
    case "primary":
      return "accent"
    default:
      return "neutral"
  }
}

function normalizeGap(raw: unknown): "sm" | "md" | "lg" {
  const s = asString(raw).trim().toLowerCase()
  if (s === "sm" || s === "small" || s === "xs" || s === "tight") return "sm"
  if (s === "lg" || s === "large" || s === "xl" || s === "loose") return "lg"
  return "md"
}

function normalizePalette(raw: unknown): SurfacePalette | undefined {
  if (typeof raw === "string" && raw.trim().length > 0) return raw.trim()
  if (Array.isArray(raw)) {
    const colors = raw.filter((c): c is string => typeof c === "string" && c.trim().length > 0)
    if (colors.length > 0) return colors
  }
  return undefined
}

function normalizeAction(raw: unknown, fallbackLabel?: string): OpenUIAction {
  if (typeof raw === "string" && raw.trim().length > 0) {
    const trimmed = raw.trim()
    if (/^https?:\/\//i.test(trimmed)) return { kind: "link", url: trimmed }
    return { kind: "send", message: trimmed }
  }
  if (!isRecord(raw)) {
    return fallbackLabel ? { kind: "send", message: fallbackLabel } : { kind: "none" }
  }
  const kind = asString(raw.kind ?? raw.type).trim().toLowerCase()
  if (kind === "send" || kind === "say" || kind === "prompt" || kind === "continue_conversation" || kind === "toassistant") {
    const msg = asOptionalString(raw.message ?? raw.text ?? raw.prompt ?? raw.context)
    return msg ? { kind: "send", message: msg } : { kind: "none" }
  }
  if (kind === "copy") {
    const text = asOptionalString(raw.text ?? raw.value ?? (isRecord(raw.params) ? raw.params.text : undefined))
    return text ? { kind: "copy", text } : { kind: "none" }
  }
  if (kind === "link" || kind === "open_url" || kind === "openurl" || kind === "url") {
    const url = asOptionalString(raw.url ?? raw.href)
    return url ? { kind: "link", url } : { kind: "none" }
  }
  if (kind === "set") {
    const key = asOptionalString(raw.key ?? raw.target ?? raw.path)
    return key ? { kind: "set", key, value: raw.value } : { kind: "none" }
  }
  if (kind === "toggle") {
    const key = asOptionalString(raw.key ?? raw.target ?? raw.path)
    return key ? { kind: "toggle", key } : { kind: "none" }
  }
  const url = asOptionalString(raw.url ?? raw.href)
  if (url) return { kind: "link", url }
  const msg = asOptionalString(raw.message ?? raw.text ?? raw.prompt)
  if (msg) return { kind: "send", message: msg }
  return { kind: "none" }
}

function normalizeStepState(raw: unknown): OpenUIStepState {
  const s = asString(raw).trim().toLowerCase()
  switch (s) {
    case "done":
    case "complete":
    case "completed":
      return "done"
    case "active":
    case "running":
    case "in_progress":
    case "current":
      return "active"
    case "failed":
    case "error":
      return "failed"
    case "skipped":
      return "skipped"
    default:
      return "pending"
  }
}

function normalizeSeries(raw: unknown, fallbackLabel = "Series"): OpenUIChartSeries[] {
  if (!Array.isArray(raw)) return []
  const out: OpenUIChartSeries[] = []
  // Handle flat number[] as single series
  if (raw.length > 0 && raw.every((item) => asNumber(item) !== undefined)) {
    return [{ name: fallbackLabel, values: asNumberArray(raw) }]
  }
  raw.forEach((item, idx) => {
    if (!isRecord(item)) return
    const props = isRecord(item.props) ? item.props : item
    const name = asOptionalString(props.name ?? props.label) ?? `${fallbackLabel} ${idx + 1}`
    const values = asNumberArray(props.values ?? props.data)
    if (values.length > 0) out.push({ name, values })
  })
  return out
}

// ── Streaming-tolerant JSON repair ───────────────────────────────────────────

function repairPartialJson(input: string): { text: string; repaired: boolean } {
  const trimmed = input.trim()
  if (!trimmed) return { text: "", repaired: false }

  const stack: string[] = []
  let inString = false
  let escaped = false

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === "\\") {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }
    if (ch === '"') {
      inString = true
    } else if (ch === "{") {
      stack.push("}")
    } else if (ch === "[") {
      stack.push("]")
    } else if (ch === "}" || ch === "]") {
      if (stack.length > 0 && stack[stack.length - 1] === ch) {
        stack.pop()
      }
    }
  }

  let repaired = false
  let result = trimmed

  if (inString) {
    if (escaped) result = result.slice(0, -1)
    result += '"'
    repaired = true
  }

  // Strip dangling trailing tokens like `,`, `:`, or an incomplete `"key":` / `"key"` inside an object
  const beforeTrim = result
  result = result.replace(/,\s*$/, "")
  if (result.endsWith(":")) {
    result += "null"
  }
  // If an object ends with `"someKey"` right after `{` or `,`, give it `:null` so JSON.parse succeeds
  if (stack.length > 0 && stack[stack.length - 1] === "}") {
    const danglingKey = result.match(/(?:[{,]\s*)"(?:[^"\\]|\\.)*"\s*$/)
    if (danglingKey) {
      result += ":null"
    }
  }
  // Strip incomplete keyword tokens (e.g. `tru`, `fal`, `nul`, `-`)
  result = result.replace(/([:,[\s])(t|tr|tru|f|fa|fal|fals|n|nu|nul|-)$/i, "$1null")

  if (result !== beforeTrim) repaired = true

  if (stack.length > 0) {
    result += stack.reverse().join("")
    repaired = true
  }

  return { text: result, repaired }
}

function tryParseJsonRelaxed(input: string): { value: unknown; partial: boolean } | null {
  try {
    return { value: JSON.parse(input), partial: false }
  } catch {
    const { text, repaired } = repairPartialJson(input)
    if (!text) return null
    try {
      return { value: JSON.parse(text), partial: repaired || true }
    } catch {
      return null
    }
  }
}

// ── Lightweight OpenUI Lang line-DSL tokenizer & parser ──────────────────────

type RawCall = {
  readonly __call: string
  readonly args: readonly unknown[]
  readonly kwargs: Readonly<Record<string, unknown>>
}

type RawRef = {
  readonly __ref: string
}

function isRawCall(v: unknown): v is RawCall {
  return isRecord(v) && typeof v.__call === "string" && Array.isArray(v.args) && isRecord(v.kwargs)
}

function isRawRef(v: unknown): v is RawRef {
  return isRecord(v) && typeof v.__ref === "string"
}

type Token =
  | { readonly kind: "ident"; readonly value: string }
  | { readonly kind: "string"; readonly value: string; readonly partial?: boolean }
  | { readonly kind: "number"; readonly value: number }
  | { readonly kind: "punct"; readonly value: string }

function tokenizeDsl(source: string): { tokens: Token[]; partial: boolean } {
  const tokens: Token[] = []
  let partial = false
  let i = 0
  const len = source.length

  while (i < len) {
    const ch = source[i]!
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      i += 1
      continue
    }
    // Line comments
    if ((ch === "/" && source[i + 1] === "/") || ch === "#") {
      while (i < len && source[i] !== "\n") i += 1
      continue
    }
    // Strings
    if (ch === '"' || ch === "'") {
      const quote = ch
      i += 1
      let str = ""
      let closed = false
      while (i < len) {
        const c = source[i]!
        if (c === "\\") {
          const next = source[i + 1]
          if (next === undefined) {
            partial = true
            i += 1
            break
          }
          if (next === "n") str += "\n"
          else if (next === "t") str += "\t"
          else if (next === "r") str += "\r"
          else str += next
          i += 2
          continue
        }
        if (c === quote) {
          closed = true
          i += 1
          break
        }
        str += c
        i += 1
      }
      if (!closed) partial = true
      tokens.push({ kind: "string", value: str, ...(closed ? {} : { partial: true }) })
      continue
    }
    // Numbers
    if ((ch >= "0" && ch <= "9") || (ch === "-" && i + 1 < len && source[i + 1]! >= "0" && source[i + 1]! <= "9")) {
      let end = i + 1
      while (end < len && /[0-9.eE+-]/.test(source[end]!)) end += 1
      const num = Number(source.slice(i, end))
      if (Number.isFinite(num)) {
        tokens.push({ kind: "number", value: num })
      } else {
        partial = true
      }
      i = end
      continue
    }
    // Identifiers (including $state and @Action)
    if (/[a-zA-Z_$@]/.test(ch)) {
      let end = i + 1
      while (end < len && /[a-zA-Z0-9_$-]/.test(source[end]!)) end += 1
      tokens.push({ kind: "ident", value: source.slice(i, end) })
      i = end
      continue
    }
    // Punctuation
    if ("()[]{}=,:".includes(ch)) {
      tokens.push({ kind: "punct", value: ch })
      i += 1
      continue
    }
    // Skip unknown punctuation gracefully
    i += 1
  }

  return { tokens, partial }
}

class DslParser {
  private pos = 0
  public partial = false
  private readonly tokens: readonly Token[]

  constructor(tokens: readonly Token[], initialPartial: boolean) {
    this.tokens = tokens
    this.partial = initialPartial
  }

  private peek(offset = 0): Token | undefined {
    return this.tokens[this.pos + offset]
  }

  private consume(): Token | undefined {
    const tok = this.tokens[this.pos]
    this.pos += 1
    return tok
  }

  private isPunct(ch: string, offset = 0): boolean {
    const t = this.peek(offset)
    return t?.kind === "punct" && t.value === ch
  }

  parseStatements(): {
    assignments: Map<string, unknown>
    stateDefaults: Record<string, unknown>
    topLevel: unknown[]
  } {
    const assignments = new Map<string, unknown>()
    const stateDefaults: Record<string, unknown> = {}
    const topLevel: unknown[] = []

    while (this.pos < this.tokens.length) {
      const first = this.peek()
      if (!first) break
      // Assignment: ident = expr
      if (first.kind === "ident" && this.isPunct("=", 1)) {
        const name = first.value
        this.pos += 2
        if (this.pos >= this.tokens.length) {
          this.partial = true
          break
        }
        const value = this.parseValue()
        if (name.startsWith("$")) {
          stateDefaults[name] = value
        } else {
          assignments.set(name, value)
        }
        continue
      }
      const prevPos = this.pos
      const expr = this.parseValue()
      if (expr !== undefined) topLevel.push(expr)
      if (this.pos === prevPos) this.pos += 1
    }

    return { assignments, stateDefaults, topLevel }
  }

  private parseValue(): unknown {
    const tok = this.peek()
    if (!tok) {
      this.partial = true
      return undefined
    }
    if (tok.kind === "string") {
      this.consume()
      return tok.value
    }
    if (tok.kind === "number") {
      this.consume()
      return tok.value
    }
    if (tok.kind === "punct" && tok.value === "[") {
      return this.parseArray()
    }
    if (tok.kind === "punct" && tok.value === "{") {
      return this.parseObject()
    }
    if (tok.kind === "ident") {
      this.consume()
      if (tok.value === "true") return true
      if (tok.value === "false") return false
      if (tok.value === "null") return null
      if (this.isPunct("(")) {
        return this.parseCall(tok.value)
      }
      return { __ref: tok.value } satisfies RawRef
    }
    this.consume()
    this.partial = true
    return undefined
  }

  private parseArray(): unknown[] {
    this.consume() // '['
    const items: unknown[] = []
    while (this.pos < this.tokens.length) {
      if (this.isPunct("]")) {
        this.consume()
        return items
      }
      const prev = this.pos
      const val = this.parseValue()
      if (val !== undefined) items.push(val)
      if (this.isPunct(",")) {
        this.consume()
      } else if (!this.isPunct("]")) {
        if (this.pos === prev) {
          this.pos += 1
          this.partial = true
        }
      }
    }
    this.partial = true
    return items
  }

  private parseObject(): Record<string, unknown> {
    this.consume() // '{'
    const obj: Record<string, unknown> = {}
    while (this.pos < this.tokens.length) {
      if (this.isPunct("}")) {
        this.consume()
        return obj
      }
      const keyTok = this.peek()
      if (!keyTok || (keyTok.kind !== "ident" && keyTok.kind !== "string")) {
        this.partial = true
        this.consume()
        continue
      }
      this.consume()
      if (!this.isPunct(":")) {
        this.partial = true
        continue
      }
      this.consume()
      const val = this.parseValue()
      if (val !== undefined) obj[keyTok.value] = val
      if (this.isPunct(",")) this.consume()
    }
    this.partial = true
    return obj
  }

  private parseCall(name: string): RawCall {
    this.consume() // '('
    const args: unknown[] = []
    const kwargs: Record<string, unknown> = {}
    while (this.pos < this.tokens.length) {
      if (this.isPunct(")")) {
        this.consume()
        return { __call: name, args, kwargs }
      }
      // Named arg: key: value or key = value
      const tok = this.peek()
      if (tok && (tok.kind === "ident" || tok.kind === "string") && (this.isPunct(":", 1) || this.isPunct("=", 1))) {
        this.consume()
        this.consume()
        const val = this.parseValue()
        if (val !== undefined) kwargs[tok.value] = val
      } else {
        const prev = this.pos
        const val = this.parseValue()
        if (val !== undefined) args.push(val)
        if (this.pos === prev) {
          this.pos += 1
          this.partial = true
        }
      }
      if (this.isPunct(",")) this.consume()
    }
    this.partial = true
    return { __call: name, args, kwargs }
  }
}

// ── Node resolution & normalization ──────────────────────────────────────────

interface ResolveEnv {
  readonly symbols: ReadonlyMap<string, unknown>
  readonly stateDefaults: Readonly<Record<string, unknown>>
  readonly errors: string[]
  partial: boolean
  nextId: number
}

function genId(env: ResolveEnv, prefix: string): string {
  env.nextId += 1
  return `${prefix.toLowerCase()}-${env.nextId}`
}

function resolveValue(raw: unknown, env: ResolveEnv, visited: ReadonlySet<string>, depth = 0): unknown {
  if (depth > 24 || raw === null || raw === undefined) return raw
  if (isRawRef(raw)) {
    const name = raw.__ref
    if (name.startsWith("$")) {
      return name in env.stateDefaults ? env.stateDefaults[name] : name
    }
    if (visited.has(name)) {
      env.errors.push(`Cyclic reference "${name}" ignored`)
      return undefined
    }
    if (!env.symbols.has(name)) {
      env.partial = true
      return undefined
    }
    const nextVisited = new Set(visited)
    nextVisited.add(name)
    return resolveValue(env.symbols.get(name), env, nextVisited, depth + 1)
  }
  if (Array.isArray(raw)) {
    return raw
      .map((item) => resolveValue(item, env, visited, depth + 1))
      .filter((item) => item !== undefined)
  }
  if (isRawCall(raw)) {
    return resolveCall(raw, env, visited, depth + 1)
  }
  if (isRecord(raw)) {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(raw)) {
      out[k] = resolveValue(v, env, visited, depth + 1)
    }
    return out
  }
  return raw
}

function resolveCall(call: RawCall, env: ResolveEnv, visited: ReadonlySet<string>, depth: number): unknown {
  const name = call.__call
  const resolvedArgs = call.args.map((a) => resolveValue(a, env, visited, depth + 1))
  const resolvedKwargs: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(call.kwargs)) {
    resolvedKwargs[k] = resolveValue(v, env, visited, depth + 1)
  }

  // Action directives: @ToAssistant, @Copy, @OpenUrl, @Set, @Toggle
  if (name.startsWith("@")) {
    const directive = name.slice(1).toLowerCase()
    if (directive === "toassistant" || directive === "say" || directive === "send") {
      return { kind: "send", message: asString(resolvedArgs[0] ?? resolvedKwargs.message ?? resolvedKwargs.text) }
    }
    if (directive === "copy") {
      return { kind: "copy", text: asString(resolvedArgs[0] ?? resolvedKwargs.text) }
    }
    if (directive === "openurl" || directive === "link") {
      return { kind: "link", url: asString(resolvedArgs[0] ?? resolvedKwargs.url) }
    }
    if (directive === "set") {
      const target = isRawRef(call.args[0]) ? call.args[0].__ref : asString(resolvedArgs[0] ?? resolvedKwargs.key)
      return { kind: "set", key: target, value: resolvedArgs[1] ?? resolvedKwargs.value }
    }
    if (directive === "toggle") {
      const target = isRawRef(call.args[0]) ? call.args[0].__ref : asString(resolvedArgs[0] ?? resolvedKwargs.key)
      return { kind: "toggle", key: target }
    }
  }

  // Helper data constructors
  if (name === "Series") {
    return {
      name: asString(resolvedArgs[0] ?? resolvedKwargs.name ?? "Series"),
      values: asNumberArray(resolvedArgs[1] ?? resolvedKwargs.values ?? resolvedKwargs.data),
    }
  }
  if (name === "StepItem") {
    return {
      label: asString(resolvedArgs[0] ?? resolvedKwargs.label),
      state: normalizeStepState(resolvedArgs[1] ?? resolvedKwargs.state),
      detail: asOptionalString(resolvedArgs[2] ?? resolvedKwargs.detail),
    }
  }
  if (name === "ChecklistItem") {
    return {
      label: asString(resolvedArgs[0] ?? resolvedKwargs.label),
      checked: asBoolean(resolvedArgs[1] ?? resolvedKwargs.checked),
      detail: asOptionalString(resolvedArgs[2] ?? resolvedKwargs.detail),
    }
  }
  if (name === "TabItem" || name === "Tab") {
    return {
      id: asOptionalString(resolvedKwargs.id) ?? asString(resolvedArgs[0] ?? resolvedKwargs.label),
      label: asString(resolvedArgs[0] ?? resolvedKwargs.label),
      children: resolvedArgs[1] ?? resolvedKwargs.children ?? [],
      badge: asOptionalString(resolvedKwargs.badge),
    }
  }

  // Single-object props call: Card({ title: "...", children: [...] })
  if (resolvedArgs.length === 1 && isRecord(resolvedArgs[0]) && !("type" in resolvedArgs[0])) {
    return { type: name, ...resolvedArgs[0], ...resolvedKwargs }
  }

  // Positional-arg mapping for concise OpenUI Lang calls
  const props: Record<string, unknown> = { type: name, ...resolvedKwargs }
  switch (name) {
    case "Card": {
      if (Array.isArray(resolvedArgs[0])) {
        props.children ??= resolvedArgs[0]
        if (typeof resolvedArgs[1] === "string") props.title ??= resolvedArgs[1]
      } else if (typeof resolvedArgs[0] === "string") {
        props.title ??= resolvedArgs[0]
        if (Array.isArray(resolvedArgs[1])) props.children ??= resolvedArgs[1]
        else if (typeof resolvedArgs[1] === "string") {
          props.subtitle ??= resolvedArgs[1]
          if (Array.isArray(resolvedArgs[2])) props.children ??= resolvedArgs[2]
        }
      }
      break
    }
    case "Stack":
    case "Row":
    case "Column": {
      if (Array.isArray(resolvedArgs[0])) {
        props.children ??= resolvedArgs[0]
        if (typeof resolvedArgs[1] === "string") props.direction ??= resolvedArgs[1]
      }
      break
    }
    case "Grid": {
      if (Array.isArray(resolvedArgs[0])) {
        props.children ??= resolvedArgs[0]
        if (asNumber(resolvedArgs[1]) !== undefined) props.columns ??= resolvedArgs[1]
      } else if (asNumber(resolvedArgs[0]) !== undefined) {
        props.columns ??= resolvedArgs[0]
        if (Array.isArray(resolvedArgs[1])) props.children ??= resolvedArgs[1]
      }
      break
    }
    case "Metric":
    case "HeroMetric":
    case "StatItem": {
      if (resolvedArgs[0] !== undefined) props.label ??= resolvedArgs[0]
      if (resolvedArgs[1] !== undefined) props.value ??= resolvedArgs[1]
      if (resolvedArgs[2] !== undefined) props.delta ??= resolvedArgs[2]
      if (resolvedArgs[3] !== undefined) props.tone ??= resolvedArgs[3]
      break
    }
    case "Badge":
    case "Tag": {
      if (resolvedArgs[0] !== undefined) props.label ??= resolvedArgs[0]
      if (resolvedArgs[1] !== undefined) props.tone ??= resolvedArgs[1]
      break
    }
    case "Text":
    case "TextContent": {
      if (resolvedArgs[0] !== undefined) props.text ??= resolvedArgs[0]
      if (resolvedArgs[1] !== undefined) props.role ??= resolvedArgs[1]
      break
    }
    case "CardHeader":
    case "InlineHeader": {
      if (resolvedArgs[0] !== undefined) props.title ??= resolvedArgs[0]
      if (resolvedArgs[1] !== undefined) props.subtitle ??= resolvedArgs[1]
      break
    }
    case "Callout": {
      if (resolvedArgs.length === 1) {
        props.text ??= resolvedArgs[0]
      } else if (resolvedArgs.length >= 2) {
        props.title ??= resolvedArgs[0]
        props.text ??= resolvedArgs[1]
        if (resolvedArgs[2] !== undefined) props.tone ??= resolvedArgs[2]
      }
      break
    }
    case "Button": {
      if (resolvedArgs[0] !== undefined) props.label ??= resolvedArgs[0]
      if (resolvedArgs[1] !== undefined) props.action ??= resolvedArgs[1]
      if (resolvedArgs[2] !== undefined) props.emphasis ??= resolvedArgs[2]
      break
    }
    case "Divider":
    case "Separator": {
      if (resolvedArgs[0] !== undefined) props.label ??= resolvedArgs[0]
      break
    }
    case "Table": {
      if (Array.isArray(resolvedArgs[0])) props.columns ??= resolvedArgs[0]
      if (Array.isArray(resolvedArgs[1])) props.rows ??= resolvedArgs[1]
      if (typeof resolvedArgs[2] === "string") props.title ??= resolvedArgs[2]
      break
    }
    case "BarChart":
    case "LineChart": {
      if (typeof resolvedArgs[0] === "string") {
        props.title ??= resolvedArgs[0]
        if (Array.isArray(resolvedArgs[1])) props.labels ??= resolvedArgs[1]
        if (Array.isArray(resolvedArgs[2])) props.series ??= resolvedArgs[2]
      } else {
        if (Array.isArray(resolvedArgs[0])) props.labels ??= resolvedArgs[0]
        if (Array.isArray(resolvedArgs[1])) props.series ??= resolvedArgs[1]
      }
      break
    }
    case "PieChart": {
      if (typeof resolvedArgs[0] === "string") {
        props.title ??= resolvedArgs[0]
        if (Array.isArray(resolvedArgs[1])) props.labels ??= resolvedArgs[1]
        if (Array.isArray(resolvedArgs[2])) props.values ??= resolvedArgs[2]
      } else {
        if (Array.isArray(resolvedArgs[0])) props.labels ??= resolvedArgs[0]
        if (Array.isArray(resolvedArgs[1])) props.values ??= resolvedArgs[1]
      }
      break
    }
    case "Chart": {
      if (typeof resolvedArgs[0] === "string") props.variant ??= resolvedArgs[0]
      if (Array.isArray(resolvedArgs[1])) props.labels ??= resolvedArgs[1]
      if (Array.isArray(resolvedArgs[2])) props.series ??= resolvedArgs[2]
      break
    }
    case "Steps":
    case "Checklist":
    case "Tabs":
    case "Stats":
    case "TagBlock":
    case "Buttons": {
      if (Array.isArray(resolvedArgs[0])) {
        props.items ??= resolvedArgs[0]
      } else if (typeof resolvedArgs[0] === "string") {
        props.title ??= resolvedArgs[0]
        if (Array.isArray(resolvedArgs[1])) props.items ??= resolvedArgs[1]
      }
      break
    }
    case "Form": {
      if (typeof resolvedArgs[0] === "string") {
        props.title ??= resolvedArgs[0]
        if (Array.isArray(resolvedArgs[1])) props.fields ??= resolvedArgs[1]
      } else if (Array.isArray(resolvedArgs[0])) {
        props.fields ??= resolvedArgs[0]
      }
      break
    }
    default: {
      if (resolvedArgs.length > 0) {
        if (Array.isArray(resolvedArgs[0])) props.children ??= resolvedArgs[0]
        else if (typeof resolvedArgs[0] === "string") props.text ??= resolvedArgs[0]
      }
      break
    }
  }
  return props
}

function normalizeChildren(raw: unknown, env: ResolveEnv): OpenUINode[] {
  if (!Array.isArray(raw)) {
    const single = normalizeNode(raw, env)
    return single ? [single] : []
  }
  const out: OpenUINode[] = []
  for (const item of raw) {
    const node = normalizeNode(item, env)
    if (node) out.push(node)
  }
  return out
}

function normalizeTableColumns(raw: unknown): OpenUITableColumn[] {
  if (!Array.isArray(raw)) return []
  const out: OpenUITableColumn[] = []
  for (const col of raw) {
    if (typeof col === "string") {
      out.push({ label: col })
    } else if (isRecord(col)) {
      const label = asString(col.label ?? col.title ?? col.name)
      const align = col.align === "end" || col.align === "right" ? "end" : "start"
      out.push({ label, align })
    }
  }
  return out
}

function normalizeTableRows(raw: unknown, columns: readonly OpenUITableColumn[]): OpenUITableCell[][] {
  if (!Array.isArray(raw)) return []
  const out: OpenUITableCell[][] = []
  for (const row of raw) {
    if (Array.isArray(row)) {
      out.push(
        row.map((cell) => {
          if (isRecord(cell)) {
            return {
              text: asString(cell.text ?? cell.value ?? cell.label),
              ...(asOptionalString(cell.url) ? { url: asOptionalString(cell.url) } : {}),
              ...(cell.tone !== undefined ? { tone: normalizeTone(cell.tone) } : {}),
            }
          }
          return { text: asString(cell) }
        }),
      )
    } else if (isRecord(row) && columns.length > 0) {
      out.push(columns.map((col) => ({ text: asString(row[col.label] ?? row[col.label.toLowerCase()]) })))
    }
  }
  return out
}

function normalizeFormFields(raw: unknown): OpenUIFormField[] {
  if (!Array.isArray(raw)) return []
  const out: OpenUIFormField[] = []
  raw.forEach((item, idx) => {
    if (!isRecord(item)) return
    const label = asOptionalString(item.label ?? item.title ?? item.name) ?? `Field ${idx + 1}`
    const name = asOptionalString(item.name ?? item.field) ?? label.toLowerCase().replace(/[^a-z0-9]+/g, "_")
    const rawKind = asString(item.kind ?? item.type ?? "text").trim().toLowerCase()
    const kind: OpenUIFormFieldKind =
      rawKind === "email" || rawKind === "number" || rawKind === "textarea" || rawKind === "select" || rawKind === "toggle"
        ? rawKind
        : rawKind === "boolean" || rawKind === "checkbox" || rawKind === "switch"
          ? "toggle"
          : rawKind === "multiline"
            ? "textarea"
            : "text"
    const options: OpenUIFormFieldOption[] | undefined = Array.isArray(item.options)
      ? item.options
          .map((opt) => {
            if (typeof opt === "string") return { label: opt, value: opt }
            if (isRecord(opt)) {
              const optLabel = asString(opt.label ?? opt.value)
              const optValue = asString(opt.value ?? opt.label)
              return optLabel ? { label: optLabel, value: optValue } : null
            }
            return null
          })
          .filter((o): o is OpenUIFormFieldOption => o !== null)
      : undefined
    const defaultValue =
      typeof item.defaultValue === "boolean" || typeof item.defaultValue === "string"
        ? item.defaultValue
        : typeof item.value === "boolean" || typeof item.value === "string"
          ? item.value
          : undefined
    out.push({
      name,
      label,
      kind,
      ...(asOptionalString(item.placeholder) ? { placeholder: asOptionalString(item.placeholder) } : {}),
      ...(asBoolean(item.required) ? { required: true } : {}),
      ...(defaultValue !== undefined ? { defaultValue } : {}),
      ...(options && options.length > 0 ? { options } : {}),
    })
  })
  return out
}

function normalizeNode(raw: unknown, env: ResolveEnv): OpenUINode | null {
  if (typeof raw === "string") {
    const trimmed = raw.trim()
    if (!trimmed) return null
    return { type: "Text", id: genId(env, "text"), text: trimmed, role: "body" }
  }
  if (!isRecord(raw)) return null

  const rawType = asString(raw.type ?? raw.component ?? raw.kind).trim()
  if (!rawType) return null
  const id = asOptionalString(raw.id) ?? genId(env, rawType)
  const lower = rawType.toLowerCase()

  switch (lower) {
    case "card": {
      const children = normalizeChildren(raw.children ?? raw.items, env)
      return {
        type: "Card",
        id,
        ...(asOptionalString(raw.title) ? { title: asOptionalString(raw.title) } : {}),
        ...(asOptionalString(raw.subtitle ?? raw.description) ? { subtitle: asOptionalString(raw.subtitle ?? raw.description) } : {}),
        ...(asOptionalString(raw.badge ?? raw.tag) ? { badge: asOptionalString(raw.badge ?? raw.tag) } : {}),
        ...(raw.tone !== undefined ? { tone: normalizeTone(raw.tone) } : {}),
        ...(normalizePalette(raw.palette) ? { palette: normalizePalette(raw.palette) } : {}),
        children,
      }
    }

    case "stack":
    case "row":
    case "column":
    case "section": {
      const dirRaw = asString(raw.direction ?? (lower === "row" ? "horizontal" : "vertical")).toLowerCase()
      const direction: "vertical" | "horizontal" = dirRaw === "horizontal" || dirRaw === "row" ? "horizontal" : "vertical"
      const children = normalizeChildren(raw.children ?? raw.items, env)
      const sectionTitle = lower === "section" ? asOptionalString(raw.title) : undefined
      if (sectionTitle) {
        children.unshift({ type: "Text", id: `${id}-title`, text: sectionTitle, role: "heading" })
      }
      const alignRaw = asString(raw.align).toLowerCase()
      const align =
        alignRaw === "start" || alignRaw === "center" || alignRaw === "end" || alignRaw === "stretch"
          ? alignRaw
          : undefined
      return {
        type: "Stack",
        id,
        direction,
        gap: normalizeGap(raw.gap),
        ...(align ? { align } : {}),
        ...(raw.wrap !== undefined ? { wrap: asBoolean(raw.wrap) } : {}),
        children,
      }
    }

    case "grid":
    case "stats": {
      const rawItems = raw.children ?? raw.items
      const children =
        lower === "stats" && Array.isArray(rawItems)
          ? rawItems
              .map((item, idx) =>
                isRecord(item)
                  ? normalizeNode({ type: "Metric", id: `${id}-m-${idx}`, ...item }, env)
                  : null,
              )
              .filter((n): n is OpenUINode => n !== null)
          : normalizeChildren(rawItems, env)
      const colsNum = Math.round(asNumber(raw.columns) ?? (lower === "stats" ? Math.min(4, Math.max(2, children.length)) : 2))
      const columns: 1 | 2 | 3 | 4 = colsNum <= 1 ? 1 : colsNum === 2 ? 2 : colsNum === 3 ? 3 : 4
      return {
        type: "Grid",
        id,
        columns,
        gap: normalizeGap(raw.gap),
        children,
      }
    }

    case "metric":
    case "herometric":
    case "statitem":
    case "stat": {
      const label = asString(raw.label ?? raw.title, "Metric")
      const value = asString(raw.value ?? "—")
      const sparkline = asNumberArray(raw.sparkline ?? raw.trend)
      return {
        type: "Metric",
        id,
        label,
        value,
        ...(asOptionalString(raw.delta ?? raw.change) ? { delta: asOptionalString(raw.delta ?? raw.change) } : {}),
        ...(asOptionalString(raw.detail ?? raw.hint ?? raw.subtitle) ? { detail: asOptionalString(raw.detail ?? raw.hint ?? raw.subtitle) } : {}),
        tone: normalizeTone(raw.tone),
        ...(sparkline.length >= 2 ? { sparkline } : {}),
      }
    }

    case "badge":
    case "tag": {
      const label = asString(raw.label ?? raw.text ?? raw.value)
      if (!label) return null
      return {
        type: "Badge",
        id,
        label,
        tone: normalizeTone(raw.tone),
      }
    }

    case "tagblock": {
      const items = Array.isArray(raw.items ?? raw.tags ?? raw.children) ? (raw.items ?? raw.tags ?? raw.children) as unknown[] : []
      const badges: OpenUINode[] = []
      items.forEach((item, idx) => {
        if (typeof item === "string") {
          badges.push({ type: "Badge", id: `${id}-b-${idx}`, label: item, tone: "neutral" })
        } else if (isRecord(item)) {
          const b = normalizeNode({ type: "Badge", id: `${id}-b-${idx}`, ...item }, env)
          if (b) badges.push(b)
        }
      })
      return { type: "Stack", id, direction: "horizontal", gap: "sm", wrap: true, children: badges }
    }

    case "table": {
      const columns = normalizeTableColumns(raw.columns ?? raw.headers)
      const rows = normalizeTableRows(raw.rows ?? raw.data, columns)
      return {
        type: "Table",
        id,
        ...(asOptionalString(raw.title) ? { title: asOptionalString(raw.title) } : {}),
        ...(asBoolean(raw.searchable) ? { searchable: true } : {}),
        columns,
        rows,
      }
    }

    case "barchart": {
      const labels = asStringArray(raw.labels ?? raw.categories)
      const series = normalizeSeries(raw.series ?? raw.values ?? raw.data, asOptionalString(raw.title) ?? "Value")
      return {
        type: "BarChart",
        id,
        ...(asOptionalString(raw.title) ? { title: asOptionalString(raw.title) } : {}),
        labels,
        series,
        ...(asOptionalString(raw.unit) ? { unit: asOptionalString(raw.unit) } : {}),
        ...(asBoolean(raw.stacked) ? { stacked: true } : {}),
        ...(asBoolean(raw.horizontal) ? { horizontal: true } : {}),
        ...(normalizePalette(raw.palette) ? { palette: normalizePalette(raw.palette) } : {}),
      }
    }

    case "linechart":
    case "areachart": {
      const labels = asStringArray(raw.labels ?? raw.categories)
      const series = normalizeSeries(raw.series ?? raw.values ?? raw.data, asOptionalString(raw.title) ?? "Value")
      return {
        type: "LineChart",
        id,
        ...(asOptionalString(raw.title) ? { title: asOptionalString(raw.title) } : {}),
        labels,
        series,
        ...(asOptionalString(raw.unit) ? { unit: asOptionalString(raw.unit) } : {}),
        ...(asBoolean(raw.area) || lower === "areachart" ? { area: true } : {}),
        ...(raw.smooth !== undefined ? { smooth: asBoolean(raw.smooth, true) } : { smooth: true }),
        ...(normalizePalette(raw.palette) ? { palette: normalizePalette(raw.palette) } : {}),
      }
    }

    case "piechart":
    case "donutchart": {
      let labels = asStringArray(raw.labels ?? raw.categories)
      let values = asNumberArray(raw.values ?? raw.data)
      if (values.length === 0 && Array.isArray(raw.items)) {
        labels = []
        values = []
        for (const item of raw.items) {
          if (!isRecord(item)) continue
          const l = asOptionalString(item.label ?? item.name)
          const v = asNumber(item.value)
          if (l && v !== undefined) {
            labels.push(l)
            values.push(v)
          }
        }
      }
      if (values.length === 0 && Array.isArray(raw.series)) {
        const firstSeries = normalizeSeries(raw.series)[0]
        if (firstSeries) values = [...firstSeries.values]
      }
      return {
        type: "PieChart",
        id,
        ...(asOptionalString(raw.title) ? { title: asOptionalString(raw.title) } : {}),
        labels,
        values,
        ...(asOptionalString(raw.unit) ? { unit: asOptionalString(raw.unit) } : {}),
        ...(asBoolean(raw.donut) || lower === "donutchart" ? { donut: true } : {}),
        ...(normalizePalette(raw.palette) ? { palette: normalizePalette(raw.palette) } : {}),
      }
    }

    case "chart": {
      const variant = asString(raw.variant ?? "bar").toLowerCase()
      if (variant === "pie" || variant === "donut") {
        return normalizeNode({ ...raw, type: "PieChart", donut: variant === "donut" }, env)
      }
      if (variant === "line" || variant === "area" || variant === "stacked-area" || variant === "sparkline") {
        return normalizeNode({ ...raw, type: "LineChart", area: variant.includes("area") }, env)
      }
      return normalizeNode(
        {
          ...raw,
          type: "BarChart",
          stacked: variant === "stacked-bar",
          horizontal: variant === "horizontal-bar",
        },
        env,
      )
    }

    case "callout": {
      const text = asString(raw.text ?? raw.description ?? raw.body)
      return {
        type: "Callout",
        id,
        ...(asOptionalString(raw.title) ? { title: asOptionalString(raw.title) } : {}),
        text,
        tone: normalizeTone(raw.tone ?? raw.variant),
      }
    }

    case "steps": {
      const rawItems = Array.isArray(raw.items ?? raw.steps) ? ((raw.items ?? raw.steps) as unknown[]) : []
      const items: OpenUIStepItem[] = []
      for (const item of rawItems) {
        if (typeof item === "string") {
          items.push({ label: item, state: "pending" })
        } else if (isRecord(item)) {
          const label = asString(item.label ?? item.title ?? item.text)
          if (!label) continue
          items.push({
            label,
            state: normalizeStepState(item.state ?? item.status),
            ...(asOptionalString(item.detail ?? item.description) ? { detail: asOptionalString(item.detail ?? item.description) } : {}),
          })
        }
      }
      return {
        type: "Steps",
        id,
        ...(asOptionalString(raw.title) ? { title: asOptionalString(raw.title) } : {}),
        items,
      }
    }

    case "checklist": {
      const rawItems = Array.isArray(raw.items) ? raw.items : []
      const items: OpenUIChecklistItem[] = []
      rawItems.forEach((item, idx) => {
        if (typeof item === "string") {
          items.push({ id: `${id}-item-${idx}`, label: item, checked: false })
        } else if (isRecord(item)) {
          const label = asString(item.label ?? item.title ?? item.text)
          if (!label) return
          items.push({
            id: asOptionalString(item.id) ?? `${id}-item-${idx}`,
            label,
            checked: asBoolean(item.checked ?? item.done),
            ...(asOptionalString(item.detail ?? item.description) ? { detail: asOptionalString(item.detail ?? item.description) } : {}),
          })
        }
      })
      return {
        type: "Checklist",
        id,
        ...(asOptionalString(raw.title) ? { title: asOptionalString(raw.title) } : {}),
        ...(asOptionalString(raw.stateKey ?? raw.field) ? { stateKey: asOptionalString(raw.stateKey ?? raw.field) } : {}),
        items,
      }
    }

    case "form": {
      const fields = normalizeFormFields(raw.fields ?? raw.children)
      const submitLabel = asOptionalString(raw.submitLabel ?? (isRecord(raw.submit) ? raw.submit.label : undefined)) ?? "Submit"
      return {
        type: "Form",
        id,
        ...(asOptionalString(raw.title) ? { title: asOptionalString(raw.title) } : {}),
        submitLabel,
        ...(asOptionalString(raw.submitPrompt ?? raw.prompt) ? { submitPrompt: asOptionalString(raw.submitPrompt ?? raw.prompt) } : {}),
        fields,
      }
    }

    case "button": {
      const label = asString(raw.label ?? raw.text ?? "Continue")
      const rawEmph = asString(raw.emphasis ?? raw.variant ?? "secondary").toLowerCase()
      const emphasis: "primary" | "secondary" | "quiet" | "danger" =
        rawEmph === "primary"
          ? "primary"
          : rawEmph === "quiet" || rawEmph === "ghost"
            ? "quiet"
            : rawEmph === "danger" || rawEmph === "destructive"
              ? "danger"
              : "secondary"
      const action = normalizeAction(raw.action ?? raw.onClick ?? raw.prompt ?? raw.url, label)
      return {
        type: "Button",
        id,
        label,
        emphasis,
        action,
      }
    }

    case "buttons":
    case "followupblock": {
      const items = Array.isArray(raw.items ?? raw.children) ? ((raw.items ?? raw.children) as unknown[]) : []
      const buttons: OpenUINode[] = []
      items.forEach((item, idx) => {
        if (typeof item === "string") {
          buttons.push({
            type: "Button",
            id: `${id}-btn-${idx}`,
            label: item,
            emphasis: "secondary",
            action: { kind: "send", message: item },
          })
        } else if (isRecord(item)) {
          const btn = normalizeNode({ type: "Button", id: `${id}-btn-${idx}`, ...item }, env)
          if (btn) buttons.push(btn)
        }
      })
      return { type: "Stack", id, direction: "horizontal", gap: "sm", wrap: true, children: buttons }
    }

    case "text":
    case "textcontent":
    case "codeblock": {
      const text = asString(raw.text ?? raw.code ?? raw.content ?? raw.value)
      const rawRole = asString(raw.role ?? raw.variant ?? (lower === "codeblock" ? "code" : "body")).toLowerCase()
      const role: "title" | "heading" | "body" | "subtle" | "caption" | "code" =
        rawRole === "title"
          ? "title"
          : rawRole === "heading" || rawRole === "h2" || rawRole === "h3"
            ? "heading"
            : rawRole === "subtle" || rawRole === "muted" || rawRole === "secondary"
              ? "subtle"
              : rawRole === "caption" || rawRole === "label"
                ? "caption"
                : rawRole === "code"
                  ? "code"
                  : "body"
      return { type: "Text", id, text, role }
    }

    case "cardheader":
    case "inlineheader": {
      const title = asOptionalString(raw.title ?? raw.text)
      const subtitle = asOptionalString(raw.subtitle ?? raw.description)
      if (!title && !subtitle) return null
      if (title && !subtitle) {
        return { type: "Text", id, text: title, role: lower === "cardheader" ? "title" : "heading" }
      }
      const children: OpenUINode[] = []
      if (title) children.push({ type: "Text", id: `${id}-t`, text: title, role: lower === "cardheader" ? "title" : "heading" })
      if (subtitle) children.push({ type: "Text", id: `${id}-s`, text: subtitle, role: "subtle" })
      return { type: "Stack", id, direction: "vertical", gap: "sm", children }
    }

    case "tabs": {
      const rawItems = Array.isArray(raw.items ?? raw.tabs) ? ((raw.items ?? raw.tabs) as unknown[]) : []
      const items: OpenUITabItem[] = []
      rawItems.forEach((item, idx) => {
        if (!isRecord(item)) return
        const label = asOptionalString(item.label ?? item.title) ?? `Tab ${idx + 1}`
        const tabId = asOptionalString(item.id) ?? label.toLowerCase().replace(/[^a-z0-9]+/g, "-")
        const children = normalizeChildren(item.children ?? item.content, env)
        items.push({
          id: tabId,
          label,
          ...(asOptionalString(item.badge) ? { badge: asOptionalString(item.badge) } : {}),
          children,
        })
      })
      return {
        type: "Tabs",
        id,
        ...(asOptionalString(raw.stateKey ?? raw.field) ? { stateKey: asOptionalString(raw.stateKey ?? raw.field) } : {}),
        ...(asOptionalString(raw.defaultTab ?? raw.activeTab) ? { defaultTab: asOptionalString(raw.defaultTab ?? raw.activeTab) } : {}),
        items,
      }
    }

    case "divider":
    case "separator": {
      return {
        type: "Divider",
        id,
        ...(asOptionalString(raw.label) ? { label: asOptionalString(raw.label) } : {}),
      }
    }

    default: {
      // Graceful degradation for unknown components: preserve children or text if present
      if (Array.isArray(raw.children) && raw.children.length > 0) {
        return {
          type: "Stack",
          id,
          direction: "vertical",
          gap: "md",
          children: normalizeChildren(raw.children, env),
        }
      }
      const fallbackText = asOptionalString(raw.text ?? raw.title ?? raw.label)
      if (fallbackText) {
        return { type: "Text", id, text: fallbackText, role: "body" }
      }
      env.errors.push(`Unsupported component "${rawType}"`)
      return null
    }
  }
}

// ── Public parser entry point ────────────────────────────────────────────────

function stripOuterFence(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed.startsWith("```")) return trimmed
  const firstNewline = trimmed.indexOf("\n")
  if (firstNewline === -1) return ""
  let body = trimmed.slice(firstNewline + 1)
  if (body.trimEnd().endsWith("```")) {
    body = body.trimEnd().slice(0, -3)
  }
  return body.trim()
}

/**
 * Pure, streaming-tolerant parser for Tock's OpenUI DSL.
 * Accepts JSON objects/arrays, JSONL lines, and line-based OpenUI Lang specs (`root = Card(...)`).
 * Never throws on partial or malformed input.
 */
export function parseOpenUI(rawCode: string): OpenUIParseResult {
  const cleaned = stripOuterFence(rawCode)
  if (!cleaned) {
    return { root: null, stateDefaults: {}, partial: false, errors: [] }
  }

  const env: ResolveEnv = {
    symbols: new Map(),
    stateDefaults: {},
    errors: [],
    partial: false,
    nextId: 0,
  }

  // 1. JSON or JSONL spec
  if (cleaned.startsWith("{") || cleaned.startsWith("[")) {
    const parsed = tryParseJsonRelaxed(cleaned)
    if (parsed !== null) {
      env.partial = parsed.partial
      const val = parsed.value
      if (isRecord(val)) {
        const stateDefaults: Record<string, unknown> = isRecord(val.$state)
          ? { ...val.$state }
          : isRecord(val.state)
            ? { ...val.state }
            : {}
        const target = "root" in val && isRecord(val.root) ? val.root : val
        const root = normalizeNode(target, env)
        return { root, stateDefaults, partial: env.partial, errors: env.errors }
      }
      if (Array.isArray(val)) {
        const children = normalizeChildren(val, env)
        const root: OpenUINode | null =
          children.length === 0
            ? null
            : children.length === 1
              ? children[0]!
              : { type: "Stack", id: "root-stack", direction: "vertical", gap: "md", children }
        return { root, stateDefaults: {}, partial: env.partial, errors: env.errors }
      }
    }

    // Try JSONL (one JSON object per line)
    const lines = cleaned.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    if (lines.length > 1) {
      const nodes: OpenUINode[] = []
      let anyPartial = false
      for (const line of lines) {
        const item = tryParseJsonRelaxed(line)
        if (!item) {
          anyPartial = true
          continue
        }
        if (item.partial) anyPartial = true
        const node = normalizeNode(item.value, env)
        if (node) nodes.push(node)
      }
      if (nodes.length > 0) {
        const root: OpenUINode =
          nodes.length === 1
            ? nodes[0]!
            : { type: "Stack", id: "root-jsonl", direction: "vertical", gap: "md", children: nodes }
        return { root, stateDefaults: {}, partial: anyPartial || env.partial, errors: env.errors }
      }
    }
  }

  // 2. OpenUI Lang line-based DSL (`$x = ...`, `root = Card(...)`, `m1 = Metric(...)`)
  const { tokens, partial: lexPartial } = tokenizeDsl(cleaned)
  if (tokens.length === 0) {
    return { root: null, stateDefaults: {}, partial: lexPartial, errors: [] }
  }

  const dsl = new DslParser(tokens, lexPartial)
  const { assignments, stateDefaults, topLevel } = dsl.parseStatements()

  const dslEnv: ResolveEnv = {
    symbols: assignments,
    stateDefaults,
    errors: env.errors,
    partial: dsl.partial,
    nextId: 0,
  }

  let rootRaw: unknown
  if (assignments.has("root")) {
    rootRaw = resolveValue(assignments.get("root"), dslEnv, new Set(["root"]))
  } else if (topLevel.length === 1) {
    rootRaw = resolveValue(topLevel[0], dslEnv, new Set())
  } else if (topLevel.length > 1) {
    const resolved = topLevel
      .map((item) => resolveValue(item, dslEnv, new Set()))
      .filter((item) => item !== undefined)
    const children = normalizeChildren(resolved, dslEnv)
    const root: OpenUINode | null =
      children.length === 0
        ? null
        : children.length === 1
          ? children[0]!
          : { type: "Stack", id: "root-stack", direction: "vertical", gap: "md", children }
    return { root, stateDefaults, partial: dslEnv.partial, errors: dslEnv.errors }
  } else if (assignments.size > 0) {
    // Fallback to the last assigned component if no explicit `root` was named yet
    const lastKey = Array.from(assignments.keys()).pop()
    if (lastKey) {
      rootRaw = resolveValue(assignments.get(lastKey), dslEnv, new Set([lastKey]))
    }
  }

  const root = normalizeNode(rootRaw, dslEnv)
  return { root, stateDefaults, partial: dslEnv.partial, errors: dslEnv.errors }
}

/** Extract the human-readable title from an OpenUI tree for visual context reporting. */
export function extractOpenUITitle(node: OpenUINode | null): string {
  if (!node) return "Visual"
  if (node.type === "Card" && node.title) return node.title
  if ((node.type === "Table" || node.type === "BarChart" || node.type === "LineChart" || node.type === "PieChart" || node.type === "Callout" || node.type === "Steps" || node.type === "Checklist" || node.type === "Form") && node.title) {
    return node.title
  }
  if (node.type === "Text" && (node.role === "title" || node.role === "heading")) return node.text
  if (node.type === "Card" || node.type === "Stack" || node.type === "Grid") {
    for (const child of node.children) {
      const found = extractOpenUITitle(child)
      if (found !== "Visual") return found
    }
  }
  return "Visual"
}
