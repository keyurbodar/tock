import { pruneByCutoff } from "../lib/sql.js";

const MAX_REVISIONS = 50;

export type MemoryScope =
  | { readonly kind: "core" }
  | { readonly kind: "channel"; readonly channelId: string };

export interface MemoryRevision {
  id: number;
  version: number;
  source: string;
  content: string;
  createdAt: number;
}

export interface ChannelMemoryDoc {
  channelId: string;
  content: string;
  version: number;
  updatedAt: number;
}

function scopeRevisionSpec(scope: MemoryScope): {
  readonly table: string;
  readonly where?: string;
  readonly params: readonly SqlStorageValue[];
} {
  return scope.kind === "core"
    ? { table: "tock_memory_revisions", params: [] }
    : {
        table: "tock_channel_memory_revisions",
        where: "channel_id = ?",
        params: [scope.channelId],
      };
}

/** Core and per-channel memory documents with their revision history, read through a small cache. */
export function makeMemoryDocs(sql: SqlStorage) {
  let coreCache: { content: string; version: number; updatedAt: number } | null = null;

  const channelCoreCache = new Map<string, ChannelMemoryDoc>();

  function readCore(): { content: string; version: number; updatedAt: number } {
    if (coreCache) return coreCache;
    const row = sql
      .exec(`SELECT content, version, updated_at FROM tock_memory_core WHERE id = 1`)
      .one();
    coreCache = {
      content: String(row.content ?? ""),
      version: Number(row.version ?? 1),
      updatedAt: Number(row.updated_at ?? 0),
    };
    return coreCache;
  }

  function readChannelMemory(channelId: string): ChannelMemoryDoc {
    const cached = channelCoreCache.get(channelId);
    if (cached) return cached;
    const row = sql
      .exec<{ content: string; version: number; updated_at: number }>(
        `SELECT content, version, updated_at FROM tock_channel_memory WHERE channel_id = ?`,
        channelId,
      )
      .toArray()[0];
    const doc: ChannelMemoryDoc = row
      ? {
          channelId,
          content: String(row.content ?? ""),
          version: Number(row.version ?? 1),
          updatedAt: Number(row.updated_at ?? 0),
        }
      : { channelId, content: "", version: 0, updatedAt: 0 };
    channelCoreCache.set(channelId, doc);
    return doc;
  }

  function listRevisions(scope: MemoryScope, limit: number): MemoryRevision[] {
    const spec = scopeRevisionSpec(scope);
    const whereSql = spec.where ? `WHERE ${spec.where} ` : "";
    return sql
      .exec<{ id: number; version: number; source: string; content: string; created_at: number }>(
        `SELECT id, version, source, content, created_at FROM ${spec.table} ${whereSql}ORDER BY id DESC LIMIT ?`,
        ...spec.params,
        limit,
      )
      .toArray()
      .map((r) => ({
        id: Number(r.id),
        version: Number(r.version),
        source: String(r.source),
        content: String(r.content),
        createdAt: Number(r.created_at),
      }));
  }

  function revisionContent(scope: MemoryScope, revisionId: number): string | undefined {
    const spec = scopeRevisionSpec(scope);
    const target = sql
      .exec<{ content: string }>(
        `SELECT content FROM ${spec.table} WHERE ${spec.where ? `${spec.where} AND id = ?` : "id = ?"}`,
        ...spec.params,
        revisionId,
      )
      .toArray()[0];
    return target ? String(target.content) : undefined;
  }

  function writeDocWithRevision(
    scope: MemoryScope,
    content: string,
    source: string,
    now: number,
  ): boolean {
    const current = scope.kind === "core" ? readCore() : readChannelMemory(scope.channelId);
    if (content === current.content) return false;
    const nextVersion = current.version + 1;
    const spec = scopeRevisionSpec(scope);
    if (scope.kind === "core") {
      sql.exec(
        `UPDATE tock_memory_core SET content = ?, version = ?, updated_at = ? WHERE id = 1`,
        content,
        nextVersion,
        now,
      );
      sql.exec(
        `INSERT INTO tock_memory_revisions (version, source, content, created_at) VALUES (?, ?, ?, ?)`,
        nextVersion,
        source,
        content,
        now,
      );
      coreCache = { content, version: nextVersion, updatedAt: now };
    } else {
      sql.exec(
        `INSERT INTO tock_channel_memory (channel_id, content, version, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(channel_id) DO UPDATE SET content = excluded.content, version = excluded.version, updated_at = excluded.updated_at`,
        scope.channelId,
        content,
        nextVersion,
        now,
      );
      sql.exec(
        `INSERT INTO tock_channel_memory_revisions (channel_id, version, source, content, created_at) VALUES (?, ?, ?, ?, ?)`,
        scope.channelId,
        nextVersion,
        source,
        content,
        now,
      );
      channelCoreCache.set(scope.channelId, {
        channelId: scope.channelId,
        content,
        version: nextVersion,
        updatedAt: now,
      });
    }
    if (nextVersion % 64 === 0) {
      pruneByCutoff(sql, {
        table: spec.table,
        orderColumn: "id",
        keep: MAX_REVISIONS,
        where: spec.where,
        params: spec.params,
      });
    }
    return true;
  }

  return {
    clear(): void {
      coreCache = null;
      channelCoreCache.clear();
    },
    forgetChannel(channelId: string): void {
      channelCoreCache.delete(channelId);
    },
    readCore,
    readChannelMemory,
    listRevisions,
    revisionContent,
    writeDocWithRevision,
  };
}
