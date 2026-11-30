// Ported from t3code:packages/client-runtime/src/clock.ts (declarations Tock reaches; bodies verbatim).
// @effect-diagnostics globalTimers:off globalDate:off - Render clocks for React hooks, outside an Effect runtime.

import type { EnvironmentId } from "./contracts";

// How far each environment's clock runs ahead of this one. Timers read it on
// every tick, so a reconnect's new reading lands without a re-render.
const serverClockOffsets = new Map<EnvironmentId, number>();

/** Converts client epoch milliseconds to the environment's clock. */
export function toServerClock(environmentId: EnvironmentId, clientMs: number): number {
  return clientMs + (serverClockOffsets.get(environmentId) ?? 0);
}
