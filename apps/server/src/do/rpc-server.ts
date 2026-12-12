import type { UnaryTag } from "@kiko/protocol";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcMessage from "effect/rpc/RpcMessage";
import * as RpcServer from "effect/rpc/RpcServer";
import { HandlersLayer, UnaryProtocol } from "./handlers/index.js";

type Rpcs = RpcGroup.Rpcs<typeof UnaryProtocol>;

/** The error a socket frame reports: a domain failure keeps its code, a defect stays an Error. */
const rejection = (cause: Cause.Cause<unknown>): unknown => {
  const failure = Cause.findErrorOption(cause);
  if (failure._tag === "Some") {
    const error = failure.value as { readonly code?: unknown; readonly message?: unknown };
    return Object.assign(new Error(String(error.message ?? "request_failed")), { code: typeof error.code === "string" ? error.code : "request_failed" });
  }
  return Cause.squash(cause);
};

/** Unary methods answered by `RpcServer.makeNoSerialization` over the RpcProtocol handlers, inside the DO's runtime. */
export class DoRpc extends Context.Service<
  DoRpc,
  { readonly call: (tag: UnaryTag, payload: Record<string, unknown>) => Effect.Effect<unknown> }
>()("@kiko/server/do/rpc-server/DoRpc") {}

const make = Effect.gen(function* () {
  const pending = new Map<string, Deferred.Deferred<unknown>>();
  let next = 0;
  const settle = Effect.fnUntraced(function* (response: RpcMessage.FromServer<Rpcs>) {
    if (response._tag === "Defect") {
      // A server-level defect ends every request in flight; none may wait forever.
      const waiting = [...pending.values()];
      pending.clear();
      for (const deferred of waiting) yield* Deferred.die(deferred, new Error(String(response.defect)));
      return;
    }
    if (response._tag !== "Exit") return;
    const deferred = pending.get(String(response.requestId));
    if (!deferred) return;
    pending.delete(String(response.requestId));
    const exit = response.exit as Exit.Exit<unknown, unknown>;
    yield* Exit.isFailure(exit) ? Deferred.die(deferred, rejection(exit.cause)) : Deferred.succeed(deferred, exit.value);
  });
  const server = yield* RpcServer.makeNoSerialization(UnaryProtocol, { onFromServer: settle, concurrency: "unbounded", disableFatalDefects: true });
  const call = Effect.fn("DoRpc.call")(function* (tag: UnaryTag, payload: Record<string, unknown>) {
    const id = String((next += 1));
    const deferred = yield* Deferred.make<unknown>();
    pending.set(id, deferred);
    yield* server.write(0, { _tag: "Request", id: RpcMessage.RequestId(id), tag, payload, headers: Headers.empty } as never);
    return yield* Deferred.await(deferred);
  });
  return DoRpc.of({ call });
});

export const layer = Layer.effect(DoRpc, make).pipe(Layer.provide(HandlersLayer));
