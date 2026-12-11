import type { PiReceipt } from "agents/harness/pi";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { NotificationUrgency, NotifyResult, WakeSessionOptions } from "../types.js";

export interface PromptResult {
  readonly status: string;
  readonly text?: string;
  readonly reason?: string;
}

/** The Durable Object's session orchestration, as Promise callbacks. The DO owns these; domain code only calls them. */
export interface DoSessionsCallbacks {
  readonly owner: () => string;
  readonly wake: (opts: WakeSessionOptions) => Promise<PiReceipt & { readonly sessionId?: string }>;
  readonly prompt: (text: string, sessionId: string) => Promise<PromptResult>;
  readonly endRun: (sessionId: string) => Promise<void>;
  readonly syncModel: (sessionId: string) => Promise<void>;
  readonly notifyOwner: (
    title: string,
    body: string,
    urgency?: NotificationUrgency,
    sessionId?: string,
  ) => Promise<NotifyResult>;
  readonly refreshModels: (
    providers?: readonly string[],
  ) => Promise<{ readonly refreshed: boolean; readonly errorCount: number }>;
}

/** Port to the Durable Object's session orchestration (wake, prompt, notify). Failures are defects, as before. */
export class DoSessions extends Context.Service<
  DoSessions,
  {
    readonly owner: Effect.Effect<string>;
    readonly wake: (
      opts: WakeSessionOptions,
    ) => Effect.Effect<PiReceipt & { readonly sessionId?: string }>;
    readonly prompt: (text: string, sessionId: string) => Effect.Effect<PromptResult>;
    readonly endRun: (sessionId: string) => Effect.Effect<void>;
    readonly syncModel: (sessionId: string) => Effect.Effect<void>;
    readonly notifyOwner: (
      title: string,
      body: string,
      urgency?: NotificationUrgency,
      sessionId?: string,
    ) => Effect.Effect<NotifyResult>;
    readonly refreshModels: (
      providers?: readonly string[],
    ) => Effect.Effect<{ readonly refreshed: boolean; readonly errorCount: number }>;
  }
>()("@kiko/server/platform/DoSessions") {}

export const layer = (callbacks: DoSessionsCallbacks) =>
  Layer.succeed(
    DoSessions,
    DoSessions.of({
      owner: Effect.sync(() => callbacks.owner()),
      wake: Effect.fn("DoSessions.wake")((opts: WakeSessionOptions) =>
        Effect.promise(() => callbacks.wake(opts)),
      ),
      prompt: Effect.fn("DoSessions.prompt")((text: string, sessionId: string) =>
        Effect.promise(() => callbacks.prompt(text, sessionId)),
      ),
      endRun: Effect.fn("DoSessions.endRun")((sessionId: string) =>
        Effect.promise(() => callbacks.endRun(sessionId)),
      ),
      syncModel: Effect.fn("DoSessions.syncModel")((sessionId: string) =>
        Effect.promise(() => callbacks.syncModel(sessionId)),
      ),
      notifyOwner: Effect.fn("DoSessions.notifyOwner")(
        (title: string, body: string, urgency?: NotificationUrgency, sessionId?: string) =>
          Effect.promise(() => callbacks.notifyOwner(title, body, urgency, sessionId)),
      ),
      refreshModels: Effect.fn("DoSessions.refreshModels")((providers?: readonly string[]) =>
        Effect.promise(() => callbacks.refreshModels(providers)),
      ),
    }),
  );
