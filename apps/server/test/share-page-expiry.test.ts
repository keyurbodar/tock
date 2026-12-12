import { env, runInDurableObject } from "cloudflare:test";
import { SELF } from "./support/self.js";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import type { TockDO } from "../src/do/index.js";
import type { Env } from "../src/env.js";
import { Visuals } from "../src/storage/Visuals.js";
import { manualClock } from "./support/domain.js";
import { connect } from "./support/rpc.js";

const OWNER = "share-expiry@test";
const page = async (urlPath: string) => (await SELF.fetch(`https://kiko.local${urlPath}`)).status;

describe("a shared page link", () => {
  it("opens while its time-limited link is valid and is refused once the link has expired", async () => {
    const kiko = await connect(OWNER);
    const visualId = await runInDurableObject(kiko.stub, (instance: TockDO) => {
      const created = instance.domain.runSync(Visuals.use((visuals) => visuals.upsert({ title: "Chart", html: "<p>hi</p>" })));
      if (!created.ok) throw new Error(created.problems.join(", "));
      return created.visual.id;
    });
    const fresh = (await kiko.call("visual.share", { visualId, ttlSeconds: 3600 })) as { urlPath: string };
    expect(await page(fresh.urlPath)).toBe(200);

    const twoHoursAgo = manualClock(() => Date.now() - 2 * 60 * 60 * 1000);
    const expired = await runInDurableObject(kiko.stub, (instance: TockDO) =>
      instance.domain.runPromise(
        Visuals.use((visuals) => visuals.createShareToken(visualId, OWNER, (env as unknown as Env).VAULT_MASTER_KEY ?? "", 3600)).pipe(
          Effect.provideService(Clock.Clock, twoHoursAgo),
        ),
      ),
    );
    expect(await page(expired.urlPath)).toBe(404);
    kiko.close();
  });
});
