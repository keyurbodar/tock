import { copyExcerpt } from "./workspace-text.js";
import { MAIN_THREAD_ID } from "@kiko/protocol";

export const SCRATCH_PREFIX = "/workspace/.scratch/";

export interface WorkspaceFileEntry {
  readonly path: string;
  readonly size: number;
  readonly updatedAt: number;
}

export interface WorkspaceFolderEntry {
  readonly path: string;
  readonly createdAt: number;
}

export interface WorkspaceMoveItem {
  readonly from: string;
  readonly to: string;
  readonly size: number;
  readonly updatedAt: number;
}

export interface WorkspaceMoveResult {
  readonly from: string;
  readonly to: string;
  readonly moved: readonly WorkspaceMoveItem[];
}

export interface WorkspaceTreeOptions {
  readonly maxItems?: number;
  readonly includeScratch?: boolean;
}

export interface WorkspaceSearchEntry {
  readonly path: string;
  readonly size: number;
  readonly updatedAt: number;
  readonly snippet?: string;
  readonly score: number;
}

const EXPLICIT_PREFIX_RE = /^(?:\/|workspace(?:\/|$)|channels(?:\/|$)|shared(?:\/|$)|\.scratch(?:\/|$))/;

export function normalizeWorkspacePath(raw: string): string {
  const trimmed = raw.trim().replace(/\\/g, "/");
  if (!trimmed) throw new Error("workspace_path_empty");
  const stripped = trimmed.replace(/^\/+/, "").replace(/^workspace\/+/, "");
  const parts = stripped.split("/").filter(Boolean);
  if (parts.length === 0) throw new Error("workspace_path_invalid");
  for (const part of parts) {
    if (part === "." || part === ".." || /[\0\r\n]/.test(part)) {
      throw new Error(`workspace_path_invalid:${raw}`);
    }
  }
  return `/workspace/${parts.join("/")}`;
}

export function workspaceChannelKey(channelId?: string | null): string | null {
  if (!channelId) return null;
  const trimmed = channelId.trim();
  if (!trimmed) return null;
  if (trimmed === MAIN_THREAD_ID || trimmed === "main" || trimmed === "root") return "main";
  return trimmed;
}

export function resolveWorkspacePath(raw: string, channelId?: string | null): string {
  const trimmed = raw.trim().replace(/\\/g, "/");
  if (!trimmed) throw new Error("workspace_path_empty");
  const key = workspaceChannelKey(channelId);
  if (!key || EXPLICIT_PREFIX_RE.test(trimmed)) {
    return normalizeWorkspacePath(trimmed);
  }
  return normalizeWorkspacePath(`channels/${key}/${trimmed}`);
}

export function normalizeWorkspacePrefix(prefix?: string, channelId?: string | null): string {
  const trimmed = prefix?.trim().replace(/\\/g, "/") ?? "";
  if (
    !trimmed ||
    trimmed === "/" ||
    trimmed === "/workspace" ||
    trimmed === "/workspace/" ||
    trimmed === "workspace" ||
    trimmed === "workspace/"
  ) {
    return "/workspace";
  }
  return resolveWorkspacePath(trimmed, channelId).replace(/\/+$/, "");
}

export function isScratchPrefix(normPrefix: string): boolean {
  return normPrefix === "/workspace/.scratch" || normPrefix.startsWith(SCRATCH_PREFIX);
}

export function channelIdFromWorkspacePath(path: string): string | null {
  const match = /^\/workspace\/channels\/([^/]+)(?:\/|$)/.exec(path);
  if (!match) return null;
  const key = match[1]!;
  return key === "main" ? MAIN_THREAD_ID : key;
}

/** Every folder above `norm`, outermost first. */
export function parentFolderPaths(norm: string): string[] {
  const parts = norm.replace(/^\/workspace\//, "").split("/").filter(Boolean);
  const parents: string[] = [];
  for (let i = 1; i < parts.length; i++) {
    parents.push(`/workspace/${parts.slice(0, i).join("/")}`);
  }
  return parents;
}

export function folderFromWorkspacePath(path: string): string {
  const rel = path.replace(/^\/workspace\/?/, "");
  const idx = rel.lastIndexOf("/");
  return idx > 0 ? rel.slice(0, idx) : "";
}

function formatCompactBytes(size: number): string {
  if (!Number.isFinite(size) || size <= 0) return "0 B";
  if (size < 1024) return `${Math.round(size)} B`;
  const kb = size / 1024;
  if (kb < 1024) {
    return kb >= 10 ? `${Math.round(kb)} KB` : `${kb.toFixed(1).replace(/\.0$/, "")} KB`;
  }
  const mb = kb / 1024;
  return `${mb.toFixed(1).replace(/\.0$/, "")} MB`;
}

interface TreeDirNode {
  readonly name: string;
  readonly dirs: Map<string, TreeDirNode>;
  readonly files: Array<{ readonly name: string; readonly size: number }>;
  fileCount: number;
}

function makeDirNode(name: string): TreeDirNode {
  return { name, dirs: new Map(), files: [], fileCount: 0 };
}

export function renderWorkspaceTree(
  entries: readonly WorkspaceFileEntry[],
  normPrefix: string,
  depth?: number,
  opts?: { readonly maxItems?: number },
): string {
  if (entries.length === 0) return "";
  if (entries.length === 1 && entries[0]!.path === normPrefix) {
    const only = entries[0]!;
    return `${only.path.replace(/^\/workspace\//, "")} (${formatCompactBytes(only.size)})`;
  }

  const maxDepth =
    depth !== undefined && Number.isFinite(depth) ? Math.max(1, Math.floor(depth)) : Number.POSITIVE_INFINITY;
  const maxItems =
    opts?.maxItems !== undefined && Number.isFinite(opts.maxItems)
      ? Math.max(1, Math.floor(opts.maxItems))
      : Number.POSITIVE_INFINITY;

  const root = makeDirNode("");
  const strip = `${normPrefix}/`;
  let totalFiles = 0;

  for (const entry of entries) {
    if (!entry.path.startsWith(strip)) continue;
    const rel = entry.path.slice(strip.length);
    const parts = rel.split("/").filter(Boolean);
    if (parts.length === 0) continue;
    let cur = root;
    cur.fileCount += 1;
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i]!;
      let child = cur.dirs.get(seg);
      if (!child) {
        child = makeDirNode(seg);
        cur.dirs.set(seg, child);
      }
      child.fileCount += 1;
      cur = child;
    }
    cur.files.push({ name: parts[parts.length - 1]!, size: entry.size });
    totalFiles += 1;
  }

  if (totalFiles === 0) return "";

  const lines: string[] = [];
  const hasRootHeader = normPrefix !== "/workspace";
  if (hasRootHeader) {
    lines.push(`${normPrefix.replace(/^\/workspace\//, "")}/`);
  }

  let emitted = 0;
  let truncated = false;

  const visit = (node: TreeDirNode, level: number, currentDepth: number): void => {
    const indent = "  ".repeat(level);
    const sortedDirs = [...node.dirs.values()].sort((a, b) => a.name.localeCompare(b.name));
    const sortedFiles = [...node.files].sort((a, b) => a.name.localeCompare(b.name));

    for (const dir of sortedDirs) {
      if (emitted >= maxItems) {
        truncated = true;
        return;
      }
      if (currentDepth >= maxDepth) {
        const label = dir.fileCount === 1 ? "file" : "files";
        lines.push(`${indent}${dir.name}/ (${dir.fileCount} ${label})`);
        emitted += 1;
        continue;
      }
      lines.push(`${indent}${dir.name}/`);
      visit(dir, level + 1, currentDepth + 1);
      if (truncated) return;
    }

    for (const file of sortedFiles) {
      if (emitted >= maxItems) {
        truncated = true;
        return;
      }
      lines.push(`${indent}${file.name} (${formatCompactBytes(file.size)})`);
      emitted += 1;
    }
  };

  visit(root, hasRootHeader ? 1 : 0, 1);

  if (truncated && totalFiles > emitted) {
    const remaining = totalFiles - emitted;
    lines.push(`${hasRootHeader ? "  " : ""}... (+${remaining} more)`);
  }

  return lines.join("\n");
}

function extractWorkspaceSnippet(content: string, lower: string, tokens: readonly string[]): string | undefined {
  const trimmed = content.trim();
  if (!trimmed) return undefined;
  let matchAt = -1;
  for (const token of tokens) {
    const idx = lower.indexOf(token);
    if (idx >= 0 && (matchAt < 0 || idx < matchAt)) {
      matchAt = idx;
    }
  }
  if (matchAt < 0) {
    const firstLine = trimmed.slice(0, 141).split(/\r?\n/)[0] ?? "";
    return copyExcerpt(firstLine.slice(0, 140)) || undefined;
  }
  const start = Math.max(0, matchAt - 48);
  const end = Math.min(content.length, matchAt + 100);
  const raw = content.slice(start, end).replace(/\s+/g, " ").trim();
  const prefix = start > 0 ? "..." : "";
  const suffix = end < content.length ? "..." : "";
  return copyExcerpt(`${prefix}${raw}${suffix}`);
}

export function searchWorkspaceRows(
  rows: Iterable<{ path: string; content: string; size: number; updated_at: number }>,
  tokens: readonly string[],
  limit: number,
): WorkspaceSearchEntry[] {
  const hits: WorkspaceSearchEntry[] = [];
  for (const row of rows) {
    const filePath = String(row.path);
    const content = String(row.content);
    const lowerPath = filePath.toLowerCase();
    const baseName = lowerPath.slice(lowerPath.lastIndexOf("/") + 1);
    const lowerContent = content.toLowerCase();
    const allInName = tokens.every((t) => baseName.includes(t));
    const allInPath = tokens.every((t) => lowerPath.includes(t));
    const allInContent = tokens.every((t) => lowerContent.includes(t));
    const allCombined =
      allInPath || allInContent || tokens.every((t) => lowerPath.includes(t) || lowerContent.includes(t));
    if (!allCombined) continue;
    const score = (allInName ? 4 : 0) + (allInPath ? 2 : 0) + (allInContent ? 1 : 0);
    hits.push({
      path: filePath,
      size: Number(row.size),
      updatedAt: Number(row.updated_at),
      snippet: extractWorkspaceSnippet(content, lowerContent, tokens),
      score,
    });
  }
  hits.sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt);
  return hits.slice(0, limit);
}
