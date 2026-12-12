import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Layer from "effect/Layer";
import type { Env } from "../env.js";
import { DoEnv } from "./DoEnv.js";
import * as DoMcpClient from "./DoMcpClient.js";
import * as DoSessions from "./DoSessions.js";
import { DoStorage } from "./DoStorage.js";
import * as DoTasks from "./DoTasks.js";
import * as DomainEvents from "./DomainEvents.js";
import * as Outbound from "./Outbound.js";

/** What a Durable Object hands its platform services: its state, bindings, scheduler and MCP client capability. */
export interface PlatformSeed {
  readonly ctx: DurableObjectState;
  readonly env: Env;
  readonly scheduler: DoTasks.DoScheduler;
  readonly mcpClient: DoMcpClient.McpClientCapability;
}

/** The base services every domain service runs on, over one Durable Object. */
export const layer = (seed: PlatformSeed) =>
  Layer.mergeAll(
    Layer.succeed(DoEnv, DoEnv.of(seed.env)),
    DoTasks.layer(seed),
    DomainEvents.layer,
    DoSessions.layer,
    DoMcpClient.layer(seed.mcpClient),
    Outbound.layer,
    SecureRandom.layerWebCrypto,
  ).pipe(Layer.provideMerge(Layer.succeed(DoStorage, DoStorage.of({ storage: seed.ctx.storage, sql: seed.ctx.storage.sql }))));

export type PlatformServices = Layer.Success<ReturnType<typeof layer>>;
