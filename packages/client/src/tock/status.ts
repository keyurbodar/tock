import type { Pending } from "./pending";

/** The sidebar's and the row's answer for one chat, as t3code keeps it on the thread. */
export type ChatStatus = "needs" | "working" | "idle" | "failed";

/** What a chat's shell needs to know about its transcript to say whether it is working. */
export interface ShellState {
  readonly run?: unknown;
  readonly pending: readonly Pending[];
}

/**
 * A run is live, or a send is on its way. A send held while offline isn't work yet: the chat stays idle until the server
 * takes it.
 */
export function isWorking(state: ShellState | undefined, online: boolean): boolean {
  return state !== undefined && (state.run !== undefined || state.pending.some((item) => item.status !== "sending" || online));
}

/**
 * t3code's thread status, in its order: a chat asking something needs you, one that is running or sending is working, one
 * whose last turn failed is failed, and everything else is idle. Derived from the chat's own state, so a status event or a
 * frame answers it without waiting for the list.
 */
export function chatStatus(input: {
  readonly needs: string | null | undefined;
  readonly asks: boolean;
  readonly working: boolean;
  readonly error: string | null | undefined;
}): ChatStatus {
  if (input.needs || input.asks) return "needs";
  if (input.working) return "working";
  if (input.error) return "failed";
  return "idle";
}
