import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { TockDO } from "../src/do/index.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { ChatLog } from "../src/runtime/chatlog.js";

const testEnv = env as unknown as Env;
const inDO = (name: string, run: (sql: SqlStorage) => void) =>
  runInDurableObject(testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(name)) as DurableObjectStub<TockDO>, async (_instance, state) => run(state.storage.sql));

describe("chat journal", () => {
  it("continues the sequence a restarted object left off at", async () => {
    await inDO("chatlog@test", (sql) => {
      const before = new ChatLog(sql);
      expect(before.append("s", { live: null }).seq).toBe(1);
      expect(before.append("s", { error: "boom" }).seq).toBe(2);

      // A restarted object reads the tables again: the stream row was last written when the chat was created, so only
      // the journal's own head says where it ended.
      const after = new ChatLog(sql);
      expect(after.stream("s").seq).toBe(2);
      expect(after.append("s", { live: null }).seq).toBe(3);
      expect(after.after("s", 0).map((update) => update.seq)).toEqual([1, 2, 3]);
    });
  });

  it("replays from a cursor past the stored sequence the row kept", async () => {
    await inDO("chatlog-cursor@test", (sql) => {
      new ChatLog(sql).append("s", { live: null });
      const restarted = new ChatLog(sql);
      expect(restarted.replayable("s", undefined, 1)).toBe(true);
      expect(restarted.replayable("s", undefined, 2)).toBe(false);
    });
  });
});
