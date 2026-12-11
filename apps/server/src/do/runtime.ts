import type { EntryRecord } from "@earendil-works/pi-durable";
import type { DomainChangedPayload, SyncDomain } from "@kiko/protocol";
import type { PiHarness } from "agents/harness/pi";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as AutomationHost from "../automation/AutomationHost.js";
import type { Env } from "../env.js";
import { DoEnv } from "../platform/DoEnv.js";
import * as DoMcpClient from "../platform/DoMcpClient.js";
import * as DoSessions from "../platform/DoSessions.js";
import { DoStorage } from "../platform/DoStorage.js";
import * as DoTasks from "../platform/DoTasks.js";
import { DomainEvents, type DomainChange } from "../platform/DomainEvents.js";
import { DomainLayer } from "../platform/DomainLayer.js";
import * as Outbound from "../platform/Outbound.js";
import { DoInstance } from "./DoInstance.js";
import { DoState } from "./DoState.js";
import * as RunSettlement from "./RunSettlement.js";
import * as RunState from "./RunState.js";
import * as SessionList from "./SessionList.js";
import * as StreamHub from "./StreamHub.js";

/** Everything the Durable Object hands its runtime: its handles, bindings and scheduler, and the parts not yet services. */
export interface DoSeed {
  readonly ctx: DurableObjectState;
  readonly env: Env;
  readonly harness: PiHarness;
  readonly scheduler: DoTasks.DoScheduler & RunState.AskScheduler;
  readonly mcpClient: DoMcpClient.McpClientCapability;
  readonly state: DoState["Service"];
  readonly sessions: DoSessions.DoSessionsCallbacks;
  readonly automation: AutomationHost.AutomationHostCallbacks;
  readonly mcpIdle: RunSettlement.IdleCloser;
  readonly consolidate: (sessionId: string, entries: readonly EntryRecord[]) => Promise<void>;
}

/** Where domain events go once the stream hub exists; the domain is built first, and nothing it says before is heard. */
interface EventSink {
  announce: (event: string, payload: unknown) => Effect.Effect<void>;
}

const domainEvents = (sink: EventSink) =>
  Layer.effect(
    DomainEvents,
    Effect.gen(function* () {
      const { sql } = yield* DoStorage;
      const threadOf = (raw: string): string =>
        sql.exec<{ id: string }>("SELECT id FROM tock_threads WHERE session = ? AND deleted = 0", raw).toArray()[0]?.id ?? raw;
      return DomainEvents.of({
        announce: Effect.fn("DomainEvents.announce")((event: string, payload: unknown) => Effect.suspend(() => sink.announce(event, payload))),
        changed: Effect.fn("DomainEvents.changed")((domain: SyncDomain, change: DomainChange) =>
          Effect.suspend(() => {
            const payload: DomainChangedPayload = {
              domain,
              action: change.action,
              ...(change.id !== undefined ? { id: change.id } : {}),
              ...(change.channelId !== undefined ? { channelId: change.channelId ? threadOf(change.channelId) : null } : {}),
            };
            return sink.announce("domain.changed", payload);
          }),
        ),
      });
    }),
  );

/** One runtime per Durable Object instance: its services, the domain's and the platform's. Effects run on it only at the DO's entry points. */
export const makeDoRuntime = (seed: DoSeed) => {
  const sink: EventSink = { announce: () => Effect.void };
  const platform = Layer.mergeAll(
    Layer.succeed(DoEnv, DoEnv.of(seed.env)),
    DoTasks.layer(seed),
    domainEvents(sink),
    DoSessions.layer(seed.sessions),
    DoMcpClient.layer(seed.mcpClient),
    AutomationHost.layer(seed.automation),
    Outbound.layer,
    SecureRandom.layerWebCrypto,
    Layer.succeed(DoInstance, DoInstance.of({ ctx: seed.ctx, harness: seed.harness })),
    Layer.succeed(DoState, DoState.of(seed.state)),
  ).pipe(Layer.provideMerge(Layer.succeed(DoStorage, DoStorage.of({ storage: seed.ctx.storage, sql: seed.ctx.storage.sql }))));
  const bindings = Layer.effectDiscard(
    Effect.gen(function* () {
      sink.announce = (yield* StreamHub.StreamHub).announce;
    }),
  );
  return ManagedRuntime.make(
    bindings.pipe(
      Layer.provideMerge(Layer.merge(SessionList.layer, RunSettlement.layer(seed))),
      Layer.provideMerge(RunState.layer(seed.scheduler)),
      Layer.provideMerge(StreamHub.layer),
      Layer.provideMerge(DomainLayer),
      Layer.provideMerge(platform),
    ),
  );
};

export type DoRuntime = ReturnType<typeof makeDoRuntime>;
