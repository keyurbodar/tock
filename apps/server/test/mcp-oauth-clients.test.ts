import { env, runInDurableObject } from "cloudflare:test";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import { McpOAuth } from "../src/mcp/McpOAuth.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { runtimeFor } from "./support/domain.js";

const testEnv = env as unknown as Env;

describe("registering an OAuth client of the Kiko MCP server", () => {
  it("accepts https and local redirects, and refuses others or none", async () => {
    await runInDurableObject(testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("oauth-clients@test")), async (_instance, state) => {
      const domain = runtimeFor(state);
      const register = (redirectUris: string[]) =>
        domain.runPromise(McpOAuth.use((oauth) => oauth.registerClient({ clientName: " Claude ", redirectUris })).pipe(Effect.result));
      const ok = await register(["https://claude.ai/cb", "http://localhost:3000/cb"]);
      expect(ok._tag === "Success" && ok.success).toMatchObject({ clientName: "Claude", redirectUris: ["https://claude.ai/cb", "http://localhost:3000/cb"] });
      const refused = await register(["http://evil.example/cb"]);
      expect(refused._tag === "Failure" && refused.failure.message).toBe("invalid_redirect_uri:http://evil.example/cb");
      const none = await register([]);
      expect(none._tag === "Failure" && none.failure.message).toBe("redirect_uris_required");
    });
  });
});
