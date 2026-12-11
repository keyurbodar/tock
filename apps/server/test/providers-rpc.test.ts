import { env, runInDurableObject } from "cloudflare:test";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TockDO } from "../src/do/index.js";
import { PiError } from "../src/do/DoInstance.js";
import { providerHandlers } from "../src/do/handlers/providers.js";
import { SessionOps } from "../src/do/SessionOps.js";
import { makeDomainRuntime } from "../src/platform/DomainRuntime.js";
import { Models } from "../src/runtime/Models.js";
import type { WorkerEnv } from "../src/worker-env.js";
import { testSeed } from "./support/domain.js";
import { connect, until } from "./support/rpc.js";

type Provider = { readonly id: string; readonly configured: boolean; readonly authType: string | null };
type Flow = { readonly flowId: string; readonly providerId: string; readonly status: string; readonly error: string | null; readonly prompt: { readonly type: string } | null };

const sse = (events: readonly object[]) =>
  events.map((event) => `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`).join("");

const anthropicAcceptsTheKey = () =>
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith("https://api.anthropic.com/v1/messages")) throw new Error(`unexpected network call: ${url}`);
    const body = sse([
      { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "h" } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "max_tokens", stop_sequence: null }, usage: { output_tokens: 1 } },
      { type: "message_stop" },
    ]);
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  });

afterEach(() => vi.restoreAllMocks());

describe("providers over RPC", () => {
  it("connects a provider by API key, makes it the default model, and disconnects it", async () => {
    anthropicAcceptsTheKey();
    const kiko = await connect("providers-rpc@test");
    const anthropic = async () => ((await kiko.call("providers.list", {})) as Provider[]).find((provider) => provider.id === "anthropic");
    const model = async () => ((await kiko.call("settings.get", {})) as { model: string | null }).model ?? "";
    const modelsChanged = (action: string) =>
      until(() => kiko.events.find((event) => event.event === "domain.changed" && JSON.stringify(event.payload) === JSON.stringify({ domain: "models", action, id: "anthropic" })), `models ${action}`);

    expect(await anthropic()).toMatchObject({ configured: false });
    expect(await model()).not.toMatch(/^anthropic\//);

    const saved = (await kiko.call("providers.setApiKey", { providerId: "anthropic", apiKey: "sk-ant-test" })) as { providerId: string; modelCount: number };
    expect(saved.providerId).toBe("anthropic");
    expect(saved.modelCount).toBeGreaterThan(0);
    expect(await anthropic()).toMatchObject({ configured: true, authType: "api_key" });
    expect(await model()).toMatch(/^anthropic\//);
    await modelsChanged("upsert");

    expect(await kiko.call("providers.disconnect", { providerId: "anthropic" })).toEqual({ providerId: "anthropic", disconnected: true });
    expect(await anthropic()).toMatchObject({ configured: false });
    await modelsChanged("delete");
    kiko.close();
  }, 30_000);

  it("refuses an unknown provider, starts a sign-in, and answers one that has expired", async () => {
    const kiko = await connect("providers-oauth@test");
    expect((await kiko.fails("providers.setApiKey", { providerId: "nope", apiKey: "k" })).message).toContain('"nope"');
    expect((await kiko.fails("providers.oauthStart", { providerId: "nope" })).message).toContain('"nope"');

    const started = (await kiko.call("providers.oauthStart", { providerId: "anthropic" })) as Flow;
    expect(started).toMatchObject({ providerId: "anthropic", status: "awaiting_input", prompt: { type: "select" } });
    expect(started.flowId).not.toBe("");
    expect(await kiko.call("providers.oauthStatus", { flowId: started.flowId })).toMatchObject({ flowId: started.flowId, status: "awaiting_input" });

    const expired = (await kiko.call("providers.oauthSubmit", { flowId: "flow_missing", value: "x" })) as Flow;
    expect(expired).toMatchObject({ flowId: "flow_missing", status: "failed" });
    expect(expired.error).toMatch(/start sign-in again/);
    expect(await kiko.call("providers.oauthStatus", { flowId: "flow_missing" })).toMatchObject({ flowId: "flow_missing", status: "failed" });
    kiko.close();
  }, 30_000);

  it("answers a connection whose provider cannot become the default model with the reason", async () => {
    anthropicAcceptsTheKey();
    const kiko = await connect("providers-adopt-fault@test");
    const failures = await runInDurableObject(kiko.stub, async (instance: TockDO) => {
      const ops = instance.domain.runSync(SessionOps);
      const models = instance.domain.runSync(Models);
      const harnessDown = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.provideService(effect, SessionOps, SessionOps.of({ ...ops, adoptConnectedProvider: () => Effect.fail(new PiError({ message: "harness unavailable" })) }));
      const completed = (flowId: string) =>
        Effect.succeed({ flowId, providerId: "anthropic", status: "completed" as const, authUrl: null, instructions: null, deviceCode: null, prompt: null, progress: null, error: null });
      const signedIn = Models.of({ ...models, oauthStatus: completed, oauthSubmit: completed });
      const failureOf = (exit: Exit.Exit<unknown, unknown>) => (Exit.isFailure(exit) ? exit.cause.reasons.find((reason) => reason._tag === "Fail")?.error : undefined);
      return {
        viaKey: failureOf(await instance.domain.runPromiseExit(harnessDown(providerHandlers["providers.setApiKey"]({ providerId: "anthropic", apiKey: "sk-ant-test" })))),
        viaPoll: failureOf(
          await instance.domain.runPromiseExit(Effect.provideService(harnessDown(providerHandlers["providers.oauthStatus"]({ flowId: "flow_1" })), Models, signedIn)),
        ),
        viaSubmit: failureOf(
          await instance.domain.runPromiseExit(Effect.provideService(harnessDown(providerHandlers["providers.oauthSubmit"]({ flowId: "flow_1", value: "code" })), Models, signedIn)),
        ),
      };
    });
    expect(failures.viaKey).toMatchObject({ message: "harness unavailable" });
    expect(failures.viaPoll).toMatchObject({ message: "harness unavailable" });
    expect(failures.viaSubmit).toMatchObject({ message: "harness unavailable" });
    kiko.close();
  }, 30_000);

  it("refuses to list providers when the vault key is missing instead of listing none", async () => {
    const testEnv = env as unknown as WorkerEnv;
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(`providers-keyless-${crypto.randomUUID()}`)) as DurableObjectStub<TockDO>;
    const exit = await runInDurableObject(stub, (_instance, state) =>
      makeDomainRuntime(testSeed({ ctx: state, env: { ...testEnv, VAULT_MASTER_KEY: "" } })).runPromiseExit(providerHandlers["providers.list"]({})),
    );
    const failure = Exit.isFailure(exit) ? exit.cause.reasons.find((reason) => reason._tag === "Fail")?.error : undefined;
    expect(failure).toMatchObject({ code: "request_failed", message: expect.stringContaining("VAULT_MASTER_KEY is required") });
  });
});
