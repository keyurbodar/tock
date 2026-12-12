import { ControlPlaneHealth } from "@kiko/protocol";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import worker from "../src/index";
import { testEnv } from "./harness";

const health = (assets: Fetcher) =>
  worker.fetch(new Request("https://app.kiko.works/api/control/health"), { ...testEnv, ASSETS: assets });

const serving = (files: Record<string, string>) =>
  ({ fetch: async (url: string) => (new URL(url).pathname in files ? new Response(files[new URL(url).pathname]) : new Response("", { status: 404 })) }) as unknown as Fetcher;

it("counts streamed control bodies in bytes even without a content length", async () => {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("界".repeat(22_000)));
      controller.close();
    },
  });
  const request = new Request("https://app.kiko.works/api/control/rum", { method: "POST", body });
  expect((await worker.fetch(request, testEnv)).status).toBe(413);
});

describe("GET /api/control/health", () => {
  it("answers what the web app reads: the deployed web build and the backend release", async () => {
    const res = await health(serving({ "/build-meta.json": JSON.stringify({ buildId: "21d15a0c-abc", builtAt: "2026-12-12T04:25:28.598Z" }) }));
    const decoded = Schema.decodeUnknownSync(ControlPlaneHealth)(await res.json());
    expect(decoded).toMatchObject({ webBuildId: "21d15a0c-abc", latestServerVersion: testEnv.KIKO_SERVER_VERSION, cfOAuthClientId: testEnv.CF_OAUTH_CLIENT_ID });
  });

  it("still answers when the deploy left no build id", async () => {
    const res = await health(serving({}));
    expect(Schema.decodeUnknownSync(ControlPlaneHealth)(await res.json()).webBuildId).toBeNull();
  });
});
