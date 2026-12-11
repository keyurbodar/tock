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
      try: () => dispatchRpcRequest(ctx, options.rpc._tag as RequestTag, payload as Record<string, unknown>),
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
  "thread.update": residual,
  "thread.configure": residual,
  "thread.delete": residual,
  "thread.read": residual,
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
  "mcp.upsert": residual,
  "mcp.connectOAuth": residual,
  "mcp.freshSignIn": residual,
  "mcp.reconnect": residual,
  "mcp.tools": residual,
  "mcp.composioToolkit": residual,
  "mcp.registrySearch": residual,
  "catalog.sources.list": residual,
  "catalog.sources.add": residual,
  "catalog.sources.toggle": residual,
  "catalog.sources.remove": residual,
  "catalog.explore": residual,
  "catalog.refresh": residual,
  "catalog.tools": residual,
  "catalog.inspectPlugin": residual,
  "catalog.readRepoFile": residual,
  "plugin.list": residual,
  "plugin.install": residual,
  "plugin.toggle": residual,
  "plugin.uninstall": residual,
  "plugin.refresh": residual,
  "plugin.readFile": residual,
  "plugin.upload": residual,
  "routine.list": residual,
  "routine.runs": residual,
  "routine.upsert": residual,
  "routine.delete": residual,
  "routine.runNow": residual,
  "routine.stopRun": residual,
  "pipeline.list": residual,
  "pipeline.upsert": residual,
  "pipeline.delete": residual,
  "pipeline.run": residual,
  "pipeline.resume": residual,
  "pipeline.runs": residual,
  "workspace.list": residual,
  "workspace.read": residual,
  "workspace.write": residual,
  "workspace.delete": residual,
  "workspace.move": residual,
  "workspace.mkdir": residual,
  "workspace.rollback": residual,
  "workspace.search": residual,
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
  "proactive.sync": residual,
  "notifications.list": residual,
  "notifications.flush": residual,
  "skill.list": residual,
  "skill.upsert": residual,
  "skill.update": residual,
  "skill.import": residual,
  "skill.delete": residual,
  "file.list": residual,
  "file.delete": residual,
  "push.subscribe": residual,
  "push.list": residual,
  "push.unsubscribe": residual,
};
