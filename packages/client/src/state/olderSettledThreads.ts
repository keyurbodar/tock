/**
 * The Settled shelf over a list that leaves older settled chats out (t3code:packages/client-runtime/src/state/
 * olderSettledThreads.ts and threadSort.ts sortSettledThreads), for Tock's one server: session.list names the cut and
 * counts what it left out, and session.settled reads older chats in pages of OLDER_SETTLED_PAGE_SIZE, newest settle first.
 */
import type { OlderSettled } from "@tock/protocol"

/** Rows per page of older settled chats: one "Show more" step of the Settled shelf. */
export const OLDER_SETTLED_PAGE_SIZE = 25

/** t3code's OrchestrationV2OlderSettledCursor: below this settle time, or below this chat on a tie. */
export interface OlderSettledCursor {
  readonly settledAt: number
  readonly threadId?: string
}

/**
 * The pages read below the cut. Everything at or above `frontier` is local. A null frontier means no more can load:
 * every older chat is loaded. `requested` is how many pages the shelf asked for.
 */
export interface OlderSettledPages {
  readonly requested: number
  readonly frontier: OlderSettledCursor | null
  readonly status: "ready" | "pending" | "failed"
}

export interface SettledRow {
  readonly id: string
  readonly updatedAt?: number | null
  readonly meta: { readonly archived: boolean; readonly settledAt: number | null }
}

/** t3code contracts isOlderSettledThreadShell: settled before the cut. */
export function isOlderSettledThread(row: SettledRow, beforeMs: number): boolean {
  return row.meta.archived && row.meta.settledAt !== null && row.meta.settledAt < beforeMs
}

/** The first pages, before any is read: the frontier is the cut itself. */
export function initialOlderSettledPages(older: OlderSettled | null): OlderSettledPages {
  return { requested: 0, frontier: older ? { settledAt: older.before } : null, status: "ready" }
}

/** Where the shelf stops listing: the frontier while more can load, else nowhere. A failed read holds nothing back. */
export function settledShelfFrontier(older: OlderSettled | null, pages: OlderSettledPages): OlderSettledCursor | null {
  if (older === null || pages.frontier === null || pages.status === "failed") return null
  return pages.frontier
}

/** Whether a row sits at or above a page cursor in the server's order (settle time desc, id asc). */
function atOrAboveCursor(row: SettledRow, cursor: OlderSettledCursor): boolean {
  const settledAt = row.meta.settledAt
  if (settledAt === null) return true
  return !(settledAt < cursor.settledAt || (cursor.threadId !== undefined && settledAt === cursor.settledAt && row.id > cursor.threadId))
}

/** Whether the Settled shelf may list a row: at or above the frontier, so a row that turns older waits for its page. */
export function isListedSettledThread(row: SettledRow, frontier: OlderSettledCursor | null): boolean {
  return frontier === null || atOrAboveCursor(row, frontier)
}

/** Older settled chats the client does not hold: the server's count minus the older rows it has. */
export function unloadedOlderSettledCount(older: OlderSettled | null, rows: readonly SettledRow[]): number {
  if (older === null) return 0
  let unloaded = older.count
  for (const row of rows) if (isOlderSettledThread(row, older.before)) unloaded -= 1
  return Math.max(0, unloaded)
}

/**
 * The pages the shelf should have read: while it lists fewer than `visibleCount` rows, one more once the last has
 * loaded. A short page ends the chain (a null frontier).
 */
export function wantedOlderSettledPages(input: { readonly older: OlderSettled | null; readonly pages: OlderSettledPages; readonly listedCount: number; readonly visibleCount: number }): number {
  const { pages } = input
  if (input.listedCount >= input.visibleCount) return pages.requested
  if (settledShelfFrontier(input.older, pages) === null || pages.status !== "ready") return pages.requested
  return pages.requested + 1
}

/** The cursor after a page: its last row, or null (all loaded) for a short page. */
export function nextOlderSettledFrontier(page: readonly SettledRow[]): OlderSettledCursor | null {
  const last = page.at(-1)
  if (page.length < OLDER_SETTLED_PAGE_SIZE || last?.meta.settledAt == null) return null
  return { settledAt: last.meta.settledAt, threadId: last.id }
}

/** t3code threadSort sortSettledThreads: newest settle first (last activity when the settle time is unknown), then id. */
export function sortSettledThreads<T extends SettledRow>(rows: readonly T[]): T[] {
  return rows
    .map((row) => ({ row, at: row.meta.settledAt ?? row.updatedAt ?? 0 }))
    .sort((left, right) => right.at - left.at || (left.row.id < right.row.id ? -1 : left.row.id > right.row.id ? 1 : 0))
    .map(({ row }) => row)
}
