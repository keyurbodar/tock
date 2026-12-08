// Ported from t3code packages/client-runtime/src/state/subagentDisplay.ts and
// apps/web/src/components/chat/TimelineV2EventRow.logic.ts, flattened to structural
// inputs so @tock/client does not depend on the protocol schemas.

/** Tock's subagent statuses plus the T3 turn-item statuses this module was ported from. */
export type SubagentDisplayStatus =
  | "queued"
  | "pending"
  | "running"
  | "waiting"
  | "completed"
  | "done"
  | "failed"
  | "cancelled"
  | "interrupted"
  | "stopped"
  | "idle"

const ACTIVE_STATUSES: ReadonlySet<string> = new Set(["queued", "pending", "running", "waiting"])
const TERMINAL_STATUSES: ReadonlySet<string> = new Set([
  "completed",
  "done",
  "failed",
  "cancelled",
  "interrupted",
  "stopped",
])

/** A subagent that is still being worked on (or waiting for a pool slot). */
export function isActiveSubagentDisplayStatus(status: SubagentDisplayStatus): boolean {
  return ACTIVE_STATUSES.has(status)
}

/** A subagent that has settled, whatever the outcome. */
export function isTerminalSubagentDisplayStatus(status: SubagentDisplayStatus): boolean {
  return TERMINAL_STATUSES.has(status)
}

/** "Subagent: /root/wt/robin_hub" reads as "Robin Hub"; other titles pass through. */
export function formatSubagentDisplayTitle(title: string): string {
  const displayTitle = title.replace(/^Subagent:\s*/i, "")
  const path = /^\/root\/(?:[^/]+\/)*([^/]+)\/?$/u.exec(displayTitle)
  if (path === null) return displayTitle

  const name = path[1]!.replace(/[_\s]+/gu, " ").trim()
  return name.replace(/(^|\s)\S/gu, (letter) => letter.toUpperCase()) || displayTitle
}

export interface SubagentGroupSummary {
  readonly label: string
  readonly active: boolean
  readonly failed: boolean
}

/** The group header's "3 agents" line and the flags its colour is chosen from. */
export function subagentGroupSummary(
  members: ReadonlyArray<{ readonly status: SubagentDisplayStatus }>,
): SubagentGroupSummary {
  const count = members.length
  return {
    label: count === 1 ? "1 agent" : `${count} agents`,
    active: members.some(({ status }) => isActiveSubagentDisplayStatus(status)),
    failed: members.some(({ status }) => status === "failed"),
  }
}

const STATUS_BUCKETS = [
  {
    key: "working",
    label: (count: number) => `${count} working`,
    matches: (status: SubagentDisplayStatus) => isActiveSubagentDisplayStatus(status),
  },
  {
    key: "failed",
    label: (count: number) => `${count} failed`,
    matches: (status: SubagentDisplayStatus) => status === "failed",
  },
  {
    key: "completed",
    label: (count: number) => `${count} completed`,
    matches: (status: SubagentDisplayStatus) => status === "completed" || status === "done",
  },
  {
    key: "stopped",
    label: (count: number) => `${count} stopped`,
    matches: (status: SubagentDisplayStatus) =>
      status === "cancelled" || status === "interrupted" || status === "stopped",
  },
] as const

/** "2 working, 1 completed" / "3 completed" / "1 failed, 2 completed". */
export function summarizeSubagentStatuses(statuses: ReadonlyArray<SubagentDisplayStatus>): string {
  return STATUS_BUCKETS.map((bucket) => ({
    ...bucket,
    count: statuses.filter((status) => bucket.matches(status)).length,
  }))
    .filter((bucket) => bucket.count > 0)
    .map((bucket) => bucket.label(bucket.count))
    .join(", ")
}

export interface SubagentGroupTiming {
  readonly status: "running" | "completed"
  readonly startedAt: number | null
  readonly endedAt: number | null
}

/**
 * The group header's single elapsed clock: the earliest start, and the latest end
 * once every member has settled (null while any member is still running).
 */
export function subagentGroupTiming(
  agents: ReadonlyArray<{
    readonly status: SubagentDisplayStatus
    readonly startedAt: number | null
    readonly endedAt?: number | null
  }>,
): SubagentGroupTiming {
  let startedAt: number | null = null
  let endedAt: number | null = null
  let endUnknown = false
  const live = agents.some(({ status }) => isActiveSubagentDisplayStatus(status))

  for (const agent of agents) {
    if (agent.startedAt !== null) {
      startedAt = startedAt === null ? agent.startedAt : Math.min(startedAt, agent.startedAt)
    }
    if (agent.endedAt === null || agent.endedAt === undefined) {
      endUnknown = true
    } else {
      endedAt = endedAt === null ? agent.endedAt : Math.max(endedAt, agent.endedAt)
    }
  }

  return {
    status: live ? "running" : "completed",
    startedAt,
    endedAt: live || endUnknown || endedAt === null ? null : endedAt,
  }
}

/** One line of detail for a timeline row: markdown links, backticks and bullets stripped. */
export function subagentCardDetail(detail: string | null | undefined): string | null {
  if (!detail || /^Child task ended with status\b/i.test(detail)) return null
  return (
    detail
      .replace(/!?\[([^\]]+)\]\((?:\\.|[^\\()]|\((?:\\.|[^\\()])*\))*\)/g, "$1")
      .replace(/`/g, "")
      .replace(/^[ \t]*[-*][ \t]+/gm, "")
      .replace(/\s+/g, " ")
      .trim() || null
  )
}

/** A 280-character preview: the result once settled, live progress while it runs. */
export function subagentDetailPreview(input: {
  readonly status: SubagentDisplayStatus
  readonly result?: string | null | undefined
  readonly progress?: string | null | undefined
}): string | null {
  const terminal = isTerminalSubagentDisplayStatus(input.status)
  const preferred = terminal ? input.result : input.progress
  const fallback = terminal ? input.progress : input.result
  const detail = preferred?.trimStart() || fallback?.trimStart() || ""
  if (detail.length <= 280) return detail.trimEnd().replace(/\s+/gu, " ") || null
  const whitespace = /\s+/uy
  let compact = ""
  for (let index = 0; index < detail.length; index += 1) {
    whitespace.lastIndex = index
    const gap = whitespace.exec(detail)
    if (gap) {
      index += gap[0].length
      if (index === detail.length) break
      if (compact.length > 0) compact += " "
    }
    compact += detail[index]
    if (compact.length > 280) {
      let end = 280
      const previous = compact.charCodeAt(end - 1)
      const next = compact.charCodeAt(end)
      if (previous >= 0xd800 && previous <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
        end -= 1
      }
      return `${compact.slice(0, end).trimEnd()}…`
    }
  }
  return compact || null
}

/** "42s", "2m 06s", "1h 04m"; compact: "42s", "2m", "1.2h". Matches AgentElapsed.tsx. */
export function formatSubagentElapsed(ms: number, compact = false): string {
  const seconds = Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 1_000)) : 0
  const minutes = Math.floor(seconds / 60)
  if (compact) {
    if (seconds < 60) return `${seconds}s`
    if (minutes < 60) return `${minutes}m`
    if (minutes >= 600) return `${Math.floor(minutes / 60)}h`
    return `${Math.floor(minutes / 6) / 10}h`
  }
  if (minutes === 0) return `${seconds}s`
  const hours = Math.floor(minutes / 60)
  if (hours === 0) return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`
  return `${hours}h ${String(minutes % 60).padStart(2, "0")}m`
}

/** "provider/claude-sonnet-4-5" reads as "provider/Claude Sonnet 4.5". */
export function formatModelShortLabel(model: string | null): string {
  const slug = model?.trim()
  if (!slug) return ""
  const separator = slug.lastIndexOf("/") + 1
  const prefix = slug.slice(0, separator)
  const name = slug.slice(separator)
  if (/^gpt-\d/i.test(name)) {
    return (
      prefix +
      name
        .replace(/^gpt/i, "GPT")
        .replace(/-([a-z])/g, (_, letter: string) => `-${letter.toUpperCase()}`)
    )
  }
  if (!/^(claude-(opus|sonnet|haiku|fable)|gemini|grok|composer)-\d/i.test(name)) return slug
  return (
    prefix +
    name
      .replace(/^(claude-[a-z]+-\d+)-(\d{1,2})(?=-|\[|$)/i, "$1.$2")
      .split("-")
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ")
  )
}
