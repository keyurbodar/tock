import { env as testEnv } from "cloudflare:test";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Routines from "../../src/automation/Routines.js";
import * as Extract from "../../src/files/Extract.js";
import * as Files from "../../src/files/Files.js";
import type { Workspace } from "../../src/files/Workspace.js";
import * as Mcp from "../../src/mcp/Mcp.js";
import * as Embeddings from "../../src/memory/Embeddings.js";
import * as Memory from "../../src/memory/Memory.js";
import * as Skills from "../../src/memory/Skills.js";
import * as Plugins from "../../src/mcp/Plugins.js";
import * as Catalog from "../../src/mcp/Catalog.js";
import { DoStorage } from "../../src/platform/DoStorage.js";
import type { McpClientCapability } from "../../src/platform/DoMcpClient.js";
import * as Guards from "../../src/runtime/Guards.js";
import * as Subagents from "../../src/runtime/Subagents.js";
import * as Settings from "../../src/storage/Settings.js";
import type { WorkerEnv } from "../../src/worker-env.js";
import { makeDoRuntime, type DoRuntime } from "../../src/do/runtime.js";
import * as DomainEvents from "../../src/platform/DomainEvents.js";
import * as DoSessions from "../../src/platform/DoSessions.js";
import type { DoScheduler, ScheduledTask } from "../../src/platform/DoTasks.js";
import type { SessionCommands } from "../../src/platform/DoSessions.js";

/** An in-memory stand-in for the agents Scheduler: records jobs, never fires them. */
export const memoryScheduler = (): DoScheduler & { readonly jobs: Map<string, ScheduledTask> } => {
  const jobs = new Map<string, ScheduledTask>();
  let next = 0;
  const add = (time: number, callback: string, payload: unknown) => {
    const id = `job-${++next}`;
    jobs.set(id, { id, callback, payload, time });
    return Promise.resolve({ id });
  };
  return {
    jobs,
    set: (when, callback, payload) =>
      add(typeof when === "number" ? when : new Date(when).getTime(), callback, payload),
    every: (seconds, callback, payload) => add(seconds, callback, payload),
    get: (id) => Promise.resolve(jobs.get(id)),
    list: () => Promise.resolve([...jobs.values()]),
    cancel: (id) => Promise.resolve(jobs.delete(id)),
  };
};

type SessionCallbacks = {
  readonly [K in Exclude<keyof SessionCommands, "owner">]: (
    ...args: Parameters<SessionCommands[K]>
  ) => Promise<Effect.Success<ReturnType<SessionCommands[K]>>>;
} & { readonly owner: () => string };

const defaultSessions: SessionCallbacks = {
  owner: () => "owner@test",
  wake: () => Promise.reject(new Error("wake not stubbed")),
  prompt: () => Promise.reject(new Error("prompt not stubbed")),
  endRun: () => Promise.resolve(),
  syncModel: () => Promise.resolve(),
  notifyOwner: (_title, _body, urgency = "normal") => Promise.resolve({ delivered: false, queued: true, urgency }),
};

const commandsOf = (callbacks: SessionCallbacks): SessionCommands => ({
  owner: Effect.sync(() => callbacks.owner()),
  wake: (opts) => Effect.promise(() => callbacks.wake(opts)),
  prompt: (text, sessionId) => Effect.promise(() => callbacks.prompt(text, sessionId)),
  endRun: (sessionId) => Effect.promise(() => callbacks.endRun(sessionId)),
  syncModel: (sessionId) => Effect.promise(() => callbacks.syncModel(sessionId)),
  notifyOwner: (title, body, urgency, sessionId) => Effect.promise(() => callbacks.notifyOwner(title, body, urgency, sessionId)),
});

/** What a test hands the DO runtime: storage and bindings, a scheduler, and stand-ins for the events sink and session commands. */
export interface DoSeed {
  readonly ctx: DurableObjectState;
  readonly env: WorkerEnv;
  readonly scheduler: DoScheduler;
  readonly announce: DomainEvents.DomainEventSink;
  readonly sessions: SessionCommands;
  readonly mcpClient: McpClientCapability;
}

export type DomainRuntime = DoRuntime;

const askScheduler = { set: () => Promise.resolve(undefined) };

/**
 * The Durable Object's own runtime over a test seed: the harness and lifecycle are never reached by these domain tests,
 * and the seed's events sink and session commands replace the DO's once it is built.
 */
export const makeDomainRuntime = (seed: DoSeed): DomainRuntime => {
  const runtime = makeDoRuntime({
    ctx: seed.ctx,
    env: seed.env,
    scheduler: { ...askScheduler, ...seed.scheduler },
    mcpClient: seed.mcpClient,
    harness: {} as never,
    lifecycle: { start: () => Promise.resolve() },
    owner: () => "owner@test",
    state: {
      runningSessions: new Set(),
      queuedSessions: new Set(),
      wakingSessions: new Set(),
      backgroundSessions: new Set(),
      reconciledSessions: new Set(),
      lastOperationId: new Map(),
      sendLocks: new Map(),
      foldedInto: new Map(),
      syncedModels: new Map(),
      naming: new Set(),
      warn: () => Effect.void,
    },
  });
  runtime.runSync(
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      yield* Effect.gen(function* () {
        yield* (yield* DomainEvents.DomainEvents).listen(seed.announce);
        yield* (yield* DoSessions.DoSessions).serve(seed.sessions);
      }).pipe(Scope.provide(scope));
    }),
  );
  return runtime;
};

export type TestSeedOverrides = Partial<Pick<DoSeed, "scheduler" | "mcpClient">> &
  Pick<DoSeed, "ctx" | "env"> & {
    readonly events?: Array<[string, unknown]>;
    readonly announce?: (event: string, payload: unknown) => void;
    readonly sessions?: Partial<SessionCallbacks>;
  };

export const testSeed = (overrides: TestSeedOverrides): DoSeed => {
  const events = overrides.events ?? [];
  const announce = overrides.announce ?? ((event: string, payload: unknown) => void events.push([event, payload]));
  return {
    ctx: overrides.ctx,
    env: overrides.env,
    scheduler: overrides.scheduler ?? memoryScheduler(),
    announce: (event, payload) => Effect.sync(() => announce(event, payload)),
    sessions: commandsOf({ ...defaultSessions, ...overrides.sessions }),
    mcpClient:
      overrides.mcpClient ??
      ({
        load: () => Promise.reject(new Error("mcp client not stubbed")),
        loaded: () => undefined,
      } as unknown as McpClientCapability),
  };
};

/** The per-DO domain runtime of a TockDO instance handed to runInDurableObject. */
export const domainOf = (instance: unknown): DomainRuntime =>
  (instance as { readonly domain: DomainRuntime }).domain;

type Promised<S> = {
  readonly [K in keyof S]: S[K] extends (
    ...args: infer P
  ) => Effect.Effect<infer A, infer _E, never>
    ? (...args: P) => Promise<A>
    : never;
};

/** A service whose methods run through the domain runtime and return promises, for terse behaviour tests. */
export const promised = <S extends object>(domain: DomainRuntime, service: S): Promised<S> =>
  new Proxy(service, {
    get: (target, key) => {
      const method = Reflect.get(target, key);
      return typeof method === "function"
        ? (...args: unknown[]) =>
            domain.runPromise((method as (...a: unknown[]) => Effect.Effect<unknown>)(...args))
        : method;
    },
  }) as unknown as Promised<S>;

/** A fresh, standalone Guards service (its own counters), optionally with a custom budget. */
export const freshGuards = (budget?: {
  readonly maxConsecutiveIdentical: number;
  readonly maxSubrequestsPerSlice: number;
}) =>
  Effect.runSync(
    Effect.provide(
      Guards.Guards.use(Effect.succeed),
      budget ? Guards.layerWith(budget) : Guards.layer,
    ),
  );

/** A domain runtime over a DO's storage, with the test bindings. */
export const runtimeFor = (state: DurableObjectState): DomainRuntime =>
  makeDomainRuntime(testSeed({ ctx: state, env: testEnv as unknown as WorkerEnv }));

type Mixed<S, Async extends PropertyKey> = {
  readonly [K in keyof S]: S[K] extends (
    ...args: infer P
  ) => Effect.Effect<infer A, infer _E, never>
    ? K extends Async
      ? (...args: P) => Promise<A>
      : (...args: P) => A
    : never;
};

/** A service view for tests written against the old store classes: `asyncMethods` return promises, the rest run synchronously. */
const view = <S extends object, Async extends keyof S>(
  domain: DomainRuntime,
  service: S,
  asyncMethods: ReadonlyArray<Async>,
  fetch?: typeof globalThis.fetch,
  clock?: Clock.Clock,
): Mixed<S, Async> =>
  new Proxy(service, {
    get: (target, key) => {
      const method = Reflect.get(target, key);
      if (typeof method !== "function") return method;
      const call = (...a: unknown[]) => {
        const effect = (method as (...b: unknown[]) => Effect.Effect<unknown>)(...a);
        const fetched = fetch
          ? Effect.provideService(effect, FetchHttpClient.Fetch, fetch)
          : effect;
        return clock ? Effect.provideService(fetched, Clock.Clock, clock) : fetched;
      };
      return asyncMethods.includes(key as Async)
        ? (...args: unknown[]) => domain.runPromise(call(...args))
        : (...args: unknown[]) => domain.runSync(call(...args));
    },
  }) as unknown as Mixed<S, Async>;

const MCP_ASYNC = [
  "dropOrphanServers",
  "invalidateSecret",
  "upsertServer",
  "connectOAuth",
  "freshSignIn",
  "reconnect",
  "handleOAuthCallback",
  "deleteServer",
  "setEnabled",
  "checkServer",
  "discoverTools",
  "isToolReadOnly",
  "callTool",
  "manageComposioToolkit",
  "syncComposioConnectedToolkits",
] as const;

/** The Mcp service of a fresh runtime over `state` with `env` overrides, talking to `manager` instead of the real MCP client. */
export const mcpWith = (
  state: DurableObjectState,
  manager: unknown,
  onAnnounce: (event: string, payload: unknown) => void = () => {},
  env: Partial<WorkerEnv> = {},
) => {
  const mcpClient = {
    load: async () => manager,
    loaded: () => manager,
  } as unknown as McpClientCapability;
  const domain = makeDomainRuntime(
    testSeed({ ctx: state, env: { ...(testEnv as unknown as WorkerEnv), ...env }, mcpClient, announce: onAnnounce }),
  );
  return { domain, mcp: view(domain, domain.runSync(Mcp.Mcp), MCP_ASYNC) };
};

const ROUTINES_ASYNC = [
  "toView",
  "listViews",
  "upsert",
  "resyncAll",
  "reschedule",
  "syncBuiltins",
  "delete",
  "execute",
] as const;

/** The Routines service of a TockDO instance's own runtime: alarm-touching methods return promises, the rest run synchronously. */
export const routinesOf = (instance: unknown) => {
  const domain = domainOf(instance);
  return view(domain, domain.runSync(Routines.Routines), ROUTINES_ASYNC);
};

/** Routines on a fresh runtime over `state`, with the seed's scheduler, event sink, session callbacks or MCP client manager replaced, and `env` overrides. */
export const routinesWith = (
  state: DurableObjectState,
  overrides: Partial<Pick<TestSeedOverrides, "scheduler" | "announce" | "sessions">> & {
    readonly mcp?: unknown;
    readonly env?: Partial<WorkerEnv>;
  } = {},
) => {
  const { mcp, env, ...seed } = overrides;
  const mcpClient = mcp === undefined ? undefined : ({ load: async () => mcp, loaded: () => mcp } as unknown as McpClientCapability);
  const domain = makeDomainRuntime(
    testSeed({ ctx: state, env: { ...(testEnv as unknown as WorkerEnv), ...env }, ...seed, ...(mcpClient ? { mcpClient } : {}) }),
  );
  return { domain, routines: view(domain, domain.runSync(Routines.Routines), ROUTINES_ASYNC) };
};

/** A Clock whose wall time is `now()`, for tests that step time by hand. */
export const manualClock = (now: () => number): Clock.Clock => {
  const base = Effect.runSync(Clock.clockWith(Effect.succeed));
  return Object.assign(Object.create(base) as Clock.Clock, {
    currentTimeMillisUnsafe: now,
    currentTimeMillis: Effect.sync(now),
  });
};

/** Every method of `service` run synchronously through `domain`, optionally on a given Clock. */
export const syncView = <S extends object>(
  domain: DomainRuntime,
  service: S,
  clock?: Clock.Clock,
) =>
  new Proxy(service, {
    get: (target, key) => {
      const method = Reflect.get(target, key);
      if (typeof method !== "function") return method;
      return (...args: unknown[]) => {
        const effect = (method as (...a: unknown[]) => Effect.Effect<unknown>)(...args);
        return domain.runSync(clock ? Effect.provideService(effect, Clock.Clock, clock) : effect);
      };
    },
  }) as unknown as Mixed<S, never>;

/** A TockDO instance's Workspace with every method run synchronously, for tests written against WorkspaceStore. */
export const workspaceOf = (instance: unknown) => {
  const { domain, workspace } = instance as {
    readonly domain: DomainRuntime;
    readonly workspace: Workspace["Service"];
  };
  return syncView(domain, workspace);
};

const FILES_ASYNC = ["put", "get", "readText", "readExtracted", "delete", "registerR2"] as const;

/** A TockDO instance's Files: methods that touch R2 or extraction return promises, the rest run synchronously. */
export const filesOf = (instance: unknown) => {
  const { domain, files } = instance as {
    readonly domain: DomainRuntime;
    readonly files: Files.Files["Service"];
  };
  return view(domain, files, FILES_ASYNC);
};

/** The Files service of a fresh runtime over `state`, storing bytes in `bucket` (SQLite blobs when omitted). */
export const filesWith = (state: DurableObjectState, bucket?: R2Bucket) => {
  const domain = makeDomainRuntime(
    testSeed({ ctx: state, env: { ...(testEnv as unknown as WorkerEnv), FILES: bucket } }),
  );
  return view(domain, domain.runSync(Files.Files), FILES_ASYNC);
};

/** Text and metadata of a document, read by a standalone Extract service. */
export const extractDocument = (bytes: Uint8Array, name: string, mime: string) =>
  Effect.runPromise(
    Extract.Extract.use((extract) => extract.extract(bytes, name, mime)).pipe(
      Effect.provide(Extract.layer),
    ),
  );

const MEMORY_ASYNC = [
  "searchHybrid",
  "applyBatchWithEmbeddings",
  "renderQueryRecallHybrid",
  "consolidateWithModel",
] as const;

/** A runtime holding only Memory over `state`, embedding with `embed` (or with embeddings off when omitted). */
export const memoryRuntime = (
  state: DurableObjectState,
  embed?: (texts: readonly string[]) => Promise<readonly Float32Array[]>,
) => {
  const embeddings = Embeddings.Embeddings.of({
    configured: embed !== undefined,
    embed: (texts) =>
      embed
        ? Effect.tryPromise({
            try: () => embed(texts),
            catch: (cause) =>
              new Embeddings.EmbeddingFailed({
                reason: "transport",
                provider: "test",
                detail: cause instanceof Error ? cause.message : String(cause),
              }),
          })
        : Effect.succeed([]),
  });
  const runtime = ManagedRuntime.make(
    Memory.layer.pipe(
      Layer.provide(Layer.succeed(Embeddings.Embeddings, embeddings)),
      Layer.provide(
        Layer.succeed(DoStorage, DoStorage.of({ storage: state.storage, sql: state.storage.sql })),
      ),
    ),
  );
  return { runtime: runtime as unknown as DomainRuntime, memory: runtime.runSync(Memory.Memory) };
};

/** The Memory service over `state`, embedding with `embed` (or with embeddings switched off when omitted). */
export const memoryWith = (
  state: DurableObjectState,
  embed?: (texts: readonly string[]) => Promise<readonly Float32Array[]>,
) => {
  const { runtime, memory } = memoryRuntime(state, embed);
  return view(runtime, memory, MEMORY_ASYNC);
};

/** The Skills service of a fresh runtime over `state`, optionally with a GITHUB_TOKEN, plus that runtime. */
export const skillsWith = (state: DurableObjectState, githubToken?: string) => {
  const domain = makeDomainRuntime(
    testSeed({
      ctx: state,
      env: { ...(testEnv as unknown as WorkerEnv), GITHUB_TOKEN: githubToken ?? "" },
    }),
  );
  const skills = domain.runSync(Skills.Skills);
  return { domain, skills, view: view(domain, skills, ["importSource"]) };
};

const PLUGINS_ASYNC = [
  "inspectRemote",
  "readRemoteFile",
  "install",
  "readFile",
  "uploadArchive",
  "refresh",
] as const;

/** Plugins (and its Skills) on a fresh runtime over `state`, with `env` overrides and outbound requests sent to `fetch`. */
export const pluginsWith = (
  state: DurableObjectState,
  env: { readonly GITHUB_TOKEN?: string } = {},
  fetch?: typeof globalThis.fetch,
) => {
  const domain = makeDomainRuntime(
    testSeed({
      ctx: state,
      env: { ...(testEnv as unknown as WorkerEnv), GITHUB_TOKEN: env.GITHUB_TOKEN ?? "" },
    }),
  );
  return {
    domain,
    plugins: view(domain, domain.runSync(Plugins.Plugins), PLUGINS_ASYNC, fetch),
    skills: view(domain, domain.runSync(Skills.Skills), ["importSource"], fetch),
  };
};

const CATALOG_ASYNC = ["addSource", "refresh", "explore", "fetchItemTools", "searchRegistry"] as const;

/** Catalog on a fresh runtime over `state` (its Mcp, Plugins and Skills read the same SQLite), with `env` overrides, outbound requests sent to `fetch`, and time read from `clock`. */
export const catalogWith = (
  state: DurableObjectState,
  env: { readonly GITHUB_TOKEN?: string; readonly COMPOSIO_API_KEY?: string } = {},
  fetch?: typeof globalThis.fetch,
  clock?: Clock.Clock,
) => {
  const domain = makeDomainRuntime(
    testSeed({
      ctx: state,
      env: {
        ...(testEnv as unknown as WorkerEnv),
        GITHUB_TOKEN: env.GITHUB_TOKEN ?? "",
        COMPOSIO_API_KEY: env.COMPOSIO_API_KEY ?? "",
      },
    }),
  );
  return view(domain, domain.runSync(Catalog.Catalog), CATALOG_ASYNC, fetch, clock);
};

/** Subagents on a fresh runtime over `state`, with the owner's limit set to `maxSubagents`, announcements sent to `onAnnounce`, and time read from `clock`. */
export const subagentsWith = (
  state: DurableObjectState,
  maxSubagents?: number,
  onAnnounce: (event: string, payload: unknown) => void = () => {},
  clock?: Clock.Clock,
) => {
  const domain = makeDomainRuntime(
    testSeed({ ctx: state, env: testEnv as unknown as WorkerEnv, announce: onAnnounce }),
  );
  if (maxSubagents !== undefined) {
    domain.runSync(Effect.flatMap(Settings.Settings, (s) => s.update({ maxSubagents })));
  }
  const service = domain.runSync(Subagents.Subagents);
  return { domain, service, pool: view(domain, service, ["acquire"] as const, undefined, clock) };
};
