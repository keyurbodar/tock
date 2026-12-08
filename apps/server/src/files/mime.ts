export const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export const ARTIFACT_FORMATS = [
  "json",
  "md",
  "text",
  "html",
  "xml",
  "svg",
  "ics",
  "csv",
  "tsv",
  "zip",
  "xlsx",
  "pdf",
  "docx",
  "binary",
] as const;

export type ArtifactFormat = (typeof ARTIFACT_FORMATS)[number];

const ARTIFACT_FORMAT_SET = new Set<string>(ARTIFACT_FORMATS);

export function isArtifactFormat(value: unknown): value is ArtifactFormat {
  return typeof value === "string" && ARTIFACT_FORMAT_SET.has(value);
}

const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  pdf: "application/pdf",
  zip: "application/zip",
  docx: DOCX_MIME,
  xlsx: XLSX_MIME,
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  md: "text/markdown",
  txt: "text/plain",
  html: "text/html",
  htm: "text/html",
  xml: "application/xml",
  ics: "text/calendar",
};

export const MIME_BY_FORMAT: Readonly<Record<ArtifactFormat, string>> = {
  json: "application/json",
  md: "text/markdown",
  text: "text/plain",
  html: "text/html",
  xml: "application/xml",
  svg: "image/svg+xml",
  ics: "text/calendar",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  zip: "application/zip",
  xlsx: XLSX_MIME,
  pdf: "application/pdf",
  docx: DOCX_MIME,
  binary: "application/octet-stream",
};

export const FORMAT_BY_EXTENSION: Readonly<Record<string, ArtifactFormat>> = {
  json: "json",
  md: "md",
  markdown: "md",
  txt: "text",
  html: "html",
  htm: "html",
  xml: "xml",
  svg: "svg",
  ics: "ics",
  csv: "csv",
  tsv: "tsv",
  zip: "zip",
  xlsx: "xlsx",
  pdf: "pdf",
  docx: "docx",
};

const BINARY_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "avif",
  "bmp",
  "ico",
  "tif",
  "tiff",
  "heic",
  "heif",
  "mp3",
  "wav",
  "ogg",
  "flac",
  "m4a",
  "aac",
  "mp4",
  "mov",
  "webm",
  "avi",
  "mkv",
  "zip",
  "gz",
  "tgz",
  "tar",
  "bz2",
  "xz",
  "7z",
  "rar",
  "wasm",
  "exe",
  "dll",
  "so",
  "dylib",
  "bin",
  "dmg",
  "iso",
  "woff",
  "woff2",
  "ttf",
  "otf",
  "eot",
]);

const BINARY_MIMES = new Set([
  "application/zip",
  "application/gzip",
  "application/x-gzip",
  "application/x-tar",
  "application/x-7z-compressed",
  "application/vnd.rar",
  "application/wasm",
  "application/x-executable",
  "application/x-mach-binary",
  "application/x-dosexec",
  "application/vnd.microsoft.portable-executable",
]);

export function extensionOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

export function normalizeMime(mime: string): string {
  return mime.split(";")[0]?.trim().toLowerCase() ?? "";
}

const WORKSPACE_MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  ...MIME_BY_EXTENSION,
  markdown: "text/markdown; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  cjs: "text/javascript; charset=utf-8",
  jsx: "text/javascript; charset=utf-8",
  ts: "text/typescript; charset=utf-8",
  mts: "text/typescript; charset=utf-8",
  cts: "text/typescript; charset=utf-8",
  tsx: "text/typescript; charset=utf-8",
  json: "application/json; charset=utf-8",
  jsonl: "application/x-ndjson; charset=utf-8",
  yaml: "text/yaml; charset=utf-8",
  yml: "text/yaml; charset=utf-8",
  toml: "text/plain; charset=utf-8",
  xml: "application/xml; charset=utf-8",
  svg: "image/svg+xml",
  csv: "text/csv; charset=utf-8",
  tsv: "text/tab-separated-values; charset=utf-8",
  sh: "text/x-shellscript; charset=utf-8",
  bash: "text/x-shellscript; charset=utf-8",
  zsh: "text/x-shellscript; charset=utf-8",
  py: "text/x-python; charset=utf-8",
  rb: "text/x-ruby; charset=utf-8",
  rs: "text/x-rust; charset=utf-8",
  go: "text/x-go; charset=utf-8",
  sql: "application/sql; charset=utf-8",
  mmd: "text/plain; charset=utf-8",
  mermaid: "text/plain; charset=utf-8",
  ipynb: "application/x-ipynb+json; charset=utf-8",
};

export function inferMimeFromName(name: string): string {
  const ext = extensionOf(name);
  return MIME_BY_EXTENSION[ext] ?? "application/octet-stream";
}

export function mimeForWorkspacePath(path: string): string {
  const ext = extensionOf(path);
  return WORKSPACE_MIME_BY_EXTENSION[ext] ?? "text/plain; charset=utf-8";
}

export function isExplicitBinary(ext: string, cleanMime: string): boolean {
  if (BINARY_EXTENSIONS.has(ext)) return true;
  if (BINARY_MIMES.has(cleanMime)) return true;
  if (cleanMime.startsWith("image/") && cleanMime !== "image/svg+xml") return true;
  if (
    cleanMime.startsWith("audio/") ||
    cleanMime.startsWith("video/") ||
    cleanMime.startsWith("font/")
  ) {
    return true;
  }
  return false;
}
