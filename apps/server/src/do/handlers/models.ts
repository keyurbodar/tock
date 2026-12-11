import * as Effect from "effect/Effect";
import { DomainEvents } from "../../platform/DomainEvents.js";
import { SessionOps } from "../SessionOps.js";
import { toRpcFailure } from "./failure.js";
import type { Payload } from "./types.js";

export const modelHandlers = {
  "models.list": Effect.fn("Rpc.models.list")(function* (payload: Payload<"models.list">) {
    return yield* (yield* SessionOps).listModels(payload.provider).pipe(Effect.mapError(toRpcFailure));
  }),
  "models.refresh": Effect.fn("Rpc.models.refresh")(function* (payload: Payload<"models.refresh">) {
    const events = yield* DomainEvents;
    const refreshed = yield* (yield* SessionOps).refreshModels(payload.providers).pipe(Effect.mapError(toRpcFailure));
    yield* events.announce("domain.changed", { domain: "models", action: "upsert", id: "refresh" });
    return refreshed;
  }),
};
