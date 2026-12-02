const MAX_WORKSPACE_FILE_BYTES = 512 * 1024;
const MAX_WORKSPACE_FILES = 500;

export interface WorkspaceFileEntry {
  readonly path: string;
  readonly size: number;
  readonly updatedAt: number;
}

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

function globToRegExp(pattern: string): RegExp {
  const normalized = pattern.trim().startsWith("/workspace/")
    ? pattern.trim()
    : `/workspace/${pattern.trim().replace(/^\/+/, "")}`;
  let out = "^";
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]!;
    if (ch === "*" && normalized[i + 1] === "*") {
      out += ".*";
      i++;
      if (normalized[i + 1] === "/") i++;
    } else if (ch === "*") {
      out += "[^/]*";
    } else if (ch === "?") {
      out += "[^/]";
    } else if ("\\^$+?.()|[]{}".includes(ch)) {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
  }
  return new RegExp(`${out}$`);
}

export class WorkspaceStore {
  private readonly sql: SqlStorage;

  constructor(sql: SqlStorage) {
    this.sql = sql;
  }

  read(path: string): string | null {
    const norm = normalizeWorkspacePath(path);
    const row = this.sql
      .exec<{ content: string }>(`SELECT content FROM tock_workspace_files WHERE path = ?`, norm)
      .toArray()[0];
    return row ? String(row.content) : null;
  }

  write(path: string, content: string): WorkspaceFileEntry {
    const norm = normalizeWorkspacePath(path);
    const size = new TextEncoder().encode(content).byteLength;
    if (size > MAX_WORKSPACE_FILE_BYTES) {
      throw new Error(`workspace_file_too_large_max_${MAX_WORKSPACE_FILE_BYTES}`);
    }
    const existing = this.sql
      .exec<{ path: string }>(`SELECT path FROM tock_workspace_files WHERE path = ?`, norm)
      .toArray()[0];
    if (!existing) {
      const count = Number(
        this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM tock_workspace_files`).one().n ?? 0,
      );
      if (count >= MAX_WORKSPACE_FILES) {
        throw new Error(`workspace_file_limit_${MAX_WORKSPACE_FILES}`);
      }
    }
    const now = Date.now();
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
    return { path: norm, size, updatedAt: now };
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
    if (!current.includes(oldString)) {
      throw new Error(`workspace_edit_not_found:${norm}`);
    }
    const next = replaceAll
      ? current.split(oldString).join(newString)
      : current.replace(oldString, newString);
    return this.write(norm, next);
  }

  delete(path: string): boolean {
    const norm = normalizeWorkspacePath(path);
    const exists = this.sql
      .exec(`SELECT path FROM tock_workspace_files WHERE path = ?`, norm)
      .toArray().length;
    if (!exists) return false;
    this.sql.exec(`DELETE FROM tock_workspace_files WHERE path = ?`, norm);
    return true;
  }

  list(prefix?: string): WorkspaceFileEntry[] {
    const normPrefix = prefix?.trim()
      ? `${normalizeWorkspacePath(prefix).replace(/\/+$/, "")}`
      : "/workspace";
    const rows = this.sql
      .exec<{ path: string; size: number; updated_at: number }>(
        `SELECT path, size, updated_at FROM tock_workspace_files
         WHERE path = ? OR path LIKE ?
         ORDER BY path ASC`,
        normPrefix,
        `${normPrefix}/%`,
      )
      .toArray();
    return rows.map((r) => ({
      path: String(r.path),
      size: Number(r.size),
      updatedAt: Number(r.updated_at),
    }));
  }

  glob(pattern: string): WorkspaceFileEntry[] {
    const re = globToRegExp(pattern);
    return this.list().filter((entry) => re.test(entry.path));
  }

  readScript(nameOrPath: string): string | null {
    const target = nameOrPath.includes("/")
      ? nameOrPath
      : `/workspace/scripts/${nameOrPath.endsWith(".ts") ? nameOrPath : `${nameOrPath}.ts`}`;
    return this.read(target);
  }
}
