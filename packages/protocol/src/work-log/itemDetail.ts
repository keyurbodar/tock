import type { ToolCallBlock, ToolResultMessage } from "../index"

/**
 * What a step's detail panel shows, ported from t3code work-log/itemDetail: tool results as text (content blocks
 * flattened, JSON pretty-printed only when that loses nothing), arguments as key/value lines, a command as its own line.
 */

const MAX_TEXT_BLOCK_DEPTH = 4

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isSummarizedValue(value: unknown): boolean {
  return isRecord(value) && value.truncated === true && typeof value.summary === "string"
}

function textFromBlocks(value: unknown, depth: number): string | null {
  if (depth > MAX_TEXT_BLOCK_DEPTH) return null
  if (typeof value === "string") return value
  if (Array.isArray(value)) {
    const parts = value.map((block) => textFromBlocks(block, depth + 1))
    return parts.every((part) => part !== null) ? parts.filter((part) => part !== "").join("\n") : null
  }
  if (!isRecord(value)) return null
  if (value.type === "text" && typeof value.text === "string") return value.text
  if (value.type === "content" && isRecord(value.content)) return textFromBlocks(value.content, depth + 1)
  if (value.type === "image") return "[image]"
  if (value.type === "resource_link" && typeof value.uri === "string") return value.uri
  if (value.type === "resource" && isRecord(value.resource)) {
    const resource = value.resource
    if (typeof resource.text === "string") return resource.text
    if (typeof resource.uri === "string") return resource.uri
  }
  const keys = Object.keys(value).filter((key) => key !== "isError" && key !== "is_error")
  if (keys.length === 1 && keys[0] === "content") return textFromBlocks(value.content, depth + 1)
  if (keys.length === 2 && keys.includes("content") && keys.includes("structuredContent")) {
    const text = textFromBlocks(value.content, depth + 1)
    const structured = formatJsonValue(value.structuredContent)
    if (structured !== null && !text?.trim()) return structured
    return text
  }
  return null
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

export function isJsonToolText(text: string): boolean {
  if (parseJson(text) !== undefined) return true
  const trimmed = text.trim()
  const documents = trimmed.split(/\n\s*\n/)
  if (documents.length > 1 && documents.every((document) => parseJson(document) !== undefined)) return true
  return trimmed.split(/\n\s*/).every((line) => /^[[{]/.test(line) && parseJson(line) !== undefined)
}

const JSON_STRING_OR_NUMBER = /"(?:[^"\\]|\\.)*"|(-?\d+(?:\.\d+)?)(?:[eE][+-]?\d+)?/g

/** Keep raw JSON when numbers are unsafe integers, overflow, or underflow to zero. */
function hasLossyJsonNumber(json: string): boolean {
  for (const [token, mantissa] of json.matchAll(JSON_STRING_OR_NUMBER)) {
    if (mantissa === undefined) continue
    const value = Number(token)
    if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)) || (value === 0 && /[1-9]/.test(mantissa))) return true
  }
  return false
}

export function prettyJsonText(text: string): string {
  const trimmed = text.trim()
  if (!/^[[{]/.test(trimmed)) return text
  const whole = parseJson(trimmed)
  if (whole !== undefined) return hasLossyJsonNumber(trimmed) ? text : JSON.stringify(whole, null, 2)
  const lines = trimmed.split("\n").filter((line) => line.trim())
  const documents = lines.map((line) => parseJson(line.trim()))
  if (documents.some((document) => document === undefined) || hasLossyJsonNumber(trimmed)) return text
  return documents.map((document) => JSON.stringify(document, null, 2)).join("\n\n")
}

function formatJsonValue(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (typeof value === "string" && !value.trim()) return null
  let json: string | undefined
  try {
    json = JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
  if (json === undefined || json === "{}" || json === "[]") return null
  return json
}

export function formatToolValue(value: unknown): string | null {
  if (value === undefined || value === null) return null
  const text = textFromBlocks(value, 0)
  if (text !== null) return text.trim() ? prettyJsonText(text) : null
  return formatJsonValue(value)
}

export function toolCallLines(input: { readonly command?: string | undefined; readonly args?: unknown }): {
  readonly command: string | null
  readonly args: ReadonlyArray<readonly [string, string]> | null
  readonly argsText: string | null
} {
  if (input.command !== undefined) {
    const command = input.command.trim()
    return { command: command || null, args: null, argsText: null }
  }
  const args = input.args
  if (isRecord(args) && !isSummarizedValue(args)) {
    const entries = Object.entries(args).flatMap(([key, value]): Array<readonly [string, string]> => {
      if (value === undefined) return []
      return [[key, typeof value === "string" && value !== "" ? value : (JSON.stringify(value) ?? String(value))]]
    })
    return { command: null, args: entries.length > 0 ? entries : null, argsText: null }
  }
  return { command: null, args: null, argsText: formatToolValue(args) }
}

/** A code run (codemode, dev plugins) as text: its console lines, then its value (a string verbatim, anything else as indented JSON), or its error. */
export function codeRunText(run: { readonly ok: boolean; readonly valueJson?: string; readonly logs: readonly string[]; readonly error?: string }): string {
  const lines = [...run.logs]
  if (!run.ok) lines.push(`Error: ${run.error ?? "unknown error"}`)
  else if (run.valueJson !== undefined) {
    const value = parseJson(run.valueJson)
    lines.push(value === undefined ? run.valueJson : typeof value === "string" ? value : JSON.stringify(value, null, 2))
  }
  return lines.join("\n")
}

/** Results recorded before the server wrote code runs as text carry the whole run as one JSON envelope with the value JSON-encoded inside it. */
function legacyCodeRun(text: string) {
  const run = parseJson(text)
  return isRecord(run) && typeof run.ok === "boolean" && Array.isArray(run.logs) && run.logs.every((line) => typeof line === "string") && (run.valueJson === undefined || typeof run.valueJson === "string")
    ? codeRunText(run as { ok: boolean; valueJson?: string; logs: string[]; error?: string })
    : undefined
}

const CODE_TOOLS = new Set(["codemode", "dev_plugin_run"])

/** The text a step's output panel shows: the live output while it runs, then its result. */
export function stepOutputText(call: ToolCallBlock, result: ToolResultMessage | undefined, live?: string): string | null {
  if (!result) return live?.trim() ? live : null
  const text = (result.content ?? []).map((block) => (block.type === "text" ? block.text : "[image]")).join("\n")
  if (!text.trim()) return null
  if (CODE_TOOLS.has(call.name)) return legacyCodeRun(text.trim()) ?? text
  return prettyJsonText(text)
}

/** What a step's input panel shows: the command or code on its own, else the arguments one per line. */
export function stepInputLines(call: ToolCallBlock) {
  const args = call.arguments
  const source = typeof args.command === "string" ? args.command : typeof args.code === "string" ? args.code : undefined
  return toolCallLines(source !== undefined ? { command: source } : { args })
}

/** A running step keeps one key, so an open row reads its detail once while it streams and again when it ends (t3code turnItemDetailRevision). */
export function stepDetailRevision(step: { readonly status: string; readonly endedAt: number | null }): string {
  return step.status === "running" ? "live" : String(step.endedAt ?? "done")
}

export function stepHasDetail(call: ToolCallBlock, result: ToolResultMessage | undefined, live?: string): boolean {
  const lines = stepInputLines(call)
  return lines.command !== null || lines.args !== null || lines.argsText !== null || stepOutputText(call, result, live) !== null
}
