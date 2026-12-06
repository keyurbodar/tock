import { raceFirstFound } from "../lib/effect.js";
import { readCapped } from "../lib/http.js";
import { decodeEntities } from "../lib/text.js";

export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

export interface LinkPreview {
  url: string;
  title: string | null;
  site: string;
  favicon: string | null;
  image: string | null;
}

const TIMEOUT_MS = 3000;
const HTML_CAP = 256 * 1024;
const ICON_CAP = 64 * 1024;
const MAX_REDIRECTS = 3;
const TTL_S = 60 * 60 * 24;
const FAIL_TTL_S = 60;
const MAX_URL = 2048;

const PRIVATE_V4: readonly [number, number][] = [
  [0x00000000, 8],
  [0x0a000000, 8],
  [0x64400000, 10],
  [0x7f000000, 8],
  [0xa9fe0000, 16],
  [0xac100000, 12],
  [0xc0000000, 24],
  [0xc0a80000, 16],
  [0xc6120000, 15],
  [0xe0000000, 3],
];

function privateV4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p))) return false;
  const ip = parts.reduce((acc, p) => acc * 256 + Number(p), 0);
  return PRIVATE_V4.some(([base, bits]) => Math.floor(ip / 2 ** (32 - bits)) === Math.floor(base / 2 ** (32 - bits)));
}

export function publicUrl(raw: string): URL | null {
  if (raw.length > MAX_URL) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host.includes(".") || host.startsWith("[")) return null;
  if (/(^|\.)(localhost|local|internal|home\.arpa|localdomain)$/.test(host)) return null;
  if (privateV4(host)) return null;
  return url;
}

const decode = (text: string): string => decodeEntities(text).replace(/\s+/g, " ").trim();

const resolve = (href: string | undefined, base: URL) => {
  if (!href) return null;
  try {
    const url = new URL(decode(href), base);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
};

const ICON_RANK = ["icon", "shortcut icon", "apple-touch-icon", "apple-touch-icon-precomposed"];

function capStream(
  body: ReadableStream<Uint8Array>,
  cap: number,
  shouldStop: () => boolean,
): { stream: ReadableStream<Uint8Array>; cancel: () => Promise<void> } {
  const reader = body.getReader();
  let total = 0;
  let cancelled = false;
  const cancelUpstream = async () => {
    if (cancelled) return;
    cancelled = true;
    await reader.cancel().catch(() => undefined);
  };
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (cancelled || shouldStop() || total >= cap) {
        await cancelUpstream();
        controller.close();
        return;
      }
      const { done, value } = await reader.read();
      if (done || !value) {
        controller.close();
        return;
      }
      const remaining = cap - total;
      if (value.byteLength >= remaining) {
        controller.enqueue(value.subarray(0, remaining));
        total = cap;
        await cancelUpstream();
        controller.close();
        return;
      }
      total += value.byteLength;
      controller.enqueue(value);
    },
    async cancel() {
      await cancelUpstream();
    },
  });
  return { stream, cancel: cancelUpstream };
}

async function consumeHeadResponse(
  input: Response,
  base: URL,
  capBytes = HTML_CAP,
): Promise<Omit<LinkPreview, "url">> {
  const meta: Record<string, string> = {};
  const titleParts: string[] = [];
  const state: {
    icon: { rank: number; href: string } | null;
    inTitle: boolean;
    sawTitle: boolean;
    inBody: boolean;
    headDone: boolean;
  } = {
    icon: null,
    inTitle: false,
    sawTitle: false,
    inBody: false,
    headDone: false,
  };

  const capped = input.body ? capStream(input.body, capBytes, () => state.headDone) : null;
  const response = capped
    ? new Response(capped.stream, { headers: input.headers })
    : new Response("", { headers: input.headers });

  const transformed = new HTMLRewriter()
    .on("head", {
      element(el) {
        el.onEndTag(() => {
          state.headDone = true;
        });
      },
    })
    .on("body", {
      element() {
        state.inBody = true;
        state.headDone = true;
      },
    })
    .on("meta", {
      element(el) {
        if (state.inBody) return;
        const key = (el.getAttribute("property") ?? el.getAttribute("name") ?? "").toLowerCase();
        const content = el.getAttribute("content");
        if (key && content !== null && !(key in meta)) meta[key] = content;
      },
    })
    .on("link", {
      element(el) {
        if (state.inBody) return;
        const rank = ICON_RANK.indexOf((el.getAttribute("rel") ?? "").toLowerCase().trim());
        const href = resolve(el.getAttribute("href") ?? undefined, base);
        if (rank >= 0 && href && (!state.icon || rank < state.icon.rank)) {
          state.icon = { rank, href };
        }
      },
    })
    .on("title", {
      element(el) {
        if (state.inBody || state.sawTitle) return;
        state.inTitle = true;
        el.onEndTag(() => {
          state.inTitle = false;
          state.sawTitle = true;
        });
      },
      text(chunk) {
        if (state.inTitle && !state.inBody) titleParts.push(chunk.text);
      },
    })
    .transform(response);

  const reader = transformed.body?.getReader();
  if (reader) {
    try {
      for (;;) {
        if (state.headDone) {
          await reader.cancel().catch(() => undefined);
          break;
        }
        const { done } = await reader.read();
        if (done) break;
      }
    } finally {
      reader.releaseLock();
      await capped?.cancel();
    }
  } else {
    await capped?.cancel();
  }

  const tagTitle = titleParts.join("");
  const title = decode(meta["og:title"] ?? meta["twitter:title"] ?? tagTitle) || null;
  return {
    title: title?.slice(0, 300) ?? null,
    site: decode(meta["og:site_name"] ?? "") || base.hostname.replace(/^www\./, ""),
    favicon: state.icon?.href ?? new URL("/favicon.ico", base).href,
    image: resolve(meta["og:image"] ?? meta["twitter:image"], base),
  };
}

export async function parseHead(html: string, base: URL): Promise<Omit<LinkPreview, "url">> {
  return consumeHeadResponse(
    new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } }),
    base,
    HTML_CAP,
  );
}

function combineSignal(parent?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  if (!parent) return timeout;
  return typeof AbortSignal.any === "function" ? AbortSignal.any([parent, timeout]) : parent;
}

async function fetchPublic(start: URL, fetcher: Fetcher, accept: string, parentSignal?: AbortSignal) {
  let url = start;
  const signal = combineSignal(parentSignal);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (signal.aborted) return null;
    const response = await fetcher(url.href, {
      redirect: "manual",
      signal,
      headers: { accept, "user-agent": "TockLinkPreview/1.0" },
    });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      const next = publicUrl(resolve(response.headers.get("location") ?? "", url) ?? "");
      if (!next) return null;
      url = next;
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    return { url, response, type: (response.headers.get("content-type") ?? "").toLowerCase() };
  }
  return null;
}

export const fallbackPreview = (url: URL): LinkPreview => ({
  url: url.href,
  title: null,
  site: url.hostname.replace(/^www\./, ""),
  favicon: new URL("/favicon.ico", url).href,
  image: null,
});

export async function resolveLink(
  url: URL,
  fetcher: Fetcher,
  signal?: AbortSignal,
): Promise<LinkPreview> {
  try {
    const page = await fetchPublic(url, fetcher, "text/html,application/xhtml+xml", signal);
    if (!page) return fallbackPreview(url);
    if (!/html|xml/.test(page.type)) {
      await page.response.body?.cancel().catch(() => undefined);
      return fallbackPreview(url);
    }
    return { url: url.href, ...(await consumeHeadResponse(page.response, page.url, HTML_CAP)) };
  } catch {
    return fallbackPreview(url);
  }
}

const ICON_TYPE = /^image\/(png|x-icon|vnd\.microsoft\.icon|svg\+xml|gif|jpeg|webp|avif)/;

async function fetchIconCandidate(
  href: string,
  fetcher: Fetcher,
  signal?: AbortSignal,
): Promise<{ body: Uint8Array; type: string } | null> {
  const target = publicUrl(href);
  if (!target) return null;
  const fetched = await fetchPublic(target, fetcher, "image/*", signal).catch(() => null);
  if (!fetched) return null;
  const declaredLen = Number(fetched.response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declaredLen) && declaredLen > ICON_CAP) {
    await fetched.response.body?.cancel().catch(() => undefined);
    return null;
  }
  const body = await readCapped(fetched.response.body, ICON_CAP).catch(() => null);
  if (!body || body.byteLength === 0) return null;
  const type =
    ICON_TYPE.exec(fetched.type)?.[0] ??
    (/\.ico$/i.test(target.pathname) && /^(application\/octet-stream)?$/.test(fetched.type.split(";")[0]!)
      ? "image/x-icon"
      : null);
  return type ? { body, type } : null;
}

export async function resolveIcon(
  host: string,
  fetcher: Fetcher,
): Promise<{ body: Uint8Array; type: string } | null> {
  const root = publicUrl(`https://${host}/`);
  if (!root || root.hostname !== host.toLowerCase()) return null;
  const defaultFaviconHref = new URL("/favicon.ico", root).href;
  return raceFirstFound([
    (signal) => fetchIconCandidate(defaultFaviconHref, fetcher, signal),
    async (signal) => {
      const preview = await resolveLink(root, fetcher, signal);
      if (!preview.favicon || preview.favicon === defaultFaviconHref) return null;
      return fetchIconCandidate(preview.favicon, fetcher, signal);
    },
  ]);
}

function withPrivateCacheControl(response: Response): Response {
  const cc = response.headers.get("cache-control");
  if (!cc || !/\bpublic\b/i.test(cc)) return response;
  const headers = new Headers(response.headers);
  headers.set("cache-control", cc.replace(/\bpublic\b/gi, "private"));
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function cached(
  key: string,
  cache: Cache | null,
  make: () => Promise<Response>,
  waitUntil?: (p: Promise<unknown>) => void,
): Promise<Response> {
  const request = new Request(`https://tock-link.cache/${encodeURIComponent(key)}`);
  const hit = await cache?.match(request);
  if (hit) return withPrivateCacheControl(hit);
  const response = await make();
  if (cache) {
    const putPromise = cache.put(request, response.clone()).catch(() => undefined);
    if (waitUntil) {
      waitUntil(putPromise);
    } else {
      await putPromise;
    }
  }
  return withPrivateCacheControl(response);
}

export async function handleLink(
  url: URL,
  fetcher: Fetcher,
  cache: Cache | null,
  waitUntil?: (p: Promise<unknown>) => void,
): Promise<Response> {
  if (url.pathname === "/api/link") {
    const target = publicUrl(url.searchParams.get("url") ?? "");
    if (!target) return Response.json({ ok: false, error: "invalid_url" }, { status: 400 });
    return cached(
      `page:${target.href}`,
      cache,
      async () => {
        const preview = await resolveLink(target, fetcher);
        const ttl = preview.title ? TTL_S : FAIL_TTL_S;
        return Response.json(preview, { headers: { "cache-control": `public, max-age=${ttl}` } });
      },
      waitUntil,
    );
  }
  const host = (url.searchParams.get("host") ?? "").toLowerCase();
  if (!/^[a-z0-9.-]{1,253}$/.test(host)) return Response.json({ ok: false, error: "invalid_host" }, { status: 400 });
  return cached(
    `icon:${host}`,
    cache,
    async () => {
      const icon = await resolveIcon(host, fetcher).catch(() => null);
      if (!icon) return new Response(null, { status: 404, headers: { "cache-control": `public, max-age=${FAIL_TTL_S}` } });
      return new Response(icon.body, {
        headers: {
          "content-type": icon.type,
          "cache-control": `public, max-age=${TTL_S}`,
          "content-security-policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
          "x-content-type-options": "nosniff",
        },
      });
    },
    waitUntil,
  );
}
