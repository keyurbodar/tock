/**
 * The socket's stand-in when the app runs on fixtures: it answers the calls the app makes from fixtures/data.ts and plays a
 * reply after each send, so the shell can be built and checked without a server. Same surface as lib/rpc's Connection.
 */
import type { ChatEvent, EntryRecord, PayloadOf, RequestTag, ResponseOf } from "@tock/protocol"
import type { ConnectionState } from "~/lib/rpc"
import { fixtureAnswer, fixtureEntries, fixtureThreads, nextEntry } from "./data"

type Listener = (event: never) => void

export class FixtureConnection {
  state: ConnectionState = "closed"
  private readonly stateListeners = new Set<(state: ConnectionState) => void>()
  private readonly chats = new Map<string, Set<Listener>>()
  private readonly seq = new Map<string, number>()

  start(): void {
    this.state = "open"
    queueMicrotask(() => {
      for (const listener of this.stateListeners) listener("open")
    })
  }

  reconnectNow(): void {}

  onState(listener: (state: ConnectionState) => void): () => void {
    this.stateListeners.add(listener)
    return () => this.stateListeners.delete(listener)
  }

  async call<Tag extends RequestTag>(tag: Tag, payload: PayloadOf<Tag>): Promise<ResponseOf<Tag>> {
    const answer = (value: unknown) => value as ResponseOf<Tag>
    switch (tag) {
      case "session.list":
        return answer({ threads: fixtureThreads, olderSettled: null })
      case "session.messages":
        return answer(fixtureEntries[(payload as { sessionId?: string }).sessionId ?? ""] ?? [])
      case "chat.send": {
        const { sessionId, text } = payload as { sessionId?: string; text?: string }
        if (sessionId && text) this.reply(sessionId, text)
        return answer({ accepted: true })
      }
      case "session.search":
      case "session.settled":
        return answer({ threads: [] })
      case "file.list":
      case "notes.list":
        return answer([])
      case "owner.get":
        return answer({ email: "keyur@tock.app", name: "keyur" })
      case "chat.abort":
        return answer({ aborted: true })
      case "thread.update": {
        // The server answers with the thread's meta after the change; the fixture echoes the change back.
        const { threadId, ...meta } = payload as unknown as { threadId: string } & Record<string, unknown>
        const row = fixtureThreads.find((thread) => thread.id === threadId)
        if (row) Object.assign(row.meta, meta)
        return answer({ meta: row?.meta ?? meta })
      }
      default:
        return answer({})
    }
  }

  subscribe<Tag extends RequestTag>(key: string, tag: Tag, payload: unknown, onEvent: (event: never) => void): () => void {
    if (tag !== "chat.subscribe") return () => undefined
    const read = typeof payload === "function" ? (payload as () => { sessionId?: string })() : (payload as { sessionId?: string })
    const id = read.sessionId ?? ""
    const listeners = this.chats.get(id) ?? new Set<Listener>()
    listeners.add(onEvent)
    this.chats.set(id, listeners)
    const seq = this.seq.get(id) ?? 1
    this.seq.set(id, seq)
    queueMicrotask(() => {
      onEvent({ type: "snapshot", streamId: `fixture-${id}`, seq, entries: fixtureEntries[id] ?? [], live: null, streaming: null, rev: 0, steps: [], queued: [], placed: [] } satisfies ChatEvent as never)
      onEvent({ type: "synced", seq } satisfies ChatEvent as never)
    })
    void key
    return () => listeners.delete(onEvent)
  }

  private push(id: string, entries: EntryRecord[], live: unknown) {
    const seq = (this.seq.get(id) ?? 1) + 1
    this.seq.set(id, seq)
    for (const entry of entries) (fixtureEntries[id] ??= []).push(entry)
    const event = { type: "update", seq, entries, live } as ChatEvent
    for (const listener of this.chats.get(id) ?? []) listener(event as never)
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
