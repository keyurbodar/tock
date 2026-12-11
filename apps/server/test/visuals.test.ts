import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { TockDO } from "../src/do/index.js";
import { makeDomainRuntime } from "../src/platform/DomainRuntime.js";
import { Visuals } from "../src/storage/Visuals.js";
import type { WorkerEnv } from "../src/worker-env.js";
import { testSeed } from "./support/domain.js";

const testEnv = env as unknown as WorkerEnv;

const withState = (body: (open: () => ReturnType<typeof makeDomainRuntime>) => Promise<void>) => {
  const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(`visuals-${crypto.randomUUID()}`)) as DurableObjectStub<TockDO>;
  return runInDurableObject(stub, async (_instance, state) => body(() => makeDomainRuntime(testSeed({ ctx: state, env: testEnv }))));
};

const viewports = (document: string) => document.match(/<meta[^>]*name=["']?viewport[^>]*>/gi) ?? [];

describe("Visuals", () => {
  it("gives a rendered visual one viewport, keeping the author's own when it has one", async () => {
    await withState(async (open) => {
      const domain = open();
      const visuals = domain.runSync(Visuals);
      const render = async (html: string) => {
        const saved = await domain.runPromise(visuals.upsert({ title: "Chart", html }));
        if (!saved.ok) throw new Error(saved.problems.join(", "));
        return (await domain.runPromise(visuals.renderDocument(saved.visual.id)))!.document;
      };
      expect(viewports(await render("<p>plain</p>"))).toHaveLength(1);
      expect(viewports(await render('<meta name="viewport" content="width=480"><p>fixed</p>'))).toEqual(['<meta name="viewport" content="width=480">']);
    });
  });

  it("serves a visual unchanged after the Durable Object restarts", async () => {
    await withState(async (open) => {
      const before = open();
      const saved = await before.runPromise(
        Visuals.use((visuals) => visuals.upsert({ channelId: "c1", title: "Lisbon trip", html: "<p>flights</p>", height: 320 })),
      );
      if (!saved.ok) throw new Error(saved.problems.join(", "));
      const shared = await before.runPromise(Visuals.use((visuals) => visuals.setShareToken(saved.visual.id, "nonce-1")));
      expect(shared).toMatchObject({ channelId: "c1", title: "Lisbon trip", html: "<p>flights</p>", height: 320, shareToken: "nonce-1" });

      const after = open();
      expect(await after.runPromise(Visuals.use((visuals) => visuals.get(saved.visual.id)))).toEqual(shared);
    });
  });
});
