/**
 * The socket's stand-in when the app runs on fixtures: it answers the calls the app makes from fixtures/data.ts and plays a
 * reply after each send, so the shell can be built and checked without a server. Implements `RpcTransport` cleanly.
 */
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as PubSub from "effect/PubSub"
import * as Stream from "effect/Stream"
import * as SubscriptionRef from "effect/SubscriptionRef"
import type { AppEvent, ChatEvent, EntryRecord, PayloadOf, RequestTag, ResponseOf } from "@tock/protocol"
import type { ConnectionState, EventOf, RpcTransport } from "~/lib/rpc"
import { fixtureAnswer, fixtureEntries, fixtureThreads, nextEntry } from "./data"

type ChatListener = (event: ChatEvent) => void

export class FixtureConnection implements RpcTransport {
  readonly stateRef: SubscriptionRef.SubscriptionRef<ConnectionState> = Effect.runSync(
    SubscriptionRef.make<ConnectionState>("closed"),
  )
  readonly appEvents: PubSub.PubSub<AppEvent> = Effect.runSync(PubSub.unbounded<AppEvent>())
  private readonly chats = new Map<string, Set<ChatListener>>()
  private readonly seq = new Map<string, number>()
  private readonly briefs = new Map<string, string | null>()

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
        return answer({ threads: fixtureThreads, olderSettled: null })
      case "session.messages":
        return answer(fixtureEntries[(payload as { sessionId?: string }).sessionId ?? ""] ?? [])
      case "session.create": {
        const { title, threadId } = payload as { title?: string; threadId?: string }
        const id = threadId ?? crypto.randomUUID()
        const cleanTitle = title?.trim() || "New chat"
        if (!fixtureThreads.some((t) => t.id === id)) {
          fixtureThreads.unshift({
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
        if (sessionId && text) this.reply(sessionId, text)
        return answer({ accepted: true })
      }
      case "session.search":
      case "session.settled":
        return answer({ threads: [] })
      case "file.list":
        return answer([])
      case "workspace.list":
        return answer({ files: [] })
      case "workspace.read": {
        const { path } = payload as unknown as { path: string }
        return answer({ path, content: null, size: 0, updatedAt: 0, revisions: [] })
      }
      case "workspace.delete":
        return answer({ deleted: false })
      case "workspace.search":
        return answer({ hits: [] })
      case "owner.get":
        return answer({ email: "keyur@tock.app", name: "keyur" })
      case "chat.abort":
        return answer({ aborted: true })
      case "thread.update": {
        const { threadId, ...meta } = payload as unknown as PayloadOf<"thread.update">
        const row = fixtureThreads.find((thread) => thread.id === threadId)
        if (row) Object.assign(row.meta, meta)
        return answer({ threadId, meta: row?.meta ?? null })
      }
      case "thread.configure": {
        const { threadId, patch } = payload as unknown as PayloadOf<"thread.configure">
        if (patch.brief !== undefined) this.briefs.set(threadId, patch.brief)
        return answer({
          brief: this.briefs.get(threadId) ?? null,
          model: null,
          thinkingLevel: null,
          allowedMcp: null,
          allowedSkills: null,
          emailAlias: null,
        })
      }
      default:
        return answer({})
    }
  }

  subscribe<Tag extends RequestTag>(
    key: string,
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
    const read = typeof payload === "function" ? (payload as () => PayloadOf<"chat.subscribe">)() : (payload as PayloadOf<"chat.subscribe">)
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
        entries: fixtureEntries[id] ?? [],
        live: null,
        streaming: null,
        rev: 0,
        steps: [],
        queued: [],
        placed: [],
      })
      listener({ type: "synced", seq })
    })
    void key
    return () => void listeners.delete(listener)
  }

  private push(id: string, entries: EntryRecord[], live: ChatEvent extends infer E ? (E extends { type: "update"; live?: infer L } ? L : never) : never) {
    const seq = (this.seq.get(id) ?? 1) + 1
    this.seq.set(id, seq)
    for (const entry of entries) (fixtureEntries[id] ??= []).push(entry)
    const event: ChatEvent = { type: "update", seq, entries, live }
    for (const listener of this.chats.get(id) ?? []) listener(event)
  }

  /** Claude says something in a chat on its own (a task it picked up asking for you). */
  post(id: string, text: string) {
    this.push(id, [nextEntry("assistant", text)], null)
  }

  private reply(id: string, text: string) {
    this.push(id, [nextEntry("user", text)], { run: { taskId: `fx-run-${Date.now()}`, turns: 1 } })
    setTimeout(() => this.push(id, [nextEntry("assistant", fixtureAnswer(text))], null), 1600) // lint-tokens-ignore: the fixture agent's thinking time, not a UI wait
  }
}
