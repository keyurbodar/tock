import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Stream from "effect/Stream";
import { publicUrl } from "../lib/http.js";
import { Vault, type SecretRefused, type VaultKeyMissing } from "../storage/Vault.js";
import {
  decodeUtf8Strict,
  gunzip,
  inferFilename,
  inferMime,
  isGzipTarBytes,
  isLikelyText,
  isZipBytes,
  MAX_EXTRACT_ENTRY_BYTES,
  MAX_EXTRACT_TOTAL_BYTES,
  normalizeArchiveEntryPath,
  parseTarEntries,
  stripSingleTopFolder,
} from "./downloaded-file.js";
import { toStoredFileSummary, type StoredFileSummary } from "./file-model.js";
import { Files } from "./Files.js";
import { MAX_WORKSPACE_FILE_BYTES, Workspace } from "./Workspace.js";
import { unzipFiltered } from "./zip.js";

const MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024;
const DOWNLOAD_TIMEOUT = Duration.seconds(30);
const MAX_REDIRECTS = 5;
const MAX_EXTRACT_FILES = 250;
const USER_AGENT = "Kiko/0.2 (+https://github.com/cloudflare/agents)";

export interface DownloadUrlInput {
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly name?: string;
  readonly workspacePath?: string;
  readonly extractTo?: string;
  readonly sourceSessionId?: string;
  readonly maxBytes?: number;
}

export type DownloadUrlResult =
  | {
      readonly ok: true;
      readonly url: string;
      readonly status: number;
      readonly mime: string;
      readonly size: number;
      readonly file?: StoredFileSummary;
      readonly workspacePath?: string;
      readonly extracted?: {
        readonly prefix: string;
        readonly count: number;
        readonly skipped: number;
        readonly paths: readonly string[];
      };
    }
  | {
      readonly ok: false;
      readonly error: string;
      readonly status?: number;
    };

/** A download outcome the caller reports as is; failures to reach or read the URL are results, not errors. */
type Failed = Extract<DownloadUrlResult, { readonly ok: false }>;
const failed = (error: string, status?: number): Failed => (status === undefined ? { ok: false, error } : { ok: false, error, status });

const messageOf = (cause: unknown) =>
  Predicate.isObject(cause) && typeof cause.message === "string" ? cause.message : String(cause);

/** Public files fetched into Kiko: stored as a file, written to /workspace, or unpacked from a .zip or .tgz. */
export class Download extends Context.Service<
  Download,
  {
    /** Fails only when an origin-locked secret placeholder cannot be filled; every fetch problem is an `ok: false` result. */
    readonly download: (input: DownloadUrlInput) => Effect.Effect<DownloadUrlResult, SecretRefused | VaultKeyMissing>;
  }
>()("@kiko/server/files/Download") {}

/** The body, or null once it passes `maxBytes`. */
const readCapped = (response: HttpClientResponse.HttpClientResponse, maxBytes: number) =>
  Effect.suspend(() => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    return response.stream.pipe(
      Stream.runForEachWhile((chunk) =>
        Effect.sync(() => {
          total += chunk.byteLength;
          chunks.push(chunk);
          return total <= maxBytes;
        }),
      ),
      Effect.map(() => {
        if (total > maxBytes) return null;
        const out = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          out.set(chunk, offset);
          offset += chunk.byteLength;
        }
        return out;
      }),
    );
  });

const make = Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient;
  const files = yield* Files;
  const workspace = yield* Workspace;
  const vault = yield* Vault;

  /** GETs `start`, following up to five redirects by hand so no hop can leave the public internet or drop to http. */
  const fetchFollowing = Effect.fnUntraced(function* (start: URL, headers: Record<string, string>) {
    let current = start;
    for (let hop = 0; ; hop += 1) {
      const response = yield* http.get(current.href, { headers: hop === 0 ? headers : { "user-agent": USER_AGENT } });
      const location = response.status >= 300 && response.status < 400 ? response.headers["location"] : undefined;
      if (location === undefined || hop >= MAX_REDIRECTS) return { response, url: current } as const;
      const next = publicUrl(new URL(location, current).href);
      if (!next) return failed("redirect_to_disallowed_url", response.status);
      if (current.protocol === "https:" && next.protocol === "http:") {
        return failed("https_to_http_redirect_blocked", response.status);
      }
      current = next;
    }
  });

  const extractArchive = Effect.fnUntraced(function* (
    bytes: Uint8Array,
    filename: string,
    mime: string,
    extractTo: string,
  ) {
    const prefix = extractTo.replace(/^\/+/, "").replace(/\/+$/, "");
    const rawEntries = isZipBytes(bytes, filename, mime)
      ? yield* Effect.tryPromise({
          try: () =>
            unzipFiltered(bytes, {
              acceptName: (n) => normalizeArchiveEntryPath(n) !== null,
              maxEntryBytes: MAX_EXTRACT_ENTRY_BYTES,
              maxTotalBytes: MAX_EXTRACT_TOTAL_BYTES,
            }),
          catch: messageOf,
        })
      : isGzipTarBytes(bytes, filename, mime)
        ? parseTarEntries(yield* Effect.tryPromise({ try: () => gunzip(bytes, MAX_EXTRACT_TOTAL_BYTES * 2), catch: messageOf }))
        : null;
    if (rawEntries === null) return { prefix, written: null };

    const normalized: Array<{ path: string; bytes: Uint8Array }> = [];
    for (const [rawPath, entryBytes] of Object.entries(rawEntries)) {
      const clean = normalizeArchiveEntryPath(rawPath);
      if (clean) normalized.push({ path: clean, bytes: entryBytes });
    }
    const commonRoot = stripSingleTopFolder(normalized.map((e) => e.path));
    const written: string[] = [];
    let skipped = 0;
    for (const entry of normalized) {
      if (written.length >= MAX_EXTRACT_FILES || entry.bytes.byteLength > MAX_WORKSPACE_FILE_BYTES || !isLikelyText(entry.bytes)) {
        skipped += 1;
        continue;
      }
      const entryText = decodeUtf8Strict(entry.bytes);
      if (entryText === null) {
        skipped += 1;
        continue;
      }
      const rel = commonRoot ? entry.path.slice(commonRoot.length) : entry.path;
      const target = prefix ? `${prefix}/${rel}` : rel;
      yield* workspace.write(target, entryText).pipe(Effect.mapError(messageOf));
      written.push(target);
    }
    return { prefix, written, skipped };
  });

  const fetchAndStore = Effect.fnUntraced(function* (start: URL, headers: Record<string, string>, input: DownloadUrlInput) {
    const fetched = yield* fetchFollowing(start, headers);
    if ("ok" in fetched) return fetched;
    const { response, url } = fetched;
    if (response.status < 200 || response.status >= 300) return failed(`http_${response.status}`, response.status);

    const maxBytes = Math.min(input.maxBytes ?? MAX_DOWNLOAD_BYTES, MAX_DOWNLOAD_BYTES);
    const contentLength = Number(response.headers["content-length"] ?? "0");
    if (Number.isFinite(contentLength) && contentLength > maxBytes) return failed("file_too_large");
    const bytes = yield* readCapped(response, maxBytes);
    if (bytes === null) return failed("file_too_large");

    const contentType = response.headers["content-type"] ?? null;
    const filename = inferFilename(input.name, response.headers["content-disposition"] ?? null, url, inferMime(contentType, input.name ?? url.pathname));
    const mime = inferMime(contentType, filename);
    const done = { ok: true as const, url: url.href, status: response.status, mime, size: bytes.byteLength };

    if (input.extractTo) {
      const unpacked = yield* extractArchive(bytes, filename, mime, input.extractTo);
      if (unpacked.written === null) return failed("unsupported_archive_format");
      return {
        ...done,
        extracted: {
          prefix: unpacked.prefix || "/",
          count: unpacked.written.length,
          skipped: unpacked.skipped,
          paths: unpacked.written.slice(0, 60),
        },
      };
    }

    if (input.workspacePath) {
      if (bytes.byteLength > MAX_WORKSPACE_FILE_BYTES) return failed("workspace_file_too_large");
      if (!isLikelyText(bytes)) return failed("binary_cannot_write_to_workspace_omit_workspacePath_to_store");
      const text = decodeUtf8Strict(bytes);
      if (text === null) return failed("invalid_utf8_cannot_write_to_workspace");
      const saved = yield* workspace.write(input.workspacePath, text).pipe(Effect.mapError(messageOf));
      return { ...done, workspacePath: saved.path };
    }

    const meta = yield* files.put(filename, mime, bytes, input.sourceSessionId ?? null).pipe(Effect.mapError(messageOf));
    return { ...done, file: toStoredFileSummary(meta) };
  });

  const download = Effect.fn("Download.download")(function* (input: DownloadUrlInput) {
    const rawUrl = input.url.trim();
    if (!publicUrl(rawUrl)) return failed("disallowed_or_invalid_url");
    const start = publicUrl(yield* vault.injectForUrl(rawUrl, rawUrl));
    if (!start) return failed("disallowed_or_invalid_url");
    const headers: Record<string, string> = { "user-agent": USER_AGENT };
    if (input.headers && Object.keys(input.headers).length > 0) {
      Object.assign(headers, yield* vault.injectRecordForUrl(start.href, { ...input.headers }));
    }
    return yield* fetchAndStore(start, headers, input).pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
      Effect.timeoutOrElse({ duration: DOWNLOAD_TIMEOUT, orElse: () => Effect.succeed(failed("download_timeout")) }),
      Effect.catch((error: unknown) => Effect.succeed(failed(messageOf(error)))),
    );
  });

  return Download.of({ download });
});

export const layer = Layer.effect(Download, make);
