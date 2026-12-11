import { fauxAssistantMessage, fauxProvider, type CredentialStore, type MutableModels } from "@earendil-works/pi-ai";
import { runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TockDO } from "../src/do/index.js";
import type { OwnerSettings } from "../src/types.js";
import { connect, type Kiko } from "./support/rpc.js";

afterEach(() => vi.restoreAllMocks());

type Inside = { models: MutableModels; credentials: CredentialStore };

const offer = (kiko: Kiko, provider: string, models: { id: string; reasoning?: boolean }[]) =>
  runInDurableObject(kiko.stub, (instance: TockDO) => {
    const faux = fauxProvider({ provider, models });
    faux.setResponses([fauxAssistantMessage("ok")]);
    (instance as unknown as Inside).models.setProvider(faux.provider);
  });

const ids = (models: unknown) => (models as { provider: string; id: string }[]).map((m) => `${m.provider}/${m.id}`).sort();

describe("connecting a model provider", () => {
  it("makes the first connected provider's reasoning model the default, and keeps it when another provider connects", async () => {
    const kiko = await connect("providers-adopt@test");
    await offer(kiko, "acme", [{ id: "fast" }, { id: "deep", reasoning: true }]);
    expect(await kiko.call("providers.setApiKey", { providerId: "acme", apiKey: "sk-acme" })).toEqual({ providerId: "acme", modelCount: 2 });
    expect(((await kiko.call("settings.get")) as OwnerSettings).model).toBe("acme/deep");

    await offer(kiko, "beta", [{ id: "b1", reasoning: true }]);
    await kiko.call("providers.setApiKey", { providerId: "beta", apiKey: "sk-beta" });
    expect(((await kiko.call("settings.get")) as OwnerSettings).model).toBe("acme/deep");

    expect(ids(await kiko.call("models.list", {}))).toEqual(["acme/deep", "acme/fast", "beta/b1"]);
    expect(ids(await kiko.call("models.list", { provider: "beta" }))).toEqual(["beta/b1"]);
    kiko.close();
  }, 20_000);

  it("fails the connection and the model list when the stored credentials cannot be read back", async () => {
    const kiko = await connect("providers-adopt-unreadable@test");
    await offer(kiko, "acme", [{ id: "deep", reasoning: true }]);
    await runInDurableObject(kiko.stub, (instance: TockDO) => {
      vi.spyOn((instance as unknown as Inside).credentials, "list").mockRejectedValue(new Error("vault unreadable"));
    });
    expect(await kiko.fails("providers.setApiKey", { providerId: "acme", apiKey: "sk-acme" })).toEqual({ code: "request_failed", message: "vault unreadable" });
    expect(((await kiko.call("settings.get")) as OwnerSettings).model).toBeNull();
    expect(await kiko.fails("models.list", {})).toEqual({ code: "request_failed", message: "vault unreadable" });
    kiko.close();
  }, 20_000);
});

describe("models.refresh", () => {
  it("answers whether the refresh ran and how many providers failed it", async () => {
    const kiko = await connect("models-refresh@test");
    const refresh = await runInDurableObject(kiko.stub, (instance: TockDO) => vi.spyOn((instance as unknown as Inside).models, "refresh"));
    refresh.mockResolvedValueOnce({ aborted: false, errors: new Map([["acme", new Error("401")], ["beta", new Error("timeout")]]) } as never);
    expect(await kiko.call("models.refresh", { providers: ["acme", "beta"] })).toEqual({ refreshed: true, errorCount: 2 });
    refresh.mockResolvedValueOnce({ aborted: true, errors: new Map() } as never);
    expect(await kiko.call("models.refresh", {})).toEqual({ refreshed: false, errorCount: 0 });
    refresh.mockRejectedValueOnce(new Error("catalog offline"));
    expect(await kiko.fails("models.refresh", {})).toEqual({ code: "request_failed", message: "catalog offline" });
    kiko.close();
  }, 20_000);
});
