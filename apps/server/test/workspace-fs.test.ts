import { env, runInDurableObject } from "cloudflare:test";
import { SELF } from "./support/self.js";
import { describe, expect, it } from "vitest";
import type { Workspace } from "../src/files/Workspace.js";
import { DEFAULT_LOCAL_OWNER } from "../src/security/access.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";
import { connect } from "./support/rpc.js";
import { workspaceOf } from "./support/domain.js";

const testEnv = env as unknown as Env;

interface DOInternals {
  workspace: Workspace["Service"];
}

describe("workspace filesystem RPCs and raw HTTP serving", () => {
  it("supports workspace.mkdir, workspace.list folders, workspace.move (file, folder, empty folder), and recursive workspace.delete", async () => {
    const kiko = await connect("ws-fs-rpc@test");
    try {
      const created = await kiko.call("session.create", { title: "FS Lab" });
      const ch = created.id;

      // 1. mkdir creates nested folders and returns WorkspaceFolderEntry
      const dir = await kiko.call("workspace.mkdir", {
        path: `/workspace/channels/${ch}/docs/specs`,
      });
      expect(dir.path).toBe(`/workspace/channels/${ch}/docs/specs`);
      expect(dir.createdAt).toBeGreaterThan(0);

      // Creating a scratch folder should be hidden by default
      await kiko.call("workspace.mkdir", { path: "/workspace/.scratch/tmp-dir" });

      // 2. workspace.list returns folders alongside files
      const listed = await kiko.call("workspace.list", {});
      const folderPaths = (listed.folders ?? []).map((f) => f.path);
      expect(folderPaths).toContain(`/workspace/channels/${ch}/docs`);
      expect(folderPaths).toContain(`/workspace/channels/${ch}/docs/specs`);
      expect(folderPaths).not.toContain("/workspace/.scratch/tmp-dir");

      const withScratch = await kiko.call("workspace.list", { includeScratch: true });
      expect((withScratch.folders ?? []).map((f) => f.path)).toContain("/workspace/.scratch/tmp-dir");

      // 3. mkdir fails when a file already exists at that path
      await kiko.call("workspace.write", {
        path: `/workspace/channels/${ch}/docs/readme.md`,
        content: "# Readme",
      });
      await expect(
        kiko.call("workspace.mkdir", { path: `/workspace/channels/${ch}/docs/readme.md` }),
      ).rejects.toThrow("workspace_path_is_file");

      // 4. move an empty folder succeeds and emits workspace.updated (action: "move")
      await kiko.call("workspace.mkdir", { path: `/workspace/channels/${ch}/empty-src` });
      const movedEmpty = await kiko.call("workspace.move", {
        fromPath: `/workspace/channels/${ch}/empty-src`,
        toPath: `/workspace/channels/${ch}/empty-dst`,
      });
      expect(movedEmpty.from).toBe(`/workspace/channels/${ch}/empty-src`);
      expect(movedEmpty.to).toBe(`/workspace/channels/${ch}/empty-dst`);
      expect(movedEmpty.moved).toEqual([]);

      const afterEmptyMove = await kiko.call("workspace.list", {});
      const afterEmptyFolders = (afterEmptyMove.folders ?? []).map((f) => f.path);
      expect(afterEmptyFolders).not.toContain(`/workspace/channels/${ch}/empty-src`);
      expect(afterEmptyFolders).toContain(`/workspace/channels/${ch}/empty-dst`);

      const moveEv = await kiko.until(
        () =>
          kiko.events.find(
            (ev) =>
              ev.event === "workspace.updated" &&
              ev.payload.action === "move" &&
              ev.payload.path === `/workspace/channels/${ch}/empty-src` &&
              ev.payload.toPath === `/workspace/channels/${ch}/empty-dst`,
          ),
        "workspace.updated move event",
      );
      expect(moveEv.event).toBe("workspace.updated");

      // 5. move a non-empty folder subtree moves both files and nested folders
      await kiko.call("workspace.write", {
        path: `/workspace/channels/${ch}/docs/specs/v1.md`,
        content: "spec v1",
      });
      const movedDir = await kiko.call("workspace.move", {
        fromPath: `/workspace/channels/${ch}/docs`,
        toPath: `/workspace/channels/${ch}/archive`,
      });
      expect(movedDir.moved.map((m) => m.to)).toEqual([
        `/workspace/channels/${ch}/archive/readme.md`,
        `/workspace/channels/${ch}/archive/specs/v1.md`,
      ]);
      const afterDirMove = await kiko.call("workspace.list", {});
      expect(afterDirMove.files.map((f) => f.path)).toContain(
        `/workspace/channels/${ch}/archive/specs/v1.md`,
      );
      expect((afterDirMove.folders ?? []).map((f) => f.path)).toContain(
        `/workspace/channels/${ch}/archive/specs`,
      );

      // 6. non-recursive delete on non-empty folder fails with workspace_folder_not_empty
      await expect(
        kiko.call("workspace.delete", { path: `/workspace/channels/${ch}/archive` }),
      ).rejects.toThrow("workspace_folder_not_empty");

      // 7. non-recursive delete on empty folder succeeds
      const delEmpty = await kiko.call("workspace.delete", {
        path: `/workspace/channels/${ch}/empty-dst`,
      });
      expect(delEmpty).toEqual({ deleted: true, deletedCount: 1 });

      // 8. recursive delete removes folder + nested files + nested folders
      const delRecursive = await kiko.call("workspace.delete", {
        path: `/workspace/channels/${ch}/archive`,
        recursive: true,
      });
      expect(delRecursive.deleted).toBe(true);
      expect(delRecursive.deletedCount).toBe(4); // 2 files + 2 folders (archive, archive/specs)

      const afterDelete = await kiko.call("workspace.list", {});
      expect(
        afterDelete.files.some((f) => f.path.startsWith(`/workspace/channels/${ch}/archive`)),
      ).toBe(false);
      expect(
        (afterDelete.folders ?? []).some((f) => f.path.startsWith(`/workspace/channels/${ch}/archive`)),
      ).toBe(false);
    } finally {
      kiko.close();
    }
  });

  it("serves workspace files over GET and HEAD /api/workspace/raw with MIME types and download disposition", async () => {
    const stub = testEnv.TOCK_DO.get(testEnv.TOCK_DO.idFromName(DEFAULT_LOCAL_OWNER));
    await runInDurableObject(stub, async (instance) => {
      const doInst = instance as unknown as DOInternals;
      workspaceOf(doInst).write("/workspace/shared/hello.ts", "export const x = 42;\n");
    });

    // Missing path -> 400
    const missingRes = await SELF.fetch("http://local.test/api/workspace/raw");
    expect(missingRes.status).toBe(400);

    // Invalid traversal path -> 400
    const badRes = await SELF.fetch("http://local.test/api/workspace/raw?path=/workspace/../etc/passwd");
    expect(badRes.status).toBe(400);

    // Non-existent file -> 404
    const notFoundRes = await SELF.fetch(
      "http://local.test/api/workspace/raw?path=%2Fworkspace%2Fshared%2Fnope.ts",
    );
    expect(notFoundRes.status).toBe(404);

    // Inline GET -> 200 with TypeScript MIME and inline disposition
    const getRes = await SELF.fetch(
      "http://local.test/api/workspace/raw?path=%2Fworkspace%2Fshared%2Fhello.ts",
    );
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("content-type")).toBe("text/typescript; charset=utf-8");
    expect(getRes.headers.get("content-disposition")).toContain("inline;");
    expect(getRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await getRes.text()).toBe("export const x = 42;\n");

    // Download GET (?download=1) -> attachment disposition
    const dlRes = await SELF.fetch(
      "http://local.test/api/workspace/raw?path=%2Fworkspace%2Fshared%2Fhello.ts&download=1",
    );
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers.get("content-disposition")).toContain("attachment;");

    // HEAD -> 200 with content-length and empty body
    const headRes = await SELF.fetch(
      "http://local.test/api/workspace/raw?path=%2Fworkspace%2Fshared%2Fhello.ts",
      { method: "HEAD" },
    );
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get("content-length")).toBe(String("export const x = 42;\n".length));
    expect(await headRes.text()).toBe("");
  });
});
