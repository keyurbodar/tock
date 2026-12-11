import {
  WebFetchError,
  webFetchTool,
  type WebFetchPage,
  type WebFetchRequest,
  type WebFetchSource,
  type WebFetchVia,
} from "agents/webfetch/pi";
import { defineExtension, type Extension, type ToolRegistration } from "@earendil-works/pi-durable";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import { publicUrl, readCappedStream } from "../../lib/http.js";
import { decodeEntities } from "../../lib/text.js";

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const USER_AGENT = "Kiko/0.2 (+https://github.com/cloudflare/agents)";
const REQUEST_HEADERS = {
  "user-agent": USER_AGENT,
  accept: "text/markdown, text/html;q=0.9, application/json;q=0.8, text/plain;q=0.7, */*;q=0.1",
};
const KEPT_HEADERS = new Set([
  "content-type",
  "content-length",
  "last-modified",
  "etag",
  "x-markdown-tokens",
  "cf-mitigated",
]);

function extractHtml(html: string): { title?: string; content: string } {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = titleMatch ? decodeEntities(titleMatch[1]!).replace(/\s+/g, " ").trim() : undefined;
  const cleaned = html
    .replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(
      /<\/?(p|div|section|article|main|header|footer|aside|nav|li|tr|h[1-6]|blockquote|pre|br|hr)\b[^>]*>/gi,
      "\n",
    )
    .replace(/<[^>]+>/g, " ");
  const content = decodeEntities(cleaned)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  return { ...(title ? { title } : {}), content };
}

const unavailable = (url: string) =>
  new WebFetchError(`No response for ${url}`, { status: 502, code: "web_fetch_unavailable", retryable: true, url });

/** GETs a public page, following up to five public redirects by hand, and reads at most MAX_BYTES of it. */
const fetchPublicPage = Effect.fn("WebFetch.fetch")(function* (request: WebFetchRequest) {
  const http = yield* HttpClient.HttpClient;
  const requested = request.url.trim();
  let current = publicUrl(requested);
  if (!current) {
    return yield* Effect.fail(
      new WebFetchError(`Blocked or invalid URL: ${requested}`, {
        status: 403,
        code: "web_fetch_disallowed_url",
        retryable: false,
        url: requested,
      }),
    );
  }
  const redirects: string[] = [];
  for (let hop = 0; ; hop += 1) {
    const hopUrl = current.href;
    const response = yield* http
      .get(hopUrl, { headers: REQUEST_HEADERS })
      .pipe(
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
        Effect.mapError(() => unavailable(hopUrl)),
      );
    const location = response.status >= 300 && response.status < 400 ? response.headers["location"] : undefined;
    if (location !== undefined) {
      if (hop === MAX_REDIRECTS) {
        return yield* Effect.fail(
          new WebFetchError(`Too many redirects fetching ${requested}`, {
            status: 502,
            code: "web_fetch_too_many_redirects",
            retryable: false,
            url: current.href,
          }),
        );
      }
      const next = publicUrl(new URL(location, current).href);
      if (!next || (current.protocol === "https:" && next.protocol === "http:")) {
        return yield* Effect.fail(
          new WebFetchError(`Disallowed redirect target: ${location}`, {
            status: 403,
            code: "web_fetch_disallowed_redirect",
            retryable: false,
            url: location,
          }),
        );
      }
      redirects.push(current.href);
      current = next;
      continue;
    }
    const contentType = (response.headers["content-type"] ?? "text/plain").toLowerCase().split(";")[0]!.trim();
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(response.headers)) {
      if (KEPT_HEADERS.has(key.toLowerCase())) headers[key.toLowerCase()] = value;
    }
    const finalUrl = current.href;
    const bytes = yield* readCappedStream(response.stream, MAX_BYTES).pipe(Effect.mapError(() => unavailable(finalUrl)));
    if (bytes === null) {
      return yield* Effect.fail(
        new WebFetchError(`Response exceeded ${MAX_BYTES} bytes for ${finalUrl}`, {
          status: 413,
          code: "web_fetch_too_large",
          retryable: false,
          url: finalUrl,
        }),
      );
    }
    const rawText = new TextDecoder().decode(bytes);
    const isHtml = contentType === "text/html" || contentType === "application/xhtml+xml";
    const extracted = request.format === "raw" || !isHtml ? { content: rawText } : extractHtml(rawText);
    const via: WebFetchVia = "raw";
    return {
      url: requested,
      finalUrl,
      status: response.status,
      contentType,
      via,
      content: extracted.content,
      totalChars: extracted.content.length,
      ...(extracted.title ? { title: extracted.title } : {}),
      headers,
      bytes: bytes.byteLength,
      redirects,
    } satisfies WebFetchPage;
  }
});

/** Runs an outbound effect on the caller's runtime, stopping it when the signal aborts. */
export type OutboundRunner = <A, E>(
  effect: Effect.Effect<A, E, HttpClient.HttpClient>,
  signal?: AbortSignal,
) => Promise<A>;

export function createWebFetchExtension(run: OutboundRunner): Extension {
  const source: WebFetchSource = { fetch: (request, options) => run(fetchPublicPage(request), options?.signal) };
  return defineExtension({
    name: "kiko.web",
    tools: [webFetchTool({ source, pageChars: 20_000, timeoutMs: 30_000 }) as unknown as ToolRegistration],
  });
}
