import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { EmailThreadRecord } from "../channels/email-mime.js";

export interface CheckScriptResult {
  readonly ok: boolean;
  readonly valueJson?: string;
  readonly error?: string;
}

export type WebhookFilterVerdict =
  | { readonly ok: true; readonly pass: boolean; readonly summary?: string; readonly channelId?: string }
  | { readonly ok: false; readonly error: string };

/** What the Durable Object hands automation from areas that are not services yet, as Promise callbacks. */
export interface AutomationHostCallbacks {
  /** Runs a routine's check script read-only in the djs sandbox. */
  readonly runCheckScript: (source: string) => Promise<CheckScriptResult>;
  readonly runWebhookFilter: (
    script: string,
    input: { readonly headers: Record<string, string>; readonly payload: unknown },
  ) => Promise<WebhookFilterVerdict>;
  readonly recentEmails: (sinceMs: number, limit: number) => readonly EmailThreadRecord[];
}

/**
 * Port to the djs sandbox and inbound email for routines and webhooks. Each member goes away when its area becomes a
 * service (Djs, Email). Callback failures are defects.
 */
export class AutomationHost extends Context.Service<
  AutomationHost,
  {
    readonly runCheckScript: (source: string) => Effect.Effect<CheckScriptResult>;
    readonly runWebhookFilter: (
      script: string,
      input: { readonly headers: Record<string, string>; readonly payload: unknown },
    ) => Effect.Effect<WebhookFilterVerdict>;
    readonly recentEmails: (sinceMs: number, limit: number) => Effect.Effect<readonly EmailThreadRecord[]>;
  }
>()("@kiko/server/automation/AutomationHost") {}

export const layer = (callbacks: AutomationHostCallbacks) =>
  Layer.succeed(
    AutomationHost,
    AutomationHost.of({
      runCheckScript: Effect.fn("AutomationHost.runCheckScript")((source: string) =>
        Effect.promise(() => callbacks.runCheckScript(source)),
      ),
      runWebhookFilter: Effect.fn("AutomationHost.runWebhookFilter")(
        (script: string, input: { readonly headers: Record<string, string>; readonly payload: unknown }) =>
          Effect.promise(() => callbacks.runWebhookFilter(script, input)),
      ),
      recentEmails: Effect.fn("AutomationHost.recentEmails")((sinceMs: number, limit: number) =>
        Effect.sync(() => callbacks.recentEmails(sinceMs, limit)),
      ),
    }),
  );
