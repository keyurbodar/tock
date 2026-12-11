import * as Effect from "effect/Effect";
import { Mcp } from "../../mcp/Mcp.js";
import { mcpServerView } from "../../mcp/policy.js";
import { DomainEvents } from "../../platform/DomainEvents.js";
import { toRpcFailure } from "./failure.js";
import type { Payload } from "./types.js";

export const mcpHandlers = {
  "mcp.list": Effect.fn("Rpc.mcp.list")(function* (_payload: Payload<"mcp.list">) {
    const mcp = yield* Mcp;
    return yield* mcp.listServerViews();
  }),
  "mcp.test": Effect.fn("Rpc.mcp.test")(function* (payload: Payload<"mcp.test">) {
    const mcp = yield* Mcp;
    const events = yield* DomainEvents;
    const view = mcpServerView(yield* mcp.checkServer(payload.idOrName).pipe(Effect.mapError(toRpcFailure)));
    yield* events.announce("domain.changed", { domain: "mcp", action: "refresh", id: view.name });
    return view;
  }),
  "mcp.enable": Effect.fn("Rpc.mcp.enable")(function* (payload: Payload<"mcp.enable">) {
    const mcp = yield* Mcp;
    const events = yield* DomainEvents;
    const view = mcpServerView(yield* mcp.setEnabled(payload.idOrName, payload.enabled).pipe(Effect.mapError(toRpcFailure)));
    yield* events.announce("domain.changed", { domain: "mcp", action: "upsert", id: view.name });
    return view;
  }),
  "mcp.delete": Effect.fn("Rpc.mcp.delete")(function* (payload: Payload<"mcp.delete">) {
    const mcp = yield* Mcp;
    const events = yield* DomainEvents;
    const deleted = yield* mcp.deleteServer(payload.idOrName).pipe(Effect.mapError(toRpcFailure));
    if (deleted) yield* events.announce("domain.changed", { domain: "mcp", action: "delete", id: payload.idOrName });
    return { deleted };
  }),
};
