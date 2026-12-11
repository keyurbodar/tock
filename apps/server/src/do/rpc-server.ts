import { RpcProtocol, type RequestTag } from "@kiko/protocol";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcMessage from "effect/rpc/RpcMessage";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Schema from "effect/Schema";
import type { DomainRuntime } from "../platform/DomainRuntime.js";
import type { KikoContext } from "./context.js";
import { DoContext } from "./handlers/DoContext.js";
import { HandlersLayer } from "./handlers/index.js";

type Rpcs = RpcGroup.Rpcs<typeof RpcProtocol>;

class DoRpcServer extends Context.Service<DoRpcServer, RpcServer.RpcServer<Rpcs>>()(
  "@kiko/server/do/rpc-server/DoRpcServer",
) {}

/** Unary methods answered by `RpcServer.makeNoSerialization` over the RpcProtocol handlers, on the DO's own runtime. */
export interface DoRpc {
  readonly call: (tag: RequestTag, payload: Record<string, unknown>) => Promise<unknown>;
}

interface Pending {
  readonly tag: RequestTag;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: unknown) => void;
}

/** The error a socket frame reports: a domain failure keeps its code, a defect stays an Error. */
const rejection = (cause: Cause.Cause<unknown>): unknown => {
  const failure = Cause.findErrorOption(cause);
  if (failure._tag === "Some") {
    const error = failure.value as { readonly code?: unknown; readonly message?: unknown };
    return Object.assign(new Error(String(error.message ?? "request_failed")), { code: typeof error.code === "string" ? error.code : "request_failed" });
  }
  return Cause.squash(cause);
};

export function makeDoRpc(domain: DomainRuntime, ctx: KikoContext): DoRpc {
  const pending = new Map<string, Pending>();
  let next = 0;
  const encoders = new Map<string, (value: unknown) => unknown>();
  const encode = (tag: RequestTag, value: unknown) => {
    let encoder = encoders.get(tag);
    if (!encoder) {
      const rpc = RpcProtocol.requests.get(tag)!;
      encoder = Schema.encodeUnknownSync(rpc.successSchema as Schema.Codec<unknown, unknown>);
      encoders.set(tag, encoder);
    }
    return encoder(value);
  };
  const settle = (response: RpcMessage.FromServer<Rpcs>) =>
    Effect.sync(() => {
      if (response._tag === "Defect") {
        // A server-level defect ends every request in flight; none may wait forever.
        for (const waiting of pending.values()) waiting.reject(new Error(String(response.defect)));
        pending.clear();
        return;
      }
      if (response._tag !== "Exit") return;
      const waiting = pending.get(String(response.requestId));
      if (!waiting) return;
      pending.delete(String(response.requestId));
      const exit = response.exit as Exit.Exit<unknown, unknown>;
      if (Exit.isFailure(exit)) return waiting.reject(rejection(exit.cause));
      try {
        waiting.resolve(encode(waiting.tag, exit.value));
      } catch (error) {
        waiting.reject(error);
      }
    });
  const runtime = ManagedRuntime.make(
    Layer.effect(DoRpcServer, RpcServer.makeNoSerialization(RpcProtocol, { onFromServer: settle, concurrency: "unbounded", disableFatalDefects: true })).pipe(
      Layer.provide(HandlersLayer),
      Layer.provide(Layer.succeed(DoContext, ctx)),
      Layer.provide(Layer.effectContext(domain.contextEffect)),
    ),
  );
  return {
    call: (tag, payload) =>
      new Promise((resolve, reject) => {
        const id = String((next += 1));
        pending.set(id, { tag, resolve, reject });
        runtime.runFork(
          DoRpcServer.use((server) =>
            server.write(0, { _tag: "Request", id: RpcMessage.RequestId(id), tag, payload, headers: Headers.empty } as never),
          ),
        );
      }),
  };
}
