import * as Result from "effect/Result";
import * as Glob from "effect/Glob";
import * as TextDiff from "effect/TextDiff";
import { deleteReturningChanged, pruneByCutoff, type StoreChangeListener } from "../lib/sql.js";
import {
  channelIdFromWorkspacePath,
  folderFromWorkspacePath,
  isScratchPrefix,
  normalizeWorkspacePath,
  normalizeWorkspacePrefix,
  renderWorkspaceTree,
  resolveWorkspacePath,
  SCRATCH_PREFIX,
  searchWorkspaceRows,
  workspaceChannelKey,
  type WorkspaceFileEntry,
  type WorkspaceFolderEntry,
  type WorkspaceMoveResult,
  type WorkspaceSearchEntry,
  type WorkspaceTreeOptions,
} from "./workspace-tree.js";

export {
  channelIdFromWorkspacePath,
  folderFromWorkspacePath,
  normalizeWorkspacePath,
  normalizeWorkspacePrefix,
  resolveWorkspacePath,
  workspaceChannelKey,
  type WorkspaceFileEntry,
  type WorkspaceFolderEntry,
  type WorkspaceMoveResult,
  type WorkspaceSearchEntry,
  type WorkspaceTreeOptions,
};

export const MAX_WORKSPACE_FILE_BYTES = 512 * 1024;
const MAX_WORKSPACE_FILES = 500;
const MAX_REVISIONS_PER_FILE = 10;
const MAX_REVISION_DIFF_CHARS = 128 * 1024;
const DEFAULT_GREP_MAX_MATCHES = 100;
const MAX_GREP_LINE_CHARS = 300;
const DEFAULT_SCRATCH_TTL_MS = 24 * 60 * 60 * 1000;

const utf8Encoder = new TextEncoder();

export interface WorkspaceGrepMatch {
  readonly path: string;
  readonly line: number;
  readonly text: string;
}

export interface WorkspaceRevision {
  readonly id: number;
  readonly path: string;
  readonly createdAt: number;
  readonly patchBytes: number;
}

export interface WorkspaceWriteOptions {
  readonly recordRevision?: boolean;
  readonly now?: number;
}

export interface WorkspaceReadEntry extends WorkspaceFileEntry {
  readonly content: string;
}

interface LineSpan {
  readonly start: number;
  readonly contentEnd: number;
  readonly end: number;
  readonly norm: string;
}

interface MatchSpan {
  readonly start: number;
  readonly end: number;
}

type CompactDiffOp =
  | { readonly e: number }
  | { readonly d: readonly string[] }
  | { readonly i: readonly string[] };

const MAX_DIFF_EDITS = 4096;

function encodeCompactPatch(edits: readonly TextDiff.Edit<string>[]): string {
  const ops: CompactDiffOp[] = [];
  for (const edit of edits) {
    if (edit._tag === "Equal") {
      ops.push({ e: edit.items.length });
    } else if (edit._tag === "Delete") {
      ops.push({ d: edit.items });
    } else {
      ops.push({ i: edit.items });
    }
  }
  return JSON.stringify(ops);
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

function applyCompactPatch(current: string, ops: readonly CompactDiffOp[]): string | null {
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
    } else if ("i" in op) {
      for (const line of op.i) out.push(line);
    } else {
      return null;
    }
  }
  return pos === lines.length ? out.join("") : null;
}

function applyLegacyUnifiedPatch(current: string, patch: string): string | null {
  const patchLines = patch.split("\n");
  const curLines = current.split("\n");
  const out: string[] = [];
  let curIdx = 0;
  let i = 0;
  let sawHunk = false;
  while (i < patchLines.length) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(patchLines[i]!);
    if (!header) {
      i += 1;
      continue;
    }
    sawHunk = true;
    const oldStart = Math.max(0, Number(header[1]) - 1);
    if (oldStart < curIdx || oldStart > curLines.length) return null;
    while (curIdx < oldStart) out.push(curLines[curIdx++]!);
    i += 1;
    while (i < patchLines.length && !patchLines[i]!.startsWith("@@ ")) {
      const line = patchLines[i]!;
      if (line.startsWith(" ")) {
        if (curLines[curIdx] !== line.slice(1)) return null;
        out.push(curLines[curIdx++]!);
      } else if (line.startsWith("-")) {
        if (curLines[curIdx] !== line.slice(1)) return null;
        curIdx += 1;
      } else if (line.startsWith("+")) {
        out.push(line.slice(1));
      } else if (line.startsWith("\\")) {
        // "\ No newline at end of file" marker
      }
      i += 1;
    }
  }
  if (!sawHunk) return null;
  while (curIdx < curLines.length) out.push(curLines[curIdx++]!);
  return out.join("\n");
}

function applyRevisionPatch(current: string, rawPatch: string): string | null {
  if (rawPatch.startsWith("[")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawPatch);
    } catch {
      return null;
    }
    if (!Array.isArray(parsed)) return null;
    if (parsed.length === 0) return current;
    const first = parsed[0] as Record<string, unknown>;
    if ("_tag" in first) {
      const applied = TextDiff.applyText(current, parsed as readonly TextDiff.Edit<string>[]);
      return Result.isSuccess(applied) ? applied.success : null;
    }
    return applyCompactPatch(current, parsed as readonly CompactDiffOp[]);
  }
  return applyLegacyUnifiedPatch(current, rawPatch);
}

function compileWorkspaceGlob(pattern: string): Glob.Glob {
  const trimmed = pattern.trim();
  const normalized = trimmed.startsWith("/workspace/")
    ? trimmed
    : `/workspace/${trimmed.replace(/^\/+/, "")}`;
  return Glob.make(normalized, { dot: true });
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

function findWhitespaceTolerantSpans(current: string, oldString: string): MatchSpan[] {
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

function applySpans(source: string, spans: readonly MatchSpan[], replacement: string): string {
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

export class WorkspaceStore {
  private readonly sql: SqlStorage;
  private readonly storage?: Pick<DurableObjectStorage, "transactionSync">;
  private scratchWrites = 0;
  private onChange?: StoreChangeListener;

  constructor(sql: SqlStorage, storage?: Pick<DurableObjectStorage, "transactionSync">) {
    this.sql = sql;
    this.storage = storage;
  }

  setOnChange(listener: StoreChangeListener | undefined): void { this.onChange = listener; }

  private runAtomic<T>(fn: () => T): T {
    return this.storage ? this.storage.transactionSync(fn) : fn();
  }

  read(path: string): string | null {
    const norm = normalizeWorkspacePath(path);
    const row = this.sql
      .exec<{ content: string }>(`SELECT content FROM tock_workspace_files WHERE path = ?`, norm)
      .toArray()[0];
    return row ? String(row.content) : null;
  }

  readEntry(path: string): WorkspaceReadEntry | null {
    const norm = normalizeWorkspacePath(path);
    const row = this.sql
      .exec<{ path: string; content: string; size: number; updated_at: number }>(
        `SELECT path, content, size, updated_at FROM tock_workspace_files WHERE path = ?`,
        norm,
      )
      .toArray()[0];
    if (!row) return null;
    return {
      path: String(row.path),
      content: String(row.content),
      size: Number(row.size),
      updatedAt: Number(row.updated_at),
    };
  }

  private writeKnownExisting(
    norm: string,
    content: string,
    previous: string | null,
    opts?: WorkspaceWriteOptions,
  ): WorkspaceFileEntry {
    const size = utf8Encoder.encode(content).byteLength;
    if (size > MAX_WORKSPACE_FILE_BYTES) {
      throw new Error(`workspace_file_too_large_max_${MAX_WORKSPACE_FILE_BYTES}`);
    }
    const now = opts?.now ?? Date.now();
    if (previous === null) {
      const count = Number(
        this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM tock_workspace_files`).one().n ?? 0,
      );
      if (count >= MAX_WORKSPACE_FILES) {
        const pruned = this.pruneScratch(DEFAULT_SCRATCH_TTL_MS, now);
        const remaining =
          pruned > 0
            ? Number(
                this.sql
                  .exec<{ n: number }>(`SELECT COUNT(*) AS n FROM tock_workspace_files`)
                  .one().n ?? 0,
              )
            : count;
        if (remaining >= MAX_WORKSPACE_FILES) {
          throw new Error(`workspace_file_limit_${MAX_WORKSPACE_FILES}`);
        }
      }
    }

    const shouldRecordRevision = opts?.recordRevision ?? !norm.startsWith(SCRATCH_PREFIX);
    if (
      previous !== null &&
      shouldRecordRevision &&
      previous !== content &&
      previous.length <= MAX_REVISION_DIFF_CHARS &&
      content.length <= MAX_REVISION_DIFF_CHARS
    ) {
      const edits = TextDiff.lines(content, previous, { maxEdits: MAX_DIFF_EDITS });
      const reversePatch = encodeCompactPatch(edits);
      this.sql.exec(
        `INSERT INTO tock_workspace_revisions (path, patch, created_at) VALUES (?, ?, ?)`,
        norm,
        reversePatch,
        now,
      );
      pruneByCutoff(this.sql, {
        table: "tock_workspace_revisions",
        orderColumn: "id",
        keep: MAX_REVISIONS_PER_FILE,
        where: "path = ?",
        params: [norm],
      });
    }

    this.sql.exec(
      `INSERT INTO tock_workspace_files (path, content, size, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(path) DO UPDATE SET
         content = excluded.content,
         size = excluded.size,
         updated_at = excluded.updated_at`,
      norm,
      content,
      size,
      now,
    );
    if (!isScratchPrefix(norm)) this.onChange?.({ action: "upsert", id: norm, channelId: channelIdFromWorkspacePath(norm) });
    return { path: norm, size, updatedAt: now };
  }

  write(path: string, content: string, opts?: WorkspaceWriteOptions): WorkspaceFileEntry {
    const norm = normalizeWorkspacePath(path);
    const existing = this.sql
      .exec<{ content: string }>(`SELECT content FROM tock_workspace_files WHERE path = ?`, norm)
      .toArray()[0];
    return this.writeKnownExisting(norm, content, existing ? String(existing.content) : null, opts);
  }

  edit(
    path: string,
    oldString: string,
    newString: string,
    replaceAll = false,
  ): WorkspaceFileEntry {
    const norm = normalizeWorkspacePath(path);
    const current = this.read(norm);
    if (current === null) throw new Error(`workspace_file_not_found:${norm}`);
    if (!oldString) throw new Error("workspace_edit_empty_match");
    if (current.includes(oldString)) {
      const next = replaceAll
        ? current.split(oldString).join(newString)
        : current.replace(oldString, () => newString);
      return this.writeKnownExisting(norm, next, current);
    }
    const fuzzyMatches = findWhitespaceTolerantSpans(current, oldString);
    if (fuzzyMatches.length === 0) {
      throw new Error(`workspace_edit_not_found:${norm}`);
    }
    if (fuzzyMatches.length > 1 && !replaceAll) {
      throw new Error(`workspace_edit_ambiguous:${norm}:${fuzzyMatches.length}_matches`);
    }
    const eol = current.includes("\r\n") ? "\r\n" : "\n";
    const normalizedReplacement = newString
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .replace(/\n/g, eol);
    const next = applySpans(current, fuzzyMatches, normalizedReplacement);
    return this.writeKnownExisting(norm, next, current);
  }

  private parentFolderPaths(norm: string): string[] {
    const rel = norm.replace(/^\/workspace\//, "");
    const parts = rel.split("/").filter(Boolean);
    const parents: string[] = [];
    for (let i = 1; i < parts.length; i++) {
      parents.push(`/workspace/${parts.slice(0, i).join("/")}`);
    }
    return parents;
  }

  mkdir(path: string, now = Date.now()): WorkspaceFolderEntry {
    const norm = normalizeWorkspacePath(path).replace(/\/+$/, "");
    const existingFile = this.sql
      .exec<{ path: string }>(`SELECT path FROM tock_workspace_files WHERE path = ?`, norm)
      .toArray()[0];
    if (existingFile) {
      throw new Error(`workspace_path_is_file:${norm}`);
    }
    const ancestors = this.parentFolderPaths(norm);
    for (const ancestor of ancestors) {
      const ancestorFile = this.sql
        .exec<{ path: string }>(`SELECT path FROM tock_workspace_files WHERE path = ?`, ancestor)
        .toArray()[0];
      if (ancestorFile) {
        throw new Error(`workspace_path_is_file:${ancestor}`);
      }
    }
    this.runAtomic(() => {
      for (const ancestor of ancestors) {
        this.sql.exec(
          `INSERT OR IGNORE INTO tock_workspace_folders (path, created_at) VALUES (?, ?)`,
          ancestor,
          now,
        );
      }
      this.sql.exec(
        `INSERT OR IGNORE INTO tock_workspace_folders (path, created_at) VALUES (?, ?)`,
        norm,
        now,
      );
    });
    const row = this.sql
      .exec<{ path: string; created_at: number }>(
        `SELECT path, created_at FROM tock_workspace_folders WHERE path = ?`,
        norm,
      )
      .toArray()[0];
    const createdAt = row ? Number(row.created_at) : now;
    if (!isScratchPrefix(norm)) {
      this.onChange?.({ action: "upsert", id: norm, channelId: channelIdFromWorkspacePath(norm) });
    }
    return { path: norm, createdAt };
  }

  listFolders(prefix?: string, opts?: { readonly includeScratch?: boolean }): WorkspaceFolderEntry[] {
    const normPrefix = normalizeWorkspacePrefix(prefix);
    const includeScratch = opts?.includeScratch ?? isScratchPrefix(normPrefix);
    const rows = this.sql
      .exec<{ path: string; created_at: number }>(
        includeScratch
          ? `SELECT path, created_at FROM tock_workspace_folders
             WHERE path = ? OR (path >= ? AND path < ?)
             ORDER BY path ASC`
          : `SELECT path, created_at FROM tock_workspace_folders
             WHERE (path = ? OR (path >= ? AND path < ?))
               AND path != '/workspace/.scratch'
               AND NOT (path >= '/workspace/.scratch/' AND path < '/workspace/.scratch0')
             ORDER BY path ASC`,
        normPrefix,
        `${normPrefix}/`,
        `${normPrefix}0`,
      )
      .toArray();
    return rows.map((r) => ({ path: String(r.path), createdAt: Number(r.created_at) }));
  }

  deleteDetailed(
    path: string,
    opts?: { readonly recursive?: boolean },
  ): { readonly deleted: boolean; readonly deletedCount: number } {
    const norm = normalizeWorkspacePath(path).replace(/\/+$/, "");
    const childStart = `${norm}/`;
    const childEnd = `${norm}0`;
    if (opts?.recursive) {
      const deletedCount = this.runAtomic(() => {
        const fileCount = Number(
          this.sql
            .exec<{ n: number }>(
              `SELECT COUNT(*) AS n FROM tock_workspace_files WHERE path = ? OR (path >= ? AND path < ?)`,
              norm,
              childStart,
              childEnd,
            )
            .one().n ?? 0,
        );
        const folderCount = Number(
          this.sql
            .exec<{ n: number }>(
              `SELECT COUNT(*) AS n FROM tock_workspace_folders WHERE path = ? OR (path >= ? AND path < ?)`,
              norm,
              childStart,
              childEnd,
            )
            .one().n ?? 0,
        );
        if (fileCount > 0) {
          this.sql.exec(
            `DELETE FROM tock_workspace_files WHERE path = ? OR (path >= ? AND path < ?)`,
            norm,
            childStart,
            childEnd,
          );
          this.sql.exec(
            `DELETE FROM tock_workspace_revisions WHERE path = ? OR (path >= ? AND path < ?)`,
            norm,
            childStart,
            childEnd,
          );
        }
        if (folderCount > 0) {
          this.sql.exec(
            `DELETE FROM tock_workspace_folders WHERE path = ? OR (path >= ? AND path < ?)`,
            norm,
            childStart,
            childEnd,
          );
        }
        return fileCount + folderCount;
      });
      if (deletedCount > 0 && !isScratchPrefix(norm)) {
        this.onChange?.({ action: "delete", id: norm, channelId: channelIdFromWorkspacePath(norm) });
      }
      return { deleted: deletedCount > 0, deletedCount };
    }

    const deletedFile = deleteReturningChanged(
      this.sql,
      `DELETE FROM tock_workspace_files WHERE path = ?`,
      norm,
    );
    if (deletedFile) {
      this.sql.exec(`DELETE FROM tock_workspace_revisions WHERE path = ?`, norm);
      if (!isScratchPrefix(norm)) {
        this.onChange?.({ action: "delete", id: norm, channelId: channelIdFromWorkspacePath(norm) });
      }
      return { deleted: true, deletedCount: 1 };
    }

    const existingFolder = this.sql
      .exec<{ path: string }>(`SELECT path FROM tock_workspace_folders WHERE path = ?`, norm)
      .toArray()[0];
    if (!existingFolder) return { deleted: false, deletedCount: 0 };

    const hasChildFile =
      this.sql
        .exec<{ path: string }>(
          `SELECT path FROM tock_workspace_files WHERE path >= ? AND path < ? LIMIT 1`,
          childStart,
          childEnd,
        )
        .toArray().length > 0;
    const hasChildFolder =
      this.sql
        .exec<{ path: string }>(
          `SELECT path FROM tock_workspace_folders WHERE path >= ? AND path < ? LIMIT 1`,
          childStart,
          childEnd,
        )
        .toArray().length > 0;
    if (hasChildFile || hasChildFolder) {
      throw new Error(`workspace_folder_not_empty:${norm}`);
    }
    this.sql.exec(`DELETE FROM tock_workspace_folders WHERE path = ?`, norm);
    if (!isScratchPrefix(norm)) {
      this.onChange?.({ action: "delete", id: norm, channelId: channelIdFromWorkspacePath(norm) });
    }
    return { deleted: true, deletedCount: 1 };
  }

  delete(path: string, opts?: { readonly recursive?: boolean }): boolean {
    return this.deleteDetailed(path, opts).deleted;
  }

  move(fromPath: string, toPath: string, now = Date.now()): WorkspaceMoveResult {
    const from = normalizeWorkspacePath(fromPath).replace(/\/+$/, "");
    const to = normalizeWorkspacePath(toPath).replace(/\/+$/, "");
    if (from === to) return { from, to, moved: [] };
    if (to.startsWith(`${from}/`)) {
      throw new Error(`workspace_move_into_self:${from}:${to}`);
    }
    const fromStart = `${from}/`;
    const fromEnd = `${from}0`;
    const rows = this.sql
      .exec<{ path: string; size: number }>(
        `SELECT path, size FROM tock_workspace_files
         WHERE path = ? OR (path >= ? AND path < ?)
         ORDER BY path ASC`,
        from,
        fromStart,
        fromEnd,
      )
      .toArray();
    const folderRows = this.sql
      .exec<{ path: string; created_at: number }>(
        `SELECT path, created_at FROM tock_workspace_folders
         WHERE path = ? OR (path >= ? AND path < ?)
         ORDER BY path ASC`,
        from,
        fromStart,
        fromEnd,
      )
      .toArray();
    if (rows.length === 0 && folderRows.length === 0) {
      throw new Error(`workspace_file_not_found:${from}`);
    }
    const pairs = rows.map((row) => {
      const oldPath = String(row.path);
      const newPath = oldPath === from ? to : `${to}${oldPath.slice(from.length)}`;
      return { oldPath, newPath, size: Number(row.size) };
    });
    const folderPairs = folderRows.map((row) => {
      const oldPath = String(row.path);
      const newPath = oldPath === from ? to : `${to}${oldPath.slice(from.length)}`;
      return { oldPath, newPath };
    });
    const oldSet = new Set(pairs.map((p) => p.oldPath));
    const needsStaging = pairs.some((p) => oldSet.has(p.newPath));
    const oldFolderSet = new Set(folderPairs.map((p) => p.oldPath));
    const needsFolderStaging = folderPairs.some((p) => oldFolderSet.has(p.newPath));

    this.runAtomic(() => {
      const moveRow = (src: string, dst: string, updateTs: boolean) => {
        this.sql.exec(`DELETE FROM tock_workspace_files WHERE path = ?`, dst);
        this.sql.exec(`DELETE FROM tock_workspace_revisions WHERE path = ?`, dst);
        if (updateTs) {
          this.sql.exec(`UPDATE tock_workspace_files SET path = ?, updated_at = ? WHERE path = ?`, dst, now, src);
        } else {
          this.sql.exec(`UPDATE tock_workspace_files SET path = ? WHERE path = ?`, dst, src);
        }
        this.sql.exec(`UPDATE tock_workspace_revisions SET path = ? WHERE path = ?`, dst, src);
      };
      if (needsStaging) {
        const tag = `/workspace/.move-tmp-${now}-${Math.random().toString(36).slice(2, 8)}`;
        pairs.forEach((p, i) => moveRow(p.oldPath, `${tag}/${i}`, false));
        pairs.forEach((p, i) => moveRow(`${tag}/${i}`, p.newPath, true));
      } else {
        for (const p of pairs) moveRow(p.oldPath, p.newPath, true);
      }

      const moveFolder = (src: string, dst: string) => {
        this.sql.exec(`DELETE FROM tock_workspace_folders WHERE path = ?`, dst);
        this.sql.exec(`UPDATE tock_workspace_folders SET path = ? WHERE path = ?`, dst, src);
      };
      if (needsFolderStaging) {
        const tag = `/workspace/.move-dir-tmp-${now}-${Math.random().toString(36).slice(2, 8)}`;
        folderPairs.forEach((p, i) => moveFolder(p.oldPath, `${tag}/${i}`));
        folderPairs.forEach((p, i) => moveFolder(`${tag}/${i}`, p.newPath));
      } else {
        for (const p of folderPairs) moveFolder(p.oldPath, p.newPath);
      }
      if (folderPairs.length > 0) {
        for (const ancestor of this.parentFolderPaths(to)) {
          this.sql.exec(
            `INSERT OR IGNORE INTO tock_workspace_folders (path, created_at) VALUES (?, ?)`,
            ancestor,
            now,
          );
        }
      }
    });
    if (!isScratchPrefix(from) || !isScratchPrefix(to)) {
      this.onChange?.({ action: "refresh", id: to, channelId: channelIdFromWorkspacePath(to) ?? channelIdFromWorkspacePath(from) });
    }
    return {
      from,
      to,
      moved: pairs.map((p) => ({ from: p.oldPath, to: p.newPath, size: p.size, updatedAt: now })),
    };
  }

  list(prefix?: string, opts?: { readonly includeScratch?: boolean }): WorkspaceFileEntry[] {
    const normPrefix = normalizeWorkspacePrefix(prefix);
    const includeScratch = opts?.includeScratch ?? isScratchPrefix(normPrefix);
    const rows = this.sql
      .exec<{ path: string; size: number; updated_at: number }>(
        includeScratch
          ? `SELECT path, size, updated_at FROM tock_workspace_files
             WHERE path = ? OR (path >= ? AND path < ?)
             ORDER BY path ASC`
          : `SELECT path, size, updated_at FROM tock_workspace_files
             WHERE (path = ? OR (path >= ? AND path < ?))
               AND NOT (path >= '/workspace/.scratch/' AND path < '/workspace/.scratch0')
             ORDER BY path ASC`,
        normPrefix,
        `${normPrefix}/`,
        `${normPrefix}0`,
      )
      .toArray();
    return rows.map((r) => ({ path: String(r.path), size: Number(r.size), updatedAt: Number(r.updated_at) }));
  }

  tree(prefix?: string, depth?: number, opts?: WorkspaceTreeOptions): string {
    const normPrefix = normalizeWorkspacePrefix(prefix);
    const includeScratch = opts?.includeScratch ?? isScratchPrefix(normPrefix);
    return renderWorkspaceTree(this.list(normPrefix, { includeScratch }), normPrefix, depth, { maxItems: opts?.maxItems });
  }

  search(query: string, limit = 20): WorkspaceSearchEntry[] {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return [];
    const safeLimit = Math.min(50, Math.max(1, Math.trunc(limit)));
    const includeScratch = query.toLowerCase().includes(".scratch");
    const rows = this.sql
      .exec<{ path: string; content: string; size: number; updated_at: number }>(
        includeScratch
          ? `SELECT path, content, size, updated_at FROM tock_workspace_files ORDER BY updated_at DESC`
          : `SELECT path, content, size, updated_at FROM tock_workspace_files
             WHERE NOT (path >= '/workspace/.scratch/' AND path < '/workspace/.scratch0')
             ORDER BY updated_at DESC`,
      )
      .toArray();
    return searchWorkspaceRows(rows, tokens, safeLimit);
  }

  glob(pattern: string): WorkspaceFileEntry[] {
    const matcher = compileWorkspaceGlob(pattern);
    return this.list().filter((entry) => Glob.match(matcher, entry.path));
  }

  find(glob?: string): WorkspaceFileEntry[] {
    return glob && glob.trim() ? this.glob(glob) : this.list();
  }

  grep(
    pattern: string,
    prefix?: string,
    opts?: { readonly maxMatches?: number; readonly caseInsensitive?: boolean },
  ): WorkspaceGrepMatch[] {
    if (!pattern) throw new Error("workspace_grep_empty_pattern");
    let re: RegExp;
    try {
      re = new RegExp(pattern, opts?.caseInsensitive ? "i" : "");
    } catch (err) {
      throw new Error(
        `workspace_grep_invalid_regex:${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const maxMatches = Math.max(
      1,
      Math.min(500, Math.floor(opts?.maxMatches ?? DEFAULT_GREP_MAX_MATCHES)),
    );
    const normPrefix = normalizeWorkspacePrefix(prefix);
    const rows = this.sql
      .exec<{ path: string; content: string }>(
        `SELECT path, content FROM tock_workspace_files
         WHERE path = ? OR (path >= ? AND path < ?)
         ORDER BY path ASC`,
        normPrefix,
        `${normPrefix}/`,
        `${normPrefix}0`,
      )
      .toArray();
    const matches: WorkspaceGrepMatch[] = [];
    for (const row of rows) {
      const filePath = String(row.path);
      const lines = String(row.content).split(/\r?\n/);
      for (let idx = 0; idx < lines.length; idx++) {
        const lineText = lines[idx]!;
        if (!re.test(lineText)) continue;
        matches.push({
          path: filePath,
          line: idx + 1,
          text: lineText.slice(0, MAX_GREP_LINE_CHARS),
        });
        if (matches.length >= maxMatches) return matches;
      }
    }
    return matches;
  }

  history(path: string, limit = MAX_REVISIONS_PER_FILE): WorkspaceRevision[] {
    const norm = normalizeWorkspacePath(path);
    const clamped = Math.max(1, Math.min(MAX_REVISIONS_PER_FILE, Math.floor(limit)));
    const rows = this.sql
      .exec<{ id: number; path: string; patch: string; created_at: number }>(
        `SELECT id, path, patch, created_at
         FROM tock_workspace_revisions
         WHERE path = ?
         ORDER BY id DESC
         LIMIT ?`,
        norm,
        clamped,
      )
      .toArray();
    return rows.map((row) => ({
      id: Number(row.id),
      path: String(row.path),
      createdAt: Number(row.created_at),
      patchBytes: utf8Encoder.encode(String(row.patch)).byteLength,
    }));
  }

  rollback(path: string, revisionId: number): WorkspaceFileEntry {
    const norm = normalizeWorkspacePath(path);
    const current = this.read(norm);
    if (current === null) {
      throw new Error(`workspace_file_not_found:${norm}`);
    }
    const target = this.sql
      .exec<{ id: number }>(
        `SELECT id FROM tock_workspace_revisions WHERE path = ? AND id = ? LIMIT 1`,
        norm,
        revisionId,
      )
      .toArray()[0];
    if (!target) {
      throw new Error(`workspace_revision_not_found:${norm}:${revisionId}`);
    }
    const chain = this.sql
      .exec<{ id: number; patch: string }>(
        `SELECT id, patch
         FROM tock_workspace_revisions
         WHERE path = ? AND id >= ?
         ORDER BY id DESC`,
        norm,
        revisionId,
      )
      .toArray();
    let reconstructed = current;
    for (const step of chain) {
      const next = applyRevisionPatch(reconstructed, String(step.patch));
      if (next === null) {
        throw new Error(`workspace_rollback_patch_failed:${norm}:${step.id}`);
      }
      reconstructed = next;
    }
    return this.writeKnownExisting(norm, reconstructed, current);
  }

  writeScratch(
    path: string,
    content: string,
    opts?: { readonly now?: number; readonly ttlMs?: number; readonly pruneEvery?: number },
  ): WorkspaceFileEntry {
    const now = opts?.now ?? Date.now();
    const entry = this.write(path, content, { recordRevision: false, now });
    const pruneEvery = Math.max(1, Math.floor(opts?.pruneEvery ?? 32));
    this.scratchWrites += 1;
    if (this.scratchWrites % pruneEvery === 0) {
      this.pruneScratch(opts?.ttlMs ?? DEFAULT_SCRATCH_TTL_MS, now);
    }
    return entry;
  }

  pruneScratch(olderThanMs = DEFAULT_SCRATCH_TTL_MS, now = Date.now()): number {
    const cutoff = now - Math.max(0, olderThanMs);
    const res = this.sql.exec(
      `DELETE FROM tock_workspace_files
       WHERE path >= '/workspace/.scratch/' AND path < '/workspace/.scratch0' AND updated_at < ?`,
      cutoff,
    );
    return res.rowsWritten;
  }

  readScript(nameOrPath: string): string | null {
    const target = nameOrPath.includes("/")
      ? nameOrPath
      : `/workspace/scripts/${nameOrPath.endsWith(".ts") ? nameOrPath : `${nameOrPath}.ts`}`;
    return this.read(target);
  }
}
