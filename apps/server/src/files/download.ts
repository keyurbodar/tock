import type { DomainRuntime } from "../platform/DomainRuntime.js";
import { publicUrl, readCapped } from "../lib/http.js";
import type { Vault } from "../storage/Vault.js";
import { toStoredFileSummary, type StoredFileSummary } from "./file-model.js";
import type { Files } from "./Files.js";
import { unzipFiltered } from "./zip.js";
import { MAX_WORKSPACE_FILE_BYTES, type Workspace } from "./Workspace.js";

const MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 30_000;
const MAX_REDIRECTS = 5;
const MAX_EXTRACT_FILES = 250;
const MAX_EXTRACT_TOTAL_BYTES = 16 * 1024 * 1024;
const MAX_EXTRACT_ENTRY_BYTES = 2 * 1024 * 1024;
const USER_AGENT = "Kiko/0.2 (+https://github.com/cloudflare/agents)";

const MIME_TO_EXT: Readonly<Record<string, string>> = {
  "application/pdf": ".pdf",
  "application/zip": ".zip",
  "application/gzip": ".gz",
  "application/x-gzip": ".gz",
  "application/json": ".json",
  "application/javascript": ".js",
  "text/javascript": ".js",
  "text/html": ".html",
  "text/css": ".css",
  "text/plain": ".txt",
  "text/markdown": ".md",
  "text/csv": ".csv",
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/svg+xml": ".svg",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "audio/mpeg": ".mp3",
  "audio/wav": ".wav",
  "font/woff2": ".woff2",
};

const EXT_TO_MIME: Readonly<Record<string, string>> = {
  pdf: "application/pdf",
  zip: "application/zip",
  tgz: "application/gzip",
  gz: "application/gzip",
  json: "application/json",
  js: "text/javascript",
  mjs: "text/javascript",
  ts: "text/typescript",
  tsx: "text/typescript",
  html: "text/html",
  htm: "text/html",
  css: "text/css",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  woff2: "font/woff2",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

export interface DownloadUrlDeps {
  readonly domain: DomainRuntime;
  readonly files: Files["Service"];
  readonly workspace: Workspace["Service"];
  readonly vault: Vault["Service"];
  readonly fetcher?: typeof fetch;
}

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

function parseContentDispositionFilename(header: string | null): string | null {
  if (!header) return null;
  const star = /filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)/i.exec(header);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^["']|["']$/g, ""));
    } catch {
      return star[1].trim().replace(/^["']|["']$/g, "");
    }
  }
  const plain = /filename\s*=\s*("([^"]+)"|([^;\r\n]+))/i.exec(header);
  const raw = plain?.[2] ?? plain?.[3];
  return raw ? raw.trim() : null;
}

function sanitizeFilename(raw: string): string {
  const base = raw.split(/[\\/]/).pop()?.trim() ?? "";
  const cleaned = base
    .split("")
    .map((ch) => (ch.charCodeAt(0) < 0x20 || /[<>:"|?*]/.test(ch) ? "_" : ch))
    .join("")
    .trim();
  return cleaned || "download";
}

function inferFilename(
  explicitName: string | undefined,
  contentDisposition: string | null,
  finalUrl: URL,
  mime: string,
): string {
  if (explicitName?.trim()) return sanitizeFilename(explicitName);
  const cd = parseContentDispositionFilename(contentDisposition);
  if (cd) return sanitizeFilename(cd);
  const seg = finalUrl.pathname.split("/").filter(Boolean).pop();
  if (seg) {
    let decoded = seg;
    try {
      decoded = decodeURIComponent(seg);
    } catch {
      // keep raw
    }
    const clean = sanitizeFilename(decoded);
    if (clean.includes(".")) return clean;
    const ext = MIME_TO_EXT[mime] ?? "";
    return `${clean}${ext}`;
  }
  const ext = MIME_TO_EXT[mime] ?? ".bin";
  return `download${ext}`;
}

function inferMime(headerValue: string | null, filename: string): string {
  const headerMime = headerValue?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (headerMime && headerMime !== "application/octet-stream" && headerMime !== "binary/octet-stream") {
    return headerMime;
  }
  const ext = filename.includes(".") ? filename.split(".").pop()!.toLowerCase() : "";
  return EXT_TO_MIME[ext] ?? (headerMime || "application/octet-stream");
}

function isLikelyText(bytes: Uint8Array): boolean {
  const sample = bytes.subarray(0, Math.min(bytes.byteLength, 4096));
  for (let i = 0; i < sample.length; i += 1) {
    if (sample[i] === 0) return false;
  }
  // Fatal UTF-8 validation (trimming a possibly split multi-byte tail of the sample).
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
  for (let trim = 0; trim <= 3 && trim <= sample.byteLength; trim += 1) {
    try {
      decoder.decode(sample.subarray(0, sample.byteLength - trim));
      return true;
    } catch {
      // try trimming a split trailing sequence; a genuinely invalid byte fails all trims
    }
  }
  return false;
}

function isZipBytes(bytes: Uint8Array, name: string, mime: string): boolean {
  if (bytes.byteLength >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05)) {
    return true;
  }
  return mime === "application/zip" || name.toLowerCase().endsWith(".zip");
}

function isGzipTarBytes(bytes: Uint8Array, name: string, mime: string): boolean {
  const lower = name.toLowerCase();
  const hasGzipMagic = bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (!hasGzipMagic) return false;
  return (
    lower.endsWith(".tgz") ||
    lower.endsWith(".tar.gz") ||
    mime === "application/gzip" ||
    mime === "application/x-gzip"
  );
}

async function gunzip(bytes: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  const ds = new DecompressionStream("gzip");
  const writer = ds.writable.getWriter();
  const writePromise = writer
    .write(bytes as unknown as BufferSource)
    .then(() => writer.close());
  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("archive_total_size_exceeded");
      }
      chunks.push(value);
    }
  } finally {
    await writePromise.catch(() => {});
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function readTarString(buf: Uint8Array, start: number, len: number): string {
  let end = start + len;
  for (let i = start; i < end; i += 1) {
    if (buf[i] === 0) {
      end = i;
      break;
    }
  }
  return new TextDecoder().decode(buf.subarray(start, end)).trim();
}

function parseTarEntries(tarBytes: Uint8Array): Record<string, Uint8Array> {
  const entries: Record<string, Uint8Array> = Object.create(null);
  let offset = 0;
  let totalAccepted = 0;

  while (offset + 512 <= tarBytes.byteLength) {
    const header = tarBytes.subarray(offset, offset + 512);
    let allZero = true;
    for (let i = 0; i < 512; i += 1) {
      if (header[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const namePart = readTarString(header, 0, 100);
    const sizeStr = readTarString(header, 124, 12);
    const typeFlag = header[156] ?? 0;
    const prefixPart = readTarString(header, 345, 155);
    const size = Number.parseInt(sizeStr.replace(/[^0-7]/g, ""), 8) || 0;
    offset += 512;

    if (offset + size > tarBytes.byteLength) break;
    const isRegularFile = typeFlag === 0 || typeFlag === 48; // '\0' or '0'
    if (isRegularFile && namePart && size <= MAX_EXTRACT_ENTRY_BYTES) {
      const fullPath = prefixPart ? `${prefixPart}/${namePart}` : namePart;
      if (totalAccepted + size <= MAX_EXTRACT_TOTAL_BYTES) {
        entries[fullPath] = tarBytes.slice(offset, offset + size);
        totalAccepted += size;
      }
    }
    offset += Math.ceil(size / 512) * 512;
  }
  return entries;
}

function normalizeArchiveEntryPath(raw: string): string | null {
  const cleaned = raw.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
  if (!cleaned || cleaned.endsWith("/")) return null;
  const parts = cleaned.split("/").filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === ".." || p === ".")) return null;
  if (parts.includes(".git") || parts.includes("node_modules") || parts[0] === "__MACOSX") return null;
  return parts.join("/");
}

function stripSingleTopFolder(paths: readonly string[]): string | null {
  if (paths.length === 0) return null;
  const first = paths[0]!.split("/")[0];
  if (!first) return null;
  for (const p of paths) {
    if (!p.startsWith(`${first}/`)) return null;
  }
  return `${first}/`;
}

export async function downloadUrlToKiko(
  deps: DownloadUrlDeps,
  input: DownloadUrlInput,
): Promise<DownloadUrlResult> {
  const rawUrl = input.url.trim();
  const initialParsed = publicUrl(rawUrl);
  if (!initialParsed) {
    return { ok: false, error: "disallowed_or_invalid_url" };
  }

  const resolvedUrl = await deps.domain.runPromise(deps.vault.injectForUrl(rawUrl, rawUrl));
  const startUrl = publicUrl(resolvedUrl);
  if (!startUrl) {
    return { ok: false, error: "disallowed_or_invalid_url" };
  }

  const reqHeaders = new Headers({ "user-agent": USER_AGENT });
  if (input.headers && Object.keys(input.headers).length > 0) {
    const injected = await deps.domain.runPromise(deps.vault.injectRecordForUrl(startUrl.href, { ...input.headers }));
    for (const [key, val] of Object.entries(injected)) {
      reqHeaders.set(key, val);
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
  try {
  const doFetch = deps.fetcher ?? fetch;
  let current = startUrl;
  let response: Response | undefined;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    response = await doFetch(current.href, {
      method: "GET",
      headers: hop === 0 ? reqHeaders : { "user-agent": USER_AGENT },
      redirect: "manual",
      signal: controller.signal,
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) break;
      const next = publicUrl(new URL(location, current).href);
      if (!next) {
        return { ok: false, error: "redirect_to_disallowed_url", status: response.status };
      }
      if (current.protocol === "https:" && next.protocol === "http:") {
        return { ok: false, error: "https_to_http_redirect_blocked", status: response.status };
      }
      current = next;
      continue;
    }
    break;
  }

  if (!response) {
    return { ok: false, error: "fetch_failed" };
  }
  if (!response.ok) {
    return { ok: false, error: `http_${response.status}`, status: response.status };
  }

  const maxBytes = Math.min(input.maxBytes ?? MAX_DOWNLOAD_BYTES, MAX_DOWNLOAD_BYTES);
  const contentLength = Number(response.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return { ok: false, error: "file_too_large" };
  }

  const bytes = await readCapped(response.body, maxBytes);
  if (bytes === null) {
    return { ok: false, error: "file_too_large" };
  }

  const cd = response.headers.get("content-disposition");
  const initialMime = inferMime(response.headers.get("content-type"), input.name ?? current.pathname);
  const filename = inferFilename(input.name, cd, current, initialMime);
  const mime = inferMime(response.headers.get("content-type"), filename);

  // Mode 1: Extract .zip or .tgz/.tar.gz archive into /workspace/<extractTo>/
  if (input.extractTo) {
    const prefix = input.extractTo.replace(/^\/+/, "").replace(/\/+$/, "");
    let rawEntries: Record<string, Uint8Array>;
    try {
      if (isZipBytes(bytes, filename, mime)) {
        rawEntries = await unzipFiltered(bytes, {
          acceptName: (n) => normalizeArchiveEntryPath(n) !== null,
          maxEntryBytes: MAX_EXTRACT_ENTRY_BYTES,
          maxTotalBytes: MAX_EXTRACT_TOTAL_BYTES,
        });
      } else if (isGzipTarBytes(bytes, filename, mime)) {
        const tarBytes = await gunzip(bytes, MAX_EXTRACT_TOTAL_BYTES * 2);
        rawEntries = parseTarEntries(tarBytes);
      } else {
        return { ok: false, error: "unsupported_archive_format" };
      }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "archive_extract_failed" };
    }

    const normalized: Array<{ path: string; bytes: Uint8Array }> = [];
    for (const [rawPath, entryBytes] of Object.entries(rawEntries)) {
      const clean = normalizeArchiveEntryPath(rawPath);
      if (clean) normalized.push({ path: clean, bytes: entryBytes });
    }
    const commonRoot = stripSingleTopFolder(normalized.map((e) => e.path));
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
    const writtenPaths: string[] = [];
    let skipped = 0;

    for (const entry of normalized) {
      if (writtenPaths.length >= MAX_EXTRACT_FILES) {
        skipped += 1;
        continue;
      }
      if (entry.bytes.byteLength > MAX_WORKSPACE_FILE_BYTES) {
        skipped += 1;
        continue;
      }
      if (!isLikelyText(entry.bytes)) {
        skipped += 1;
        continue;
      }
      let entryText: string;
      try {
        entryText = decoder.decode(entry.bytes);
      } catch {
        skipped += 1;
        continue;
      }
      const rel = commonRoot ? entry.path.slice(commonRoot.length) : entry.path;
      const target = prefix ? `${prefix}/${rel}` : rel;
      deps.domain.runSync(deps.workspace.write(target, entryText));
      writtenPaths.push(target);
    }

    return {
      ok: true,
      url: current.href,
      status: response.status,
      mime,
      size: bytes.byteLength,
      extracted: {
        prefix: prefix || "/",
        count: writtenPaths.length,
        skipped,
        paths: writtenPaths.slice(0, 60),
      },
    };
  }

  // Mode 2: Save directly to /workspace/<workspacePath>
  if (input.workspacePath) {
    if (bytes.byteLength > MAX_WORKSPACE_FILE_BYTES) {
      return { ok: false, error: "workspace_file_too_large" };
    }
    if (!isLikelyText(bytes)) {
      return { ok: false, error: "binary_cannot_write_to_workspace_omit_workspacePath_to_store" };
    }
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
    } catch {
      return { ok: false, error: "invalid_utf8_cannot_write_to_workspace" };
    }
    const saved = deps.domain.runSync(deps.workspace.write(input.workspacePath, text));
    return {
      ok: true,
      url: current.href,
      status: response.status,
      mime,
      size: bytes.byteLength,
      workspacePath: saved.path,
    };
  }

  // Mode 3: Store raw bytes in FileStore (R2/SQLite) for preview & download
  const meta = await deps.domain.runPromise(deps.files.put(filename, mime, bytes, input.sourceSessionId ?? null));

  return {
    ok: true,
    url: current.href,
    status: response.status,
    mime,
    size: bytes.byteLength,
    file: toStoredFileSummary(meta),
  };
  } catch (err) {
    if (controller.signal.aborted) {
      return { ok: false, error: "download_timeout" };
    }
    return { ok: false, error: err instanceof Error ? err.message : "download_failed" };
  } finally {
    clearTimeout(timer);
  }
}
