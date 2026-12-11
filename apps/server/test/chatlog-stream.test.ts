import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { TockDO } from "../src/do/index.js";
import { ChatLog } from "../src/runtime/ChatLog.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { runtimeFor, syncView } from "./support/domain.js";

const testEnv = env as unknown as Env;
const inDO = (run: (state: DurableObjectState) => void) =>
  runInDurableObject(
    testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(`chatlog-${crypto.randomUUID()}`)) as DurableObjectStub<TockDO>,
    async (_instance, state) => run(state),
  );
const journal = (state: DurableObjectState) => {
  const domain = runtimeFor(state);
  return syncView(domain, domain.runSync(ChatLog));
};
const entry = (id: string) => ({ id, kind: "pi.user" });

describe("chat journal stream", () => {
  it("remembers, after a restart, the last entry it sent", async () => {
    await inDO((state) => {
      const before = journal(state);
      before.append("s", { entries: [entry("e1"), entry("e2")] } as never);
      before.append("s", { live: null });
      expect(journal(state).stream("s").sentEntry).toBe("e2");
    });
  });

  it("remembers, after a restart, an entry marked sent without a journal entry", async () => {
    await inDO((state) => {
      const before = journal(state);
      before.stream("quiet");
      before.markSent("quiet", "e9");
      expect(journal(state).stream("quiet").sentEntry).toBe("e9");
    });
  });

  it("counts an ephemeral update in the sequence but never replays below it", async () => {
    await inDO((state) => {
      const log = journal(state);
      const first = log.append("s", { live: null });
      const ephemeral = log.ephemeral("s", { live: null });
      expect(ephemeral).toMatchObject({ type: "update", seq: first.seq + 1 });
      expect(log.append("s", { live: null }).seq).toBe(first.seq + 2);
      const streamId = log.stream("s").streamId;
      expect(log.replayable("s", streamId, first.seq)).toBe(false);
      expect(log.replayable("s", streamId, ephemeral.seq)).toBe(true);
    });
  });

  it("keeps only the newest events once the journal grows long", async () => {
    await inDO((state) => {
      const log = journal(state);
      for (let i = 0; i < 640; i++) log.append("s", { live: null });
      const kept = log.after("s", 0, 1_000);
      expect(kept.length).toBeLessThan(640);
      expect(kept.at(-1)?.seq).toBe(640);
      expect(kept[0]!.seq).toBeGreaterThan(1);
    });
  });
});
