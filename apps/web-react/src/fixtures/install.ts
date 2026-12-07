import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as PubSub from "effect/PubSub"
import * as Stream from "effect/Stream"
import * as SubscriptionRef from "effect/SubscriptionRef"
import {
  MAIN_THREAD_ID,
  type AppEvent,
  type ChatEvent,
  type EntryRecord,
  type PayloadOf,
  type RequestTag,
  type ResponseOf,
  type SyncDomain,
} from "@tock/protocol"
import { setRpcTransport, type ConnectionState, type EventOf, type RpcTransport } from "~/lib/rpc"
import {
  DESIGN_THREAD_ID,
  fixtureAnswer,
  fixtureEntries,
  fixtureRoutines,
  fixtureServerTasks,
  fixtureStoredFiles,
  fixtureThreads,
  fixtureWorkspaceContents,
  nextEntry,
} from "./data"

type ChatListener = (event: ChatEvent) => void

class FixtureRpcTransport implements RpcTransport {
  readonly stateRef: SubscriptionRef.SubscriptionRef<ConnectionState> = Effect.runSync(
    SubscriptionRef.make<ConnectionState>("closed"),
  )
  readonly appEvents: PubSub.PubSub<AppEvent> = Effect.runSync(PubSub.unbounded<AppEvent>())
  private readonly chats = new Map<string, Set<ChatListener>>()
  private readonly seq = new Map<string, number>()
  private version = 1

  get state(): ConnectionState {
    return SubscriptionRef.getUnsafe(this.stateRef)
  }

  start(): void {
    queueMicrotask(() => {
      Effect.runSync(SubscriptionRef.set(this.stateRef, "open"))
    })
  }

  reconnectNow(): void {}

  onState(listener: (state: ConnectionState) => void): () => void {
    const fiber = Effect.runFork(
      SubscriptionRef.changes(this.stateRef).pipe(
        Stream.drop(1),
        Stream.runForEach((next) => Effect.sync(() => listener(next))),
      ),
    )
    return () => void Effect.runFork(Fiber.interrupt(fiber))
  }

  async call<Tag extends RequestTag>(tag: Tag, payload: PayloadOf<Tag>): Promise<ResponseOf<Tag>> {
    const answer = (value: unknown) => value as ResponseOf<Tag>
    switch (tag) {
      case "session.list":
        return answer({ threads: [...fixtureThreads], olderSettled: null })
      case "session.messages":
        return answer([...(fixtureEntries[(payload as { sessionId?: string }).sessionId ?? ""] ?? [])])
      case "session.create": {
        const { title, threadId } = payload as { title?: string; threadId?: string }
        const id = threadId ?? crypto.randomUUID()
        const cleanTitle = title?.trim() || "New chat"
        if (!fixtureThreads.some((t) => t.id === id)) {
          fixtureThreads.push({
            id,
            title: cleanTitle,
            preview: "",
            messageCount: 0,
            updatedAt: Date.now(),
            busy: false,
            needs: null,
            needsKind: null,
            meta: {
              title: cleanTitle,
              titleSource: "user",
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
            },
          })
        }
        return answer({ id })
      }
      case "chat.send": {
        const { sessionId, text } = payload as { sessionId?: string; text?: string }
        if (sessionId && text) {
          const entry = nextEntry("user", text)
          this.push(sessionId, [entry], { run: { taskId: `fx-run-${Date.now()}`, turns: 1 } })
          setTimeout(() => {
            this.push(sessionId, [nextEntry("assistant", fixtureAnswer(text))], null)
          }, 350)
          return answer({ accepted: true, entryId: entry.id })
        }
        return answer({ accepted: true })
      }
      case "chat.abort":
        return answer({ aborted: true })
      case "session.search":
      case "session.settled":
        return answer({ threads: [] })
      case "owner.get":
        return answer({ email: "keyur@tock.app", name: "Owner" })
      case "task.list":
        return answer({ tasks: [...fixtureServerTasks] })
      case "task.decide": {
        const { taskId, status } = payload as unknown as { taskId: string; status: string }
        const found = fixtureServerTasks.find((t) => t.id === taskId)
        if (found) found.status = status
        return answer({ ok: true })
      }
      case "routine.list":
        return answer({ routines: [...fixtureRoutines] })
      case "routine.upsert": {
        const { routine } = payload as unknown as {
          routine: {
            id?: string
            name: string
            schedule: string
            scheduleType?: "cron" | "interval" | "delayed" | "daily" | "rrule"
            prompt: string
            enabled?: boolean
            channelId?: string | null
          }
        }
        const id = routine.id ?? `r-${Date.now()}`
        const idx = fixtureRoutines.findIndex((r) => r.id === id)
        const next = {
          id,
          name: routine.name,
          schedule: routine.schedule,
          scheduleType: routine.scheduleType ?? ("cron" as const),
          prompt: routine.prompt,
          enabled: routine.enabled !== false,
          channelId: routine.channelId ?? null,
          nextRunAt: Date.now() + 3_600_000,
        }
        if (idx >= 0) fixtureRoutines[idx] = next
        else fixtureRoutines.push(next)
        return answer({ routine: next })
      }
      case "routine.delete": {
        const { routineId } = payload as unknown as { routineId: string }
        const idx = fixtureRoutines.findIndex((r) => r.id === routineId)
        if (idx >= 0) fixtureRoutines.splice(idx, 1)
        return answer({ deleted: true })
      }
      case "artifact.list":
        return answer({ artifacts: [] })
      case "deliverable.list":
        return answer({ deliverables: [] })
      case "file.list":
        return answer([...fixtureStoredFiles])
      case "workspace.list":
        return answer({
          files: Array.from(fixtureWorkspaceContents.entries()).map(([path, entry]) => ({
            path,
            size: entry.content.length,
            updatedAt: entry.updatedAt,
          })),
        })
      case "workspace.read": {
        const { path } = payload as unknown as { path: string }
        const entry = fixtureWorkspaceContents.get(path)
        return answer({
          path,
          content: entry?.content ?? null,
          size: entry?.content.length ?? 0,
          updatedAt: entry?.updatedAt ?? 0,
          revisions: [],
        })
      }
      case "workspace.delete": {
        const { path } = payload as unknown as { path: string }
        return answer({ deleted: fixtureWorkspaceContents.delete(path) })
      }
      case "workspace.search":
        return answer({ hits: [] })
      case "skill.list":
        return answer([
          { name: "schedule", description: "Create or update a recurring schedule" },
          { name: "summarize", description: "Summarize recent channel activity" },
        ])
      case "thread.update": {
        const { threadId, ...meta } = payload as unknown as PayloadOf<"thread.update">
        const row = fixtureThreads.find((thread) => thread.id === threadId)
        if (row) Object.assign(row.meta, meta)
        return answer({ threadId, meta: row?.meta ?? null })
      }
      case "thread.delete": {
        const { threadId } = payload as unknown as { threadId: string }
        const idx = fixtureThreads.findIndex((t) => t.id === threadId)
        if (idx >= 0) fixtureThreads.splice(idx, 1)
        return answer({ deleted: true })
      }
      case "thread.read":
        return answer({ ok: true })
      default:
        return answer({})
    }
  }

  subscribe<Tag extends RequestTag>(
    _key: string,
    tag: Tag,
    payload: PayloadOf<Tag> | (() => PayloadOf<Tag>),
    onEvent: (event: EventOf<Tag>) => void,
  ): () => void {
    if (tag === "events.subscribe") {
      const fiber = Effect.runFork(
        Stream.fromPubSub(this.appEvents).pipe(
          Stream.runForEach((event) => Effect.sync(() => onEvent(event as EventOf<Tag>))),
        ),
      )
      return () => void Effect.runFork(Fiber.interrupt(fiber))
    }
    if (tag !== "chat.subscribe") return () => undefined
    const read =
      typeof payload === "function"
        ? (payload as () => PayloadOf<"chat.subscribe">)()
        : (payload as PayloadOf<"chat.subscribe">)
    const id = read.sessionId ?? ""
    const listener: ChatListener = (event) => onEvent(event as EventOf<Tag>)
    const listeners = this.chats.get(id) ?? new Set<ChatListener>()
    listeners.add(listener)
    this.chats.set(id, listeners)
    const seq = this.seq.get(id) ?? 1
    this.seq.set(id, seq)
    queueMicrotask(() => {
      listener({
        type: "snapshot",
        streamId: `fixture-${id}`,
        seq,
        entries: [...(fixtureEntries[id] ?? [])],
        live: null,
        streaming: null,
        rev: 0,
        steps: [],
        queued: [],
        placed: [],
      })
      listener({ type: "synced", seq })
    })
    return () => void listeners.delete(listener)
  }

  push(
    id: string,
    entries: EntryRecord[],
    live: Extract<ChatEvent, { type: "update" }>["live"],
  ): void {
    const seq = (this.seq.get(id) ?? 1) + 1
    this.seq.set(id, seq)
    for (const entry of entries) (fixtureEntries[id] ??= []).push(entry)
    const event: ChatEvent = { type: "update", seq, entries, live }
    for (const listener of this.chats.get(id) ?? []) listener(event)
  }

  emitChatEvent(id: string, event: ChatEvent): void {
    for (const listener of this.chats.get(id) ?? []) listener(event)
  }

  emitDomainChanged(
    domain: SyncDomain,
    action: "upsert" | "delete" | "refresh" = "upsert",
    id?: string,
  ): void {
    const version = ++this.version
    Effect.runSync(
      PubSub.publish(this.appEvents, {
        seq: version,
        event: "domain.changed",
        payload: {
          domain,
          action,
          ...(id ? { id } : {}),
          version,
        },
      }),
    )
  }

  /** Streams a mock assistant reply at ~60Hz for automated fog & isolation verification. */
  async emitStreamingTurn(
    sessionId: string,
    fullText: string,
    chunks = 60,
    intervalMs = 16,
  ): Promise<{ readonly deltas: number }> {
    const startSeq = (this.seq.get(sessionId) ?? 1) + 1
    this.seq.set(sessionId, startSeq)
    const runLive = { run: { taskId: `fx-stream-${Date.now()}`, turns: 1 } }
    this.emitChatEvent(sessionId, {
      type: "update",
      seq: startSeq,
      entries: [],
      live: runLive,
    })

    const stepSize = Math.max(1, Math.ceil(fullText.length / chunks))
    let rev = 0
    let pos = 0
    while (pos < fullText.length) {
      pos = Math.min(fullText.length, pos + stepSize)
      rev += 1
      this.emitChatEvent(sessionId, {
        type: "streaming",
        seq: startSeq,
        message: {
          role: "assistant",
          stopReason: "stop",
          timestamp: Date.now(),
          content: [{ type: "text", text: fullText.slice(0, pos) }],
        },
        rev,
      })
      await new Promise((r) => setTimeout(r, intervalMs))
    }

    this.push(sessionId, [nextEntry("assistant", fullText)], null)
    return { deltas: rev }
  }
}

export interface TockVerifyHandle {
  emitStreamingTurn: (
    sessionId: string,
    fullText: string,
    chunks?: number,
    intervalMs?: number,
  ) => Promise<{ readonly deltas: number }>
  injectMentionMessage: (sessionId: string) => void
  injectWorkLogTurn: (sessionId: string) => void
  mutateWorkspaceFile: (path: string, content: string) => void
  addFixtureTask: (title: string) => void
  addFixtureSchedule: (name: string) => void
  addFixtureFile: (name: string) => void
  addFixtureChannel: (title: string) => string
}

export function installFixtures(): void {
  const transport = new FixtureRpcTransport()
  setRpcTransport(transport)

  if (typeof window !== "undefined") {
    const realFetch = window.fetch.bind(window)
    window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.pathname : input.url
      const path = new URL(url, location.origin).pathname
      if (path === "/api/sessions") {
        return Promise.resolve(
          new Response(JSON.stringify({ threads: fixtureThreads, olderSettled: null }), {
            headers: { "content-type": "application/json" },
          }),
        )
      }
      if (path === "/api/skills") {
        return Promise.resolve(
          new Response(JSON.stringify({ skills: [] }), {
            headers: { "content-type": "application/json" },
          }),
        )
      }
      if (path === "/api/status") {
        return Promise.resolve(
          new Response(JSON.stringify({}), {
            headers: { "content-type": "application/json" },
          }),
        )
      }
      if (path.startsWith("/api/files/")) {
        return Promise.resolve(
          new Response("# Fixture File Preview\n\nServed from local fixture mode.\n", {
            headers: { "content-type": "text/plain" },
          }),
        )
      }
      return realFetch(input, init)
    }) as typeof fetch

    const resolveSessionId = (id: string) => (id === "main" ? MAIN_THREAD_ID : id)

    const verifyHandle: TockVerifyHandle = {
      emitStreamingTurn: (sessionId, fullText, chunks = 60, intervalMs = 16) =>
        transport.emitStreamingTurn(resolveSessionId(sessionId), fullText, chunks, intervalMs),
      injectMentionMessage: (sessionId) => {
        transport.push(
          resolveSessionId(sessionId),
          [
            nextEntry(
              "assistant",
              `Verified \`lookupCell\` bindings across @file:f-brief and #channel:${DESIGN_THREAD_ID} with /schedule enabled.`,
            ),
          ],
          null,
        )
      },
      injectWorkLogTurn: (sessionId) => {
        const now = Date.now()
        transport.push(
          resolveSessionId(sessionId),
          [
            {
              id: `fx-wl-${now}`,
              kind: "message",
              model: [
                {
                  role: "assistant",
                  stopReason: "toolUse",
                  timestamp: now - 2500,
                  content: [
                    { type: "thinking", thinking: "Inspecting workspace metrics and checking formulas before answering." },
                    { type: "toolCall", id: `tc-read-${now}`, name: "read", arguments: { path: "/workspace/channels/main/notes.md" } },
                    { type: "toolCall", id: `tc-bash-${now}`, name: "bash", arguments: { command: "bun test" } },
                  ],
                },
                {
                  role: "toolResult",
                  toolCallId: `tc-read-${now}`,
                  toolName: "read",
                  isError: false,
                  timestamp: now - 1600,
                  content: [{ type: "text", text: "# Daily Notes\nAll metrics verified." }],
                },
                {
                  role: "toolResult",
                  toolCallId: `tc-bash-${now}`,
                  toolName: "bash",
                  isError: false,
                  timestamp: now - 800,
                  content: [{ type: "text", text: "16 pass, 0 fail" }],
                },
                {
                  role: "assistant",
                  stopReason: "stop",
                  timestamp: now,
                  content: [{ type: "text", text: "Checked your notes and ran the suite — everything is green." }],
                },
              ],
            },
          ],
          null,
        )
      },
      mutateWorkspaceFile: (path, content) => {
        fixtureWorkspaceContents.set(path, { content, updatedAt: Date.now() })
        transport.emitDomainChanged("workspace", "upsert", path)
      },
      addFixtureTask: (title) => {
        const id = `t-live-${Date.now()}`
        fixtureServerTasks.unshift({
          id,
          title,
          status: "to_do",
          summary: "Injected via domain.changed",
          channelId: null,
          updatedAt: Date.now(),
        })
        transport.emitDomainChanged("tasks", "upsert", id)
      },
      addFixtureSchedule: (name) => {
        const id = `r-live-${Date.now()}`
        fixtureRoutines.unshift({
          id,
          name,
          schedule: "0 8 * * *",
          scheduleType: "cron",
          prompt: "Live sync check",
          enabled: true,
          channelId: null,
          nextRunAt: Date.now() + 3_600_000,
        })
        transport.emitDomainChanged("schedules", "upsert", id)
      },
      addFixtureFile: (name) => {
        const id = `f-live-${Date.now()}`
        fixtureStoredFiles.unshift({
          id,
          name,
          mime: "text/markdown",
          size: 420,
          sessionId: null,
          createdAt: Date.now(),
        })
        transport.emitDomainChanged("files", "upsert", id)
      },
      addFixtureChannel: (title) => {
        const id = crypto.randomUUID()
        fixtureThreads.push({
          id,
          title,
          preview: "",
          messageCount: 0,
          updatedAt: Date.now(),
          busy: false,
          needs: null,
          needsKind: null,
          meta: {
            title,
            titleSource: "user",
            icon: "sparkle",
            tone: "sky",
            readAt: Date.now(),
            pinned: false,
            pinnedAt: null,
            archived: false,
            settledAt: null,
            unread: false,
            folder: null,
            snoozedUntil: null,
          },
        })
        transport.emitDomainChanged("threads", "upsert", id)
        return id
      },
    }

    Object.assign(window, { __tockVerify: verifyHandle })
  }
}
