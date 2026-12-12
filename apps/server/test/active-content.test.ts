import { env as testEnv, runInDurableObject } from "cloudflare:test";
import { SELF } from "./support/self.js";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import type { TockDO } from "../src/do/index.js";
import { Files } from "../src/files/Files.js";
import { Workspace } from "../src/files/Workspace.js";
import type { WorkerEnv } from "../src/worker-env.js";

const env = testEnv as unknown as WorkerEnv;
const owner = "active-content@test";
const stub = () => env.TOCK_DO.get(env.TOCK_DO.idFromName(owner));
const get = (path: string) => SELF.fetch(`https://kiko.local${path}`, { headers: { "x-kiko-owner": owner } });

describe("files that can run script in the app's origin", () => {
  it("are downloaded as attachments under a sandbox CSP; passive files stay inline without one", async () => {
    const ids = await runInDurableObject(stub(), (instance: TockDO) =>
      instance.domain.runPromise(
        Effect.gen(function* () {
          const files = yield* Files;
          const put = (name: string, mime: string) => files.put(name, mime, new TextEncoder().encode("<b>x</b>"));
          return {
            html: (yield* put("page.html", "text/html; charset=utf-8")).id,
            svg: (yield* put("logo.svg", "IMAGE/SVG+XML")).id,
            text: (yield* put("notes.txt", "text/plain")).id,
          };
        }),
      ),
    );
    for (const id of [ids.html, ids.svg]) {
      const res = await get(`/api/files/${id}`);
      expect(res.headers.get("content-disposition")).toMatch(/^attachment;/);
      expect(res.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
    }
    const passive = await get(`/api/files/${ids.text}`);
    expect(passive.headers.get("content-disposition")).toMatch(/^inline;/);
    expect(passive.headers.get("content-security-policy")).toBeNull();
  });

  it("applies the same rule to workspace files, even without ?download=1", async () => {
    await runInDurableObject(stub(), (instance: TockDO) =>
      instance.domain.runPromise(
        Effect.gen(function* () {
          const workspace = yield* Workspace;
          yield* workspace.write("/workspace/site/index.html", "<script>alert(1)</script>");
          yield* workspace.write("/workspace/site/readme.md", "# hi");
        }),
      ),
    );
    const active = await get(`/api/workspace/raw?path=${encodeURIComponent("/workspace/site/index.html")}`);
    expect(active.headers.get("content-disposition")).toMatch(/^attachment;/);
    expect(active.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
    const passive = await get(`/api/workspace/raw?path=${encodeURIComponent("/workspace/site/readme.md")}`);
    expect(passive.headers.get("content-disposition")).toMatch(/^inline;/);
    expect(passive.headers.get("content-security-policy")).toBeNull();
  });
});
