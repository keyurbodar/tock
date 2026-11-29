import type { ToolCallBlock, ToolResultMessage } from "./index"

/** What a step does, so a row reads as a sentence. */
export type Kind = "think" | "read" | "search" | "run" | "write" | "ask" | "split" | "connect" | "msg" | "browse" | "memory" | "app" | "schedule"

export interface StepLabel {
  readonly kind: Kind
  /** The muted verb, past tense once it's done. */
  readonly verb: string
  readonly object?: string
  /** What the activity line says while this step runs. */
  readonly live: string
  /** What a failed or stopped step says instead of its past tense (t3code's status select: failed, stopped). */
  readonly failed: string
  readonly stopped: string
}

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined)
const host = (value: unknown) => {
  const url = text(value)
  if (!url) return undefined
  try {
    const parsed = new URL(url)
    return parsed.host.replace(/^www\./, "") + parsed.pathname.replace(/\/$/, "")
  } catch {
    return url
  }
}

type Verbs = readonly [kind: Kind, live: string, done: string, object?: (args: Readonly<Record<string, unknown>>) => string | undefined]

const verbs: Record<string, Verbs> = {
  ask_owner: ["ask", "Waiting on you", "Asked you", (args) => text(args.question)],
  memory_search: ["memory", "Searching memory", "Searched memory for", (args) => text(args.query)],
  memory_save: ["memory", "Saving to memory", "Saved to memory"],
  open_item_set: ["memory", "Noting an open item", "Noted", (args) => text(args.title)],
  codemode: ["run", "Running code", "Ran code"],
  dev_plugin_run: ["run", "Running a plugin", "Ran", (args) => text(args.name)],
  http_request: ["browse", "Fetching", "Fetched", (args) => host(args.url)],
  file_read: ["read", "Reading a file", "Read a file"],
  file_list: ["read", "Looking at files", "Looked at files"],
  skill_read: ["read", "Reading a skill", "Read the skill", (args) => text(args.name)],
  file_write: ["write", "Writing", "Wrote", (args) => text(args.name)],
  spawn_subagent: ["split", "Starting a helper", "Started a helper for", (args) => text(args.task)],
  schedule_followup: ["schedule", "Scheduling a follow-up", "Scheduled a follow-up", (args) => text(args.note)],
  routine_upsert: ["schedule", "Setting up a routine", "Set up the routine", (args) => text(args.name)],
  routine_list: ["schedule", "Checking routines", "Checked routines"],
  routine_delete: ["schedule", "Removing a routine", "Removed a routine"],
  notify_owner: ["msg", "Sending you a note", "Sent you", (args) => text(args.title)],
  mcp_call: ["app", "Using", "Used", (args) => text(args.server) ?? text(args.tool)],
  mcp_discover: ["connect", "Looking at apps", "Looked at", (args) => text(args.server) ?? "apps"],
}

export function stepLabel(call: ToolCallBlock): StepLabel {
  const entry = verbs[call.name]
  if (!entry) {
    const name = call.name.replace(/[_-]+/g, " ")
    return { kind: "app", verb: "Used", object: name, live: `Using ${name}`, failed: `Couldn't use ${name}`, stopped: `Stopped using ${name}` }
  }
  const object = entry[3]?.(call.arguments)
  const live = object && entry[0] !== "ask" ? `${entry[1]}${entry[0] === "memory" ? " for" : ""} ${object}`.replace(" for for", " for") : entry[1]
  const gerund = entry[1].charAt(0).toLowerCase() + entry[1].slice(1)
  return { kind: entry[0], verb: entry[2], object, live, failed: `Couldn't finish ${gerund}`, stopped: `Stopped ${gerund}` }
}

const counted: Record<string, (n: number) => string> = {
  memory_search: (n) => `Searched memory ${n} times`,
  memory_save: (n) => `Saved ${n} memories`,
  codemode: (n) => `Ran code ${n} times`,
  dev_plugin_run: (n) => `Ran ${n} plugins`,
  http_request: (n) => `Fetched ${n} pages`,
  file_read: (n) => `Read ${n} files`,
  file_write: (n) => `Wrote ${n} files`,
  skill_read: (n) => `Read ${n} skills`,
  mcp_call: (n) => `Used apps ${n} times`,
}

const plural = new Intl.PluralRules("en")
const sentence = (label: StepLabel) => (label.object ? `${label.verb} ${label.object}` : label.verb)

/** One clause per kind of call, the two biggest first-come, the rest counted: "Searched memory 3 times and ran code". */
export function summarize(calls: readonly ToolCallBlock[]): string {
  const groups = new Map<string, ToolCallBlock[]>()
  for (const call of calls) groups.set(call.name, [...(groups.get(call.name) ?? []), call])
  const kinds = [...groups.values()]
  const shown = [...kinds].sort((a, b) => b.length - a.length).slice(0, 2).sort((a, b) => kinds.indexOf(a) - kinds.indexOf(b))
  const clauses = shown.map((group) => (group.length === 1 ? sentence(stepLabel(group[0]!)) : (counted[group[0]!.name]?.(group.length) ?? `${stepLabel(group[0]!).verb} ${group.length} times`)))
  const rest = calls.length - shown.reduce((n, group) => n + group.length, 0)
  if (rest > 0) clauses.push(plural.select(rest) === "one" ? "performed 1 other action" : `performed ${rest} other actions`)
  const lower = clauses.map((clause, index) => (index === 0 ? clause : clause.charAt(0).toLowerCase() + clause.slice(1)))
  return lower.length > 1 ? `${lower.slice(0, -1).join(", ")} and ${lower.at(-1)}` : (lower[0] ?? "")
}

const plainCount = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const textOf = (result: ToolResultMessage | undefined) => (result?.content ?? []).flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n").trim()
const kb = (text: string) => {
  const bytes = new TextEncoder().encode(text).length
  return bytes < 1024 ? `${bytes} B` : `${Math.round(bytes / 102.4) / 10} KB`
}
const firstLine = (value: unknown) => (typeof value === "string" ? value.trim().split("\n")[0]?.slice(0, 80) : undefined)

/** The one-line detail a finished step shows after its sentence, built from what the call returned. Undefined when there is nothing worth saying. */
const details: Record<string, (args: Readonly<Record<string, unknown>>, out: string, result: ToolResultMessage) => string | undefined> = {
  memory_search: (_args, out) => {
    if (!out || /^no (matches|results|memories)/i.test(out)) return "no matches"
    const hits = out.split(/\n(?=\S)/).filter((line) => line.trim()).length
    return plainCount(hits, "match", "matches")
  },
  file_read: (_args, out) => (out ? plainCount(out.split("\n").length, "line", "lines") : undefined),
  file_list: (_args, out) => (out ? plainCount(out.split("\n").filter((line) => line.trim()).length, "file", "files") : undefined),
  file_write: (args) => (typeof args.content === "string" ? kb(args.content) : undefined),
  http_request: (_args, out) => {
    const status = /\b(?:status|HTTP\/\S+)\s*:?\s*(\d{3})\b/i.exec(out)?.[1]
    return [status, out ? kb(out) : undefined].filter(Boolean).join(" · ") || undefined
  },
  codemode: (args, out, result) => (result.isError ? firstLine(out) : (firstLine(args.title) ?? (out ? plainCount(out.split("\n").length, "line of output", "lines of output") : undefined))),
  dev_plugin_run: (_args, out) => firstLine(out),
  skill_read: (_args, out) => (out ? plainCount(out.split("\n").length, "line", "lines") : undefined),
}

/**
 * A step's presentation, the way t3code's work log builds it (toolPresentation / t3ToolSentences): one sentence per
 * status from the tool's own arguments ("Searching memory for rain" while it runs, "Searched memory for rain" once done,
 * "Couldn't finish searching memory" if it failed, "Stopped searching memory" if the run was stopped) and a detail line
 * from its result ("3 matches", "240 lines", "200 · 12 KB"), with a generic fallback for any tool it does not know.
 * Pure, so the live log and a reloaded chat render the same words from the same call and result.
 */
export function presentStep(call: ToolCallBlock, result: ToolResultMessage | undefined, status: "running" | "done" | "failed" | "cancelled" | "needs") {
  const label = stepLabel(call)
  const said = status === "running" || status === "needs" ? label.live : status === "failed" ? label.failed : status === "cancelled" ? label.stopped : sentence(label)
  const out = textOf(result)
  const detail = status === "running" || !result ? undefined : status === "failed" ? firstLine(out) : (details[call.name]?.(call.arguments, out, result) ?? undefined)
  return { label, sentence: said, detail }
}
