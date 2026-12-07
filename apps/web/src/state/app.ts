import * as Cause from "effect/Cause"
import * as Clock from "effect/Clock"
import * as Effect from "effect/Effect"
import * as FiberHandle from "effect/FiberHandle"
import * as FiberMap from "effect/FiberMap"
import * as Queue from "effect/Queue"
import * as Schedule from "effect/Schedule"
import * as Schema from "effect/Schema"
import * as Scope from "effect/Scope"
import * as Semaphore from "effect/Semaphore"
import * as Stream from "effect/Stream"
import * as SubscriptionRef from "effect/SubscriptionRef"
import { createSignal, createStore, reconcile, snapshot } from "solid-js"
import {
  decodeEach,
  EntryRecord as EntrySchema,
  fileParts,
  MAIN_THREAD_ID,
  splitMentions,
  ThreadRow,
  type AppEvent,
  type AssistantMessage,
  type EntryRecord,
  type LiveState,
  type PayloadOf,
  type SessionStream,
  type SessionSummary,
  type StepsById,
  type ThreadMeta,
} from "@tock/protocol"
import { assistantCitationsToPlainText } from "@tock/client/shared/assistantCitations"
import { applyLocalEvent, applyServerEvent, initialChatState, liveView, partingAnswer, pendingSends, type ChatState } from "@tock/client/state/chat"
import type { Pending } from "@tock/client/tock/pending"
import { chatStatus, isWorking as workingNow } from "@tock/client/tock/status"
import { toast } from "~/components/ui/toast"
import { behavior } from "~/lib/behavior"
import { idb } from "~/lib/idb"
import { limits } from "~/lib/limits"
import { RequestError, rpc, type ConnectionState } from "~/lib/rpc"
import type { ChatStatus } from "~/lib/status"
import { formatSessionVisualContext } from "~/openui/visual-context"
import { announce } from "~/lib/announce"
import { receiveSurfaceUpdate } from "~/surface/store"
import { mergeSessions } from "./sessions"
import { emitUiEvent } from "./ui-events"
import { receiveArtifactUpdate, receiveDeliverablePublished, receiveTaskUpdate, receiveWorkspaceUpdate, refreshWorkspace } from "./workspace"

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
  /** Sends the server placed into the transcript: operationId -> entryId. */
  placed: Readonly<Record<string, string>>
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

export const noMeta: ThreadMeta = {
  title: null,
  titleSource: null,
  icon: null,
  tone: null,
  readAt: 0,
  pinned: false,
  pinnedAt: null,
  archived: false,
  settledAt: null,
  unread: false,
  folder: null,
  snoozedUntil: null,
}

const ordered = (sessions: Session[]) => sessions.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))

interface AppState {
  /** Who is signed in, from the server's auth (Cloudflare Access email, or the dev owner). */
  owner: { email: string; name: string } | null
  connection: ConnectionState
  sessionsLoaded: boolean
  sessions: Session[]
  threads: Record<string, ThreadState>
}

const blank = (): ThreadState => ({
  phase: "loading",
  entries: [],
  live: null,
  pending: [],
  error: null,
  stream: null,
  steps: {},
  placed: {},
  fresh: false,
  readFrom: null,
  parting: null,
})

export const [app, setApp] = createStore<AppState>({
  owner: null,
  connection: "connecting",
  sessionsLoaded: false,
  sessions: [],
  threads: {},
})

const toRequestError = (cause: unknown): RequestError =>
  Schema.is(RequestError)(cause)
    ? cause
    : new RequestError({ code: "failed", message: cause instanceof Error ? cause.message : String(cause) })

/** App-lifetime Effect scope owning state fibers, debounced persistence, read throttling, and FIFO outbox delivery. */
const appScope = Scope.makeUnsafe()
const listHandle = Effect.runSync(FiberHandle.make<void, never>().pipe(Scope.provide(appScope)))
const readDelayFibers = Effect.runSync(FiberMap.make<string, void, never>().pipe(Scope.provide(appScope)))
const readInFlightFibers = Effect.runSync(FiberMap.make<string, void, never>().pipe(Scope.provide(appScope)))
const sessionsSaveQueue = Effect.runSync(Queue.unbounded<void>())

const LIST_RETRY_SCHEDULE = Schedule.min([
  Schedule.exponential("1 second"),
  Schedule.spaced("30 seconds"),
]).pipe(Schedule.jittered)

// Debounced IndexedDB persistence for the session list (replaces manual sessionsSaveTimer).
Effect.runFork(
  Stream.fromQueue(sessionsSaveQueue).pipe(
    Stream.debounce("300 millis"),
    Stream.runForEach(() => Effect.sync(() => void idb.put("sessions", "list", snapshot(app.sessions)))),
  ),
)

const saveSessionsSoon = (): void => {
  Effect.runSync(Queue.offer(sessionsSaveQueue, undefined))
}

/**
 * One chat's status, written beside the chat instead of derived on every read: a sidebar of N chats read it N times per
 * store write (t3code keeps thread status on the thread's own atom, never a list-level scan). Whether it waits on you is
 * the server's pending ask on the row, so it never depends on the transcript having been opened.
 */
const statusNow = (session: Session, state: ThreadState | undefined): ChatStatus =>
  chatStatus({ needs: session.needs, working: session.busy || isWorking(state), error: state?.error })

/** The status and the busy flag a chat's row reads: written in the same store write as the thread change that caused it. */
function markSession(s: AppState, sessionId: string) {
  const session = s.sessions.find((item) => item.id === sessionId)
  if (!session) return
  const state = s.threads[sessionId]
  const busy = state?.live?.run !== undefined || (!fresh.has(sessionId) && state?.live === null && session.busy)
  if (session.busy !== busy) session.busy = busy
  const status = statusNow(session, state)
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
interface CachedThread {
  readonly entries: readonly EntryRecord[]
  readonly stream: SessionStream | null
}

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

function upsertSession(next: Session) {
  setApp((s) => {
    reconcile([next, ...snapshot(s.sessions).filter((session) => session.id !== next.id)], "id")(s.sessions)
  })
  saveSessionsSoon()
}

// React to ConnectionState transitions via SubscriptionRef.changes instead of manual callback sets.
Effect.runFork(
  SubscriptionRef.changes(rpc.stateRef).pipe(
    Stream.drop(1),
    Stream.runForEach((connection) =>
      Effect.sync(() => {
        setApp((s) => {
          s.connection = connection
          for (const session of s.sessions) markSession(s, session.id)
        })
        if (connection !== "open") return
        void refreshSessions()
        void refreshWorkspace()
        if (!app.owner) {
          void rpc
            .call("owner.get", {})
            .then((owner) => setApp((s) => void (s.owner = owner)))
            .catch(() => undefined)
        }
        const open = openChat()
        if (open && !streams.has(open)) void subscribe(open)
        void flushOutbox()
      }).pipe(
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) => Effect.logError("[app] connection transition failed", cause),
        ),
      ),
    ),
  ),
)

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

/**
 * The open, visible chat reports how far you have read: the newest message timestamp it shows. The server keeps the
 * one cursor every tab, the sidebar dot and notifications derive from, and only ever moves it forward. A frame may ask
 * for it at most once per read window (`immediate` skips the wait, for an open or a run that just ended).
 */
function markRead(sessionId: string, immediate = true) {
  if (document.hidden || openChat() !== sessionId) return
  if (!immediate) {
    Effect.runFork(
      FiberMap.run(
        readDelayFibers,
        sessionId,
        Effect.sleep(`${behavior.readMinMs} millis`).pipe(Effect.andThen(Effect.sync(() => markRead(sessionId, true)))),
        { onlyIfMissing: true },
      ),
    )
    return
  }
  const session = app.sessions.find((item) => item.id === sessionId)
  const at = newestAt(app.threads[sessionId]?.entries ?? [])
  if (!session || at === 0 || (!session.meta.unread && at <= session.meta.readAt)) return
  setMeta(sessionId, { unread: false, readAt: Math.max(session.meta.readAt, at) })
  Effect.runFork(
    FiberMap.run(
      readInFlightFibers,
      sessionId,
      Effect.tryPromise({
        try: () => rpc.call("thread.read", { threadId: sessionId, at }),
        catch: toRequestError,
      }).pipe(
        Effect.tap((result) => Effect.sync(() => result.meta && setMeta(sessionId, result.meta))),
        Effect.ignore,
      ),
      { onlyIfMissing: true },
    ),
  )
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      // If a rAF flush was queued right before tab hide, browsers suspend rAF: flush via microtask immediately.
      if (flushRafId !== 0) {
        cancelAnimationFrame(flushRafId)
        flushRafId = 0
        queueMicrotask(flushChats)
      }
      return
    }
    const open = openChat()
    if (open) markRead(open)
  })
}

function handleAppEvent(ev: AppEvent): void {
  switch (ev.event) {
    case "surface.updated":
      receiveSurfaceUpdate(ev.payload)
      return
    case "thread.meta":
      setMeta(ev.payload.threadId, ev.payload.meta)
      markRead(ev.payload.threadId)
      return
    case "thread.created":
      void refreshSessions()
      return
    case "threads.settled": {
      const items = (ev.payload as { settled?: readonly { threadId: string; settledAt: number | null }[] } | null)?.settled
      if (Array.isArray(items)) {
        for (const item of items) setMeta(item.threadId, { archived: true, settledAt: item.settledAt })
      }
      return
    }
    case "task.updated":
      receiveTaskUpdate(ev.payload)
      return
    case "deliverable.published":
      receiveDeliverablePublished(ev.payload)
      return
    case "workspace.updated":
      receiveWorkspaceUpdate(ev.payload)
      return
    case "artifact.updated":
      receiveArtifactUpdate(ev.payload)
      return
    case "domain.changed": {
      const { domain, action, id } = ev.payload
      if (domain === "threads") {
        if (action === "delete" && id) {
          streams.get(id)?.()
          streams.delete(id)
          chats.delete(id)
          setApp((s) => {
            const idx = s.sessions.findIndex((session) => session.id === id)
            if (idx >= 0) s.sessions.splice(idx, 1)
            delete s.threads[id]
          })
          saveSessionsSoon()
          void idb.del("threads", id)
          return
        }
        if (!id || action === "refresh" || !app.sessions.some((session) => session.id === id)) {
          void refreshSessions()
        }
        return
      }
      if (domain === "files") {
        invalidateFileList()
      }
      return
    }
    case "notification.push": {
      const p = ev.payload as { title?: string; body?: string; urgency?: string } | null
      if (p?.title) {
        toast({
          type: p.urgency === "urgent" ? "warning" : "info",
          title: p.title,
          ...(p.body ? { description: p.body } : {}),
        })
      }
      return
    }
    case "notification.digest": {
      const p = ev.payload as { count?: number } | null
      if (typeof p?.count === "number" && p.count > 0) {
        toast({ type: "info", title: `${p.count} new notification${p.count === 1 ? "" : "s"}` })
      }
      return
    }
    case "mcp.failure": {
      const p = ev.payload as { server?: string; error?: string } | null
      toast({
        type: "error",
        title: p?.server ? `MCP error (${p.server})` : "MCP connection error",
        ...(p?.error ? { description: p.error } : {}),
      })
      return
    }
    case "session.needs": {
      const { sessionId, needs, needsKind } = ev.payload
      if (!app.sessions.some((session) => session.id === sessionId)) void refreshSessions()
      setApp((s) => {
        const known = s.sessions.find((session) => session.id === sessionId)
        if (!known) return
        Object.assign(known, { needs, needsKind })
        markSession(s, sessionId)
      })
      return
    }
    case "session.status": {
      const { sessionId, busy, failure, failureHint } = ev.payload
      const exists = app.sessions.some((session) => session.id === sessionId)
      if (!exists) void refreshSessions()
      // Never clobber `chats` live state out-of-band here; resync the stream if it drifted from server truth.
      const driftedIdle = !busy && chats.get(sessionId)?.live?.run !== undefined
      setApp((s) => {
        const known = s.sessions.find((session) => session.id === sessionId)
        if (!known) return
        if (known.busy !== busy) known.busy = busy
        const status = statusNow(known, s.threads[sessionId])
        if (known.status !== status) known.status = status
      })
      if (driftedIdle) {
        streamChat(sessionId, true)
      } else if (busy && openChat() === sessionId && !streams.has(sessionId)) {
        void subscribe(sessionId)
      }
      if (!busy) {
        markRead(sessionId)
        void refreshSessions().then(() => noteFinished(sessionId, failure, failureHint))
      }
      return
    }
    case "session.error": {
      const { sessionId, error } = ev.payload
      announce(`Error: ${error}`)
      toast({ type: "error", title: titleOf(app.sessions.find((item) => item.id === sessionId)), description: error })
      if (chats.has(sessionId) || openChat() === sessionId) {
        const current = chatOf(sessionId)
        chats.set(sessionId, { ...current, error })
        markChatDirty(sessionId)
      }
      return
    }
  }
}

// Single typed consumer of the shared `events.subscribe` PubSub.
Effect.runFork(
  Stream.fromPubSub(rpc.appEvents).pipe(
    Stream.runForEach((ev) =>
      Effect.sync(() => handleAppEvent(ev)).pipe(
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) => Effect.logError(`[app] handleAppEvent(${ev.event}) failed`, cause),
        ),
      ),
    ),
  ),
)

let sessionsFromServer = false

export async function boot() {
  // Start the RPC transport immediately — never block socket dial on IndexedDB reads.
  rpc.start()

  const bootActiveId =
    openChat() ?? (typeof location !== "undefined" ? location.pathname.match(/^\/t\/([^/?#]+)/)?.[1] : undefined)

  // Single-TX IDB boot snapshot (sessions + active thread tail + outbox) in Dedicated Worker.
  void idb.bootSnapshot<unknown, Outgoing, EntryRecord>(bootActiveId).then((snap) => {
    const cached = decodeEach(ThreadRow)(snap.sessions).items as Session[]
    if (cached?.length && !sessionsFromServer) {
      setApp((s) => {
        if (sessionsFromServer) return
        s.sessions = cached.map((session) => ({ ...session, status: session.status ?? "idle", meta: { ...noMeta, ...session.meta } }))
        for (const session of s.sessions) markSession(s, session.id)
        // A cached list is a list: the shell opens on it while the server's RPC copy is on its way.
        s.sessionsLoaded = true
      })
    }
    if (snap.activeThread && snap.activeThread.entries.length > 0 && !warmCache.has(snap.activeThread.sessionId)) {
      const entries = decodeEach(EntrySchema)(snap.activeThread.entries).items
      if (entries.length > 0) {
        // Cache Completeness Invariant: only attach a resumable stream cursor when we hold the complete thread.
        const total = snap.activeThread.meta?.count ?? entries.length
        const isComplete = entries.length >= total
        rememberWarm(snap.activeThread.sessionId, {
          entries,
          stream: isComplete ? (snap.activeThread.meta?.stream ?? null) : null,
        })
      }
    }
    if (snap.outbox.length > 0) {
      for (const item of [...snap.outbox].sort((a, b) => (a.at ?? 0) - (b.at ?? 0))) {
        chats.set(item.sessionId, applyLocalEvent(chatOf(item.sessionId), { type: "send", operationId: item.id, text: item.text, at: item.at }))
        markChatDirty(item.sessionId)
        if (rpc.state === "open") enqueueOutbox(item)
      }
    }
  })

  // Hydrate up to 64 cached transcripts from IndexedDB in background so channel switches are 0ms synchronous.
  void idb.entries<CachedThread | EntryRecord[]>("threads", WARM_CACHE_MAX).then((rows) => {
    for (const [id, raw] of rows) {
      const entries = decodeEach(EntrySchema)(Array.isArray(raw) ? raw : raw?.entries).items
      if (entries.length === 0) continue
      const stream = Array.isArray(raw) || !raw ? null : (raw.stream ?? null)
      const existing = warmCache.get(id)
      if (existing && existing.entries.length >= entries.length && existing.stream !== null) continue
      rememberWarm(id, { entries, stream })
    }
  })
}

const fetchSessionsOnce: Effect.Effect<void, RequestError> = Effect.gen(function* () {
  const asked = yield* Clock.currentTimeMillis
  const list = yield* Effect.tryPromise({
    try: () => rpc.call("session.list", {}),
    catch: toRequestError,
  })
  const fromServer = list.threads.map((session) => ({
    ...session,
    busy: Boolean(session.busy),
    status: "idle" as const,
    plainTitle: plainTitle(session.title),
    meta: { ...noMeta, ...session.meta },
  }))
  sessionsFromServer = true
  const drifted: string[] = []
  for (const session of fromServer) {
    if (!session.busy && chats.get(session.id)?.live?.run !== undefined) {
      drifted.push(session.id)
    }
  }
  const sessions = ordered(mergeSessions(fromServer, snapshot(app.sessions), asked, (id) => (app.threads[id]?.pending.length ?? 0) > 0))
  for (const session of sessions) session.status = statusNow(session, app.threads[session.id])
  setApp((s) => {
    reconcile(sessions, "id")(s.sessions)
    s.sessionsLoaded = true
  })
  void idb.putSessions(sessions)
  for (const sessionId of drifted) streamChat(sessionId, true)
})

export function refreshSessions(): Promise<void> {
  const withFallback: Effect.Effect<void> = fetchSessionsOnce.pipe(
    Effect.tapError(() =>
      Effect.sync(() => {
        if (app.sessions.length > 0) setApp((s) => void (s.sessionsLoaded = true))
      }),
    ),
    Effect.retry(LIST_RETRY_SCHEDULE),
    Effect.ignore,
  )
  return Effect.runPromise(
    FiberHandle.run(listHandle, withFallback).pipe(Effect.flatMap(() => FiberHandle.join(listHandle)), Effect.ignore),
  )
}

/** A run that ends while you look elsewhere is announced; failures always surface an immediate error toast. */
function noteFinished(sessionId: string, failure: LiveState["runFailure"], failureHint?: string) {
  if (failure?.reason === "aborted") return
  const named = titleOf(app.sessions.find((item) => item.id === sessionId))
  if (failure) {
    const detail = failureHint ?? failure.detail ?? failure.reason
    announce(`Run failed in ${named}: ${detail}`)
    toast({ type: "error", title: `Run failed in ${named}`, description: detail })
    return
  }
  announce(`${named}: run finished`)
}

/** One chat's projection: the reducer's state, and the stream that feeds it. */
const chats = new Map<string, ChatState>()
const streams = new Map<string, () => void>()
const dirty = new Set<string>()
let flushingChats = false
let flushRafId = 0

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
  if (document.hidden) {
    queueMicrotask(flushChats)
  } else {
    flushRafId = requestAnimationFrame(() => {
      flushRafId = 0
      flushChats()
    })
  }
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
    steps: chat.steps,
    placed: chat.placed,
    fresh: isFresh,
    readFrom: from,
    parting: partingAnswer(chat),
  }
}

function flushChats() {
  flushingChats = false
  if (flushRafId !== 0) {
    cancelAnimationFrame(flushRafId)
    flushRafId = 0
  }
  if (dirty.size === 0) return
  const batch = [...dirty]
  dirty.clear()
  setApp((s) => {
    for (const sessionId of batch) {
      const chat = chats.get(sessionId)
      if (!chat) continue
      try {
        s.threads[sessionId] = project(chat, readFrom.get(sessionId) ?? null, fresh.has(sessionId))
        markSession(s, sessionId)
      } catch (err) {
        console.error(`[app] flushChats(${sessionId}) failed:`, err)
      }
    }
  })
  for (const sessionId of batch) if (chats.get(sessionId)?.live?.run === undefined) cacheThread(sessionId)
  const open = openChat()
  if (open && dirty.size === 0) markRead(open, false)
}

/** A chat painted from the cache as a snapshot at the sequence it was cached at: the server's own snapshot replaces it. */
function paintCached(sessionId: string, entries: readonly EntryRecord[], stream: SessionStream | null, immediate = false) {
  const chat = chatOf(sessionId)
  if (chat.entries.length > 0 || chat.phase === "ready" || chat.live !== null || chat.streamId !== null) return
  const applied = applyServerEvent(chat, {
    type: "snapshot",
    streamId: stream?.streamId ?? "",
    seq: stream?.seq ?? 0,
    entries,
    live: null,
    streaming: null,
    rev: 0,
    steps: [],
    queued: [],
    placed: [],
  })
  const next: ChatState = stream === null ? { ...applied, streamId: null } : applied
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
  if (!options.force) warmSync(sessionId)
  if (!options.force && streams.has(sessionId)) return Promise.resolve()
  const meta = app.sessions.find((session) => session.id === sessionId)?.meta
  readFrom.set(sessionId, meta?.unread && meta.readAt > 0 ? meta.readAt : null)
  streamChat(sessionId, options.force === true)
  return Promise.resolve()
}

function streamChat(sessionId: string, reset: boolean) {
  streams.get(sessionId)?.()
  streams.delete(sessionId)
  if (reset) {
    const prev = chats.get(sessionId)
    chats.set(
      sessionId,
      prev ? { ...initialChatState, entries: prev.entries, phase: prev.phase, sends: prev.sends } : initialChatState,
    )
  } else {
    void warm(sessionId)
  }
  let cancelled = false
  const unsub = rpc.subscribe(
    `chat:${sessionId}`,
    "chat.subscribe",
    () => {
      const state = chatOf(sessionId)
      return state.streamId ? { sessionId, streamId: state.streamId, seq: state.seq } : { sessionId }
    },
    (event) => {
      if (cancelled) return
      const prev = chatOf(sessionId)
      const next = applyServerEvent(prev, event)
      chats.set(sessionId, next)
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
      markChatDirty(sessionId)
    },
  )
  streams.set(sessionId, () => {
    cancelled = true
    unsub()
  })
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
    if ((chats.get(last)?.sends.length ?? 0) === 0) {
      chats.delete(last)
      fresh.delete(last)
      setApp((s) => {
        delete s.threads[last]
        markSession(s, last)
      })
    }
  }
  previewing = sessionId
  streamChat(sessionId, false)
}

interface Outgoing {
  readonly id: string
  readonly text: string
  readonly sessionId: string
  readonly at: number
  readonly visualContext?: string
}

const outboxQueue = Effect.runSync(Queue.unbounded<Outgoing>())
const outboxSem = Semaphore.makeUnsafe(1)
const outboxInQueue = new Set<string>()

function deliverOne(item: Outgoing): Effect.Effect<void> {
  return outboxSem.withPermits(1)(
    Effect.tryPromise({
      try: async () => {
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
          emitUiEvent({ type: "send-failed", sessionId: item.sessionId, text: item.text })
          setApp((s) => {
            markSession(s, item.sessionId)
          })
          void refreshSessions()
          return
        }
        chats.set(item.sessionId, applyLocalEvent(chatOf(item.sessionId), { type: "acked", operationId: item.id, entryId: undefined }))
        markChatDirty(item.sessionId)
      },
      catch: toRequestError,
    }).pipe(
      Effect.catch((cause) =>
        Effect.sync(() => {
          if (cause.code === "disconnected") {
            // If `chat.send` timed out while the socket stayed open, retry outbox delivery once liveness settles.
            if (rpc.state === "open") {
              Effect.runFork(
                Effect.sleep("2 seconds").pipe(
                  Effect.andThen(Effect.sync(() => { if (rpc.state === "open") void flushOutbox() })),
                ),
              )
            }
            return
          }
          void idb.del("outbox", item.id)
          const error = cause.message || "Failed to send message."
          chats.set(item.sessionId, applyLocalEvent(chatOf(item.sessionId), { type: "failed", operationId: item.id, error }))
          markChatDirty(item.sessionId)
          emitUiEvent({ type: "send-failed", sessionId: item.sessionId, text: item.text })
          setApp((s) => {
            markSession(s, item.sessionId)
          })
          void refreshSessions()
        }),
      ),
      Effect.ensuring(Effect.sync(() => void outboxInQueue.delete(item.id))),
    ),
  )
}

// Strict FIFO outbox consumer backed by Effect Queue + Semaphore.
Effect.runFork(Stream.fromQueue(outboxQueue).pipe(Stream.runForEach(deliverOne)))

function enqueueOutbox(item: Outgoing): void {
  if (outboxInQueue.has(item.id)) return
  outboxInQueue.add(item.id)
  Effect.runSync(Queue.offer(outboxQueue, item))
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
  await idb.putOutbox(item.id, outgoing)
  enqueueOutbox(outgoing)
}

/** Sends what the outbox still holds, oldest first. The server dedupes by operationId, so a send it already has is acked again, never doubled. */
async function flushOutbox() {
  for (const item of (await idb.all<Outgoing>("outbox")).sort((a, b) => (a.at ?? 0) - (b.at ?? 0))) {
    chats.set(item.sessionId, applyLocalEvent(chatOf(item.sessionId), { type: "send", operationId: item.id, text: item.text, at: item.at }))
    markChatDirty(item.sessionId)
    if (rpc.state === "open") enqueueOutbox(item)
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
    chats.set(
      sessionId,
      applyLocalEvent(chatOf(sessionId), {
        type: "failed",
        operationId: "",
        error: cause instanceof Error ? cause.message : "Answer not sent. Check your connection and answer again.",
      }),
    )
    markChatDirty(sessionId)
  }
}

/** Stop is instant: the live run leaves the screen on the press, preserving any partial reply in `streaming.unsaved` until history reconciles. */
export async function abort(sessionId: string) {
  const current = chatOf(sessionId)
  if (current.live?.run !== undefined) {
    chats.set(sessionId, applyLocalEvent(current, { type: "abort" }))
    markChatDirty(sessionId)
  }
  try {
    const res = await rpc.call("chat.abort", { sessionId })
    if (!res.aborted) {
      streamChat(sessionId, true)
      void refreshSessions()
    }
  } catch {
    streamChat(sessionId, true)
    void refreshSessions()
  }
}

const wireThreadPatch = (patch: Partial<ThreadMeta>): Omit<PayloadOf<"thread.update">, "threadId"> => ({
  ...(patch.title !== undefined ? { title: patch.title } : {}),
  ...(patch.icon !== undefined ? { icon: patch.icon } : {}),
  ...(patch.tone !== undefined ? { tone: patch.tone } : {}),
  ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
  ...(patch.archived !== undefined ? { archived: patch.archived } : {}),
  ...(patch.unread !== undefined ? { unread: patch.unread } : {}),
  ...(patch.folder !== undefined ? { folder: patch.folder } : {}),
  ...(patch.snoozedUntil !== undefined ? { snoozedUntil: patch.snoozedUntil } : {}),
})

export async function updateThread(threadId: string, patch: Partial<ThreadMeta>) {
  const before = app.sessions.find((session) => session.id === threadId)
  if (!before) return
  const pinned: Partial<ThreadMeta> =
    patch.pinned === undefined ? patch : { ...patch, pinnedAt: patch.pinned ? (before.meta.pinnedAt ?? Date.now()) : null }
  const optimistic: Partial<ThreadMeta> =
    patch.archived === undefined ? pinned : { ...pinned, settledAt: patch.archived ? Date.now() : null }
  const keys = Object.keys(optimistic) as (keyof ThreadMeta)[]
  const prior: Partial<ThreadMeta> = Object.fromEntries(keys.map((key) => [key, before.meta[key]]))
  /** Writes only this update's keys, so an edit made while it was in flight survives; a rollback skips keys changed since. */
  const apply = (values: Partial<ThreadMeta>, rollback = false) =>
    setApp((s) => {
      const target = s.sessions.find((session) => session.id === threadId) as { meta: ThreadMeta } | undefined
      if (!target) return
      const next: Record<string, unknown> = { ...target.meta }
      for (const key of keys) {
        if (key in values && values[key] !== undefined && (!rollback || target.meta[key] === optimistic[key])) {
          next[key] = values[key]
        }
      }
      target.meta = next as unknown as ThreadMeta
      ordered(s.sessions)
    })
  apply(optimistic)
  try {
    const result = await rpc.call("thread.update", { threadId, ...wireThreadPatch(patch) })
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
  saveSessionsSoon()
}

/** Saves per-channel instructions (`brief`) via the real backend `thread.configure` RPC (with fixture fallback in fixture mode). */
export async function saveThreadInstructions(sessionId: string, text: string): Promise<void> {
  const brief = text.trim() || null
  try {
    await rpc.call("thread.configure", { threadId: sessionId, patch: { brief } })
  } catch (cause) {
    if (import.meta.env.VITE_FIXTURES) {
      try {
        if (brief) localStorage.setItem(`tock:instructions:${sessionId}`, brief)
        else localStorage.removeItem(`tock:instructions:${sessionId}`)
      } catch {}
      return
    }
    throw cause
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
    streams.get(threadId)?.()
    streams.delete(threadId)
    chats.delete(threadId)
    setApp((s) => {
      delete s.threads[threadId]
    })
    saveSessionsSoon()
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

/** A named channel created on the server via `session.create`: drawn in the sidebar at once, never calling `thread.update` on a non-existent thread. */
export function createChannel(name: string): string {
  const id = newThreadId()
  const meta: ThreadMeta = { ...noMeta, title: name, titleSource: "user" }
  upsertSession({
    id,
    busy: false,
    status: "idle",
    meta,
    plainTitle: name,
    title: name,
    preview: "",
    messageCount: 0,
    updatedAt: Date.now(),
    needs: null,
    needsKind: null,
  })
  void rpc.call("session.create", { title: name, threadId: id }).catch((cause) => {
    if (Schema.is(RequestError)(cause) && cause.code === "disconnected") return
    setApp((s) => {
      const idx = s.sessions.findIndex((session) => session.id === id)
      if (idx >= 0) s.sessions.splice(idx, 1)
    })
    toast({
      type: "error",
      title: `Couldn’t create #${name}`,
      description: cause instanceof Error ? cause.message : String(cause),
    })
  })
  return id
}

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
  const linked = mentionWords(assistantCitationsToPlainText(text.replace(QUOTE_LEAD, "")))
    .replace(FILE_LINK, "")
    .replace(/\[([^\]\n]+)\]\(tock-thread:[\w-]+\)/g, "$1")
    .replace(/\[(@[^\]\n]*)(\]\([^)\s]*)?…?$/, "$1")
    .replace(/\[[^\]\n]*(\]\(tock-file:[\w-]*)?…?$/, "")
  const words = flatten(linked)
    .replace(/&(amp|lt|gt|quot|#39);/g, (match) => ENTITIES[match] ?? match)
    .replace(/\s+/g, " ")
    .trim()
  return words || [...text.matchAll(FILE_LINK)].map((match) => match[1]).join(", ")
}

/** A chat's title as words: one line, no markdown. */
export const plainTitle = (title: string | null | undefined) => plainText(title ?? "").replace(/^\[routine:[^\]]*\]\s*/, "")

export const titleOf = (session: Session | undefined) =>
  (session?.id === MAIN_THREAD_ID ? "Everything" : undefined) || session?.meta?.title || session?.plainTitle || plainTitle(session?.title) || "New chat"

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
export interface FileRow {
  readonly id: string
  readonly name: string
  readonly sessionId: string | null
  readonly createdAt: number
}
const [fileRows, setFileRows] = createSignal<readonly FileRow[]>([])
let filesAt = -Infinity
let filesLoadedOnce = false
function invalidateFileList(): void {
  filesAt = -Infinity
  if (!filesLoadedOnce) return
  filesAt = performance.now()
  void rpc.call("file.list", {}).then(
    (rows) => setFileRows(() => [...rows].sort((a, b) => b.createdAt - a.createdAt)),
    () => (filesAt = -Infinity),
  )
}
/** Every file the owner has, newest first, for the @ menu: fetched when the menu asks, then kept live via domain.changed. */
export function fileList(): readonly FileRow[] {
  filesLoadedOnce = true
  if (performance.now() - filesAt > behavior.filesStaleMs) {
    filesAt = performance.now()
    void rpc.call("file.list", {}).then(
      (rows) => setFileRows(() => [...rows].sort((a, b) => b.createdAt - a.createdAt)),
      () => (filesAt = -Infinity),
    )
  }
  return fileRows()
}
