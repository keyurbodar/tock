import type { ToolCallBlock, ToolResultMessage } from "../index"
import { commandProgramName } from "./commandLabel"
import { fillSentence, TOOL_SENTENCES, type Kind, type ToolGroupAction, type ToolSentence, type ToolStatus } from "./sentences"

export type { Kind, ToolGroupAction, ToolStatus } from "./sentences"

/** A step's status as the work log tracks it; "needs" is ask_owner waiting on you. */
export type StepStatus = "running" | "done" | "failed" | "cancelled" | "needs"

export interface StepLabel {
  readonly kind: Kind
  /** The muted verb, past tense once it's done ("Searched memory for"); the object follows it. */
  readonly verb: string
  readonly object?: string
  /** What the activity line says while this step runs. */
  readonly live: string
  /** What a failed or stopped step says instead of its past tense (t3code's status select: failed, stopped). */
  readonly failed: string
  readonly stopped: string
}

/** t3code liveActivityToolStatus: the sentence status for a step's state. */
export const toolStatusOf = (status: StepStatus): ToolStatus => (status === "running" || status === "needs" ? "inProgress" : status === "failed" ? "failed" : status === "cancelled" ? "stopped" : "completed")

/** t3code genericCommandStatusLabel: a command whose program can't be named. */
export function genericCommandStatusLabel(status: ToolStatus): string {
  return status === "inProgress" ? "Running command" : status === "failed" ? "Failed command" : status === "declined" ? "Declined command" : status === "stopped" ? "Stopped command" : "Ran command"
}

/** The sentence table for any call: Tock's own tools, a call that carries a shell command (named by its program, t3code commandLabel), or the generic fallback from the tool's name. */
function sentenceOf(call: ToolCallBlock): ToolSentence {
  const known = TOOL_SENTENCES[call.name]
  if (known) return known
  const command = typeof call.arguments.command === "string" ? call.arguments.command : undefined
  if (command !== undefined) {
    const program = commandProgramName(command)
    if (!program)
      return { kind: "run", action: "command", status: { inProgress: genericCommandStatusLabel("inProgress"), completed: genericCommandStatusLabel("completed"), failed: genericCommandStatusLabel("failed"), declined: genericCommandStatusLabel("declined"), stopped: genericCommandStatusLabel("stopped") }, counted: (n) => `Ran ${n} commands` }
    return { kind: "run", action: "command", status: { inProgress: `Running ${program}`, completed: `Ran ${program}`, failed: `Couldn't finish running ${program}`, declined: `Declined running ${program}`, stopped: `Stopped running ${program}` }, counted: (n) => `Ran ${n} commands` }
  }
  const name = call.name.replace(/[_-]+/g, " ")
  return { kind: "app", action: "other", status: { inProgress: `Using ${name}`, completed: `Used ${name}`, failed: `Couldn't use ${name}`, declined: `Declined ${name}`, stopped: `Stopped using ${name}` } }
}

/** A step's sentence for a status, from its own arguments. */
export function stepSentence(call: ToolCallBlock, status: ToolStatus): string {
  const entry = sentenceOf(call)
  return fillSentence(entry.status[status], entry.object?.(call.arguments))
}

export function stepLabel(call: ToolCallBlock): StepLabel {
  const entry = sentenceOf(call)
  const object = entry.object?.(call.arguments)
  const verb = entry.status.completed.replace(/\[([^\]]*)\]/g, (_, part: string) => (object ? part.replace("{object}", "").trimEnd() : "")).trim()
  return {
    kind: entry.kind,
    verb,
    object: object && entry.status.completed.includes("{object}") ? object : undefined,
    live: entry.kind === "ask" ? entry.status.inProgress : fillSentence(entry.status.inProgress, object),
    failed: fillSentence(entry.status.failed, undefined),
    stopped: fillSentence(entry.status.stopped, undefined),
  }
}

const ACTION_PRIORITY: Record<ToolGroupAction, number> = { command: 0, edit: 1, read: 2, search: 3, browse: 4, other: 5 }
const plural = new Intl.PluralRules("en")

/** t3code toolGroupAction: what a group summary counts this call as. */
export const toolGroupAction = (call: ToolCallBlock): ToolGroupAction => sentenceOf(call).action

/**
 * One sentence for a run of calls, t3code's summarizeToolGroup: calls grouped by tool, the two groups with the
 * highest-priority action (commands, then edits, reads, searches, fetches) kept in the order they happened, and the
 * rest counted ("Read 2 files, ran code and performed 1 other action").
 */
export function summarize(calls: readonly ToolCallBlock[]): string {
  const groups = new Map<string, ToolCallBlock[]>()
  for (const call of calls) groups.set(call.name, [...(groups.get(call.name) ?? []), call])
  const kinds = [...groups.values()].map((group, index) => ({ group, index, priority: ACTION_PRIORITY[toolGroupAction(group[0]!)] }))
  const shown = [...kinds].sort((a, b) => a.priority - b.priority || a.index - b.index).slice(0, 2).sort((a, b) => a.index - b.index)
  const clauses = shown.map(({ group }) => (group.length === 1 ? stepSentence(group[0]!, "completed") : (sentenceOf(group[0]!).counted?.(group.length) ?? `${stepLabel(group[0]!).verb} ${group.length} times`)))
  const rest = calls.length - shown.reduce((n, { group }) => n + group.length, 0)
  if (rest > 0) clauses.push(plural.select(rest) === "one" ? "performed 1 other action" : `performed ${rest} other actions`)
  const lower = clauses.map((clause, index) => (index === 0 ? clause : clause.charAt(0).toLowerCase() + clause.slice(1)))
  return lower.length > 1 ? `${lower.slice(0, -1).join(", ")} and ${lower.at(-1)}` : (lower[0] ?? "")
}

/** t3code liveThoughtLine: the line a running thought shows, its bold heading if it has one, else its first sentence, markdown stripped. */
export function liveThoughtLine(markdown: string): string {
  const heading = /^\s*\*\*([^*\r\n]+)\*\*[ \t]*\r?(?:\n|$)/.exec(markdown)?.[1]
  const text = (heading ?? markdown)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^[ \t]*(?:#{1,6}|[-*+]|\d+\.)[ \t]+/gm, "")
    .replace(/`+|\*\*|~~/g, "")
    .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?![\w*])/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim()
  if (heading !== undefined) return text
  const end = /[.?!]["'”’)]?(?=\s)|[。！？]["'”’）」』]?/.exec(text)
  return end ? text.slice(0, end.index + end[0].length) : text
}

const plainCount = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const textOf = (result: ToolResultMessage | undefined) => (result?.content ?? []).flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n").trim()
const kb = (text: string) => {
  const bytes = new TextEncoder().encode(text).length
  return bytes < 1024 ? `${bytes} B` : `${Math.round(bytes / 102.4) / 10} KB`
}
const firstLine = (value: unknown) => (typeof value === "string" ? value.trim().split("\n")[0]?.slice(0, 80) : undefined)
const lineCount = (out: string) => out.split("\n").length

/** The one-line detail a finished step shows after its sentence, built from what the call returned. Undefined when there is nothing worth saying. */
const details: Record<string, (args: Readonly<Record<string, unknown>>, out: string, result: ToolResultMessage) => string | undefined> = {
  memory_search: (_args, out) => {
    if (!out || /^no (matches|results|memories)/i.test(out) || out === "[]") return "no matches"
    try {
      const parsed: unknown = JSON.parse(out)
      if (Array.isArray(parsed)) return plainCount(parsed.length, "match", "matches")
    } catch {}
    const hits = out.split(/\n(?=\S)/).filter((line) => line.trim()).length
    return plainCount(hits, "match", "matches")
  },
  file_read: (_args, out) => (out ? plainCount(lineCount(out), "line", "lines") : undefined),
  file_list: (_args, out) => (out ? plainCount(out.split("\n").filter((line) => line.trim()).length, "file", "files") : undefined),
  file_write: (args) => (typeof args.content === "string" ? kb(args.content) : undefined),
  http_request: (_args, out) => {
    const status = /\b(?:status|HTTP\/\S+)"?\s*:?\s*(\d{3})\b/i.exec(out)?.[1]
    return [status, out ? kb(out) : undefined].filter(Boolean).join(" · ") || undefined
  },
  codemode: (args, out, result) => (result.isError ? firstLine(out) : (firstLine(args.title) ?? (out ? plainCount(lineCount(out), "line of output", "lines of output") : undefined))),
  dev_plugin_run: (_args, out) => firstLine(out),
  skill_read: (_args, out) => (out ? plainCount(lineCount(out), "line", "lines") : undefined),
}

/** A command's detail: how much it printed. */
const commandDetail = (out: string) => (out ? plainCount(lineCount(out), "line of output", "lines of output") : undefined)

/**
 * A step's presentation, the way t3code's work log builds it: one sentence per status from the tool's own arguments
 * ("Searching memory for rain" while it runs, "Searched memory for rain" once done, "Couldn't finish searching memory"
 * if it failed, "Stopped searching memory" if the run was stopped) and a detail line from its result ("3 matches",
 * "240 lines", "200 · 12 KB"), with a generic fallback for any tool it does not know. Pure, so the live log and a
 * reloaded chat render the same words from the same call and result.
 */
export function presentStep(call: ToolCallBlock, result: ToolResultMessage | undefined, status: StepStatus) {
  const label = stepLabel(call)
  const tone = toolStatusOf(status)
  const said = tone === "completed" ? stepSentence(call, tone) : tone === "inProgress" ? label.live : tone === "failed" ? label.failed : label.stopped
  const out = textOf(result)
  const known = details[call.name] ?? (typeof call.arguments.command === "string" ? (_args: unknown, text: string) => commandDetail(text) : undefined)
  const detail = status === "running" || status === "needs" || !result ? undefined : status === "failed" ? firstLine(out) : (known?.(call.arguments, out, result) ?? undefined)
  return { label, sentence: said, detail }
}
