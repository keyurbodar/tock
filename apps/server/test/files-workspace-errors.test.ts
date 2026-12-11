import { env, runInDurableObject } from "cloudflare:test";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import { MAX_WORKSPACE_FILE_BYTES, Workspace, type WorkspaceError } from "../src/files/Workspace.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { runtimeFor } from "./support/domain.js";

const testEnv = env as unknown as Env;

type Runner = {
  readonly run: <A, E>(effect: Effect.Effect<A, E>) => Promise<A>;
  readonly failure: <A, E>(effect: Effect.Effect<A, E>) => Promise<E>;
};

const inWorkspace = (name: string, test: (ws: Workspace["Service"], runner: Runner, state: DurableObjectState) => Promise<void>) =>
  runInDurableObject(testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(name)), async (_instance, state) => {
    const domain = runtimeFor(state);
    await test(domain.runSync(Workspace), { run: (effect) => domain.runPromise(effect), failure: (effect) => domain.runPromise(Effect.flip(effect)) }, state);
  });

describe("workspace errors", () => {
  it("refuses every operation on a path that leaves the workspace", () =>
    inWorkspace("workspace-outside@test", async (ws, { run, failure }) => {
      await run(ws.write("/workspace/a.txt", "a"));
      const bad = "../outside";
      const attempts: ReadonlyArray<Effect.Effect<unknown, WorkspaceError>> = [
        ws.read(bad),
        ws.readEntry(bad),
        ws.readScript(bad),
        ws.write(bad, "x"),
        ws.writeScratch(bad, "x"),
        ws.edit(bad, "a", "b"),
        ws.mkdir(bad),
        ws.listFolders(bad),
        ws.list(bad),
        ws.tree(bad),
        ws.grep("a", bad),
        ws.history(bad),
        ws.rollback(bad, 1),
        ws.deleteDetailed(bad),
        ws.delete(bad),
        ws.move(bad, "/workspace/b.txt"),
        ws.move("/workspace/a.txt", bad),
      ];
      for (const attempt of attempts) {
        expect(await failure(attempt)).toMatchObject({ _tag: "WorkspaceInvalid", reason: "path" });
      }
      expect(await run(ws.read("/workspace/a.txt"))).toBe("a");
    }));

  it("refuses content past the file size limit, whether written, edited in or scratched", () =>
    inWorkspace("workspace-too-large@test", async (ws, { run, failure }) => {
      const tooLarge = "x".repeat(MAX_WORKSPACE_FILE_BYTES + 1);
      const limit = { _tag: "WorkspaceLimit", reason: "file_too_large", limit: MAX_WORKSPACE_FILE_BYTES };
      await run(ws.write("/workspace/notes.md", "short"));

      expect(await failure(ws.write("/workspace/big.txt", tooLarge))).toMatchObject(limit);
      expect(await failure(ws.writeScratch("/workspace/.scratch/big.txt", tooLarge))).toMatchObject(limit);
      expect(await failure(ws.edit("/workspace/notes.md", "short", tooLarge))).toMatchObject(limit);
      expect(await run(ws.read("/workspace/notes.md"))).toBe("short");
      expect(await run(ws.read("/workspace/big.txt"))).toBeNull();
    }));

  it("keeps a folder that still holds files unless the delete is recursive", () =>
    inWorkspace("workspace-delete-nonempty@test", async (ws, { run, failure }) => {
      await run(ws.mkdir("/workspace/docs"));
      await run(ws.write("/workspace/docs/a.md", "a"));
      const conflict = { _tag: "WorkspaceConflict", reason: "folder_not_empty", path: "/workspace/docs" };

      expect(await failure(ws.deleteDetailed("/workspace/docs"))).toMatchObject(conflict);
      expect(await failure(ws.delete("/workspace/docs"))).toMatchObject(conflict);
      expect(await run(ws.read("/workspace/docs/a.md"))).toBe("a");
      expect(await run(ws.delete("/workspace/docs", { recursive: true }))).toBe(true);
      expect(await run(ws.read("/workspace/docs/a.md"))).toBeNull();
    }));

  it("fails to move a path that holds nothing", () =>
    inWorkspace("workspace-move-missing@test", async (ws, { run, failure }) => {
      expect(await failure(ws.move("/workspace/ghost", "/workspace/real"))).toMatchObject({
        _tag: "WorkspaceNotFound",
        reason: "file",
        path: "/workspace/ghost",
      });
    }));

  it("fails to roll back a missing file, a missing revision, or a damaged history", () =>
    inWorkspace("workspace-rollback-failures@test", async (ws, { run, failure }, state) => {
      expect(await failure(ws.rollback("/workspace/ghost.md", 1))).toMatchObject({ _tag: "WorkspaceNotFound", reason: "file" });
      await run(ws.write("/workspace/plan.md", "one"));
      await run(ws.write("/workspace/plan.md", "two"));
      const [revision] = await run(ws.history("/workspace/plan.md"));
      expect(await failure(ws.rollback("/workspace/plan.md", revision!.id + 100))).toMatchObject({
        _tag: "WorkspaceNotFound",
        reason: "revision",
        revisionId: revision!.id + 100,
      });

      state.storage.sql.exec("UPDATE tock_workspace_revisions SET patch = ? WHERE id = ?", "not a patch", revision!.id);
      expect(await failure(ws.rollback("/workspace/plan.md", revision!.id))).toMatchObject({
        _tag: "WorkspaceConflict",
        reason: "rollback_patch_failed",
        path: "/workspace/plan.md",
      });
      expect(await run(ws.read("/workspace/plan.md"))).toBe("two");
    }));

  it("refuses to restore a version recorded before the file size limit shrank below it", () =>
    inWorkspace("workspace-rollback-too-large@test", async (ws, { run, failure }, state) => {
      await run(ws.write("/workspace/log.txt", "old"));
      await run(ws.write("/workspace/log.txt", "new"));
      const [revision] = await run(ws.history("/workspace/log.txt"));
      const recordedUnderOldLimit = JSON.stringify([{ d: ["new"] }, { i: ["x".repeat(MAX_WORKSPACE_FILE_BYTES + 1)] }]);
      state.storage.sql.exec("UPDATE tock_workspace_revisions SET patch = ? WHERE id = ?", recordedUnderOldLimit, revision!.id);

      expect(await failure(ws.rollback("/workspace/log.txt", revision!.id))).toMatchObject({
        _tag: "WorkspaceLimit",
        reason: "file_too_large",
        limit: MAX_WORKSPACE_FILE_BYTES,
      });
      expect(await run(ws.read("/workspace/log.txt"))).toBe("new");
    }));
});

describe("moving workspace folders", () => {
  it("moves a folder up into its parent without losing a file or folder whose new path another one held", () =>
    inWorkspace("workspace-move-overlap@test", async (ws, { run }) => {
      await run(ws.write("/workspace/p/q/x.md", "outer"));
      await run(ws.write("/workspace/p/q/q/x.md", "inner"));
      await run(ws.mkdir("/workspace/p/q/z"));
      await run(ws.mkdir("/workspace/p/q/q/z"));

      await run(ws.move("/workspace/p/q", "/workspace/p"));

      expect(await run(ws.read("/workspace/p/x.md"))).toBe("outer");
      expect(await run(ws.read("/workspace/p/q/x.md"))).toBe("inner");
      expect((await run(ws.list("/workspace/p"))).map((f) => f.path)).toEqual(["/workspace/p/q/x.md", "/workspace/p/x.md"]);
      expect((await run(ws.listFolders("/workspace/p"))).map((f) => f.path)).toEqual(expect.arrayContaining(["/workspace/p/z", "/workspace/p/q/z"]));
    }));
});

describe("scratch files", () => {
  it("prunes only scratch files older than the given age and says how many went", () =>
    inWorkspace("workspace-prune-scratch@test", async (ws, { run }) => {
      const hour = 60 * 60 * 1000;
      await run(ws.writeScratch("/workspace/.scratch/old-1.txt", "a", { now: 1_000 }));
      await run(ws.writeScratch("/workspace/.scratch/old-2.txt", "b", { now: 2_000 }));
      await run(ws.writeScratch("/workspace/.scratch/fresh.txt", "c", { now: 10 * hour }));
      await run(ws.write("/workspace/kept.md", "d", { now: 1_000 }));

      expect(await run(ws.pruneScratch(hour, 10 * hour))).toBe(2);
      expect(await run(ws.read("/workspace/.scratch/old-1.txt"))).toBeNull();
      expect(await run(ws.read("/workspace/.scratch/fresh.txt"))).toBe("c");
      expect(await run(ws.read("/workspace/kept.md"))).toBe("d");
      expect(await run(ws.pruneScratch(hour, 10 * hour))).toBe(0);
    }));
});
