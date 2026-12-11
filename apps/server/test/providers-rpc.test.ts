import { describe, expect, it } from "vitest";
import { connect } from "./support/rpc.js";

describe("providers RPCs", () => {
  it("lists pi-ai providers with their configured state and reports an unknown sign-in flow as failed", async () => {
    const kiko = await connect("providers-rpc@test");
    try {
      const providers = (await kiko.call("providers.list")) as ReadonlyArray<{ id: string }>;
      expect(providers.length).toBeGreaterThan(5);
      expect(providers.some((p) => p.id === "anthropic")).toBe(true);

      const status = (await kiko.call("providers.oauthStatus", { flowId: "missing-flow" })) as {
        status: string;
      };
      expect(status.status).toBe("failed");

      await expect(
        kiko.call("providers.setApiKey", { providerId: "no-such-provider", apiKey: "k" }),
      ).rejects.toThrow();
    } finally {
      kiko.close();
    }
  });
});
