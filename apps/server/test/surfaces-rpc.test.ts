import { runInDurableObject } from "cloudflare:test";
import { SELF } from "./support/self.js";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import type { TockDO } from "../src/do/index.js";
import { Surfaces } from "../src/storage/Surfaces.js";
import { Visuals } from "../src/storage/Visuals.js";
import { connect } from "./support/rpc.js";

type Surface = { readonly id: string; readonly title: string; readonly status: string };
type Listed = { readonly surfaces: readonly Surface[] };
type Got = { readonly surface: Surface | null };

const board = (channelId: string, title: string) => ({
  channelId,
  title,
  layout: [{ type: "Stats", items: [{ label: "Total", value: { $bind: "/total" } }] }],
  data: { total: "$10,000" },
});

describe("surfaces over RPC", () => {
  it("lists, reads, closes and deletes a surface", async () => {
    const kiko = await connect("surfaces-rpc@test");
    const [portfolio] = await runInDurableObject(kiko.stub, (instance: TockDO) =>
      instance.domain.runPromise(
        Effect.flatMap(Surfaces, (surfaces) =>
          Effect.forEach([board("c1", "Portfolio"), board("c2", "Weather")], (input) =>
            Effect.flatMap(surfaces.upsert(input), (saved) => (saved.ok ? Effect.succeed(saved.surface) : Effect.die(saved.problems))),
          ),
        ),
      ),
    );
    const titles = async (payload: { channelId?: string; status?: "open" | "closed" | "all" }) =>
      ((await kiko.call("surface.list", payload)) as Listed).surfaces.map((surface) => surface.title).sort();
    const get = async (surfaceId: string) => ((await kiko.call("surface.get", { surfaceId })) as Got).surface;

    expect(await titles({ status: "all" })).toEqual(["Portfolio", "Weather"]);
    expect(await titles({ channelId: "c1" })).toEqual(["Portfolio"]);
    expect(await get(portfolio!.id)).toMatchObject({ id: portfolio!.id, title: "Portfolio", status: "open" });
    expect(await get("surface_missing")).toBeNull();

    expect(((await kiko.call("surface.close", { surfaceId: portfolio!.id })) as Got).surface).toMatchObject({ id: portfolio!.id, status: "closed" });
    expect(await titles({ status: "open" })).toEqual(["Weather"]);
    expect(await get(portfolio!.id)).toMatchObject({ status: "closed" });
    expect(((await kiko.call("surface.close", { surfaceId: "surface_missing" })) as Got).surface).toBeNull();

    expect(await kiko.call("surface.delete", { surfaceId: portfolio!.id })).toEqual({ deleted: true });
    expect(await get(portfolio!.id)).toBeNull();
    expect(await kiko.call("surface.delete", { surfaceId: portfolio!.id })).toEqual({ deleted: false });
    kiko.close();
  });

  it("revokes a shared visual's link", async () => {
    const owner = "visual-unshare@test";
    const kiko = await connect(owner);
    const visualId = await runInDurableObject(kiko.stub, (instance: TockDO) => {
      const created = instance.domain.runSync(Visuals.use((visuals) => visuals.upsert({ title: "Chart", html: "<p>hi</p>" })));
      if (!created.ok) throw new Error(created.problems.join(", "));
      return created.visual.id;
    });
    const shared = (await kiko.call("visual.share", { visualId })) as { urlPath: string };
    const open = () => SELF.fetch(`https://kiko.local${shared.urlPath}`);
    expect((await open()).status).toBe(200);

    expect(await kiko.call("visual.unshare", { visualId })).toEqual({ revoked: true });
    expect((await open()).status).not.toBe(200);
    expect(await kiko.call("visual.unshare", { visualId: "visual_missing" })).toEqual({ revoked: false });
    kiko.close();
  });
});
