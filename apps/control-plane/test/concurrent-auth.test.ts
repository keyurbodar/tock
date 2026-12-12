import { SELF } from "cloudflare:test";
import { beforeAll, expect, it } from "vitest";
import { clerkToken, migrate } from "./harness";

beforeAll(migrate);

// Its own file, so the isolate starts without Clerk's keys, as a fresh production isolate does. SELF gives each call its
// own request context: Workers cancels a request as hung when it waits on I/O that another request started.
it("answers every signed-in request that arrives while Clerk's keys are still being fetched", async () => {
  const tokens = await Promise.all(["user_a", "user_b", "user_c", "user_d"].map((user) => clerkToken(user)));
  const responses = await Promise.all(
    tokens.map((token) => SELF.fetch("https://app.kiko.works/api/control/backend", { headers: { authorization: `Bearer ${token}` } })),
  );
  expect(await Promise.all(responses.map(async (res) => [res.status, await res.json()]))).toEqual(
    tokens.map(() => [200, { ok: true, connected: false, latestVersion: "0.3.0" }]),
  );
});
