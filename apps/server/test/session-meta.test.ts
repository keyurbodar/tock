import { env as testEnv, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { heartbeatSessionId, persistSettledTurnMarker, setMetaValue, settledTurnMarker } from "../src/do/session-meta.js";
import type { WorkerEnv } from "../src/worker-env.js";

const env = testEnv as unknown as WorkerEnv;

describe("session meta in tock_meta", () => {
  it("holds the heartbeat's conversation and each session's settled-turn marker", async () => {
    const stub = env.TOCK_DO.get(env.TOCK_DO.idFromName("session-meta@test"));
    await runInDurableObject(stub, (_instance, state) => {
      const sql = state.storage.sql;
      expect(heartbeatSessionId(sql)).toBeUndefined();
      expect(settledTurnMarker(sql, "7")).toBeUndefined();
      setMetaValue(sql, "heartbeat_session_id", "41");
      expect(heartbeatSessionId(sql)).toBe("41");
      setMetaValue(sql, "heartbeat_session_id", "42");
      expect(heartbeatSessionId(sql)).toBe("42");
      persistSettledTurnMarker(sql, "7", "e9|aborted|");
      expect(settledTurnMarker(sql, "7")).toBe("e9|aborted|");
      expect(settledTurnMarker(sql, "8")).toBeUndefined();
    });
  });
});
