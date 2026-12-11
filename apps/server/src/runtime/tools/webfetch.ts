import {
  WebFetchError,
  webFetchTool,
  type WebFetchPage,
  type WebFetchRequest,
  type WebFetchSource,
  type WebFetchVia,
} from "agents/webfetch/pi";
import { defineExtension, type Extension, type ToolRegistration } from "@earendil-works/pi-durable";
import { publicUrl, readCapped } from "../../lib/http.js";
import { decodeEntities } from "../../lib/text.js";

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const USER_AGENT = "Kiko/0.2 (+https://github.com/cloudflare/agents)";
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

function createPublicWebFetchSource(): WebFetchSource {
  return {
    async fetch(request: WebFetchRequest, options): Promise<WebFetchPage> {
      const requested = request.url.trim();
      let current = publicUrl(requested);
      if (!current) {
        throw new WebFetchError(`Blocked or invalid URL: ${requested}`, {
          status: 403,
          code: "web_fetch_disallowed_url",
          retryable: false,
          url: requested,
        });
      }

      const redirects: string[] = [];
      let response: Response | undefined;
      for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
        response = await fetch(current.href, {
          method: "GET",
          redirect: "manual",
          signal: options?.signal,
          headers: {
            "user-agent": USER_AGENT,
            accept:
              "text/markdown, text/html;q=0.9, application/json;q=0.8, text/plain;q=0.7, */*;q=0.1",
          },
        });
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get("location");
          if (!location) break;
          if (hop === MAX_REDIRECTS) {
            throw new WebFetchError(`Too many redirects fetching ${requested}`, {
              status: 502,
              code: "web_fetch_too_many_redirects",
              retryable: false,
              url: current.href,
            });
          }
          const next = publicUrl(new URL(location, current).href);
          if (!next || (current.protocol === "https:" && next.protocol === "http:")) {
            throw new WebFetchError(`Disallowed redirect target: ${location}`, {
              status: 403,
              code: "web_fetch_disallowed_redirect",
              retryable: false,
              url: location,
            });
          }
          redirects.push(current.href);
          current = next;
          continue;
        }
        break;
      }

      if (!response) {
        throw new WebFetchError(`No response for ${requested}`, {
          status: 502,
          code: "web_fetch_unavailable",
          retryable: true,
          url: current.href,
        });
      }

      const rawCt = response.headers.get("content-type") ?? "text/plain";
      const contentType = rawCt.toLowerCase().split(";")[0]!.trim();
      const headers: Record<string, string> = {};
      for (const [k, v] of response.headers.entries()) {
        const lk = k.toLowerCase();
        if (KEPT_HEADERS.has(lk)) headers[lk] = v;
      }

      const bytes = response.body ? await readCapped(response.body, MAX_BYTES) : new Uint8Array(0);
      if (bytes === null) {
        throw new WebFetchError(`Response exceeded ${MAX_BYTES} bytes for ${current.href}`, {
          status: 413,
          code: "web_fetch_too_large",
          retryable: false,
          url: current.href,
        });
      }
      const rawText = new TextDecoder().decode(bytes);
      const isHtml = contentType === "text/html" || contentType === "application/xhtml+xml";
      const useRaw = request.format === "raw" || !isHtml;
      const extracted = useRaw ? { content: rawText } : extractHtml(rawText);
      const via: WebFetchVia = "raw";

      return {
        url: requested,
        finalUrl: current.href,
        status: response.status,
        contentType,
        via,
        content: extracted.content,
        totalChars: extracted.content.length,
        ...(extracted.title ? { title: extracted.title } : {}),
        headers,
        bytes: bytes.byteLength,
        redirects,
      };
    },
  };
}

export function createWebFetchExtension(): Extension {
  const tool = webFetchTool({
    source: createPublicWebFetchSource(),
    pageChars: 20_000,
    timeoutMs: 30_000,
  }) as unknown as ToolRegistration;
  return defineExtension({
    name: "kiko.web",
    tools: [tool],
  });
}
