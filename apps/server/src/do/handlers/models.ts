import * as Effect from "effect/Effect";
import { DomainEvents } from "../../platform/DomainEvents.js";
import * as ops from "../session-ops.js";
import { DoContext } from "./DoContext.js";
import { promised } from "./failure.js";
import type { Payload } from "./types.js";

export const modelHandlers = {
  "models.list": Effect.fn("Rpc.models.list")(function* (payload: Payload<"models.list">) {
    const ctx = yield* DoContext;
    return yield* promised(() => ops.listAvailableModels(ctx, payload.provider));
  }),
  "models.refresh": Effect.fn("Rpc.models.refresh")(function* (payload: Payload<"models.refresh">) {
    const ctx = yield* DoContext;
    const events = yield* DomainEvents;
    const refreshed = yield* promised(() => ctx.refreshModels(payload.providers));
    yield* events.announce("domain.changed", { domain: "models", action: "upsert", id: "refresh" });
    return refreshed;
  }),
};
