import * as Effect from "effect/Effect";
import { Settings } from "../../storage/Settings.js";
import type { Payload } from "./types.js";

export const settingsHandlers = {
  "settings.get": Effect.fn("Rpc.settings.get")(function* (_payload: Payload<"settings.get">) {
    const settings = yield* Settings;
    return yield* settings.get();
  }),
};
