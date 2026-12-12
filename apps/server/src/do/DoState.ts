import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Semaphore from "effect/Semaphore";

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
    /** One send at a time per session, so a replayed send cannot race the one it repeats. */
    readonly sendLocks: Map<string, Semaphore.Semaphore>;
    /** The queued sends a send folded into its own turn, by that send's operationId, until its entry is placed. */
    readonly foldedInto: Map<string, readonly string[]>;
    readonly syncedModels: Map<string, string>;
    readonly naming: Set<string>;
    /** Logs a warning once per key for the instance's life. */
    readonly warn: (key: string, message: string, cause: unknown) => Effect.Effect<void>;
  }
>()("@kiko/server/do/DoState") {}
