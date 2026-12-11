import type { AppEvent } from "@kiko/protocol"

/** A health answer from a current backend. */
export const HEALTHY = { ok: true, version: "0.4.0", protocol: 3, capabilities: { r2: false, maxFileBytes: 1, email: false, headless: false } }

export type Reply = { readonly value: unknown } | { readonly failure: { readonly code: string; readonly message: string } } | "hang"

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } })

/**
 * The backend on the far side of the network, for tests: HTTP answers by URL, and an Effect RPC server (JSON frames)
 * behind a fake WebSocket. Install it with `install()`; every test gets a fresh one.
 */
export class FakeBackend {
  readonly sockets: FakeWebSocket[] = []
  readonly requests: string[] = []
  refuseSocket = false
  /** The socket throws on every send, as a socket the browser already closed does. */
  brokenSend = false
  http: (url: URL, init: { readonly authorization?: string }) => Response | "network" = (url) =>
    url.pathname === "/api/v1/health" ? json(HEALTHY) : new Response(null, { status: 404 })
  rpc: (tag: string, payload: unknown) => Reply = (tag) => ({ value: { tag } })
  /** How a subscription request is answered: kept open as a stream, or ended at once. */
  subscribe: (tag: string) => "stream" | Reply = () => "stream"

  /** Sends one event to every open subscription of `tag`. */
  emit(event: unknown, tag = "events.subscribe") {
    for (const socket of this.open) for (const [id, streamTag] of socket.streams) if (streamTag === tag) socket.reply({ _tag: "Chunk", requestId: id, values: [event] })
  }
  emitAppEvent(event: AppEvent) {
    this.emit(event)
  }
  get open() {
    return this.sockets.filter((socket) => socket.readyState === 1)
  }
  /** `fetch` for code that uses the global fetch (FetchHttpClient). */
  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init)
    const authorization = request.headers.get("authorization")
    const answer = this.http(new URL(request.url), authorization ? { authorization } : {})
    if (answer === "network") throw new TypeError("Failed to fetch")
    return answer
  }
}

let current: FakeBackend | undefined

/** Makes `backend` the one the fake WebSocket connects to. */
export const useBackend = (backend: FakeBackend) => {
  current = backend
  return backend
}

export class FakeWebSocket extends EventTarget {
  readyState = 0
  /** Open streaming requests by id, with their RPC tag. */
  readonly streams = new Map<string | number, string>()
  readonly backend: FakeBackend
  constructor(
    readonly url: string,
    readonly protocols?: string | string[],
  ) {
    super()
    if (!current) throw new Error("FakeWebSocket: no FakeBackend in use")
    const backend = current
    this.backend = backend
    backend.sockets.push(this)
    setTimeout(() => {
      if (backend.refuseSocket) {
        this.readyState = 3
        this.dispatchEvent(new Event("error"))
        this.dispatchEvent(Object.assign(new Event("close"), { code: 1006, reason: "" }))
        return
      }
      this.readyState = 1
      this.dispatchEvent(new Event("open"))
    }, 0)
  }
  reply(message: unknown) {
    setTimeout(() => {
      if (this.readyState === 1) this.dispatchEvent(Object.assign(new Event("message"), { data: JSON.stringify(message) }))
    }, 0)
  }
  send(data: string) {
    if (this.backend.brokenSend) throw new DOMException("The socket is closed", "InvalidStateError")
    const decoded: unknown = JSON.parse(data)
    for (const message of (Array.isArray(decoded) ? decoded : [decoded]) as Array<{ _tag: string; id: string; requestId: string; tag: string; payload: unknown }>) {
      if (message._tag === "Ping") this.reply({ _tag: "Pong" })
      if (message._tag === "Interrupt") this.streams.delete(message.requestId)
      if (message._tag !== "Request") continue
      this.backend.requests.push(message.tag)
      const answer = message.tag.endsWith(".subscribe") ? this.backend.subscribe(message.tag) : this.backend.rpc(message.tag, message.payload)
      if (answer === "stream") {
        this.streams.set(message.id, message.tag)
        continue
      }
      if (answer === "hang") continue
      this.reply({
        _tag: "Exit",
        requestId: message.id,
        exit:
          "value" in answer
            ? { _tag: "Success", value: answer.value }
            : { _tag: "Failure", cause: [{ _tag: "Fail", error: { _tag: "RpcFailure", ...answer.failure } }] },
      })
    }
  }
  close(code = 1000) {
    if (this.readyState >= 2) return
    this.readyState = 3
    this.dispatchEvent(Object.assign(new Event("close"), { code, reason: "" }))
  }
  /** The backend drops the connection. */
  drop() {
    this.close(1006)
  }
  /** The connection fails with a socket error, then closes. */
  fail() {
    this.dispatchEvent(new Event("error"))
    this.drop()
  }
}
