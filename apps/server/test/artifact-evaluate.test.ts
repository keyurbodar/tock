import type { ArtifactRecord } from "@kiko/protocol";
import { describe, expect, it } from "vitest";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import { makeEvaluate } from "../src/files/artifact-evaluate.js";
import { Workspace } from "../src/files/Workspace.js";
import * as Outbound from "../src/platform/Outbound.js";

interface Seen {
  readonly url: string;
  readonly redirect: RequestInit["redirect"];
  readonly headers: Headers;
}

/** Evaluates one http source at `url`, answering every outbound request with `respond` and recording what was asked. */
async function evaluateHttpSource(url: string, respond: (url: string) => Response, headers?: Record<string, string>) {
  const seen: Seen[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    seen.push({ url: request.url, redirect: init?.redirect, headers: request.headers });
    return respond(request.url);
  }) as typeof fetch;
  const artifact = {
    id: "a1",
    slug: "a1",
    title: "A1",
    kind: "page",
    manifest: { sources: [{ id: "feed", kind: "http", url, ...(headers ? { headers } : {}) }] },
  } as unknown as ArtifactRecord;
  const exit = await Effect.runPromiseExit(
    Effect.gen(function* () {
      const evaluate = yield* makeEvaluate;
      return yield* evaluate(artifact, () => Effect.succeed(null));
    }).pipe(
      Effect.provide(Layer.mergeAll(Layer.succeed(Workspace, {} as Workspace["Service"]), Outbound.layer)),
      Effect.provideService(FetchHttpClient.Fetch, fetcher),
    ),
  );
  return { exit, seen };
}

const redirectTo = (location: string) => new Response(null, { status: 302, headers: { location } });

describe("artifact http sources", () => {
  it.each(["http://127.0.0.1/admin", "http://169.254.169.254/latest/meta-data", "https://db.internal/rows"])(
    "refuse a redirect to %s without requesting it",
    async (target) => {
      const { exit, seen } = await evaluateHttpSource("https://example.com/feed.json", () => redirectTo(target));
      expect(exit._tag).toBe("Failure");
      expect(JSON.stringify(exit)).toContain("disallowed_url");
      expect(seen.map((s) => s.url)).toEqual(["https://example.com/feed.json"]);
      expect(seen[0]?.redirect).toBe("manual");
    },
  );

  it("refuses a redirect from https down to http", async () => {
    const { exit, seen } = await evaluateHttpSource("https://example.com/feed.json", () =>
      redirectTo("http://example.org/feed.json"),
    );
    expect(exit._tag).toBe("Failure");
    expect(JSON.stringify(exit)).toContain("disallowed_url");
    expect(seen).toHaveLength(1);
  });

  it("follows a redirect to another public URL, sending the source's headers only to the first hop", async () => {
    const { exit, seen } = await evaluateHttpSource(
      "https://example.com/feed.json",
      (url) =>
        url === "https://example.com/feed.json"
          ? redirectTo("https://cdn.example.net/feed.json")
          : Response.json({ rows: 3 }),
      { authorization: "Bearer source-token" },
    );
    expect(exit).toMatchObject({ _tag: "Success", value: { data: { feed: { rows: 3 } } } });
    expect(seen.map((s) => [s.url, s.redirect, s.headers.get("authorization")])).toEqual([
      ["https://example.com/feed.json", "manual", "Bearer source-token"],
      ["https://cdn.example.net/feed.json", "manual", null],
    ]);
  });
});
