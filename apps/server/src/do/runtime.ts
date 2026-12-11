import type { DomainChangedPayload, SyncDomain } from "@kiko/protocol";
import type { PiHarness } from "agents/harness/pi";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as AutomationHost from "../automation/AutomationHost.js";
import { Email } from "../channels/Email.js";
import type { Env } from "../env.js";
import { Djs } from "../runtime/Djs.js";
import type { NotificationUrgency, WakeSessionOptions } from "../types.js";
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
import * as McpIdle from "./McpIdle.js";
import * as RunSettlement from "./RunSettlement.js";
import * as RunState from "./RunState.js";
import * as SessionList from "./SessionList.js";
import * as SessionOps from "./SessionOps.js";
import * as DoWork from "./DoWork.js";
import * as StreamHub from "./StreamHub.js";

/** Everything the Durable Object hands its runtime: its handles, bindings and scheduler, and the parts not yet services. */
export interface DoSeed {
  readonly ctx: DurableObjectState;
  readonly env: Env;
  readonly harness: PiHarness;
  readonly lifecycle: DoInstance["Service"]["lifecycle"];
  readonly owner: () => string;
  readonly scheduler: DoTasks.DoScheduler & RunState.AskScheduler;
  readonly mcpClient: DoMcpClient.McpClientCapability;
  readonly state: DoState["Service"];
}

/**
 * The DO services the domain calls back into, bound once they are built: the domain is built first, so an event it
 * announces before the stream hub exists is heard by no one.
 */
interface Ports {
  announce: (event: string, payload: unknown) => Effect.Effect<void>;
  sessions?: SessionOps.SessionOps["Service"];
  djs?: Djs["Service"];
  emails?: Email["Service"];
}

/** A port's call, once its service is built; a call before that is a defect, as a domain layer never makes one. */
const bound = <S, A, E>(service: () => S | undefined, use: (service: S) => Effect.Effect<A, E>) =>
  Effect.suspend(() => {
    const built = service();
    return built === undefined ? Effect.die(new Error("a DO port was called before its service was built")) : use(built);
  }).pipe(Effect.orDie);

/** Routine check scripts, webhook filters and recent mail for automation: the domain's Djs and Email, bound late. */
const automationHost = (ports: Ports) =>
  Layer.succeed(
    AutomationHost.AutomationHost,
    AutomationHost.AutomationHost.of({
      runCheckScript: Effect.fn("AutomationHost.runCheckScript")((source: string) =>
        bound(() => ports.djs, (djs) => djs.runCode(source, {}, { readOnly: true })),
      ),
      runWebhookFilter: Effect.fn("AutomationHost.runWebhookFilter")(
        (script: string, input: { readonly headers: Record<string, string>; readonly payload: unknown }) =>
          bound(() => ports.djs, (djs) => djs.runWebhookFilter(script, { headers: input.headers, payload: input.payload })),
      ),
      recentEmails: Effect.fn("AutomationHost.recentEmails")((sinceMs: number, limit: number) =>
        bound(() => ports.emails, (emails) => emails.listRecent(sinceMs, limit)),
      ),
    }),
  );

const domainEvents = (ports: Ports) =>
  Layer.effect(
    DomainEvents,
    Effect.gen(function* () {
      const { sql } = yield* DoStorage;
      const threadOf = (raw: string): string =>
        sql.exec<{ id: string }>("SELECT id FROM tock_threads WHERE session = ? AND deleted = 0", raw).toArray()[0]?.id ?? raw;
      return DomainEvents.of({
        announce: Effect.fn("DomainEvents.announce")((event: string, payload: unknown) => Effect.suspend(() => ports.announce(event, payload))),
        changed: Effect.fn("DomainEvents.changed")((domain: SyncDomain, change: DomainChange) =>
          Effect.suspend(() => {
            const payload: DomainChangedPayload = {
              domain,
              action: change.action,
              ...(change.id !== undefined ? { id: change.id } : {}),
              ...(change.channelId !== undefined ? { channelId: change.channelId ? threadOf(change.channelId) : null } : {}),
            };
            return ports.announce("domain.changed", payload);
          }),
        ),
      });
    }),
  );

/** Session orchestration for the domain (routines, channels, tools): the DO's SessionOps, failures as defects. */
const doSessions = (ports: Ports) =>
  Layer.effect(
    DoSessions.DoSessions,
    Effect.gen(function* () {
      const instance = yield* DoInstance;
      const sessions = <A, E>(use: (ops: SessionOps.SessionOps["Service"]) => Effect.Effect<A, E>) => bound(() => ports.sessions, use);
      return DoSessions.DoSessions.of({
        owner: Effect.sync(() => instance.owner()),
        wake: Effect.fn("DoSessions.wake")((opts: WakeSessionOptions) => sessions((ops) => ops.wake(opts))),
        prompt: Effect.fn("DoSessions.prompt")((text: string, sessionId: string) => sessions((ops) => ops.prompt(text, sessionId))),
        endRun: Effect.fn("DoSessions.endRun")((sessionId: string) => sessions((ops) => ops.endRun(sessionId))),
        syncModel: Effect.fn("DoSessions.syncModel")((sessionId: string) => sessions((ops) => ops.syncModel(sessionId))),
        notifyOwner: Effect.fn("DoSessions.notifyOwner")((title: string, body: string, urgency?: NotificationUrgency, sessionId?: string) =>
          sessions((ops) => ops.notifyOwner(title, body, urgency, sessionId)),
        ),
        refreshModels: Effect.fn("DoSessions.refreshModels")((providers?: readonly string[]) => sessions((ops) => ops.refreshModels(providers))),
      });
    }),
  );

/** One runtime per Durable Object instance: its services, the domain's and the platform's. Effects run on it only at the DO's entry points. */
export const makeDoRuntime = (seed: DoSeed) => {
  const ports: Ports = { announce: () => Effect.void };
  const platform = Layer.mergeAll(
    Layer.succeed(DoEnv, DoEnv.of(seed.env)),
    DoTasks.layer(seed),
    domainEvents(ports),
    doSessions(ports),
    DoMcpClient.layer(seed.mcpClient),
    automationHost(ports),
    Outbound.layer,
    SecureRandom.layerWebCrypto,
  ).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(DoStorage, DoStorage.of({ storage: seed.ctx.storage, sql: seed.ctx.storage.sql })),
        Layer.succeed(DoInstance, DoInstance.of({ ctx: seed.ctx, harness: seed.harness, lifecycle: seed.lifecycle, owner: seed.owner })),
        Layer.succeed(DoState, DoState.of(seed.state)),
      ),
    ),
  );
  const bindings = Layer.effectDiscard(
    Effect.gen(function* () {
      ports.announce = (yield* StreamHub.StreamHub).announce;
      ports.sessions = yield* SessionOps.SessionOps;
      ports.djs = yield* Djs;
      ports.emails = yield* Email;
    }),
  );
  return ManagedRuntime.make(
    bindings.pipe(
      Layer.provideMerge(Layer.merge(SessionList.layer, RunSettlement.layer)),
      Layer.provideMerge(SessionOps.layer),
      Layer.provideMerge(Layer.mergeAll(RunState.layer(seed.scheduler), DoWork.layer, McpIdle.layer)),
      Layer.provideMerge(StreamHub.layer),
      Layer.provideMerge(DomainLayer),
      Layer.provideMerge(platform),
    ),
  );
};

export type DoRuntime = ReturnType<typeof makeDoRuntime>;
