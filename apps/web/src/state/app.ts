import * as Schema from "effect/Schema"
import { limits } from "~/lib/limits"
import { MAIN_THREAD_ID } from "@tock/protocol"
import { behavior } from "~/lib/behavior"
import { createSignal, createStore, reconcile, snapshot } from "solid-js"
import { decodeEach, EntryRecord as EntrySchema, OlderSettled as OlderSettledSchema, ThreadRow } from "@tock/protocol"
import type { AssistantMessage, EntryRecord, LiveState, OlderSettled, SessionStream, SessionSummary, StepsById, ThreadMeta } from "@tock/protocol"
import type { ChatStatus } from "../lib/status"
import { idb } from "../lib/idb"
import { RequestError, rpc, type ConnectionState } from "../lib/rpc"
import { addNote, needsNote } from "./notes"
import { receiveSurfaceUpdate } from "../surface/store"
import type { SurfaceDocument } from "@tock/protocol/surface"
import { toast } from "~/components/ui/toast"
import { formatSessionVisualContext } from "~/openui/visual-context"
import type { Pending } from "@tock/client/tock/pending"
import { applyLocalEvent, applyServerEvent, initialChatState, liveView, partingAnswer, pendingSends, type ChatState } from "@tock/client/state/chat"
import { chatStatus, isWorking as workingNow } from "@tock/client/tock/status"
import { mergeSessions, olderLoaded } from "./sessions"
import { observeThread, observeThreads, threadRunEnded } from "../shell/thread-notifications"
import { announce } from "../shell/announce"
import { authorOf, excerpt, parseQuote } from "../chat/quote"
import { fileParts, splitMentions } from "@tock/protocol"
import { assistantCitationsToPlainText } from "@tock/client/shared/assistantCitations"


export interface ThreadState {
  phase: "loading" | "ready" | "missing"
  entries: EntryRecord[]
  live: LiveState | null
  pending: readonly Pending[]
  error: string | null
  /** Where this chat's stream stands: a gap, or a stream id that changed under it (a restarted durable object), resyncs. */
  stream: SessionStream | null
  /** The server's step record (start, end, status) by step id: a tool call's id or "<message timestamp>:<block index>". */
  steps: StepsById
  /** The entries came from the server this session, not only from the IndexedDB cache of an earlier visit. */
  fresh: boolean
  /** The read cursor as it stood when this chat was opened unread: replies after it sit under the "N new" divider until you send. */
  readFrom: number | null
  /**
   * The reply that just finished streaming, kept on screen until its saved copy is in entries. The server can clear the
   * live reply a few frames before the history holding it arrives; without this the whole turn vanished for those
   * frames, the chat got shorter, and everything jumped down and back at the very end of a reply.
   */
  parting: AssistantMessage | null
}

export interface Session extends SessionSummary {
  busy: boolean
  readonly meta: ThreadMeta
  /** Written whenever the chat changes, so the sidebar reads a field instead of walking a transcript per row per write. */
  status: ChatStatus
  /** The chat's title as words, derived once when the list lands instead of on every row render and sort comparison. */
  plainTitle?: string
}

const noMeta: ThreadMeta = { title: null, titleSource: null, icon: null, tone: null, readAt: 0, pinned: false, pinnedAt: null, archived: false, settledAt: null, unread: false, folder: null, snoozedUntil: null }

const ordered = (sessions: Session[]) => sessions.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))

interface AppState {
  /** Who is signed in, from the server's auth (Cloudflare Access email, or the dev owner). */
  owner: { email: string; name: string } | null
  connection: ConnectionState
  sessionsLoaded: boolean
  sessions: Session[]
  /** Where session.list cut the settled chats, and how many older ones the server holds (t3code's olderSettled). */
  olderSettled: OlderSettled | null
  threads: Record<string, ThreadState>
}

const blank = (): ThreadState => ({ phase: "loading", entries: [], live: null, pending: [], error: null, stream: null, steps: {}, fresh: false, readFrom: null, parting: null })

export const [app, setApp] = createStore<AppState>({ owner: null, connection: "connecting", sessionsLoaded: false, sessions: [], olderSettled: null, threads: {} })

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null

/**
 * One chat's status, written beside the chat instead of derived on every read: a sidebar of N chats read it N times per
 * store write (t3code keeps thread status on the thread's own atom, never a list-level scan). Whether it waits on you is
 * the server's pending ask on the row, so it never depends on the transcript having been opened.
 */
const statusNow = (session: Session, state: ThreadState | undefined): ChatStatus =>
  chatStatus({ needs: session.needs, working: isWorking(state), error: state?.error })

/** The status and the busy flag a chat's row reads: written in the same store write as the thread change that caused it. */
function markSession(s: AppState, sessionId: string) {
  const session = s.sessions.find((item) => item.id === sessionId)
  if (!session) return
  const state = s.threads[sessionId]
  const busy = state?.live?.run !== undefined
  const status = statusNow(session, state)
  if (session.busy !== busy) session.busy = busy
  if (session.status !== status) session.status = status
}

function thread(sessionId: string, update: (state: ThreadState) => void) {
  setApp((s) => {
    s.threads[sessionId] ??= blank()
    update(s.threads[sessionId]!)
    markSession(s, sessionId)
  })
}

/** What a chat's transcript is cached as: its entries, and where its stream stood, so a reload can resume instead of refetching. */
interface CachedThread { readonly entries: readonly EntryRecord[]; readonly stream: SessionStream | null }

/** Stores a settled chat's transcript and stream position, so the next cold open paints from it and resumes by cursor. */
const WARM_CACHE_MAX = 64
const warmCache = new Map<string, CachedThread>()
const lastCachedKey = new Map<string, string>()

function rememberWarm(sessionId: string, cached: CachedThread) {
  if (warmCache.has(sessionId)) warmCache.delete(sessionId)
  warmCache.set(sessionId, cached)
  if (warmCache.size > WARM_CACHE_MAX) {
    const oldest = warmCache.keys().next().value
    if (oldest !== undefined) warmCache.delete(oldest)
  }
}

function cacheThread(sessionId: string) {
  const chat = chats.get(sessionId)
  if (!chat || chat.live?.run !== undefined) return
  const stream = chat.streamId ? { streamId: chat.streamId, seq: chat.seq } : null
  const key = `${stream?.streamId ?? ""}:${stream?.seq ?? 0}:${chat.entries.length}`
  if (lastCachedKey.get(sessionId) === key) return
  lastCachedKey.set(sessionId, key)
  const payload: CachedThread = { entries: [...chat.entries], stream }
  rememberWarm(sessionId, payload)
  void idb.put("threads", sessionId, payload)
}

/** Chats held in memory, most recently opened or previewed first. Past limit.threads-kept the oldest are dropped, unless open, working or failed. */
const recent: string[] = []

/** The chat the router has open. One signal, written by the route, instead of each module regexing location.pathname. */
const [selected, setSelected] = createSignal<string | undefined>()
export const selectedChat = selected
export const setSelectedChat = (sessionId: string | undefined) => setSelected(sessionId)
const openChat = () => selected()

function touch(sessionId: string) {
  const at = recent.indexOf(sessionId)
  if (at >= 0) recent.splice(at, 1)
  recent.unshift(sessionId)
  const open = openChat()
  const dropped = recent.filter((id, index) => {
    const state = app.threads[id]
    return index >= limits["threads-kept"] && id !== open && !isWorking(state) && !state?.error
  })
  // Cap background WebSocket subscriptions to stream-kept (8) so 50+ channel switches stay low-CPU/RAM.
  if (streams.size > limits["stream-kept"]) {
    for (let index = recent.length - 1; index >= limits["stream-kept"]; index -= 1) {
      const id = recent[index]!
      if (id === open || !streams.has(id)) continue
      const state = app.threads[id]
      if (isWorking(state) || state?.error) continue
      streams.get(id)?.()
      streams.delete(id)
    }
  }
  if (dropped.length === 0) return
  for (const id of dropped) {
    recent.splice(recent.indexOf(id), 1)
    streams.get(id)?.()
    streams.delete(id)
    chats.delete(id)
  }
  setApp((s) => {
    for (const id of dropped) delete s.threads[id]
  })
}

let sessionsSaveTimer: ReturnType<typeof setTimeout> | undefined
function saveSessionsSoon() {
  if (sessionsSaveTimer !== undefined) clearTimeout(sessionsSaveTimer)
  sessionsSaveTimer = setTimeout(() => {
    sessionsSaveTimer = undefined
    void idb.put("sessions", "list", snapshot(app.sessions))
  }, 300)
}

function upsertSession(next: Session) {
  setApp((s) => {
    reconcile([next, ...snapshot(s.sessions).filter((session) => session.id !== next.id)], "id")(s.sessions)
  })
  saveSessionsSoon()
}

rpc.onState((connection) => {
  setApp((s) => {
    s.connection = connection
  })
  // A new socket carries no chat: the subscriptions register again on every connect, each resuming from its cursor.
  if (connection !== "open") return
  if (listTimer !== undefined) {
    clearTimeout(listTimer)
    listTimer = undefined
  }
  listFailures = 0
  void refreshSessions()
  if (!app.owner)
    void rpc
      .call("owner.get", {})
      .then((owner) => setApp((s) => void (s.owner = owner)))
      .catch(() => undefined)
  const open = openChat()
  const waiting = Object.keys(app.threads).filter((sessionId) => sessionId !== open && app.threads[sessionId]!.pending.length > 0)
  void Promise.all([...(open ? [subscribe(open)] : []), ...waiting.map(reload)]).then(flushOutbox)
})

/** Merges server metadata into a known chat (rename, glyph, read cursor); an unknown chat means the list is stale. */
function setMeta(threadId: string, meta: Partial<ThreadMeta>) {
  if (!app.sessions.some((session) => session.id === threadId)) return void refreshSessions()
  setApp((s) => {
    const target = s.sessions.find((session) => session.id === threadId) as { meta: ThreadMeta } | undefined
    if (!target) return
    target.meta = { ...noMeta, ...snapshot(target.meta), ...meta }
    markSession(s, threadId)
  })
  saveSessionsSoon()
}

const newestAt = (entries: readonly EntryRecord[]) =>
  entries.reduce((latest, entry) => (entry.model ?? []).reduce((at, message) => Math.max(at, message.timestamp ?? 0), latest), 0)

const readTimers = new Map<string, ReturnType<typeof setTimeout>>()
const reading = new Set<string>()

/**
 * The open, visible chat reports how far you have read: the newest message timestamp it shows. The server keeps the
 * one cursor every tab, the sidebar dot and notifications derive from, and only ever moves it forward. A frame may ask
 * for it at most once per read window (`immediate` skips the wait, for an open or a run that just ended).
 */
function markRead(sessionId: string, immediate = true) {
  if (document.hidden || openChat() !== sessionId) return
  if (!immediate) {
    if (readTimers.has(sessionId)) return
    readTimers.set(sessionId, setTimeout(() => (readTimers.delete(sessionId), markRead(sessionId)), behavior.readMinMs))
    return
  }
  const session = app.sessions.find((item) => item.id === sessionId)
  const at = newestAt(app.threads[sessionId]?.entries ?? [])
  if (!session || at === 0 || (!session.meta.unread && at <= session.meta.readAt)) return
  setMeta(sessionId, { unread: false, readAt: Math.max(session.meta.readAt, at) })
  if (reading.has(sessionId)) return
  reading.add(sessionId)
  void rpc
    .call("thread.read", { threadId: sessionId, at })
    .then((result) => result.meta && setMeta(sessionId, result.meta))
    .catch(() => undefined)
    .finally(() => reading.delete(sessionId))
}

document.addEventListener("visibilitychange", () => {
  const open = openChat()
  if (open) markRead(open)
})

rpc.subscribe("events:app", "events.subscribe", {}, ({ event, payload }: { event: string; payload: unknown }) => {
  if (event === "surface.updated" && isRecord(payload) && typeof payload.id === "string" && Array.isArray(payload.layout)) {
    receiveSurfaceUpdate(payload as unknown as SurfaceDocument)
    return
  }
  if (event === "thread.meta" && isRecord(payload) && typeof payload.threadId === "string" && isRecord(payload.meta)) {
    const threadId = payload.threadId
    setMeta(threadId, payload.meta as Partial<ThreadMeta>)
    return markRead(threadId)
  }
  if (event === "notification.push" && isRecord(payload) && typeof payload.title === "string") {
    return addNote({ id: `push:${String(payload.ts ?? Date.now())}`, chat: typeof payload.sessionId === "string" ? payload.sessionId : undefined, tone: payload.urgency === "urgent" ? "needs" : "done", title: payload.title, body: typeof payload.body === "string" ? payload.body : "" })
  }
  if (event === "notification.digest" && isRecord(payload) && Array.isArray(payload.items)) {
    for (const [index, item] of payload.items.entries())
      if (isRecord(item) && typeof item.title === "string") addNote({ id: `digest:${String(payload.ts ?? "")}:${index}`, chat: undefined, tone: item.urgency === "urgent" ? "needs" : "done", title: item.title, body: typeof item.body === "string" ? item.body : "" })
    return
  }
  if (!isRecord(payload) || typeof payload.sessionId !== "string") return
  const sessionId = payload.sessionId
  if (event === "session.needs") {
    const needs = typeof payload.needs === "string" ? payload.needs : null
    const needsKind = payload.needsKind === "approval" || payload.needsKind === "question" || payload.needsKind === "secret" || payload.needsKind === "feedback" ? payload.needsKind : null
    if (!app.sessions.some((session) => session.id === sessionId)) void refreshSessions()
    setApp((s) => {
      const known = s.sessions.find((session) => session.id === sessionId)
      if (!known) return
      Object.assign(known, { needs, needsKind })
      markSession(s, sessionId)
    })
    needsNote(sessionId, titleOf(app.sessions.find((session) => session.id === sessionId)), needs)
    observeThread(sessionId)
    return
  }
  if (event === "session.status" && typeof payload.busy === "boolean") {
    const busy = payload.busy
    const current = chatOf(sessionId)
    if (!busy && current.live?.run !== undefined) {
      chats.set(sessionId, { ...current, live: null })
      markChatDirty(sessionId)
    }
    setApp((s) => {
      const known = s.sessions.find((session) => session.id === sessionId)
      if (!known) return
      if (known.busy !== busy) known.busy = busy
      const status = statusNow(known, s.threads[sessionId])
      if (known.status !== status) known.status = status
    })
    if (busy) observeThread(sessionId)
    if (!busy) {
      const failure = isRecord(payload.failure) ? (payload.failure as unknown as LiveState["runFailure"]) : undefined
      markRead(sessionId)
      void refreshSessions().then(() => noteFinished(sessionId, failure))
    }
    return
  }
  if (event === "session.error" && typeof payload.error === "string") {
    const error = payload.error
    announce(`Error: ${error}`)
    const current = chatOf(sessionId)
    chats.set(sessionId, { ...current, error })
    markChatDirty(sessionId)
    return
  }
})

/** The settled shelf's count of older chats, as last listed: painted with the cached list, so the shelf head is there from the first frame. */
const olderSettledOf = (raw: unknown): OlderSettled | null => (Schema.is(OlderSettledSchema)(raw) ? raw : null)

export async function boot() {
  const cached = decodeEach(ThreadRow)(await idb.get<unknown>("sessions", "list")).items as Session[]
  const cachedOlder = olderSettledOf(await idb.get<unknown>("sessions", "olderSettled"))
  if (cached?.length && !app.sessionsLoaded)
    setApp((s) => {
      s.olderSettled = cachedOlder
      s.sessions = cached.map((session) => ({ ...session, status: session.status ?? "idle", meta: { ...noMeta, ...session.meta } }))
      for (const session of s.sessions) markSession(s, session.id)
      // A cached list is a list: the shell opens on it while the server's copy is on its way.
      s.sessionsLoaded = true
    })
  // Hydrate up to 64 cached transcripts from IndexedDB in background so channel switches are 0ms synchronous.
  void idb.entries<CachedThread | EntryRecord[]>("threads", WARM_CACHE_MAX).then((rows) => {
    for (const [id, raw] of rows) {
      if (warmCache.has(id)) continue
      const entries = decodeEach(EntrySchema)(Array.isArray(raw) ? raw : raw?.entries).items
      if (entries.length === 0) continue
      const stream = Array.isArray(raw) || !raw ? null : (raw.stream ?? null)
      rememberWarm(id, { entries, stream })
    }
  })
  void fetch("/api/sessions", { signal: AbortSignal.timeout(10_000) })
    .then((res) => (res.ok ? res.json() : null))
    .then((raw) => {
      if (!isRecord(raw) || !Array.isArray(raw.threads)) return
      const asked = Date.now()
      const decoded = decodeEach(ThreadRow)(raw.threads).items
      const fromServer = decoded.map((session) => ({ ...session, busy: Boolean((session as { busy?: boolean }).busy), status: "idle" as const, plainTitle: plainTitle(session.title), meta: { ...noMeta, ...session.meta } }))
      const sessions = ordered(mergeSessions(fromServer, snapshot(app.sessions), asked, (id) => (app.threads[id]?.pending.length ?? 0) > 0 || olderLoaded.has(id)))
      for (const session of sessions) session.status = statusNow(session, app.threads[session.id])
      const older = olderSettledOf(raw.olderSettled)
      setApp((s) => {
        reconcile(sessions, "id")(s.sessions)
        s.olderSettled = older
        s.sessionsLoaded = true
      })
      void idb.put("sessions", "list", sessions)
      void idb.put("sessions", "olderSettled", older)
    })
    .catch(() => undefined)
  await flushOutbox()
  rpc.start()
}

let listTimer: ReturnType<typeof setTimeout> | undefined
let listFailures = 0

/** One retry at a time, backing off to half a minute: a server that is down does not get a request per frame. */
function retryList() {
  if (listTimer !== undefined) return
  listFailures += 1
  listTimer = setTimeout(() => {
    listTimer = undefined
    void refreshSessions()
  }, Math.min(30_000, 1_000 * 2 ** Math.min(listFailures - 1, 5)))
}

export async function refreshSessions() {
  try {
    const asked = Date.now()
    const list = await rpc.call("session.list", {})
    const fromServer = list.threads.map((session) => ({ ...session, busy: Boolean((session as { busy?: boolean }).busy), status: "idle" as const, plainTitle: plainTitle(session.title), meta: { ...noMeta, ...session.meta } }))
    // Older settled chats read in pages this session stay until the shelf reads them again (t3code's page rows).
    const sessions = ordered(mergeSessions(fromServer, snapshot(app.sessions), asked, (id) => (app.threads[id]?.pending.length ?? 0) > 0 || olderLoaded.has(id)))
    // Status is written here, beside the chat it describes, so no surface has to derive it from a transcript later.
    for (const session of sessions) session.status = statusNow(session, app.threads[session.id])
    setApp((s) => {
      reconcile(sessions, "id")(s.sessions)
      s.olderSettled = list.olderSettled
      s.sessionsLoaded = true
    })
    for (const session of sessions) needsNote(session.id, titleOf(session), session.needs)
    observeThreads()
    void idb.put("sessions", "list", sessions)
    void idb.put("sessions", "olderSettled", list.olderSettled)
    listFailures = 0
    if (listTimer !== undefined) {
      clearTimeout(listTimer)
      listTimer = undefined
    }
  } catch {
    // t3code's shell cache: the chats already in hand are the truth we have, so the app paints them and asks again with
    // backoff instead of sitting on "Warming up…" until a reload.
    if (app.sessions.length > 0 || listFailures > 0) setApp((s) => void (s.sessionsLoaded = true))
    retryList()
  }
}


/** A run that ends while you look elsewhere leaves a note in the centre, as TDS px2 Centre. */
function noteFinished(sessionId: string, failure: LiveState["runFailure"]) {
  const toasted = threadRunEnded(sessionId, failure)
  if (failure?.reason === "aborted") return
  const named = titleOf(app.sessions.find((item) => item.id === sessionId))
  if (!toasted) announce(failure ? `Run failed in ${named}: ${failure.detail ?? failure.reason}` : `${named}: run finished`)
  if (!document.hidden && openChat() === sessionId) return
  const session = app.sessions.find((item) => item.id === sessionId)
  const title = titleOf(session)
  const body = failure ? (failure.detail ?? failure.reason) : plainText(session?.preview ?? "") || "Finished"
  addNote({ id: `turn:${sessionId}:${session?.updatedAt ?? Date.now()}`, chat: sessionId, tone: failure ? "failed" : "done", title, body })
}

/** One chat's projection: the reducer's state, and the stream that feeds it. */
const chats = new Map<string, ChatState>()
const streams = new Map<string, () => void>()
const dirty = new Set<string>()
let flushingChats = false

/** The fields the reducer does not hold: the read divider as it stood when the chat opened, and whether the server answered. */
const readFrom = new Map<string, number | null>()
const fresh = new Set<string>()

const chatOf = (sessionId: string): ChatState => {
  let state = chats.get(sessionId)
  if (!state) chats.set(sessionId, (state = initialChatState))
  return state
}

/** Marks a chat for the next frame; one store write carries every chat that changed (t3code's batched projection). */
function markChatDirty(sessionId: string) {
  dirty.add(sessionId)
  if (flushingChats) return
  flushingChats = true
  if (document.hidden) queueMicrotask(flushChats)
  else requestAnimationFrame(flushChats)
}

/** The reducer's state as the views read it: every field here is derived, none of them written by the transport. */
function project(chat: ChatState, from: number | null, isFresh: boolean): ThreadState {
  return {
    phase: chat.phase,
    entries: chat.entries as EntryRecord[],
    live: liveView(chat),
    pending: pendingSends(chat),
    error: chat.error,
    stream: chat.streamId ? { streamId: chat.streamId, seq: chat.seq } : null,
    steps: { ...chat.steps },
    fresh: isFresh,
    readFrom: from,
    parting: partingAnswer(chat),
  }
}

function flushChats() {
  flushingChats = false
  if (dirty.size === 0) return
  const batch = [...dirty]
  dirty.clear()
  setApp((s) => {
    for (const sessionId of batch) {
      const chat = chats.get(sessionId)
      if (!chat) continue
      s.threads[sessionId] = project(chat, readFrom.get(sessionId) ?? null, fresh.has(sessionId))
      markSession(s, sessionId)
    }
  })
  for (const sessionId of batch) if (chats.get(sessionId)?.live?.run === undefined) cacheThread(sessionId)
  const open = openChat()
  if (open && dirty.size === 0) markRead(open, false)
}

/** A chat painted from the cache as a snapshot at the sequence it was cached at: the server's own snapshot replaces it. */
function paintCached(sessionId: string, entries: readonly EntryRecord[], stream: SessionStream | null, immediate = false) {
  const chat = chatOf(sessionId)
  if (chat.entries.length > 0) return
  const next = applyServerEvent(chat, { type: "snapshot", streamId: stream?.streamId ?? "", seq: stream?.seq ?? 0, entries, live: null, streaming: null, rev: 0, steps: [], queued: [], placed: [] })
  chats.set(sessionId, next)
  if (immediate) {
    setApp((s) => {
      s.threads[sessionId] = project(next, readFrom.get(sessionId) ?? null, fresh.has(sessionId))
      markSession(s, sessionId)
    })
    return
  }
  markChatDirty(sessionId)
}

/** Synchronously seeds a thread from the in-memory IDB warm cache so navigation paints on frame 0 with zero blank flash. */
export function warmSync(sessionId: string, open = true): boolean {
  // Only an opened chat moves up the recently-opened list: hovering rows must not evict chats the owner actually opened.
  if (open) touch(sessionId)
  if (app.threads[sessionId]?.entries.length) return true
  const hit = warmCache.get(sessionId)
  if (!hit || hit.entries.length === 0) return false
  paintCached(sessionId, hit.entries, hit.stream, true)
  return true
}

/**
 * Opens a chat: subscribes its stream from the cursor the projection already holds, so a chat that is already streaming
 * costs nothing and a reconnect resumes instead of re-reading the transcript (the server sends a snapshot only when the
 * cursor is gone).
 */
export function subscribe(sessionId: string, options: { force?: boolean } = {}): Promise<void> {
  const meta = app.sessions.find((session) => session.id === sessionId)?.meta
  readFrom.set(sessionId, meta?.unread && meta.readAt > 0 ? meta.readAt : null)
  if (!options.force) warmSync(sessionId)
  if (!options.force && streams.has(sessionId)) return Promise.resolve()
  streamChat(sessionId, options.force === true)
  return Promise.resolve()
}

function streamChat(sessionId: string, reset: boolean) {
  streams.get(sessionId)?.()
  streams.delete(sessionId)
  if (reset) chats.set(sessionId, initialChatState)
  void warm(sessionId)
  streams.set(
    sessionId,
    rpc.subscribe(
      `chat:${sessionId}`,
      "chat.subscribe",
      () => {
        const state = chatOf(sessionId)
        return state.streamId ? { sessionId, streamId: state.streamId, seq: state.seq } : { sessionId }
      },
      (event) => {
        const prev = chatOf(sessionId)
        const next = applyServerEvent(prev, event)
        const sameSnapshot =
          event.type === "snapshot" &&
          !next.stale &&
          prev.phase === next.phase &&
          prev.entries.length > 0 &&
          prev.entries.length === next.entries.length &&
          prev.entries[prev.entries.length - 1]?.id === next.entries[next.entries.length - 1]?.id &&
          prev.live === next.live &&
          prev.error === next.error &&
          prev.streaming === next.streaming
        chats.set(sessionId, sameSnapshot ? { ...next, entries: prev.entries } : next)
        if (next.stale) {
          streamChat(sessionId, true)
          return
        }
        if (event.type === "snapshot") {
          fresh.add(sessionId)
          markRead(sessionId)
        }
        // A resumed stream (cached chat, reconnect) ends its catch-up with synced instead of a snapshot: the server has
        // answered just the same, so a waiting ask may dock.
        if (event.type === "synced") fresh.add(sessionId)
        if (sameSnapshot && app.threads[sessionId]?.phase === "ready") {
          cacheThread(sessionId)
          return
        }
        markChatDirty(sessionId)
      },
    ),
  )
}

async function reload(sessionId: string) {
  streamChat(sessionId, false)
}

async function warm(sessionId: string) {
  if (warmSync(sessionId)) return
  const cached = await idb.get<CachedThread | EntryRecord[]>("threads", sessionId)
  const entries = decodeEach(EntrySchema)(Array.isArray(cached) ? cached : cached?.entries).items
  const stream = Array.isArray(cached) || !cached ? null : (cached.stream ?? null)
  if (entries.length > 0) {
    rememberWarm(sessionId, { entries, stream })
    paintCached(sessionId, entries, stream, true)
  }
}

/** The chat preloaded on hover intent that has not been opened: one at a time, so passing over rows keeps no streams. */
let previewing: string | undefined

/**
 * Loads a chat ahead of opening it (hover intent, a press): its stream starts now, so opening it reuses the same
 * subscription and the transcript is fetched once. A preview never marks the chat read (markRead waits for the open
 * chat), and the previous preview's stream closes unless that chat was opened meanwhile.
 */
export function preload(sessionId: string) {
  if (streams.has(sessionId)) return
  const last = previewing
  if (last && last !== openChat() && !recent.includes(last)) {
    streams.get(last)?.()
    streams.delete(last)
  }
  previewing = sessionId
  streamChat(sessionId, false)
}

export async function send(sessionId: string, text: string) {
  if (!streams.has(sessionId)) streamChat(sessionId, false)
  const item: Pending = { id: crypto.randomUUID(), text, status: "sending" }
  chats.set(sessionId, applyLocalEvent(chatOf(sessionId), { type: "send", operationId: item.id, text, at: Date.now() }))
  readFrom.set(sessionId, null)
  markChatDirty(sessionId)
  const known = app.sessions.find((session) => session.id === sessionId)
  upsertSession({
    id: sessionId,
    busy: app.connection === "open",
    status: "working",
    meta: known?.meta ?? noMeta,
    plainTitle: known?.plainTitle ?? plainTitle(text),
    title: known?.title || text,
    preview: text,
    messageCount: (known?.messageCount ?? 0) + 1,
    updatedAt: Date.now(),
    needs: known?.needs ?? null,
    needsKind: known?.needsKind ?? null,
  })
  const visualContext = formatSessionVisualContext(sessionId)
  const outgoing: Outgoing = { id: item.id, text, sessionId, at: Date.now(), ...(visualContext ? { visualContext } : {}) }
  await idb.put("outbox", item.id, outgoing)
  await deliver(outgoing)
}

interface Outgoing {
  readonly id: string
  readonly text: string
  readonly sessionId: string
  readonly at: number
  readonly visualContext?: string
}

const delivering = new Set<string>()

/**
 * A send lives in the IndexedDB outbox until the server accepts it, so a reload or a dropped connection never loses it.
 * A lost connection keeps it queued for the next open; any other refusal drops it and says why.
 */
async function deliver(item: Outgoing) {
  if (delivering.has(item.id)) return
  delivering.add(item.id)
  try {
    if (!streams.has(item.sessionId)) streamChat(item.sessionId, false)
    const receipt = await rpc.call("chat.send", {
      sessionId: item.sessionId,
      text: item.text,
      operationId: item.id,
      ...(item.visualContext ? { visualContext: item.visualContext } : {}),
    })
    void idb.del("outbox", item.id)
    if (receipt.accepted === false) {
      const error = "Message was not accepted by the server. Please try sending again."
      chats.set(item.sessionId, applyLocalEvent(chatOf(item.sessionId), { type: "failed", operationId: item.id, error }))
      markChatDirty(item.sessionId)
      dispatchEvent(new CustomEvent("tock:send-failed", { detail: { sessionId: item.sessionId, text: item.text } }))
      setApp((s) => {
        const known = s.sessions.find((session) => session.id === item.sessionId)
        if (known) Object.assign(known, { busy: false })
      })
      void refreshSessions()
      return
    }
    chats.set(item.sessionId, applyLocalEvent(chatOf(item.sessionId), { type: "acked", operationId: item.id, entryId: undefined }))
    markChatDirty(item.sessionId)
  } catch (cause) {
    if (Schema.is(RequestError)(cause) && cause.code === "disconnected") return
    void idb.del("outbox", item.id)
    // t3code: only an acknowledged send replaces its optimistic row, so a failed one leaves, its text goes back to the
    // composer, and the thread's error banner says why.
    const error = (cause instanceof Error && cause.message) || "Failed to send message."
    chats.set(item.sessionId, applyLocalEvent(chatOf(item.sessionId), { type: "failed", operationId: item.id, error }))
    markChatDirty(item.sessionId)
    dispatchEvent(new CustomEvent("tock:send-failed", { detail: { sessionId: item.sessionId, text: item.text } }))
    setApp((s) => {
      const known = s.sessions.find((session) => session.id === item.sessionId)
      if (known) Object.assign(known, { busy: false })
    })
    void refreshSessions()
  } finally {
    delivering.delete(item.id)
  }
}

/** Sends what the outbox still holds, oldest first. The server dedupes by operationId, so a send it already has is acked again, never doubled. */
async function flushOutbox() {
  for (const item of (await idb.all<Outgoing>("outbox")).sort((a, b) => (a.at ?? 0) - (b.at ?? 0))) {
    chats.set(item.sessionId, applyLocalEvent(chatOf(item.sessionId), { type: "send", operationId: item.id, text: item.text, at: item.at }))
    markChatDirty(item.sessionId)
    if (rpc.state === "open") void deliver(item)
  }
}

/** t3code's setThreadError(threadId, null): the banner's dismiss. */
export const clearError = (sessionId: string) => {
  chats.set(sessionId, applyLocalEvent(chatOf(sessionId), { type: "dismiss" }))
  markChatDirty(sessionId)
}

export async function answerAsk(sessionId: string, answer: string) {
  try {
    await rpc.call("ask.answer", { sessionId, answer })
  } catch (cause) {
    // A lost socket is a connection state, not a refusal: the ask stays on screen to answer again.
    if (Schema.is(RequestError)(cause) && cause.code === "disconnected") return
    chats.set(sessionId, applyLocalEvent(chatOf(sessionId), { type: "failed", operationId: "", error: cause instanceof Error ? cause.message : "Answer not sent. Check your connection and answer again." }))
    markChatDirty(sessionId)
  }
}

/** Stop is instant: the live run leaves the screen on the press, and the server's answer only reconciles. */
export async function abort(sessionId: string) {
  const current = chatOf(sessionId)
  if (current.live?.run !== undefined) {
    chats.set(sessionId, { ...current, live: null })
    markChatDirty(sessionId)
  }
  try {
    const res = await rpc.call("chat.abort", { sessionId })
    if (!res.aborted) {
      streamChat(sessionId, true)
      void refreshSessions()
    }
  } catch {
    void refreshSessions()
  }
}

export async function updateThread(threadId: string, patch: Partial<ThreadMeta>) {
  const before = app.sessions.find((session) => session.id === threadId)
  if (!before) return
  const pinned: Partial<ThreadMeta> = patch.pinned === undefined ? patch : { ...patch, pinnedAt: patch.pinned ? (before.meta.pinnedAt ?? Date.now()) : null }
  const optimistic: Partial<ThreadMeta> = patch.archived === undefined ? pinned : { ...pinned, settledAt: patch.archived ? Date.now() : null }
  const keys = Object.keys(optimistic) as (keyof ThreadMeta)[]
  const prior: Partial<ThreadMeta> = Object.fromEntries(keys.map((key) => [key, before.meta[key]]))
  /** Writes only this update's keys, so an edit made while it was in flight survives; a rollback skips keys changed since. */
  const apply = (values: Partial<ThreadMeta>, rollback = false) =>
    setApp((s) => {
      const target = s.sessions.find((session) => session.id === threadId) as { meta: ThreadMeta } | undefined
      if (!target) return
      const next: Record<string, unknown> = { ...target.meta }
      for (const key of keys) if (!rollback || target.meta[key] === optimistic[key]) next[key] = values[key]
      target.meta = next as unknown as ThreadMeta
      ordered(s.sessions)
    })
  apply(optimistic)
  try {
    const result = await rpc.call("thread.update", { threadId, ...patch })
    apply(result.meta ?? {})
  } catch (error) {
    apply(prior, true)
    toast({
      id: "thread-update-failed",
      type: "error",
      title: "Couldn’t save change",
      description: titleOf(before),
      data: { detail: error instanceof Error ? error.message : undefined },
      action: { label: "Retry", onAction: () => void updateThread(threadId, patch) },
    })
  }
  void idb.put("sessions", "list", snapshot(app.sessions))
}

/** Pinned chats, newest pin first, as TDS px2 renderPins. */
export const pinnedSessions = () =>
  app.sessions.filter((session) => session.meta.pinned && !session.meta.archived).sort((a, b) => (b.meta.pinnedAt ?? 0) - (a.meta.pinnedAt ?? 0))

/** Pins hold up to limit.pins chats in a wrapping grid; pinning past it drops the oldest back into the list. */
export function pinThread(threadId: string) {
  const pins = pinnedSessions()
  const oldest = pins.length >= limits.pins ? pins[pins.length - 1] : undefined
  if (oldest) void updateThread(oldest.id, { pinned: false })
  return updateThread(threadId, { pinned: true })
}

export interface PeekLine {
  readonly key: string
  readonly me: boolean
  readonly text: string
  /** A quoted reply's quote: who said it and one line of what they said. */
  readonly quote?: { readonly author: string; readonly excerpt: string }
}

const peekCache = new Map<string, readonly PeekLine[]>()

const linesOf = (entries: readonly EntryRecord[]): PeekLine[] =>
  entries
    .flatMap((entry) => entry.model ?? [])
    .filter((message) => message.role === "user" || message.role === "assistant")
    .map((message, index) => {
      const content = (message as { content?: unknown }).content
      const text =
        typeof content === "string"
          ? content
          : Array.isArray(content)
            ? content.map((part) => (isRecord(part) && part.type === "text" && typeof part.text === "string" ? part.text : "")).join(" ")
            : ""
      const quoted = parseQuote(text)
      return { key: String(index), me: message.role === "user", text: plainText(text), quote: quoted && { author: authorOf(quoted.ref), excerpt: excerpt(quoted.excerpt) } }
    })
    .filter((line) => line.text !== "" || line.quote)
    .slice(-3)

/** The last three messages of a chat for the peek card, without subscribing (which would mark it read). */
export async function peekLines(sessionId: string): Promise<readonly PeekLine[]> {
  const loaded = app.threads[sessionId]?.entries
  if (loaded?.length) return linesOf(loaded)
  const cached = peekCache.get(sessionId)
  if (cached) return cached
  try {
    const lines = linesOf(await rpc.call("session.messages", { sessionId }))
    peekCache.set(sessionId, lines)
    return lines
  } catch {
    return []
  }
}

/** Deletes a chat, putting its row back when the server refuses; resolves with the error then, so the caller can say why. */
export async function deleteThread(threadId: string): Promise<Error | undefined> {
  const removed = app.sessions.find((session) => session.id === threadId)
  if (!removed) return undefined
  const restore = snapshot(removed)
  setApp((s) => {
    const index = s.sessions.findIndex((session) => session.id === threadId)
    if (index >= 0) s.sessions.splice(index, 1)
  })
  try {
    await rpc.call("thread.delete", { threadId })
    void idb.put("sessions", "list", snapshot(app.sessions))
    void idb.del("threads", threadId)
    return undefined
  } catch (cause) {
    setApp((s) => {
      if (s.sessions.some((session) => session.id === threadId)) return
      s.sessions.push(restore)
      ordered(s.sessions)
    })
    return cause instanceof Error ? cause : new Error(String(cause))
  }
}

export const newThreadId = (): string => crypto.randomUUID()

export const isThreadId = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)

const FILE_LINK = /\[([^\]\n]+)\]\(tock-file:[\w-]+\)/g

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" }

/**
 * The words a reader sees once markdown is rendered: marks, list bullets, quote markers, escapes and tags dropped.
 * A label is one line of text, so it is flattened here rather than lexed: this ran `marked`'s lexer on every title and
 * preview read (four times per sidebar row, twice per sort comparison), and it was the web app's only use of `marked`.
 */
function flatten(text: string): string {
  // A fenced block keeps its body verbatim, so it is lifted out before anything below rewrites what is inside it.
  const fences: string[] = []
  const lifted = text.replace(/```[^\n]*\n?([\s\S]*?)```/g, (_, body: string) => `\u0000${fences.push(body) - 1}\u0000`)
  const strong = /(\*\*|__|~~)(?=\S)([\s\S]*?\S)\1/g
  const star = /\*(?=\S)([\s\S]*?\S)\*/g
  const under = /(^|[^\w])_(?=\S)([\s\S]*?\S)_(?=[^\w]|$)/g
  // A table is only a table when it has a separator row; without one a pipe is just a character.
  const table = /^[ \t]*\|?[\s:|-]*-[\s:|-]*\|[ \t]*$/m.test(lifted)
  return lifted
    .replace(/`([^`\n]*)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]\n]*)\]\([^)]*\)/g, "$1")
    .replace(/<\/?[a-z][^>]*>/gi, " ")
    .replace(/^[ \t]{0,3}(?:#{1,6}|>|[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm, "")
    .replace(/^[ \t]*#{1,6}[ \t]*$/gm, " ")
    .replace(/^[ \t]*(?:[-*_][ \t]*){3,}$/gm, " ")
    .replace(table ? /^[ \t]*\|?[\s:|-]*-[\s:|-]*\|[ \t]*$/gm : /^$/, " ")
    .replace(table ? /\|/g : /^$/, " ")
    .replace(strong, "$2")
    .replace(strong, "$2")
    .replace(star, "$1")
    .replace(star, "$1")
    .replace(under, "$1$2")
    .replace(under, "$1$2")
    .replace(/\u0000(\d+)\u0000/g, (_, index: string) => fences[Number(index)] ?? "")
}

/** A reply's leading quote line (chat/quote.ts) is context, not what the message says. */
const QUOTE_LEAD = /^> \[(?:\\.|[^\]\\\n])*\]\(tock-quote:[^)\s]+\)[ \t]*\n*/
/** A mention reads as what it names: a chat's title, a file's name, a skill's /name. */
const mentionWords = (text: string) =>
  splitMentions(text)
    .map((part) => {
      if (typeof part === "string") return part
      if (part.kind === "channel") return "#" + (app.sessions.find((session) => session.id === part.value)?.meta?.title || "chat")
      if (part.kind === "file") return fileParts(part.value).name
      if (part.kind === "skill") return "/" + part.value
      return part.value
    })
    .join("")
export const plainText = (text: string) => {
  const linked = mentionWords(assistantCitationsToPlainText(text.replace(QUOTE_LEAD, ""))).replace(FILE_LINK, "").replace(/\[([^\]\n]+)\]\(tock-thread:[\w-]+\)/g, "$1").replace(/\[(@[^\]\n]*)(\]\([^)\s]*)?…?$/, "$1").replace(/\[[^\]\n]*(\]\(tock-file:[\w-]*)?…?$/, "")
  const words = flatten(linked).replace(/&(amp|lt|gt|quot|#39);/g, (match) => ENTITIES[match] ?? match).replace(/\s+/g, " ").trim()
  return words || [...text.matchAll(FILE_LINK)].map((match) => match[1]).join(", ")
}

/** A chat's title as words: one line, no markdown. */
export const plainTitle = (title: string | null | undefined) => plainText(title ?? "").replace(/^\[routine:[^\]]*\]\s*/, "")

export const titleOf = (session: Session | undefined) => (session?.id === MAIN_THREAD_ID ? "toast" : undefined) || session?.meta?.title || session?.plainTitle || plainTitle(session?.title) || "New chat"

/** Dev-only: repeats a thread's real entries `copies` times in place, so the perf journey can load a transcript of hundreds of messages without a server round trip per message. */
if (import.meta.env.DEV || import.meta.env.VITE_TOCK_SEED)
  Object.assign(window, {
    __tockSeed: (sessionId: string, copies: number) =>
      thread(sessionId, (state) => {
        const base = snapshot(state.entries)
        state.entries = Array.from({ length: copies }, (_, copy) => base.map((entry) => ({ ...entry, id: `${entry.id}~${copy}` }))).flat()
      }),
  })

/** A run is live, or a send is on its way. A send held while offline isn't work yet: the chat stays idle until the server takes it. */
export const isWorking = (state: ThreadState | undefined) =>
  workingNow(state && { run: state.live?.run, pending: state.pending }, app.connection === "open")

/** A file the owner has, as the server lists it (file.list). */
export interface FileRow { readonly id: string; readonly name: string; readonly sessionId: string | null; readonly createdAt: number }
const [fileRows, setFileRows] = createSignal<readonly FileRow[]>([])
let filesAt = -Infinity
/** Every file the owner has, newest first, for the @ menu: fetched when the menu asks, at most once per files-stale window. */
export function fileList(): readonly FileRow[] {
  if (performance.now() - filesAt > behavior.filesStaleMs) {
    filesAt = performance.now()
    void rpc.call("file.list", {}).then(
      (rows) => setFileRows(() => [...rows].sort((a, b) => b.createdAt - a.createdAt)),
      () => (filesAt = -Infinity),
    )
  }
  return fileRows()
}
