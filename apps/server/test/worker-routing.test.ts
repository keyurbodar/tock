import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker from "../src/index.js";
import type { WorkerEnv as Env } from "../src/worker-env.js";

const baseEnv = env as unknown as Env;

describe("Durable Object placement", () => {
  /** Places the owner's DO for one request from `continent` and returns the location hint the namespace received. */
  const placedFrom = async (continent: string | undefined) => {
    const hints: Array<string | undefined> = [];
    const recording = {
      ...baseEnv,
      TOCK_DO: {
        idFromName: (name: string) => name,
        get: (_id: unknown, options?: { locationHint?: string }) => {
          hints.push(options?.locationHint);
          return { getHealth: async () => ({ ok: true }) };
        },
      },
    } as unknown as Env;
    const request = new Request("https://kiko.local/api/v1/status", {
      headers: { "x-kiko-owner": "placement@test" },
      ...(continent ? { cf: { continent } } : {}),
    } as RequestInit);
    const res = await worker.fetch(request, recording);
    expect(res.status).toBe(200);
    return hints;
  };

  it("hints the region nearest the requester's continent", async () => {
    const expected: Record<string, string> = { NA: "enam", EU: "weur", AS: "apac", OC: "oc", SA: "sam", AF: "afr" };
    for (const [continent, region] of Object.entries(expected)) {
      expect(await placedFrom(continent), continent).toEqual([region]);
    }
  });

  it("leaves placement to Cloudflare when the continent is unknown or absent", async () => {
    expect(await placedFrom("AN")).toEqual([undefined]);
    expect(await placedFrom(undefined)).toEqual([undefined]);
  });
});

describe("self-hosted web assets", () => {
  /** Serves `path` with an ASSETS binding that answers every fetch with `asset`. */
  const serve = (path: string, asset: () => Response) =>
    worker.fetch(new Request(`https://kiko.local${path}`), {
      ...baseEnv,
      ASSETS: { fetch: async () => asset() },
    } as unknown as Env);

  const js = () => new Response("export {}", { headers: { "content-type": "text/javascript" } });
  const html = (headers: Record<string, string> = {}) =>
    new Response("<!doctype html>", { headers: { "content-type": "text/html; charset=utf-8", ...headers } });

  it("caches hashed assets for a year as immutable", async () => {
    const res = await serve("/assets/app-3f2a1b.js", js);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(await res.text()).toBe("export {}");
  });

  it("answers a missing hashed asset with 404 instead of the SPA shell", async () => {
    const res = await serve("/assets/gone-000000.js", () => html());
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("revalidates the SPA shell and the service worker on every load", async () => {
    expect((await serve("/settings", () => html())).headers.get("cache-control")).toBe("no-cache");
    expect((await serve("/sw.js", js)).headers.get("cache-control")).toBe("no-cache");
  });

  it("keeps a cache policy the asset already declares", async () => {
    const res = await serve("/", () => html({ "cache-control": "public, max-age=60" }));
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
  });
});
