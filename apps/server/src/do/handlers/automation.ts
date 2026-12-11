import * as Effect from "effect/Effect";
import { Push } from "../../automation/Push.js";
import type { Payload } from "./types.js";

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
