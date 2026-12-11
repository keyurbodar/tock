import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as AutomationHost from "../automation/AutomationHost.js";
import type { Env } from "../env.js";
import { DoEnv } from "./DoEnv.js";
import * as DoMcpClient from "./DoMcpClient.js";
import * as DoSessions from "./DoSessions.js";
import { DoStorage } from "./DoStorage.js";
import * as DoTasks from "./DoTasks.js";
import * as DomainEvents from "./DomainEvents.js";
import { DomainLayer } from "./DomainLayer.js";
import * as Outbound from "./Outbound.js";

/** Everything a Durable Object hands the domain: its state, bindings, scheduler, event sink and session callbacks. */
export interface DoSeed {
  readonly ctx: DurableObjectState;
  readonly env: Env;
  readonly scheduler: DoTasks.DoScheduler;
  readonly announce: (event: string, payload: unknown) => void;
  readonly sessions: DoSessions.DoSessionsCallbacks;
  /** The DO's MCP client capability, installed on its Lifecycle at construction and loaded on first use. */
  readonly mcpClient: DoMcpClient.McpClientCapability;
  /** The djs sandbox, workspace scripts and inbound email, for routines and webhooks. */
  readonly automation: AutomationHost.AutomationHostCallbacks;
}

const platformLayer = (seed: DoSeed) =>
  Layer.mergeAll(
    Layer.succeed(DoEnv, DoEnv.of(seed.env)),
    DoTasks.layer(seed),
    DomainEvents.layer(seed.announce),
    DoSessions.layer(seed.sessions),
    DoMcpClient.layer(seed.mcpClient),
    AutomationHost.layer(seed.automation),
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

/** One runtime per Durable Object instance. Its lifetime is the instance's; effects run only at the DO's boundaries. */
export const makeDomainRuntime = (seed: DoSeed) =>
  ManagedRuntime.make(DomainLayer.pipe(Layer.provideMerge(platformLayer(seed))));

export type DomainRuntime = ReturnType<typeof makeDomainRuntime>;
