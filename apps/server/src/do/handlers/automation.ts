import * as Effect from "effect/Effect";
import { Pipelines } from "../../automation/Pipelines.js";
import { Push } from "../../automation/Push.js";
import { toRpcFailure } from "./failure.js";
import type { Payload } from "./types.js";

export const pipelineHandlers = {
  "pipeline.list": Effect.fn("Rpc.pipeline.list")(function* (_payload: Payload<"pipeline.list">) {
    const pipelines = yield* Pipelines;
    return yield* pipelines.list();
  }),
  "pipeline.upsert": Effect.fn("Rpc.pipeline.upsert")(function* (payload: Payload<"pipeline.upsert">) {
    const pipelines = yield* Pipelines;
    return yield* pipelines.upsert(payload.pipeline).pipe(Effect.mapError(toRpcFailure));
  }),
  "pipeline.delete": Effect.fn("Rpc.pipeline.delete")(function* (payload: Payload<"pipeline.delete">) {
    const pipelines = yield* Pipelines;
    return { deleted: yield* pipelines.delete(payload.pipelineId) };
  }),
  "pipeline.run": Effect.fn("Rpc.pipeline.run")(function* (payload: Payload<"pipeline.run">) {
    const pipelines = yield* Pipelines;
    return yield* pipelines.run(payload.pipelineId, payload.input ?? "").pipe(Effect.mapError(toRpcFailure));
  }),
  "pipeline.resume": Effect.fn("Rpc.pipeline.resume")(function* (payload: Payload<"pipeline.resume">) {
    const pipelines = yield* Pipelines;
    return yield* pipelines
      .resume(payload.runId, payload.approved ?? true, payload.note)
      .pipe(Effect.mapError(toRpcFailure));
  }),
  "pipeline.runs": Effect.fn("Rpc.pipeline.runs")(function* (payload: Payload<"pipeline.runs">) {
    const pipelines = yield* Pipelines;
    return yield* pipelines.listRuns(payload.pipelineId, payload.limit ?? 20);
  }),
};

export const pushHandlers = {
  "push.subscribe": Effect.fn("Rpc.push.subscribe")(function* (payload: Payload<"push.subscribe">) {
    const push = yield* Push;
    return yield* push.subscribe(payload.endpoint, payload.p256dh, payload.auth, payload.label);
  }),
  "push.list": Effect.fn("Rpc.push.list")(function* (payload: Payload<"push.list">) {
    const push = yield* Push;
    return { devices: yield* push.listDevices(payload.endpoint) };
  }),
  "push.unsubscribe": Effect.fn("Rpc.push.unsubscribe")(function* (payload: Payload<"push.unsubscribe">) {
    const push = yield* Push;
    return { deleted: yield* push.unsubscribe(payload.endpoint) };
  }),
  "notifications.list": Effect.fn("Rpc.notifications.list")(function* (_payload: Payload<"notifications.list">) {
    const push = yield* Push;
    return yield* push.listQueued();
  }),
  "notifications.flush": Effect.fn("Rpc.notifications.flush")(function* (_payload: Payload<"notifications.flush">) {
    const push = yield* Push;
    return yield* push.flush();
  }),
};
