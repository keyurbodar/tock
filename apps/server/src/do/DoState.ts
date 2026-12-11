import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

/**
 * What one Durable Object instance tracks in memory about its chats: which sessions run, wait in a queue or are waking,
 * which turn was settled after a wake, and the last operation each session placed. It is lost with the instance.
 */
export class DoState extends Context.Service<
  DoState,
  {
    readonly runningSessions: Set<string>;
    readonly queuedSessions: Set<string>;
    readonly wakingSessions: Set<string>;
    readonly backgroundSessions: Set<string>;
    readonly reconciledSessions: Set<string>;
    readonly lastOperationId: Map<string, string>;
    readonly syncedModels: Map<string, string>;
    readonly naming: Set<string>;
    /** Logs a warning once per key for the instance's life. */
    readonly warn: (key: string, message: string, cause: unknown) => Effect.Effect<void>;
  }
>()("@kiko/server/do/DoState") {}

/** The MCP connections' idle closer: a turn starting holds them open, a settled turn starts the grace period. */
export interface IdleCloser {
  readonly cancel: () => void;
  readonly schedule: () => void;
}
