import {
  applyDataPatches,
  normalizePalette,
  resolveActionTarget,
  validateSurface,
  type SurfaceDataPatch,
  type SurfaceDocument,
  type SurfaceNode,
  type SurfacePalette,
} from "@tock/protocol/surface";

const MAX_OPEN_SURFACES = 50;

export interface SurfaceRecord extends SurfaceDocument {
  readonly channelId: string | null;
}

interface StoredSpec {
  readonly layout: readonly SurfaceNode[];
  readonly data: Readonly<Record<string, unknown>>;
  readonly palette?: SurfacePalette;
}

function parseStoredSpec(raw: string): StoredSpec {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed === "object" && parsed !== null && Array.isArray((parsed as { layout?: unknown }).layout)) {
      const checked = validateSurface((parsed as { layout: unknown }).layout, (parsed as { data?: unknown }).data);
      const palette = normalizePalette((parsed as { palette?: unknown }).palette);
      if (checked.layout.length > 0) {
        return { layout: checked.layout, data: checked.data, ...(palette !== undefined ? { palette } : {}) };
      }
    }
  } catch {
    // Legacy HTML rows from the removed visual system return an empty layout instead of crashing reads.
  }
  return { layout: [], data: {} };
}

export class SurfaceStore {
  private readonly sql: SqlStorage;
  private cache: Map<string, SurfaceRecord> | null = null;

  constructor(sql: SqlStorage) {
    this.sql = sql;
  }

  private ensureCache(): Map<string, SurfaceRecord> {
    if (this.cache) return this.cache;
    const rows = this.sql
      .exec(`SELECT id, channel_id, title, spec_json, status, version, updated_at FROM tock_surfaces ORDER BY updated_at DESC`)
      .toArray();
    const map = new Map<string, SurfaceRecord>();
    for (const r of rows) {
      const rec = this.mapRow(r);
      map.set(rec.id, rec);
    }
    this.cache = map;
    return map;
  }

  get(id: string): SurfaceRecord | undefined {
    return this.ensureCache().get(id);
  }

  list(opts?: { channelId?: string | null; status?: "open" | "closed" | "all" }): SurfaceRecord[] {
    const status = opts?.status ?? "open";
    return [...this.ensureCache().values()]
      .filter((s) => {
        if (status !== "all" && s.status !== status) return false;
        if (opts?.channelId && s.channelId !== opts.channelId) return false;
        return true;
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  upsert(input: {
    id?: string;
    channelId?: string | null;
    title?: string;
    palette?: unknown;
    layout: unknown;
    data?: unknown;
  }): { readonly ok: true; readonly surface: SurfaceRecord; readonly warnings: readonly string[] } | { readonly ok: false; readonly problems: readonly { readonly path: string; readonly message: string }[] } {
    const checked = validateSurface(input.layout, input.data);
    if (!checked.ok) return { ok: false, problems: checked.problems };

    const id = (input.id?.trim().replace(/[^a-zA-Z0-9._-]/g, "-") || crypto.randomUUID()).slice(0, 64);
    const existing = this.get(id);
    if (existing && existing.channelId && input.channelId && existing.channelId !== input.channelId) {
      return { ok: false, problems: [{ path: "/id", message: `Surface id "${id}" belongs to another chat. Pick a different id.` }] };
    }
    const title = (input.title ?? existing?.title ?? "").trim().slice(0, 120);
    const palette = input.palette !== undefined ? normalizePalette(input.palette) : existing?.palette;
    const now = Date.now();
    const version = (existing?.version ?? 0) + 1;
    const channelId = input.channelId !== undefined ? input.channelId : (existing?.channelId ?? null);
    const specJson = JSON.stringify({
      layout: checked.layout,
      data: checked.data,
      ...(palette !== undefined ? { palette } : {}),
    });

    this.sql.exec(
      `INSERT INTO tock_surfaces (id, channel_id, title, spec_json, status, version, updated_at)
       VALUES (?, ?, ?, ?, 'open', ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         channel_id = excluded.channel_id,
         title = excluded.title,
         spec_json = excluded.spec_json,
         status = 'open',
         version = excluded.version,
         updated_at = excluded.updated_at`,
      id,
      channelId,
      title,
      specJson,
      version,
      now,
    );

    const record: SurfaceRecord = {
      id,
      channelId,
      ...(title ? { title } : {}),
      ...(palette !== undefined ? { palette } : {}),
      layout: checked.layout,
      data: checked.data,
      status: "open",
      version,
      updatedAt: now,
    };
    const cache = this.ensureCache();
    cache.set(id, record);

    const open = [...cache.values()]
      .filter((s) => s.status === "open")
      .sort((a, b) => b.updatedAt - a.updatedAt);
    if (open.length > MAX_OPEN_SURFACES) {
      for (const stale of open.slice(MAX_OPEN_SURFACES)) {
        this.sql.exec(`UPDATE tock_surfaces SET status = 'closed' WHERE id = ?`, stale.id);
        cache.set(stale.id, { ...stale, status: "closed" });
      }
    }
    return { ok: true, surface: record, warnings: checked.warnings };
  }

  update(input: {
    id: string;
    title?: string;
    palette?: unknown;
    layout?: unknown;
    dataPatches?: readonly SurfaceDataPatch[];
    close?: boolean;
  }): { readonly ok: true; readonly surface: SurfaceRecord; readonly warnings: readonly string[] } | { readonly ok: false; readonly error: string; readonly problems?: readonly { readonly path: string; readonly message: string }[] } {
    const existing = this.get(input.id);
    if (!existing) return { ok: false, error: `Surface "${input.id}" not found.` };

    const nextData = input.dataPatches?.length ? applyDataPatches(existing.data, input.dataPatches) : existing.data;
    let nextLayout = existing.layout;
    let warnings: readonly string[] = [];
    if (input.layout !== undefined) {
      const checked = validateSurface(input.layout, nextData);
      if (!checked.ok) return { ok: false, error: "Invalid layout.", problems: checked.problems };
      nextLayout = checked.layout;
      warnings = checked.warnings;
    }

    const title = input.title !== undefined ? input.title.trim().slice(0, 120) : (existing.title ?? "");
    const palette = input.palette !== undefined ? normalizePalette(input.palette) : existing.palette;
    const status: "open" | "closed" = input.close ? "closed" : existing.status;
    const now = Date.now();
    const version = existing.version + 1;
    const specJson = JSON.stringify({
      layout: nextLayout,
      data: nextData,
      ...(palette !== undefined ? { palette } : {}),
    });

    this.sql.exec(
      `UPDATE tock_surfaces SET title = ?, spec_json = ?, status = ?, version = ?, updated_at = ? WHERE id = ?`,
      title,
      specJson,
      status,
      version,
      now,
      existing.id,
    );

    const record: SurfaceRecord = {
      id: existing.id,
      channelId: existing.channelId,
      ...(title ? { title } : {}),
      ...(palette !== undefined ? { palette } : {}),
      layout: nextLayout,
      data: nextData,
      status,
      version,
      updatedAt: now,
    };
    this.ensureCache().set(existing.id, record);
    return { ok: true, surface: record, warnings };
  }

  validateAction(
    surfaceId: string,
    version: number,
    target: string,
    values?: Readonly<Record<string, unknown>>,
    channelId?: string | null,
  ): { readonly ok: true; readonly surface: SurfaceRecord; readonly event: string; readonly values: Record<string, unknown> } | { readonly ok: false; readonly error: string } {
    const surface = this.get(surfaceId);
    if (!surface) return { ok: false, error: "Surface not found." };
    if (channelId && surface.channelId && surface.channelId !== channelId) {
      return { ok: false, error: "This card belongs to another chat." };
    }
    if (surface.status !== "open") return { ok: false, error: "This card is closed." };
    if (surface.version !== version) {
      return { ok: false, error: "This card changed while you were looking. Check it again." };
    }

    const resolved = resolveActionTarget(surface.layout, target);
    if (!resolved) return { ok: false, error: "Unknown action target." };

    const filtered: Record<string, unknown> = {};
    if (values) {
      for (const ptr of resolved.allowedFields) {
        if (ptr in values) filtered[ptr] = values[ptr];
      }
      if ("step" in values) filtered.step = values.step;
      if ("label" in values) filtered.label = values.label;
      if ("done" in values) filtered.done = values.done;
    }

    const now = Date.now();
    const nextVersion = surface.version + 1;
    this.sql.exec(`UPDATE tock_surfaces SET version = ?, updated_at = ? WHERE id = ?`, nextVersion, now, surface.id);
    const updated: SurfaceRecord = { ...surface, version: nextVersion, updatedAt: now };
    this.ensureCache().set(surface.id, updated);

    return { ok: true, surface: updated, event: resolved.action.event, values: filtered };
  }

  close(id: string): SurfaceRecord | null {
    const existing = this.get(id);
    if (!existing) return null;
    const now = Date.now();
    this.sql.exec(`UPDATE tock_surfaces SET status = 'closed', updated_at = ? WHERE id = ?`, now, id);
    const next: SurfaceRecord = { ...existing, status: "closed", updatedAt: now };
    this.ensureCache().set(id, next);
    return next;
  }

  delete(id: string): boolean {
    this.sql.exec(`DELETE FROM tock_surfaces WHERE id = ?`, id);
    return this.ensureCache().delete(id);
  }

  private mapRow(r: Record<string, unknown>): SurfaceRecord {
    const spec = parseStoredSpec(String(r.spec_json ?? ""));
    const title = String(r.title ?? "");
    return {
      id: String(r.id),
      channelId: r.channel_id === null || r.channel_id === undefined ? null : String(r.channel_id),
      ...(title ? { title } : {}),
      ...(spec.palette !== undefined ? { palette: spec.palette } : {}),
      layout: spec.layout,
      data: spec.data,
      status: r.status === "closed" ? "closed" : "open",
      version: Number(r.version ?? 1),
      updatedAt: Number(r.updated_at ?? 0),
    };
  }
}
