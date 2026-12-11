import { RpcFailure } from "@kiko/protocol";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

/** Any handler failure as the protocol's RpcFailure, keeping a domain error's code when it has one. */
export const toRpcFailure = (cause: unknown): RpcFailure =>
  new RpcFailure({
    code:
      Predicate.isObject(cause) && typeof cause.code === "string" ? cause.code : "request_failed",
    message:
      Predicate.isObject(cause) && typeof cause.message === "string"
        ? cause.message
        : String(cause),
  });

/** Promise work the Durable Object owns, as a handler step whose rejection is the request's RpcFailure. */
export const promised = <A>(evaluate: () => PromiseLike<A>): Effect.Effect<A, RpcFailure> =>
  Effect.tryPromise({ try: evaluate, catch: toRpcFailure });

/** An Effect whose error channel is `never` gets this marker instead of passing as an Effect: there is nothing to map. */
type MayFail<E> = [E] extends [never] ? { readonly "cannot fail: drop the RPC failure mapping": never } : unknown;

/** The request's RpcFailure for a handler step that can fail. A step that cannot fail does not compile here. */
export const asRpcFailure = <A, E, R>(self: Effect.Effect<A, E, R> & MayFail<E>): Effect.Effect<A, RpcFailure, R> =>
  Effect.mapError(self, toRpcFailure);
