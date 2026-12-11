import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import type { PiReceipt } from "agents/harness/pi";
import type { Env } from "../env.js";
import type { NotificationUrgency, NotifyResult, WakeSessionOptions } from "../types.js";
import { DoEnv } from "./DoEnv.js";
import * as DoMcpClient from "./DoMcpClient.js";
import * as DoSessions from "./DoSessions.js";
import type { PromptResult } from "./DoSessions.js";
import { DoStorage } from "./DoStorage.js";
import * as DoTasks from "./DoTasks.js";
import * as DomainEvents from "./DomainEvents.js";
import { DomainLayer } from "./DomainLayer.js";
import * as Outbound from "./Outbound.js";

export interface SessionCallbacks {
  readonly owner: () => string;
  readonly wake: (opts: WakeSessionOptions) => Promise<PiReceipt & { readonly sessionId?: string }>;
  readonly prompt: (text: string, sessionId: string) => Promise<PromptResult>;
  readonly endRun: (sessionId: string) => Promise<void>;
  readonly syncModel: (sessionId: string) => Promise<void>;
  readonly notifyOwner: (title: string, body: string, urgency?: NotificationUrgency, sessionId?: string) => Promise<NotifyResult>;
  readonly refreshModels: (providers?: readonly string[]) => Promise<{ readonly refreshed: boolean; readonly errorCount: number }>;
}

/** Everything a Durable Object hands the domain: its state, bindings, scheduler, event sink and session callbacks. */
export interface DoSeed {
  readonly ctx: DurableObjectState;
  readonly env: Env;
  readonly scheduler: DoTasks.DoScheduler;
  readonly announce: (event: string, payload: unknown) => void;
  readonly sessions: SessionCallbacks;
  /** The DO's MCP client capability, installed on its Lifecycle at construction and loaded on first use. */
  readonly mcpClient: DoMcpClient.McpClientCapability;
}

const platformLayer = (seed: DoSeed) =>
  Layer.mergeAll(
    Layer.succeed(DoEnv, DoEnv.of(seed.env)),
    DoTasks.layer(seed),
    DomainEvents.layer,
    DoSessions.layer,
    DoMcpClient.layer(seed.mcpClient),
    Outbound.layer,
    SecureRandom.layerWebCrypto,
  ).pipe(
    Layer.provideMerge(
      Layer.succeed(
        DoStorage,
        DoStorage.of({ storage: seed.ctx.storage, sql: seed.ctx.storage.sql }),
      ),
    ),
  );

const seedBindings = (seed: DoSeed) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      yield* (yield* DomainEvents.DomainEvents).listen((event, payload) => Effect.sync(() => seed.announce(event, payload)));
      const { sessions } = seed;
      yield* (yield* DoSessions.DoSessions).serve({
        owner: Effect.sync(() => sessions.owner()),
        wake: (opts) => Effect.promise(() => sessions.wake(opts)),
        prompt: (text, sessionId) => Effect.promise(() => sessions.prompt(text, sessionId)),
        endRun: (sessionId) => Effect.promise(() => sessions.endRun(sessionId)),
        syncModel: (sessionId) => Effect.promise(() => sessions.syncModel(sessionId)),
        notifyOwner: (title, body, urgency, sessionId) => Effect.promise(() => sessions.notifyOwner(title, body, urgency, sessionId)),
        refreshModels: (providers) => Effect.promise(() => sessions.refreshModels(providers)),
      });
    }),
  );

/** One runtime per Durable Object instance. Its lifetime is the instance's; effects run only at the DO's boundaries. */
export const makeDomainRuntime = (seed: DoSeed) =>
  ManagedRuntime.make(seedBindings(seed).pipe(Layer.provideMerge(DomainLayer), Layer.provideMerge(platformLayer(seed))));

export type DomainRuntime = ReturnType<typeof makeDomainRuntime>;
