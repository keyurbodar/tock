import * as Effect from "effect/Effect";
import { Settings } from "../../storage/Settings.js";
import * as ops from "../session-ops.js";
import { DoContext } from "./DoContext.js";
import { promised } from "./failure.js";
import type { Payload } from "./types.js";

export const settingsHandlers = {
  "settings.get": Effect.fn("Rpc.settings.get")(function* (_payload: Payload<"settings.get">) {
    const settings = yield* Settings;
    return yield* settings.get();
  }),
  "settings.update": Effect.fn("Rpc.settings.update")(function* (payload: Payload<"settings.update">) {
    const ctx = yield* DoContext;
    return yield* promised(() => ops.updateSettings(ctx, payload.patch));
  }),
};
