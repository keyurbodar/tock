import { runInDurableObject } from "cloudflare:test";
import { SELF } from "./support/self.js";
import { describe, expect, it } from "vitest";
import type { TockDO } from "../src/do/index.js";
import { Visuals } from "../src/storage/Visuals.js";
import { connect } from "./support/rpc.js";

describe("GET /api/visuals/:id", () => {
  it("serves an owner's HTML visual as a document and answers 404 for one that does not exist", async () => {
    const owner = "visual-route@test";
    const kiko = await connect(owner);
    const visualId = await runInDurableObject(kiko.stub, (instance: TockDO) => {
      const created = instance.domain.runSync(Visuals.use((visuals) => visuals.upsert({ title: "Chart", html: "<p>route body</p>" })));
      if (!created.ok) throw new Error(created.problems.join(", "));
      return created.visual.id;
    });
    kiko.close();

    const found = await SELF.fetch(`https://kiko.local/api/visuals/${visualId}`, { headers: { "x-kiko-owner": owner } });
    expect(found.status).toBe(200);
    expect(found.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await found.text()).toContain("<p>route body</p>");

    const missing = await SELF.fetch("https://kiko.local/api/visuals/no-such-visual", { headers: { "x-kiko-owner": owner } });
    expect(missing.status).toBe(404);
  });
});
