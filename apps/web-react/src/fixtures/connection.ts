import type { PayloadOf } from "@kiko/protocol"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Queue from "effect/Queue"
import * as Stream from "effect/Stream"
import { ConnectionSupervisor, type EventOf } from "~/backend/ConnectionSupervisor"
import { RequestError } from "~/backend/connection-model"
import { fixtureTransport } from "./install"

/** Fixture mode's ConnectionSupervisor: the fake backend in `install.ts`, always connected. */
export const layer = Layer.sync(ConnectionSupervisor, () => {
  const transport = fixtureTransport()
  return ConnectionSupervisor.of({
    phase: transport.phase,
    appEvents: transport.appEvents,
    call: (tag, payload) =>
      Effect.tryPromise({
        try: () => transport.call(tag, payload),
        catch: (cause) => new RequestError({ code: "failed", message: cause instanceof Error ? cause.message : String(cause) }),
      }),
    stream: <Tag extends "chat.subscribe">(tag: Tag, payload: () => PayloadOf<Tag>) =>
      Stream.callback<EventOf<Tag>>((queue) =>
        Effect.acquireRelease(
          Effect.sync(() => transport.subscribe("", tag, payload, (event) => Queue.offerUnsafe(queue, event))),
          (cancel) => Effect.sync(cancel),
        ),
      ),
    wake: Effect.void,
  })
})
