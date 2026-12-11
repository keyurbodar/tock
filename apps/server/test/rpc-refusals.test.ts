import { fauxAssistantMessage, fauxText } from "@earendil-works/pi-ai";
import { runInDurableObject } from "cloudflare:test";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { describe, expect, it } from "vitest";
import { Threads } from "../src/channels/Threads.js";
import { PiError } from "../src/do/DoInstance.js";
import { providerHandlers } from "../src/do/handlers/providers.js";
import type { TockDO } from "../src/do/index.js";
import { SessionOps } from "../src/do/SessionOps.js";
import { DomainEvents } from "../src/platform/DomainEvents.js";
import { Models, ProviderAuthFailed } from "../src/runtime/Models.js";
import { connect } from "./support/rpc.js";

const ESCAPE = "/workspace/../etc/passwd";

describe("workspace RPCs refuse a path outside the workspace", () => {
  it("for every read and write, without touching the workspace", async () => {
    const kiko = await connect("rpc-workspace-refusals@test");
    const invalid = { code: "request_failed", message: `workspace_path_invalid:${ESCAPE}` };
    expect(await kiko.fails("workspace.list", { prefix: ESCAPE })).toEqual(invalid);
    expect(await kiko.fails("workspace.read", { path: ESCAPE })).toEqual(invalid);
    expect(await kiko.fails("workspace.write", { path: ESCAPE, content: "pwned" })).toEqual(invalid);
    expect(await kiko.fails("workspace.move", { fromPath: ESCAPE, toPath: "/workspace/notes.md" })).toEqual(invalid);
    expect(await kiko.fails("workspace.rollback", { path: ESCAPE, revisionId: 1 })).toEqual(invalid);
    expect(await kiko.fails("workspace.rollback", { path: "/workspace/none.md", revisionId: 1 })).toEqual({
      code: "request_failed",
      message: "workspace_file_not_found:/workspace/none.md",
    });
    expect(await kiko.call("workspace.list", {})).toEqual({ files: [], folders: [] });
    kiko.close();
  });
});

describe("RPCs refuse what they cannot find", () => {
  it("answers unknown_thread for the history of a chat that has none, and skill_not_found for a skill update", async () => {
    const kiko = await connect("rpc-unknown@test");
    expect(await kiko.fails("chat.history", { sessionId: "chat_01JX0000000000000000000000", before: "entry-1" })).toEqual({
      code: "request_failed",
      message: "unknown_thread",
    });
    expect(await kiko.fails("skill.update", { name: "nope", description: "d", bodyMd: "b" })).toEqual({ code: "skill_not_found", message: "skill_not_found:nope" });
    expect(await kiko.fails("providers.setApiKey", { providerId: "nope", apiKey: "sk-x" })).toMatchObject({ code: "request_failed" });
    kiko.close();
  });
});

describe("connecting a provider by API key", () => {
  it("validates and saves the key, then tells clients to refetch models", async () => {
    const kiko = await connect("rpc-provider-key@test", [fauxAssistantMessage(fauxText("ok"))]);
    await kiko.call("notes.read", { chat: "ready" });
    await kiko.until(() => kiko.events.find((event) => event.event === "notes.sync"), "the app event subscription");
    expect(await kiko.call("providers.setApiKey", { providerId: "faux", apiKey: "k-1" })).toEqual({ providerId: "faux", modelCount: 1 });
    expect(await kiko.call("providers.list")).toContainEqual(expect.objectContaining({ id: "faux", configured: true, authType: "api_key" }));
    await kiko.until(
      () => kiko.events.find((event) => event.event === "domain.changed" && event.payload.domain === "models" && event.payload.id === "faux"),
      "a models change for the provider",
    );
    kiko.close();
  });
});

describe("a chat whose pi conversation is gone", () => {
  it("fails its history request instead of answering an empty transcript", async () => {
    const kiko = await connect("rpc-history-lost@test");
    const threadId = "chat_01JX0000000000000000000001";
    await runInDurableObject(kiko.stub, (instance: TockDO) => instance.domain.runPromise(Threads.use((threads) => threads.bind(threadId, "424242"))));
    expect(await kiko.fails("chat.history", { sessionId: threadId, before: "entry-1" })).toMatchObject({ code: expect.any(String) });
    kiko.close();
  });
});

describe("provider handlers over failing services", () => {
  const run = <A, E>(effect: Effect.Effect<A, E, Models | SessionOps | DomainEvents>, models: Partial<Models["Service"]>, ops: Partial<SessionOps["Service"]> = {}) =>
    Effect.runPromiseExit(
      effect.pipe(
        Effect.provideService(Models, models as Models["Service"]),
        Effect.provideService(SessionOps, ops as SessionOps["Service"]),
        Effect.provideService(DomainEvents, { announce: () => Effect.void } as unknown as DomainEvents["Service"]),
      ),
    );
  const adoptFails = { adoptConnectedProvider: () => Effect.fail(new PiError({ message: "setModel failed" })) };

  it("fails the provider list when credentials cannot be read", async () => {
    const exit = await run(providerHandlers["providers.list"]({}), { listProviders: () => Effect.fail(new ProviderAuthFailed({ detail: "vault locked" })) });
    expect(Exit.isFailure(exit)).toBe(true);
  });

  it("fails a key save or a finished sign-in when the new provider cannot become the default", async () => {
    const saved = await run(
      providerHandlers["providers.setApiKey"]({ providerId: "openai", apiKey: "sk" }),
      { setApiKey: () => Effect.succeed({ providerId: "openai", modelCount: 3 }) },
      adoptFails,
    );
    expect(Exit.isFailure(saved)).toBe(true);
    const signedIn = await run(
      providerHandlers["providers.oauthStatus"]({ flowId: "f1" }),
      { oauthStatus: () => Effect.succeed({ flowId: "f1", providerId: "anthropic", status: "completed" } as never) },
      adoptFails,
    );
    expect(Exit.isFailure(signedIn)).toBe(true);
  });
});

describe("the transcript of a chat whose pi conversation is gone", () => {
  it("fails session.messages instead of answering an empty transcript", async () => {
    const kiko = await connect("rpc-messages-lost@test");
    const threadId = "chat_01JX0000000000000000000003";
    await runInDurableObject(kiko.stub, (instance: TockDO) => instance.domain.runPromise(Threads.use((threads) => threads.bind(threadId, "434343"))));
    expect(await kiko.fails("session.messages", { sessionId: threadId })).toMatchObject({ code: expect.any(String) });
    kiko.close();
  });
});
