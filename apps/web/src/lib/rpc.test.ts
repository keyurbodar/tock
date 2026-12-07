import { describe, expect, test } from "bun:test"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Socket from "effect/socket/Socket"
import type { AppEvent, ChatEvent } from "@tock/protocol"
import { createRpcConnection } from "./rpc"

class FakeSocket implements Socket.WebSocketLike {
  readyState = 0
  private readonly listeners = new Map<string, Set<{ fn: (ev: any) => void; once?: boolean }>>()
  readonly sent: Array<Record<string, unknown>> = []
  readonly onSend: (frame: Record<string, unknown>, socket: FakeSocket) => void

  constructor(onSend: (frame: Record<string, unknown>, socket: FakeSocket) => void) {
    this.onSend = onSend
    queueMicrotask(() => {
      if (this.readyState !== 0) return
      this.readyState = 1
      this.dispatch("open", {})
    })
  }

  addEventListener(type: "open" | "message" | "error" | "close", fn: (event: any) => void, options?: { readonly once?: boolean }): void {
    let set = this.listeners.get(type)
    if (!set) {
      set = new Set()
      this.listeners.set(type, set)
    }
    set.add({ fn, once: options?.once })
  }

  removeEventListener(type: "open" | "message" | "error" | "close", fn: (event: any) => void): void {
    const set = this.listeners.get(type)
    if (!set) return
    for (const entry of set) if (entry.fn === fn) set.delete(entry)
  }

  send(data: string | Uint8Array): void {
    const text = typeof data === "string" ? data : new TextDecoder().decode(data)
    const parsed = JSON.parse(text) as Record<string, unknown> | Array<Record<string, unknown>>
    const frames = Array.isArray(parsed) ? parsed : [parsed]
    for (const frame of frames) {
      this.sent.push(frame)
      this.onSend(frame, this)
    }
  }

  deliver(frame: unknown): void {
    if (this.readyState !== 1) return
    this.dispatch("message", { data: JSON.stringify(frame) })
  }

  close(code = 1000, reason = ""): void {
    if (this.readyState === 3) return
    this.readyState = 3
    this.dispatch("close", { code, reason })
  }

  private dispatch(type: string, event: any): void {
    const set = this.listeners.get(type)
    if (!set) return
    const snapshot = Array.from(set)
    for (const entry of snapshot) {
      if (entry.once) set.delete(entry)
      entry.fn(event)
    }
  }
}

const waitFor = async (predicate: () => boolean, label: string, timeoutMs = 4_000): Promise<void> => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 15))
  }
  throw new Error(`Timed out waiting for ${label}`)
}

describe("Effect v4 RPC Connection stream survivability", () => {
  test("chat.subscribe and events.subscribe survive server disconnect and reconnectNow(true)", async () => {
    const sockets: FakeSocket[] = []
    let snapshotCount = 0
    let eventSeq = 0
    const eventSubIds = new Map<FakeSocket, string | number>()
    const chatSubIds = new Map<FakeSocket, string | number>()

    const conn = createRpcConnection(() =>
      Layer.effect(
        Socket.Socket,
        Socket.fromWebSocket(
          Effect.sync(() => {
            const ws = new FakeSocket((frame, sock) => {
              if (frame._tag === "Ping") {
                sock.deliver({ _tag: "Pong" })
                return
              }
              if (frame._tag !== "Request") return
              const id = frame.id as string | number
              if (frame.tag === "events.subscribe") {
                eventSubIds.set(sock, id)
                sock.deliver({
                  _tag: "Chunk",
                  requestId: id,
                  values: [{ seq: ++eventSeq, event: "session.status", payload: { sessionId: "t1", busy: false } }],
                })
                return
              }
              if (frame.tag === "chat.subscribe") {
                chatSubIds.set(sock, id)
                const seq = ++snapshotCount
                sock.deliver({
                  _tag: "Chunk",
                  requestId: id,
                  values: [
                    {
                      type: "snapshot",
                      streamId: "st1",
                      seq,
                      entries: [],
                      live: null,
                      streaming: null,
                      rev: 0,
                      steps: [],
                      queued: [],
                      placed: [],
                    },
                    { type: "synced", seq },
                  ],
                })
              }
            })
            sockets.push(ws)
            return ws
          }),
        ),
      ),
    )

    const chatEvents: ChatEvent[] = []
    const appEvents: AppEvent[] = []
    const unsubEvents = conn.subscribe("test-events", "events.subscribe", {}, (ev) => appEvents.push(ev))
    const unsubChat = conn.subscribe("chat:t1", "chat.subscribe", () => ({ sessionId: "t1" }), (ev) => chatEvents.push(ev))
    conn.start()

    await waitFor(() => chatEvents.length >= 2 && appEvents.length >= 1, "initial subscriptions")
    expect(sockets.length).toBe(1)

    // 1. Simulate abrupt server-side WebSocket disconnect -> streams MUST NOT die and MUST re-subscribe!
    sockets[0]!.close(1006, "network drop")
    await waitFor(() => sockets.length >= 2 && chatEvents.length >= 4 && appEvents.length >= 2, "resubscribe after disconnect")

    // Push a live event on socket #2 to prove streams are genuinely live after disconnect.
    const sock2 = sockets[1]!
    sock2.deliver({
      _tag: "Chunk",
      requestId: chatSubIds.get(sock2),
      values: [{ type: "update", seq: snapshotCount + 1, live: null }],
    })
    sock2.deliver({
      _tag: "Chunk",
      requestId: eventSubIds.get(sock2),
      values: [{ seq: ++eventSeq, event: "session.status", payload: { sessionId: "t1", busy: true } }],
    })
    await waitFor(
      () => chatEvents.some((e) => e.type === "update") && appEvents.some((e) => e.event === "session.status" && e.payload.busy === true),
      "live frames on socket #2",
    )

    // 2. Simulate forced reconnectNow(true) (as triggered by `online` or `probeLiveness`) -> streams MUST survive!
    conn.reconnectNow(true)
    await waitFor(() => sockets.length >= 3 && chatEvents.length >= 7 && appEvents.length >= 4, "resubscribe after reconnectNow(true)")

    unsubChat()
    unsubEvents()
  })

  test("chat.subscribe retries automatically after clean server EOF (Exit.Success) without dropping socket", async () => {
    let subCalls = 0
    const conn = createRpcConnection(() =>
      Layer.effect(
        Socket.Socket,
        Socket.fromWebSocket(
          Effect.sync(
            () =>
              new FakeSocket((frame, sock) => {
                if (frame._tag === "Ping") return sock.deliver({ _tag: "Pong" })
                if (frame._tag === "Request" && frame.tag === "chat.subscribe") {
                  const id = frame.id as string | number
                  subCalls += 1
                  sock.deliver({
                    _tag: "Chunk",
                    requestId: id,
                    values: [{ type: "synced", seq: subCalls }],
                  })
                  if (subCalls === 1) {
                    // Clean Exit.Success EOF on first subscribe!
                    sock.deliver({ _tag: "Exit", requestId: id, exit: { _tag: "Success", value: null } })
                  }
                }
              }),
          ),
        ),
      ),
    )

    const seen: ChatEvent[] = []
    const unsub = conn.subscribe("chat:eof", "chat.subscribe", () => ({ sessionId: "eof" }), (ev) => seen.push(ev))
    conn.start()

    await waitFor(() => subCalls >= 2 && seen.some((e) => e.type === "synced" && e.seq === 2), "retry after clean EOF", 5_000)
    expect(subCalls).toBeGreaterThanOrEqual(2)
    unsub()
  })

  test("stale unsubscribe closure does not cancel a newer subscription with the same key", async () => {
    const receivedA: ChatEvent[] = []
    const receivedB: ChatEvent[] = []
    let latestReqId: string | number | undefined
    let activeSock: FakeSocket | undefined

    const conn = createRpcConnection(() =>
      Layer.effect(
        Socket.Socket,
        Socket.fromWebSocket(
          Effect.sync(() => {
            const ws = new FakeSocket((frame, sock) => {
              if (frame._tag === "Ping") return sock.deliver({ _tag: "Pong" })
              if (frame._tag === "Request" && frame.tag === "chat.subscribe") {
                latestReqId = frame.id as string | number
                sock.deliver({ _tag: "Chunk", requestId: latestReqId, values: [{ type: "synced", seq: 1 }] })
              }
            })
            activeSock = ws
            return ws
          }),
        ),
      ),
    )

    conn.start()
    const unsubA = conn.subscribe("chat:dup", "chat.subscribe", () => ({ sessionId: "dup" }), (ev) => receivedA.push(ev))
    await waitFor(() => receivedA.length >= 1, "first sub")

    // Replace same key with new subscription, then call stale unsubA!
    const unsubB = conn.subscribe("chat:dup", "chat.subscribe", () => ({ sessionId: "dup" }), (ev) => receivedB.push(ev))
    unsubA()

    await waitFor(() => receivedB.length >= 1, "second sub")
    activeSock!.deliver({ _tag: "Chunk", requestId: latestReqId, values: [{ type: "update", seq: 2, live: null }] })
    await waitFor(() => receivedB.some((e) => e.type === "update" && e.seq === 2), "live event on replacement sub")

    unsubB()
  })
})
