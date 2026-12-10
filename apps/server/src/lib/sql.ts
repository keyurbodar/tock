export const PRUNE_EVERY = 64;

export interface SanitizeFtsOptions {
  readonly joiner?: "OR" | "AND";
  readonly prefix?: boolean;
  readonly minLength?: number;
  readonly maxTokens?: number;
}

export function sanitizeFtsQuery(raw: string, opts: SanitizeFtsOptions = {}): string {
  const joiner = opts.joiner ?? "OR";
  const prefix = opts.prefix ?? true;
  const minLength = opts.minLength ?? 2;
  const maxTokens = opts.maxTokens ?? 8;
  const tokens = raw
    .normalize("NFKC")
    .replace(/["'`^:*()[\]{}<>|~\\]/g, " ")
    .split(/\s+/)
    .map((t) => t.replace(/^[^\p{L}\p{N}_]+|[^\p{L}\p{N}_]+$/gu, ""))
    .filter((t) => t.length >= minLength && !/^(AND|OR|NOT|NEAR)$/i.test(t))
    .slice(0, maxTokens);
  if (tokens.length === 0) return "";
  return tokens
    .map((t) => {
      const escaped = t.replace(/"/g, '""');
      return prefix ? `"${escaped}"*` : `"${escaped}"`;
    })
    .join(` ${joiner} `);
}

export interface PruneByCutoffOptions {
  readonly table: string;
  readonly orderColumn: string;
  readonly keep: number;
  readonly where?: string;
  readonly params?: readonly SqlStorageValue[];
}

/**
 * Deletes rows older than the `keep`-th newest row using a single indexed `LIMIT 1 OFFSET ?` probe.
 * Boundary invariant: retains at least `keep` newest rows (`< cutoff`).
 */
export function pruneByCutoff(sql: SqlStorage, opts: PruneByCutoffOptions): void {
  if (opts.keep <= 0) return;
  const whereClause = opts.where ? `WHERE ${opts.where}` : "";
  const params = opts.params ?? [];
  const cutoffRow = sql
    .exec<{ cutoff: number }>(
      `SELECT ${opts.orderColumn} AS cutoff FROM ${opts.table} ${whereClause} ORDER BY ${opts.orderColumn} DESC LIMIT 1 OFFSET ?`,
      ...params,
      opts.keep - 1,
    )
    .toArray()[0];
  if (cutoffRow === undefined || cutoffRow.cutoff === null) return;
  const deleteWhere = opts.where
    ? `WHERE (${opts.where}) AND ${opts.orderColumn} < ?`
    : `WHERE ${opts.orderColumn} < ?`;
  sql.exec(`DELETE FROM ${opts.table} ${deleteWhere}`, ...params, cutoffRow.cutoff);
}

export function parseJsonStringList(raw: unknown): string[] | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return null;
    const cleaned = parsed
      .map((item) => (typeof item === "string" ? item.trim() : ""))
      .filter((item) => item.length > 0);
    return cleaned.length > 0 ? cleaned : null;
  } catch {
    return null;
  }
}

export function deleteReturningChanged(
  sql: SqlStorage,
  query: string,
  ...params: SqlStorageValue[]
): boolean {
  return sql.exec(query, ...params).rowsWritten > 0;
}

export type StoreChange = {
  readonly action: "upsert" | "delete" | "refresh";
  readonly id?: string | null;
  readonly channelId?: string | null;
};

export type StoreChangeListener = (change: StoreChange) => void;
