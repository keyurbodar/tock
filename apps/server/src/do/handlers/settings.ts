import * as Effect from "effect/Effect";
import { Settings } from "../../storage/Settings.js";
import { SessionOps } from "../SessionOps.js";
import { toRpcFailure } from "./failure.js";
import type { Payload } from "./types.js";

export const settingsHandlers = {
  "settings.get": Effect.fn("Rpc.settings.get")(function* (_payload: Payload<"settings.get">) {
    const settings = yield* Settings;
    return yield* settings.get();
  }),
  "settings.update": Effect.fn("Rpc.settings.update")(function* (payload: Payload<"settings.update">) {
    return yield* (yield* SessionOps).updateSettings(payload.patch).pipe(Effect.mapError(toRpcFailure));
  }),
};
