import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { Threads } from "../src/channels/Threads.js";
import type { TockDO } from "../src/do/index.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { runtimeFor } from "./support/domain.js";

const testEnv = env as unknown as Env;

const inDo = (body: (domain: ReturnType<typeof runtimeFor>) => void) => {
  const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(`threads-${crypto.randomUUID()}`)) as DurableObjectStub<TockDO>;
  return runInDurableObject(stub, async (_instance, state) => body(runtimeFor(state)));
};

describe("Threads summaries", () => {
  it("lists a message the owner just sent, before it is written down", async () => {
    await inDo((domain) => {
      const threads = domain.runSync(Threads);
      domain.runSync(threads.bind("chan-1", "7"));
      domain.runSync(threads.sent("chan-1", { title: "Trip planning", preview: "Book the Lisbon flight" }, 1_000));
      expect(domain.runSync(threads.list()).find((row) => row.id === "chan-1")).toMatchObject({
        title: "Trip planning",
        preview: "Book the Lisbon flight",
        messageCount: 1,
        updatedAt: 1_000,
        mine: true,
      });
    });
  });

  it("keeps a summary for a live thread and ignores one for a removed thread", async () => {
    await inDo((domain) => {
      const threads = domain.runSync(Threads);
      domain.runSync(threads.bind("chan-live", "8"));
      domain.runSync(threads.bind("chan-gone", "9"));
      domain.runSync(threads.remove("chan-gone"));
      const summary = { title: "Quarterly numbers", preview: "Revenue is up", messageCount: 12, updatedAt: 2_000, mine: false };
      domain.runSync(threads.summarize("chan-live", summary));
      domain.runSync(threads.summarize("chan-gone", summary));
      expect(domain.runSync(threads.list()).find((row) => row.id === "chan-live")).toMatchObject(summary);
      expect(domain.runSync(threads.list()).some((row) => row.id === "chan-gone")).toBe(false);
      expect(domain.runSync(threads.unsummarized()).some((row) => row.id === "chan-live")).toBe(false);
    });
  });
});
