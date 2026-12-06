import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { NoteStore } from "../src/memory/notes.js";
import { ensureSchema } from "../src/storage/schema.js";
import type { TockDO } from "../src/do/index.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";

const testEnv = env as unknown as Env;

describe("notification notes on the server", () => {
  it("lands one note per event id, refreshes a changed Needs you note, and keeps read state per chat", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName("notes-owner")) as DurableObjectStub<TockDO>;
    await runInDurableObject(stub, async (_instance, state) => {
      ensureSchema(state.storage.sql);
      const store = new NoteStore(state.storage.sql);
      const done = { id: "turn:a:1", chat: "a", tone: "done" as const, title: "A", body: "Finished" };
      expect(store.put([done])).toHaveLength(1);
      expect(store.put([done])).toHaveLength(0);
      store.put([{ id: "needs:b", chat: "b", tone: "needs", title: "B", body: "Which branch?" }]);
      store.read({ chat: "b" });
      expect(store.list().find((n) => n.id === "needs:b")?.read).toBe(true);
      expect(store.put([{ id: "needs:b", chat: "b", tone: "needs", title: "B", body: "Ship it?" }])).toHaveLength(1);
      expect(store.list().find((n) => n.id === "needs:b")).toMatchObject({ body: "Ship it?", read: false });
      expect(store.list().find((n) => n.id === "turn:a:1")?.read).toBe(false);
      store.read({ all: true });
      expect(store.list().every((n) => n.read)).toBe(true);
      store.drop(["needs:b"]);
      expect(store.list().map((n) => n.id)).toEqual(["turn:a:1"]);
    });
  });
});
