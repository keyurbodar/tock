import { describe, expect, it } from "vitest";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import { getFollowingPublicRedirects } from "../src/lib/public-fetch.js";
import * as Outbound from "../src/platform/Outbound.js";

interface Seen {
  readonly url: string;
  readonly redirect: RequestInit["redirect"];
  readonly authorization: string | null;
}

/** GETs `url` through the shared redirect walker, answering every outbound request with `respond`. */
async function get(url: string, respond: (url: string) => Response) {
  const seen: Seen[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    seen.push({ url: request.url, redirect: init?.redirect, authorization: request.headers.get("authorization") });
    return respond(request.url);
  }) as typeof fetch;
  const result = await Effect.runPromise(
    Effect.gen(function* () {
      const http = yield* HttpClient.HttpClient;
      const fetched = yield* getFollowingPublicRedirects(http, new URL(url), { authorization: "Bearer first-hop" });
      return fetched.ok ? { ok: true, url: fetched.url.href, body: yield* fetched.response.text } : fetched;
    }).pipe(Effect.provide(Outbound.layer), Effect.provideService(FetchHttpClient.Fetch, fetcher)),
  );
  return { result, seen };
}

const redirectTo = (location: string) => new Response(null, { status: 302, headers: { location } });

describe("getFollowingPublicRedirects", () => {
  it.each(["http://127.0.0.1/admin", "http://169.254.169.254/latest/meta-data", "https://db.internal/rows"])(
    "refuses a redirect to %s without requesting it",
    async (target) => {
      const { result, seen } = await get("https://example.com/feed.json", () => redirectTo(target));
      expect(result).toEqual({ ok: false, reason: "redirect_to_disallowed_url", status: 302 });
      expect(seen).toEqual([{ url: "https://example.com/feed.json", redirect: "manual", authorization: "Bearer first-hop" }]);
    },
  );

  it("refuses a redirect from https down to http", async () => {
    const { result, seen } = await get("https://example.com/feed.json", () => redirectTo("http://example.org/feed.json"));
    expect(result).toEqual({ ok: false, reason: "https_to_http_redirect_blocked", status: 302 });
    expect(seen).toHaveLength(1);
  });

  it("follows a redirect to another public URL, sending the first hop's headers only to the first hop", async () => {
    const { result, seen } = await get("https://example.com/feed.json", (url) =>
      url === "https://example.com/feed.json" ? redirectTo("https://cdn.example.net/feed.json") : new Response("rows"),
    );
    expect(result).toEqual({ ok: true, url: "https://cdn.example.net/feed.json", body: "rows" });
    expect(seen).toEqual([
      { url: "https://example.com/feed.json", redirect: "manual", authorization: "Bearer first-hop" },
      { url: "https://cdn.example.net/feed.json", redirect: "manual", authorization: null },
    ]);
  });
});
