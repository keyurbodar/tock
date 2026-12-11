import type { RequestTag, RpcFailure } from "@kiko/protocol";
import * as Effect from "effect/Effect";
import type * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";
import { dispatchRpcRequest } from "../rpc.js";
import { DoContext } from "./DoContext.js";
import { toRpcFailure } from "./failure.js";

/**
 * A method whose work still lives in the `do/rpc.ts` dispatcher (its area is not converted to services yet). The
 * answer is decoded with the method's success schema, so it leaves as the type the protocol declares.
 */
const residual = <Current extends Rpc.AnyWithProps>(
  payload: Rpc.Payload<Current>,
  options: { readonly rpc: Current },
): Effect.Effect<Rpc.Success<Current>, RpcFailure, DoContext> =>
  Effect.gen(function* () {
    const ctx = yield* DoContext;
    const answer = yield* Effect.tryPromise({
      try: () =>
        dispatchRpcRequest(ctx, options.rpc._tag as RequestTag, payload as Record<string, unknown>),
      catch: toRpcFailure,
    });
    const success = options.rpc.successSchema as Schema.Codec<Rpc.Success<Current>, unknown>;
    return yield* Schema.decodeUnknownEffect(success)(answer).pipe(Effect.mapError(toRpcFailure));
  }).pipe(Effect.withSpan(`Rpc.${options.rpc._tag}`));

/** Methods still answered by the residual dispatcher. Each moves to its area's handler module as the area converts. */
export const residualHandlers = {
  "chat.send": residual,
  "session.configure": residual,
  "chat.history": residual,
  "chat.toolOutput": residual,
  "chat.abort": residual,
  "chat.steer": residual,
  "ask.answer": residual,
  "session.list": residual,
  "session.settled": residual,
  "session.search": residual,
  "owner.get": residual,
  "session.create": residual,
  "session.messages": residual,
  "settings.update": residual,
  "models.list": residual,
  "models.refresh": residual,
  "providers.list": residual,
  "providers.setApiKey": residual,
  "providers.oauthStart": residual,
  "providers.oauthSubmit": residual,
  "providers.oauthStatus": residual,
  "providers.disconnect": residual,
  "subagent.list": residual,
  "subagent.stop": residual,
  "subagent.stopAll": residual,
  "surface.action": residual,
  "visual.share": residual,
  "artifact.list": residual,
  "artifact.get": residual,
  "artifact.theme.update": residual,
  "artifact.refresh": residual,
  "artifact.publish": residual,
  "artifact.versions": residual,
  "artifact.rollback": residual,
  "artifact.delete": residual,
};
