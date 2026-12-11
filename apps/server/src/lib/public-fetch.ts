import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import type * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import { publicUrl } from "./http.js";

const MAX_REDIRECTS = 5;

export type PublicFetch =
  | { readonly ok: true; readonly response: HttpClientResponse.HttpClientResponse; readonly url: URL }
  | { readonly ok: false; readonly reason: "redirect_to_disallowed_url" | "https_to_http_redirect_blocked"; readonly status: number };

/**
 * GETs a public URL and follows up to five redirects by hand, so no hop can reach a private or internal address or
 * drop from https to http. Headers go only to the first hop: a redirect never carries credentials elsewhere.
 */
export const getFollowingPublicRedirects = Effect.fnUntraced(function* (
  http: HttpClient.HttpClient,
  start: URL,
  headers: Readonly<Record<string, string>>,
  laterHopHeaders: Readonly<Record<string, string>> = {},
) {
  let current = start;
  for (let hop = 0; ; hop += 1) {
    const response = yield* http
      .get(current.href, { headers: hop === 0 ? headers : laterHopHeaders })
      .pipe(Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }));
    const location = response.status >= 300 && response.status < 400 ? response.headers["location"] : undefined;
    if (location === undefined || hop >= MAX_REDIRECTS) return { ok: true, response, url: current } satisfies PublicFetch;
    const next = publicUrl(new URL(location, current).href);
    if (!next) return { ok: false, reason: "redirect_to_disallowed_url", status: response.status } satisfies PublicFetch;
    if (current.protocol === "https:" && next.protocol === "http:") {
      return { ok: false, reason: "https_to_http_redirect_blocked", status: response.status } satisfies PublicFetch;
    }
    current = next;
  }
});
