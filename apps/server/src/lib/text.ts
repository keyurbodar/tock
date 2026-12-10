const utf8Encoder = new TextEncoder();

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  "#39": "'",
};

/** Safe HTML/XML entity decoder with strict Unicode scalar bounds (never throws RangeError). */
export function decodeEntities(raw: string): string {
  const scalar = (code: number, match: string): string => {
    if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return match;
    if (code === 0 || (code >= 0xd800 && code <= 0xdfff)) return "\uFFFD";
    return String.fromCodePoint(code);
  };
  return raw.replace(/&(#(?:x|X)[0-9a-fA-F]+|#[0-9]+|[a-zA-Z0-9]+);/g, (match, body: string) => {
    if (body.startsWith("#x") || body.startsWith("#X")) {
      return scalar(Number.parseInt(body.slice(2), 16), match);
    }
    if (body.startsWith("#")) {
      return scalar(Number.parseInt(body.slice(1), 10), match);
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

export function clipOneLine(raw: string, maxChars: number): string {
  const collapsed = raw.replace(/\s+/g, " ").trim();
  if (collapsed.length <= maxChars) return collapsed;
  return `${collapsed.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

/** Extracts plain text from Pi message content (string or array of content blocks). */
export function extractMessageText(content: unknown, separator = "\n"): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    const record = block as { type?: unknown; text?: unknown };
    if (record.type === "text" && typeof record.text === "string" && record.text.length > 0) {
      parts.push(record.text);
    }
  }
  return parts.join(separator);
}

/** Truncates a JS string to fit within `maxBytes` UTF-8 bytes without splitting a UTF-16 surrogate pair. */
export function capUtf8Bytes(text: string, maxBytes: number): string {
  if (maxBytes <= 0 || text.length === 0) return "";
  if (utf8Encoder.encode(text).byteLength <= maxBytes) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (utf8Encoder.encode(text.slice(0, mid)).byteLength <= maxBytes) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  let end = lo;
  if (end > 0) {
    const code = text.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) {
      end -= 1;
    }
  }
  return text.slice(0, end);
}

/**
 * Markdown to the plain words a sidebar row or a notification shows: titles and previews are derived on the server,
 * so a message written as "# Plan **bold** *soft*" never reaches the client as markup. A reply's leading
 * kiko-quote blockquote is context for the agent, so it never becomes the title or the preview.
 */
interface DelimOccurrence {
  readonly index: number;
  readonly delim: string;
}

/**
 * Strips paired emphasis delimiters in a single linear pass. Each delimiter
 * occurrence is examined once with an open/close state machine, avoiding the
 * quadratic backtracking of a `delim(?=\S)([\s\S]*?\S)delim` regex on inputs
 * with many unmatched openers.
 */
function stripPairedDelimiters(text: string, delims: readonly string[]): string {
  const occurrences: DelimOccurrence[] = [];
  for (const delim of delims) {
    let from = 0;
    for (;;) {
      const idx = text.indexOf(delim, from);
      if (idx < 0) break;
      occurrences.push({ index: idx, delim });
      from = idx + delim.length;
    }
  }
  occurrences.sort((a, b) => a.index - b.index);
  const parts: string[] = [];
  let last = 0;
  let open: DelimOccurrence | null = null;
  for (const occ of occurrences) {
    if (open === null) {
      const after = occ.index + occ.delim.length;
      if (after < text.length && !/\s/.test(text[after]!)) open = occ;
      continue;
    }
    if (occ.delim !== open.delim) continue;
    const contentStart = open.index + open.delim.length;
    if (occ.index > contentStart && !/\s/.test(text[occ.index - 1]!)) {
      parts.push(text.slice(last, open.index), text.slice(contentStart, occ.index));
      last = occ.index + occ.delim.length;
      open = null;
    }
  }
  parts.push(text.slice(last));
  return parts.join("");
}

export function plainMarkdown(text: string): string {
  let result = text
    .replace(/^> \[(?:\\.|[^\]\\\n])*\]\((?:kiko|tock)-quote:[^)\s]+\)[ \t]*\n*/, "")
    .replace(/^\s*```[^\n]*$/gm, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/gm, "")
    .replace(/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/gm, "")
    .replace(/`([^`\n]+)`/g, "$1");
  result = stripPairedDelimiters(result, ["**", "__"]);
  result = stripPairedDelimiters(result, ["~~"]);
  return result
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?!\w)/g, "$1$2")
    .replace(/(^|[^\w_])_(?=\S)([^_\n]*?\S)_(?!\w)/g, "$1$2")
    .replace(/\\([\\`*_{}[\]()#+\-.!~>|])/g, "$1");
}

export const isTriageSession = (session: string): boolean => session.startsWith("triage:");
