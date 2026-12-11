/** Naming, typing and unpacking of a downloaded file: pure helpers for the Download service. */
export const MAX_EXTRACT_TOTAL_BYTES = 16 * 1024 * 1024;
export const MAX_EXTRACT_ENTRY_BYTES = 2 * 1024 * 1024;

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

export function inferFilename(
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

export function inferMime(headerValue: string | null, filename: string): string {
  const headerMime = headerValue?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (headerMime && headerMime !== "application/octet-stream" && headerMime !== "binary/octet-stream") {
    return headerMime;
  }
  const ext = filename.includes(".") ? filename.split(".").pop()!.toLowerCase() : "";
  return EXT_TO_MIME[ext] ?? (headerMime || "application/octet-stream");
}

export function isLikelyText(bytes: Uint8Array): boolean {
  const sample = bytes.subarray(0, Math.min(bytes.byteLength, 4096));
  for (let i = 0; i < sample.length; i += 1) {
    if (sample[i] === 0) return false;
  }
  // Fatal UTF-8 validation (trimming a possibly split multi-byte tail of the sample).
  if (sample.byteLength === 0) return true;
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
  for (let trim = 0; trim <= 3 && trim < sample.byteLength; trim += 1) {
    try {
      decoder.decode(sample.subarray(0, sample.byteLength - trim));
      return true;
    } catch {
      // try trimming a split trailing sequence; a genuinely invalid byte fails all trims
    }
  }
  return false;
}

export function isZipBytes(bytes: Uint8Array, name: string, mime: string): boolean {
  if (bytes.byteLength >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05)) {
    return true;
  }
  return mime === "application/zip" || name.toLowerCase().endsWith(".zip");
}

export function isGzipTarBytes(bytes: Uint8Array, name: string, mime: string): boolean {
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

export function parseTarEntries(tarBytes: Uint8Array): Record<string, Uint8Array> {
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

export function normalizeArchiveEntryPath(raw: string): string | null {
  const cleaned = raw.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
  if (!cleaned || cleaned.endsWith("/")) return null;
  const parts = cleaned.split("/").filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === ".." || p === ".")) return null;
  if (parts.includes(".git") || parts.includes("node_modules") || parts[0] === "__MACOSX") return null;
  return parts.join("/");
}

export function stripSingleTopFolder(paths: readonly string[]): string | null {
  if (paths.length === 0) return null;
  const first = paths[0]!.split("/")[0];
  if (!first) return null;
  for (const p of paths) {
    if (!p.startsWith(`${first}/`)) return null;
  }
  return `${first}/`;
}

/** The bytes as strict UTF-8, or null when they are not valid UTF-8. */
export function decodeUtf8Strict(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return null;
  }
}

/** Gunzips `bytes`, refusing once the output passes `maxBytes`. */
export async function gunzip(bytes: Uint8Array, maxBytes: number): Promise<Uint8Array> {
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
