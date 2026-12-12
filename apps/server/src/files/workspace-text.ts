import * as Glob from "effect/Glob";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as TextDiff from "effect/TextDiff";

/** One step of a reverse line patch: keep `e` lines, drop the lines in `d`, or insert the lines in `i`. */
const PatchOp = Schema.Union([
  Schema.Struct({ e: Schema.Number }),
  Schema.Struct({ d: Schema.Array(Schema.String) }),
  Schema.Struct({ i: Schema.Array(Schema.String) }),
]);
type PatchOp = typeof PatchOp.Type;

/** The `tock_workspace_revisions.patch` column. */
const PatchJson = Schema.fromJsonString(Schema.Array(PatchOp));
const encodePatchJson = Schema.encodeSync(PatchJson);
const decodePatchJson = Schema.decodeUnknownOption(PatchJson);

const MAX_DIFF_EDITS = 4096;
const MAX_GREP_LINE_CHARS = 300;

// V8 can retain the entire source string for a slice. Copy only the short result.
export const copyExcerpt = (text: string) => Array.from(text).join("");

export interface WorkspaceGrepMatch {
  readonly path: string;
  readonly line: number;
  readonly text: string;
}

/** The first `maxMatches` lines across `rows` that match `re`, in row then line order. */
export function grepRows(
  rows: Iterable<{ readonly path: string; readonly content: string }>,
  re: RegExp,
  maxMatches: number,
): WorkspaceGrepMatch[] {
  const matches: WorkspaceGrepMatch[] = [];
  for (const row of rows) {
    const content = String(row.content);
    let start = 0;
    for (let line = 1; ; line++) {
      const lf = content.indexOf("\n", start);
      const end = lf < 0 ? content.length : lf > start && content[lf - 1] === "\r" ? lf - 1 : lf;
      const text = content.slice(start, end);
      if (re.test(text)) {
        matches.push({ path: String(row.path), line, text: copyExcerpt(text.slice(0, MAX_GREP_LINE_CHARS)) });
        if (matches.length >= maxMatches) return matches;
      }
      if (lf < 0) break;
      start = lf + 1;
    }
  }
  return matches;
}

/** The patch that turns `next` back into `previous`, as stored in a revision row. */
export function reversePatch(next: string, previous: string): string {
  const edits = TextDiff.lines(next, previous, { maxEdits: MAX_DIFF_EDITS });
  return encodePatchJson(
    edits.map((edit): PatchOp =>
      edit._tag === "Equal" ? { e: edit.items.length } : edit._tag === "Delete" ? { d: edit.items } : { i: edit.items },
    ),
  );
}

function splitLinesPreservingBreaks(text: string): string[] {
  if (!text) return [];
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\n") {
      out.push(text.slice(start, i + 1));
      start = i + 1;
    }
  }
  if (start < text.length) out.push(text.slice(start));
  return out;
}

/** Applies a stored revision patch to `current`; null when the row is corrupt or no longer matches. */
export function applyRevisionPatch(current: string, rawPatch: string): string | null {
  const ops = Option.getOrNull(decodePatchJson(rawPatch));
  if (ops === null) return null;
  const lines = splitLinesPreservingBreaks(current);
  const out: string[] = [];
  let pos = 0;
  for (const op of ops) {
    if ("e" in op) {
      if (op.e < 0 || pos + op.e > lines.length) return null;
      for (let k = 0; k < op.e; k++) out.push(lines[pos + k]!);
      pos += op.e;
    } else if ("d" in op) {
      if (pos + op.d.length > lines.length) return null;
      for (let k = 0; k < op.d.length; k++) {
        if (lines[pos + k] !== op.d[k]) return null;
      }
      pos += op.d.length;
    } else {
      for (const line of op.i) out.push(line);
    }
  }
  return pos === lines.length ? out.join("") : null;
}

export function compileWorkspaceGlob(pattern: string): Glob.Glob {
  const trimmed = pattern.trim();
  const normalized = trimmed.startsWith("/workspace/")
    ? trimmed
    : `/workspace/${trimmed.replace(/^\/+/, "")}`;
  return Glob.make(normalized, { dot: true });
}

interface LineSpan {
  readonly start: number;
  readonly contentEnd: number;
  readonly end: number;
  readonly norm: string;
}

export interface MatchSpan {
  readonly start: number;
  readonly end: number;
}

function splitLineSpans(text: string): LineSpan[] {
  const spans: LineSpan[] = [];
  let i = 0;
  while (i < text.length) {
    const start = i;
    while (i < text.length && text[i] !== "\n" && text[i] !== "\r") {
      i++;
    }
    const contentEnd = i;
    if (i < text.length) {
      if (text[i] === "\r" && text[i + 1] === "\n") {
        i += 2;
      } else {
        i += 1;
      }
    }
    spans.push({
      start,
      contentEnd,
      end: i,
      norm: text.slice(start, contentEnd).replace(/[ \t]+$/, ""),
    });
  }
  return spans;
}

/** Spans of `current` whose lines equal `oldString`'s lines once trailing whitespace and line endings are ignored. */
export function findWhitespaceTolerantSpans(current: string, oldString: string): MatchSpan[] {
  const normalizedOld = oldString.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const hasTrailingNewline = normalizedOld.endsWith("\n");
  const trimmedOld = hasTrailingNewline ? normalizedOld.slice(0, -1) : normalizedOld;
  const oldLines = trimmedOld.split("\n").map((line) => line.replace(/[ \t]+$/, ""));
  if (oldLines.length === 0) return [];

  const fileLines = splitLineSpans(current);
  const matches: MatchSpan[] = [];
  for (let i = 0; i <= fileLines.length - oldLines.length; i++) {
    let matched = true;
    for (let j = 0; j < oldLines.length; j++) {
      if (fileLines[i + j]!.norm !== oldLines[j]) {
        matched = false;
        break;
      }
    }
    if (!matched) continue;
    const first = fileLines[i]!;
    const last = fileLines[i + oldLines.length - 1]!;
    if (hasTrailingNewline && last.end === last.contentEnd) {
      continue;
    }
    matches.push({
      start: first.start,
      end: hasTrailingNewline ? last.end : last.contentEnd,
    });
    i += oldLines.length - 1;
  }
  return matches;
}

export function applySpans(source: string, spans: readonly MatchSpan[], replacement: string): string {
  const parts: string[] = [];
  let cursor = 0;
  for (const span of spans) {
    parts.push(source.slice(cursor, span.start));
    parts.push(replacement);
    cursor = span.end;
  }
  parts.push(source.slice(cursor));
  return parts.join("");
}
