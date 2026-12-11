import type { PiHarness } from "agents/harness/pi";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import type { Env } from "../env.js";
import { DoEnv } from "../platform/DoEnv.js";
import * as DoMcpClient from "../platform/DoMcpClient.js";
import * as DoSessions from "../platform/DoSessions.js";
import { DoStorage } from "../platform/DoStorage.js";
import * as DoTasks from "../platform/DoTasks.js";
import * as DomainEvents from "../platform/DomainEvents.js";
import { DomainLayer } from "../platform/DomainLayer.js";
import * as Outbound from "../platform/Outbound.js";
import { DoInstance } from "./DoInstance.js";
import { DoState } from "./DoState.js";
import * as McpIdle from "./McpIdle.js";
import * as DoRpc from "./rpc-server.js";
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

/** One runtime per Durable Object instance: its services, the domain's and the platform's. Effects run on it only at the DO's entry points. */
export const makeDoRuntime = (seed: DoSeed) => {
  const platform = Layer.mergeAll(
    Layer.succeed(DoEnv, DoEnv.of(seed.env)),
    DoTasks.layer(seed),
    DomainEvents.layer,
    DoSessions.layer,
    DoMcpClient.layer(seed.mcpClient),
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
  return ManagedRuntime.make(
    DoRpc.layer.pipe(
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
