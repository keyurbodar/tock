import { createSignal, snapshot } from "solid-js"
import type { ThreadMeta } from "@tock/protocol"
import { initialOlderSettledPages, nextOlderSettledFrontier, OLDER_SETTLED_PAGE_SIZE, type OlderSettledPages } from "@tock/client/state/olderSettledThreads"
import { idb } from "../lib/idb"
import { rpc } from "../lib/rpc"
import { app, setApp, type Session } from "./app"
import { olderLoaded } from "./sessions"

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null

/** Pages read below the list's cut this session (t3code's older settled pages atom, for one server). */
const [pages, setPages] = createSignal<OlderSettledPages | null>(null)

/** The pages so far; before the first read, the frontier is the list's cut. */
export const olderSettledPages = (): OlderSettledPages => pages() ?? initialOlderSettledPages(app.olderSettled)

/** Rows the list left out (an older page, a search match) join it, and later list replies keep them. */
export function adoptSessions(rows: readonly Session[]) {
  for (const row of rows) olderLoaded.add(row.id)
  setApp((s) => {
    for (const row of rows) if (!s.sessions.some((session) => session.id === row.id)) s.sessions.push({ ...row, busy: Boolean(row.busy) })
  })
}

/** Reads the next page of older settled chats into the list (t3code getOlderSettledThreads, OLDER_SETTLED_PAGE_SIZE rows). */
export async function readOlderSettledPage() {
  const current = olderSettledPages()
  if (current.status === "pending" || current.frontier === null) return
  setPages({ ...current, status: "pending" })
  try {
    const { threads: rows } = (await rpc.call("session.settled", { before: current.frontier, limit: OLDER_SETTLED_PAGE_SIZE })) as unknown as { threads: Session[] }
    adoptSessions(rows)
    setPages({ requested: current.requested + 1, frontier: nextOlderSettledFrontier(rows), status: "ready" })
  } catch {
    setPages({ ...current, status: "failed" })
  }
}

/** A failed page reads again on the next "Show more". */
export const retryOlderSettled = () => {
  const current = pages()
  if (current?.status === "failed") setPages({ ...current, status: "ready" })
}

/** The sweep settled idle chats (t3code's auto-settle): every tab moves them to the Settled shelf in one write. */
rpc.subscribe("events:older-settled", "events.subscribe", {}, ({ event, payload }: { event: string; payload: unknown }) => {
  if (event !== "threads.settled" || !isRecord(payload) || !Array.isArray(payload.settled)) return
  const settled = new Map<string, number | null>()
  for (const item of payload.settled) if (isRecord(item) && typeof item.threadId === "string") settled.set(item.threadId, typeof item.settledAt === "number" ? item.settledAt : null)
  setApp((s) => {
    for (const session of s.sessions as { id: string; meta: ThreadMeta }[]) {
      if (!settled.has(session.id)) continue
      session.meta = { ...session.meta, archived: true, settledAt: settled.get(session.id) ?? null }
    }
  })
  void idb.put("sessions", "list", snapshot(app.sessions))
})
