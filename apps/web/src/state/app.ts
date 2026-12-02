import * as Schema from "effect/Schema"
import { limits } from "~/lib/limits"
import { MAIN_THREAD_ID } from "@tock/protocol"
import { behavior } from "~/lib/behavior"
import { createSignal, createStore, reconcile, snapshot } from "solid-js"
import { decodeEach, Entries, EntryRecord as EntrySchema, FileRows, SessionList as SessionListSchema, ThreadRow } from "@tock/protocol"
import type { AssistantMessage, EntryRecord, LiveState, OlderSettled, QueuedSend, SessionSnapshot, SessionStream, SessionSummary, StepRecord, StepsById, ThreadMeta } from "@tock/protocol"
import type { ChatStatus } from "../lib/status"
import { hasPendingAsk } from "../chat/items"
import { idb } from "../lib/idb"
import { RequestError, socket, type ConnectionState } from "../lib/socket"
import { addNote, needsNote } from "./notes"
import { dropPlaced, settleQueue, type Pending } from "@tock/client/tock/pending"
import { chatStatus, isWorking as workingNow } from "@tock/client/tock/status"
import { mergeSessions, olderLoaded } from "./sessions"
import { observeThread, observeThreads, threadRunEnded } from "../shell/thread-notifications"
import { announce } from "../shell/announce"
import { authorOf, excerpt, parseQuote } from "../chat/quote"
import { fileParts, splitMentions } from "@tock/protocol"
import { assistantCitationsToPlainText } from "@tock/client/shared/assistantCitations"

const LIVE_DOC = "pi.live"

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

const saved = (entries: readonly EntryRecord[], message: AssistantMessage) =>
  message.timestamp !== undefined && entries.some((entry) => (entry.model ?? []).some((m) => m.role === "assistant" && m.timestamp === message.timestamp))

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
 * store write, and each read walked the whole transcript (`hasPendingAsk`) to answer it (t3code keeps thread status on
 * the thread's own atom, never a list-level scan).
 */
const statusNow = (session: Session, state: ThreadState | undefined): ChatStatus =>
  chatStatus({ needs: session.needs, asks: state?.fresh === true && hasPendingAsk(state.entries), working: isWorking(state), error: state?.error })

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
interface CachedThread { readonly entries: EntryRecord[]; readonly stream: SessionStream | null }

/**
 * The transcript as the wire sent it. The store wraps every entry in a proxy, which IndexedDB cannot structure-clone, so
 * the cache is written from this mirror instead of a store walk (which would also copy the whole chat per turn end).
 */
const wireEntries = new Map<string, EntryRecord[]>()

/** The transcript is cached per chat for the next cold open, written once the run is idle rather than on every streamed delta. */
function withEntries(sessionId: string, state: ThreadState, entries: readonly EntryRecord[]) {
  state.entries = [...entries]
  wireEntries.set(sessionId, [...entries])
  state.fresh = true
  if (state.parting && saved(entries, state.parting)) state.parting = null
  state.pending = dropPlaced(state.pending)
  if (state.live?.run === undefined) cacheThread(sessionId)
}

/**
 * Entries only ever append (pi never rewrites one), so an arriving entry is pushed; the tail is checked first so a
 * snapshot that crossed a frame does not duplicate the newest one.
 */
function appendEntries(sessionId: string, state: ThreadState, incoming: readonly EntryRecord[]) {
  const wire = wireEntries.get(sessionId)
  let moved = false
  for (const entry of incoming) {
    let held = false
    for (let at = state.entries.length - 1, left = 8; at >= 0 && left > 0; at--, left--) if (state.entries[at]!.id === entry.id) { held = true; break }
    if (held) continue
    state.entries.push(entry)
    wire?.push(entry)
    moved = true
  }
  if (moved) state.pending = dropPlaced(state.pending)
}

/** Stores a settled chat's transcript and stream position, from the wire's own arrays so nothing has to be cloned. */
function cacheThread(sessionId: string) {
  const state = app.threads[sessionId]
  const entries = wireEntries.get(sessionId)
  if (!state || !entries || state.live?.run !== undefined) return
  const stream = state.stream
  void idb.put("threads", sessionId, { entries, stream: stream ? { streamId: stream.streamId, seq: stream.seq } : null } satisfies CachedThread)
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
  if (dropped.length === 0) return
  for (const id of dropped) {
    recent.splice(recent.indexOf(id), 1)
    wireEntries.delete(id)
  }
  setApp((s) => {
    for (const id of dropped) delete s.threads[id]
  })
}

const isQueue = (value: unknown): value is QueuedSend[] =>
  Array.isArray(value) && value.every((send) => isRecord(send) && typeof send.operationId === "string" && typeof send.text === "string")

function upsertSession(next: Session) {
  setApp((s) => {
    reconcile([next, ...snapshot(s.sessions).filter((session) => session.id !== next.id)], "id")(s.sessions)
  })
  void idb.put("sessions", "list", snapshot(app.sessions))
}

socket.onState((connection) => {
  setApp((s) => {
    s.connection = connection
  })
  // A new socket carries no chat: the durable object attaches the streamed chat on each subscribe, so a reconnect
  // re-attaches instead of assuming the old attachment survived.
  if (connection !== "open") return void (attached = null)
  attached = null
  void refreshSessions()
  if (!app.owner)
    void socket
      .request<{ email: string; name: string }>("owner.get")
      .then((owner) => setApp((s) => void (s.owner = owner)))
      .catch(() => undefined)
  const open = openChat()
  const waiting = Object.keys(app.threads).filter((sessionId) => sessionId !== open && app.threads[sessionId]!.pending.length > 0)
  void Promise.all([...(open ? [subscribe(open)] : []), ...waiting.map(reload)]).then(flushOutbox)
})

/**
 * A frame's worth of change for one chat: the entries that arrived, the documents that changed, the step records, and
 * the run's own state. Everything a frame touches lands in one store write (t3code's batching: one projection update per
 * event, one notify per frame), so a streaming reply renders and lays out once per frame instead of once per token.
 */
interface LiveFrame {
  entries: EntryRecord[]
  docs: Record<string, unknown>
  steps: StepRecord[]
  stream: SessionStream | null
  gap: boolean
}

const frames = new Map<string, LiveFrame>()
let flushing = false

function frameFor(sessionId: string): LiveFrame {
  let frame = frames.get(sessionId)
  if (!frame) frames.set(sessionId, (frame = { entries: [], docs: {}, steps: [], stream: null, gap: false }))
  return frame
}

function scheduleFlush() {
  if (flushing) return
  flushing = true
  if (document.hidden) queueMicrotask(applyFrames)
  // t3code: one store write per frame, no extra wait, so a token reaches the reveal on the very next frame.
  else requestAnimationFrame(applyFrames)
}

function applyFrames() {
  flushing = false
  if (frames.size === 0) return
  const batch = [...frames]
  frames.clear()
  const gaps: string[] = []
  const settled: string[] = []
  setApp((s) => {
    for (const [sessionId, frame] of batch) {
      const state = (s.threads[sessionId] ??= blank())
      if (frame.gap) {
        gaps.push(sessionId)
        continue
      }
      for (const step of frame.steps) (state.steps as Record<string, StepRecord>)[step.id] = step
      const leaving = state.live?.generation?.message
      if (LIVE_DOC in frame.docs) state.live = (isRecord(frame.docs[LIVE_DOC]) ? frame.docs[LIVE_DOC] : null) as LiveState | null
      if (frame.stream) state.stream = frame.stream
      appendEntries(sessionId, state, frame.entries)
      // The message that just finished stays until its entry lands, even when the next one is already streaming: dropping
      // it in between took the run's first steps out of the work log for a frame, which re-keyed and collapsed the group.
      const streaming = state.live?.generation?.message
      if (leaving && leaving.timestamp !== streaming?.timestamp && !saved(state.entries, leaving)) state.parting = leaving
      if (state.parting && (saved(state.entries, state.parting) || state.parting.timestamp === streaming?.timestamp)) state.parting = null
      if (frame.entries.length || LIVE_DOC in frame.docs) {
        state.phase = "ready"
        const failure = state.live?.runFailure && state.live.runFailure.reason !== "aborted" ? (state.live.runFailure.detail ?? state.live.runFailure.reason) : undefined
        if (failure) state.error = failure
        if (state.live?.run === undefined) {
          state.pending = dropPlaced(state.pending)
          settled.push(sessionId)
        }
      }
      markSession(s, sessionId)
    }
  })
  // A gap (a dropped frame, or a durable object that restarted its stream) is repaired by one snapshot, never by
  // re-reading history per token.
  for (const sessionId of gaps) void subscribe(sessionId, { force: true })
  // One IndexedDB write per settled chat (not per frame): the next cold open paints from it and resumes by cursor.
  for (const sessionId of settled) cacheThread(sessionId)
  // The read cursor moves once a second at most, off the frame's own write: it was three more store writes per token.
  const open = openChat()
  if (open && frames.size === 0 && !gaps.includes(open)) markRead(open, false)
}

/** Merges server metadata into a known chat (rename, glyph, read cursor); an unknown chat means the list is stale. */
function setMeta(threadId: string, meta: Partial<ThreadMeta>) {
  if (!app.sessions.some((session) => session.id === threadId)) return void refreshSessions()
  setApp((s) => {
    const target = s.sessions.find((session) => session.id === threadId) as { meta: ThreadMeta } | undefined
    if (!target) return
    target.meta = { ...noMeta, ...snapshot(target.meta), ...meta }
    markSession(s, threadId)
  })
  void idb.put("sessions", "list", snapshot(app.sessions))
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
  void socket
    .request<{ meta: ThreadMeta | null }>("thread.read", { threadId: sessionId, at })
    .then((result) => result.meta && setMeta(sessionId, result.meta))
    .catch(() => undefined)
    .finally(() => reading.delete(sessionId))
}

document.addEventListener("visibilitychange", () => {
  const open = openChat()
  if (open) markRead(open)
})

socket.onEvent(({ event, payload }) => {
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
  if (event === "session.delta") {
    const streamId = typeof payload.streamId === "string" ? payload.streamId : null
    const seq = typeof payload.seq === "number" ? payload.seq : -1
    const frame = frameFor(sessionId)
    // The base is the snapshot, or the previous frame in this same batch: a hole in the sequence means this socket cannot
    // catch up by applying it, so the chat resyncs once instead of rendering a partial turn.
    const base = frame.stream ?? app.threads[sessionId]?.stream
    if (!base || !streamId || seq !== base.seq + 1 || streamId !== base.streamId) {
      if (base) frame.gap = true
      return scheduleFlush()
    }
    frame.stream = { streamId, seq }
    frame.entries.push(...decodeEach(EntrySchema)(payload.entries).items)
    if (isRecord(payload.docs)) Object.assign(frame.docs, payload.docs)
    return scheduleFlush()
  }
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
  if (event === "session.steps" && Array.isArray(payload.steps)) {
    frameFor(sessionId).steps.push(...(payload.steps as StepRecord[]))
    return scheduleFlush()
  }
  if (event === "session.status" && typeof payload.busy === "boolean") {
    // The run's flag rides the chat's own write: the frame after this event carries the new pi.live and one write
    // settles busy, status and the transcript together.
    scheduleFlush()
    const busy = payload.busy
    // The run's end is the event that answers the row, so the row is written here: a chat that is not open has no frame
    // coming, and a failing session.list used to leave its "Working" flag up until the next successful refresh.
    setApp((s) => {
      const known = s.sessions.find((session) => session.id === sessionId)
      if (!known) return
      if (known.busy !== busy) known.busy = busy
      const status = statusNow(known, s.threads[sessionId])
      if (known.status !== status) known.status = status
    })
    if (busy) observeThread(sessionId)
    if (!payload.busy) {
      const failure = isRecord(payload.failure) ? (payload.failure as unknown as LiveState["runFailure"]) : undefined
      markRead(sessionId)
      void refreshSessions().then(() => noteFinished(sessionId, failure))
    }
    return
  }
  if (event === "chat.queue" && isQueue(payload.queued)) {
    const queued = payload.queued
    return thread(sessionId, (state) => void (state.pending = settleQueue(state.pending, queued)))
  }
  if (event === "session.error" && typeof payload.error === "string") {
    const error = payload.error
    announce(`Error: ${error}`)
    thread(sessionId, (state) => {
      state.error = error
    })
  }
})

export async function boot() {
  const cached = decodeEach(ThreadRow)(await idb.get<unknown>("sessions", "list")).items as Session[]
  if (cached?.length && !app.sessionsLoaded)
    setApp((s) => {
      s.sessions = cached.map((session) => ({ ...session, status: session.status ?? "idle", meta: { ...noMeta, ...session.meta } }))
      for (const session of s.sessions) markSession(s, session.id)
      // A cached list is a list: the shell opens on it while the server's copy is on its way.
      s.sessionsLoaded = true
    })
  await flushOutbox()
  socket.start()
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
    const list = await socket.decoded(SessionListSchema, "session.list")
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
  threadRunEnded(sessionId, failure)
  if (failure?.reason === "aborted") return
  const named = titleOf(app.sessions.find((item) => item.id === sessionId))
  announce(failure ? `Run failed in ${named}: ${failure.detail ?? failure.reason}` : `${named}: run finished`)
  if (!document.hidden && openChat() === sessionId) return
  const session = app.sessions.find((item) => item.id === sessionId)
  const title = titleOf(session)
  const body = failure ? (failure.detail ?? failure.reason) : plainText(session?.preview ?? "") || "Finished"
  addNote({ id: `turn:${sessionId}:${session?.updatedAt ?? Date.now()}`, chat: sessionId, tone: failure ? "failed" : "done", title, body })
}

async function reload(sessionId: string) {
  try {
    const entries = await socket.decoded(Entries, "session.messages", { sessionId })
    thread(sessionId, (state) => {
      withEntries(sessionId, state, entries)
      // The run is over and these are the server's entries: a reply that never got saved (stopped empty) stops showing.
      if (!state.live?.generation) state.parting = null
    })
    markRead(sessionId)
  } catch {
    return
  }
}

async function warm(sessionId: string) {
  touch(sessionId)
  if (app.threads[sessionId]) return
  const cached = await idb.get<CachedThread | EntryRecord[]>("threads", sessionId)
  const entries = decodeEach(EntrySchema)(Array.isArray(cached) ? cached : cached?.entries).items
  const stream = Array.isArray(cached) || !cached ? null : (cached.stream ?? null)
  thread(sessionId, (state) => {
    if (!entries?.length || state.entries.length > 0) return
    state.entries = [...entries]
    wireEntries.set(sessionId, [...entries])
    state.stream = stream
    state.phase = "ready"
  })
}

/**
 * Loads a chat ahead of opening it (hover intent) without subscribing: the server streams one chat per socket, and
 * subscribing is what opening a chat means, so a preview neither marks it read nor steals the open chat's stream.
 */
export async function preload(sessionId: string) {
  const known = app.threads[sessionId]?.phase === "ready"
  // The local cache and the server are asked at once: the cache only fills the view if the server hasn't yet.
  void warm(sessionId)
  if (known) return
  try {
    const entries = await socket.decoded(Entries, "session.messages", { sessionId })
    thread(sessionId, (state) => {
      withEntries(sessionId, state, entries)
      state.phase = "ready"
    })
  } catch {
    return
  }
}

/** The chat this socket streams: a durable object attaches one chat per socket, so a second open of the same chat is a no-op. */
let attached: string | null = null
const subscribing = new Map<string, Promise<void>>()

/**
 * Opens a chat: makes it the one chat this socket streams, from the cursor the client already holds. Concurrent callers
 * share the request (a route change and a socket re-open used to race two full snapshots), and a chat already streaming
 * into a ready thread costs nothing at all.
 */
export function subscribe(sessionId: string, options: { force?: boolean } = {}): Promise<void> {
  const running = subscribing.get(sessionId)
  if (running) return running
  if (!options.force && attached === sessionId && socket.state === "open" && app.threads[sessionId]?.phase === "ready") return Promise.resolve()
  const stream = options.force ? undefined : app.threads[sessionId]?.stream
  const opened = load(sessionId, stream ?? undefined).finally(() => subscribing.delete(sessionId))
  subscribing.set(sessionId, opened)
  return opened
}

async function load(sessionId: string, stream: SessionStream | undefined) {
  const meta = app.sessions.find((session) => session.id === sessionId)?.meta
  thread(sessionId, (state) => void (state.readFrom = meta?.unread && meta.readAt > 0 ? meta.readAt : null))
  // Never wait on IndexedDB before asking the server (it cost about half a second per open): both start now, and the cache only
  // paints if it lands first (warm writes only into an empty thread).
  void warm(sessionId)
  try {
    const result = await socket.request<SessionSnapshot>("chat.subscribe", { sessionId, ...(stream ? { streamId: stream.streamId, seq: stream.seq } : {}) })
    attached = sessionId
    thread(sessionId, (state) => {
      // Live frames reach only the socket watching this chat, so a run that ended while another chat was open never
      // cleared it here: the subscribe reply's pi.live is the truth on (re)open.
      state.stream = { streamId: result.streamId, seq: result.seq }
      state.live = result.live ?? null
      if (!state.live?.generation) state.parting = null
      if (!result.unchanged) withEntries(sessionId, state, decodeEach(EntrySchema)(result.messages).items)
      state.pending = settleQueue(state.pending, result.queued ?? [])
      state.steps = { ...state.steps, ...result.steps }
      state.phase = "ready"
    })
    markRead(sessionId)
  } catch (cause) {
    if (attached === sessionId) attached = null
    if (cause instanceof Error && "code" in cause && cause.code === "disconnected") return
    thread(sessionId, (state) => void (state.phase = "missing"))
  }
}

export async function send(sessionId: string, text: string) {
  const item: Pending = { id: crypto.randomUUID(), text, status: "sending" }
  thread(sessionId, (state) => {
    state.phase = "ready"
    state.pending = [...state.pending, item]
    state.error = null
    state.readFrom = null
  })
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
  const outgoing: Outgoing = { id: item.id, text, sessionId, at: Date.now() }
  await idb.put("outbox", item.id, outgoing)
  await deliver(outgoing)
}

interface Outgoing {
  readonly id: string
  readonly text: string
  readonly sessionId: string
  readonly at: number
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
    const receipt = await socket.request<{ accepted: boolean; queued?: QueuedSend[] }>("chat.send", { sessionId: item.sessionId, text: item.text, operationId: item.id })
    void idb.del("outbox", item.id)
    thread(item.sessionId, (state) => void (state.pending = settleQueue(state.pending, receipt.queued ?? [], { id: item.id, fresh: receipt.accepted })))
  } catch (cause) {
    if (Schema.is(RequestError)(cause) && cause.code === "disconnected") return
    void idb.del("outbox", item.id)
    // t3code: only an acknowledged send replaces its optimistic row, so a failed one leaves, its text goes back to the
    // composer, and the thread's error banner says why.
    const error = (cause instanceof Error && cause.message) || "Failed to send message."
    thread(item.sessionId, (state) => {
      state.pending = state.pending.filter((entry) => entry.id !== item.id)
      state.error = error
    })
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
    thread(item.sessionId, (next) => {
      if (!next.pending.some((entry) => entry.id === item.id)) next.pending = [...next.pending, { id: item.id, text: item.text, status: "sending" }]
      if (next.phase === "loading" && next.entries.length === 0) next.phase = "ready"
    })
    if (socket.state === "open") void deliver(item)
  }
}

/** t3code's setThreadError(threadId, null): the banner's dismiss. */
export const clearError = (sessionId: string) => thread(sessionId, (state) => void (state.error = null))

export async function answerAsk(sessionId: string, answer: string) {
  try {
    await socket.request("ask.answer", { sessionId, answer })
  } catch (cause) {
    thread(sessionId, (state) => {
      state.error = cause instanceof Error ? cause.message : "Answer not sent. Check your connection and answer again."
    })
  }
}

export async function abort(sessionId: string) {
  try {
    const result = await socket.request<{ queued?: QueuedSend[] }>("chat.abort", { sessionId })
    // The aborted turn arrives as entries like any other, and the run-end status settles it: no re-read of the chat.
    thread(sessionId, (state) => void (state.pending = settleQueue(state.pending, result.queued ?? [])))
  } catch {
    return
  }
}

/** t3code's cancelQueuedRun: the server drops the send from the chat's inbox, and its reply settles the queue. */
export async function cancelQueued(sessionId: string, operationId: string) {
  try {
    const result = await socket.request<{ queued?: QueuedSend[] }>("chat.abort", { sessionId, operationId })
    thread(sessionId, (state) => void (state.pending = settleQueue(state.pending, result.queued ?? [])))
  } catch {
    return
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
    const result = await socket.request<{ meta: ThreadMeta }>("thread.update", { threadId, ...patch })
    apply(result.meta)
  } catch {
    apply(prior, true)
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
    const lines = linesOf(await socket.decoded(Entries, "session.messages", { sessionId }))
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
    await socket.request("thread.delete", { threadId })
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
    void socket.decoded(FileRows, "file.list").then(
      (rows) => setFileRows(() => [...rows].sort((a, b) => b.createdAt - a.createdAt)),
      () => (filesAt = -Infinity),
    )
  }
  return fileRows()
}
