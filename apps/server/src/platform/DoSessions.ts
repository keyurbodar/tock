import type { PiReceipt } from "agents/harness/pi";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import type { NotificationUrgency, NotifyResult, WakeSessionOptions } from "../types.js";

export interface PromptResult {
  readonly status: string;
  readonly text?: string;
  readonly reason?: string;
}

/** The Durable Object's session orchestration (wake, prompt, notify) for domain code. */
export interface SessionCommands {
  readonly owner: Effect.Effect<string>;
  readonly wake: (opts: WakeSessionOptions) => Effect.Effect<PiReceipt & { readonly sessionId?: string }>;
  readonly prompt: (text: string, sessionId: string) => Effect.Effect<PromptResult>;
  readonly endRun: (sessionId: string) => Effect.Effect<void>;
  readonly syncModel: (sessionId: string) => Effect.Effect<void>;
  readonly notifyOwner: (title: string, body: string, urgency?: NotificationUrgency, sessionId?: string) => Effect.Effect<NotifyResult>;
  readonly refreshModels: (providers?: readonly string[]) => Effect.Effect<{ readonly refreshed: boolean; readonly errorCount: number }>;
}

/** The session commands, served by the Durable Object once it is built. */
export class DoSessions extends Context.Service<
  DoSessions,
  SessionCommands & {
    /** Installs the Durable Object's session commands for as long as the caller's scope lives. */
    readonly serve: (commands: SessionCommands) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("@kiko/server/platform/DoSessions") {}

export const layer = Layer.sync(DoSessions, () => {
  let served: SessionCommands | undefined;
  const via = <A>(use: (commands: SessionCommands) => Effect.Effect<A>) =>
    Effect.suspend(() => (served ? use(served) : Effect.die(new Error("DoSessions was called before the Durable Object served it"))));
  return DoSessions.of({
    owner: via((commands) => commands.owner),
    wake: Effect.fn("DoSessions.wake")((opts: WakeSessionOptions) => via((commands) => commands.wake(opts))),
    prompt: Effect.fn("DoSessions.prompt")((text: string, sessionId: string) => via((commands) => commands.prompt(text, sessionId))),
    endRun: Effect.fn("DoSessions.endRun")((sessionId: string) => via((commands) => commands.endRun(sessionId))),
    syncModel: Effect.fn("DoSessions.syncModel")((sessionId: string) => via((commands) => commands.syncModel(sessionId))),
    notifyOwner: Effect.fn("DoSessions.notifyOwner")((title: string, body: string, urgency?: NotificationUrgency, sessionId?: string) =>
      via((commands) => commands.notifyOwner(title, body, urgency, sessionId)),
    ),
    refreshModels: Effect.fn("DoSessions.refreshModels")((providers?: readonly string[]) => via((commands) => commands.refreshModels(providers))),
    serve: Effect.fn("DoSessions.serve")((commands: SessionCommands) =>
      Effect.acquireRelease(
        Effect.sync(() => void (served = commands)),
        () => Effect.sync(() => void (served = undefined)),
      ),
    ),
  });
});
