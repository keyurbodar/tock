import { runInDurableObject } from "cloudflare:test";
import { MAIN_THREAD_ID, newChatId } from "@kiko/protocol";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import type { TockDO } from "../src/do/index.js";
import { Threads } from "../src/channels/Threads.js";
import { Files } from "../src/files/Files.js";
import { connect } from "./support/rpc.js";

describe("stored files over RPC", () => {
  it("lists stored files by the thread the client knows, and deletes one once", async () => {
    const kiko = await connect("files-rpc@test", [fauxAssistantMessage("noted")]);
    await kiko.call("chat.send", { sessionId: MAIN_THREAD_ID, text: "keep my trip files" });
    const [inMain, shared] = await runInDurableObject(kiko.stub, (instance: TockDO) =>
      instance.domain.runPromise(
        Effect.gen(function* () {
          const files = yield* Files;
          const mainSession = yield* (yield* Threads).session(MAIN_THREAD_ID);
          return yield* Effect.all([
            files.put("itinerary.txt", "text/plain", new TextEncoder().encode("Lisbon, 3 nights"), mainSession ?? null),
            files.put("budget.csv", "text/csv", new TextEncoder().encode("flights,420")),
          ]);
        }),
      ),
    );
    const names = (rows: readonly { name: string }[]) => rows.map((row) => row.name).sort();
    expect(names(await kiko.call("file.list", {}))).toEqual(["budget.csv", "itinerary.txt"]);
    expect(await kiko.call("file.list", { sessionId: MAIN_THREAD_ID })).toEqual([
      expect.objectContaining({ id: inMain.id, name: "itinerary.txt", mime: "text/plain", size: 16, sessionId: MAIN_THREAD_ID }),
    ]);
    expect(await kiko.call("file.list", { sessionId: newChatId() })).toEqual([]);

    expect(await kiko.call("file.delete", { fileId: shared.id })).toEqual({ deleted: true });
    expect(names(await kiko.call("file.list", {}))).toEqual(["itinerary.txt"]);
    expect(await kiko.call("file.delete", { fileId: shared.id })).toEqual({ deleted: false });
    kiko.close();
  }, 30_000);
});

describe("workspace refusals over RPC", () => {
  it("answers each workspace method's refusal to the client instead of an empty result", async () => {
    const kiko = await connect("workspace-refusals@test");
    await kiko.call("workspace.write", { path: "/workspace/notes.md", content: "v1" });
    const refusals = {
      list: await kiko.fails("workspace.list", { prefix: "../etc" }),
      read: await kiko.fails("workspace.read", { path: "../etc/passwd" }),
      write: await kiko.fails("workspace.write", { path: "../escape.md", content: "x" }),
      move: await kiko.fails("workspace.move", { fromPath: "/workspace/missing.md", toPath: "/workspace/moved.md" }),
      rollback: await kiko.fails("workspace.rollback", { path: "/workspace/notes.md", revisionId: 999_999 }),
      del: await kiko.fails("workspace.delete", { path: "../etc" }),
    };
    expect(refusals).toEqual({
      list: { code: "request_failed", message: "workspace_path_invalid:../etc" },
      read: { code: "request_failed", message: "workspace_path_invalid:../etc/passwd" },
      write: { code: "request_failed", message: "workspace_path_invalid:../escape.md" },
      move: { code: "request_failed", message: "workspace_file_not_found:/workspace/missing.md" },
      rollback: { code: "request_failed", message: "workspace_revision_not_found:/workspace/notes.md:999999" },
      del: { code: "request_failed", message: "workspace_path_invalid:../etc" },
    });
    kiko.close();
  }, 30_000);
});
