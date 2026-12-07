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
import {
  applyVisualSpecPatches,
  applyVisualStatePatches,
  isVisualSpec,
  validateVisualSpec,
  type VisualSpec,
  type VisualSpecPatch,
  type VisualStatePatch,
} from "@tock/protocol/visual";
import { deleteReturningChanged, pruneByCutoff, type StoreChangeListener } from "../lib/sql.js";

const MAX_OPEN_SURFACES = 50;
const MAX_CLOSED_SURFACES = 200;

export interface SurfaceRecord extends SurfaceDocument {
  readonly channelId: string | null;
}

interface StoredSpec {
  readonly layout: readonly SurfaceNode[];
  readonly data: Readonly<Record<string, unknown>>;
  readonly palette?: SurfacePalette;
  readonly visualSpec?: VisualSpec;
}

function parseStoredSpec(raw: string): StoredSpec {
  const parsed = JSON.parse(raw) as unknown;
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("invalid_surface_spec");
  }
  const rec = parsed as {
    layout?: unknown;
    data?: unknown;
    palette?: unknown;
    visualSpec?: unknown;
  };
  if (isVisualSpec(rec.visualSpec)) {
    return {
      layout: [],
      data: rec.visualSpec.state ?? (typeof rec.data === "object" && rec.data !== null ? (rec.data as Record<string, unknown>) : {}),
      visualSpec: rec.visualSpec,
    };
  }
  if (!Array.isArray(rec.layout)) {
    throw new Error("invalid_surface_spec");
  }
  const checked = validateSurface(rec.layout, rec.data);
  if (!checked.ok || checked.layout.length === 0) {
    throw new Error("invalid_surface_spec");
  }
  const palette = normalizePalette(rec.palette);
  return {
    layout: checked.layout,
    data: checked.data,
    ...(palette !== undefined ? { palette } : {}),
  };
}

const SURFACE_COLUMNS = "id, channel_id, title, spec_json, status, version, updated_at";

export class SurfaceStore {
  private readonly sql: SqlStorage;
  private onChange?: StoreChangeListener;

  constructor(sql: SqlStorage) {
    this.sql = sql;
  }

  setOnChange(listener: StoreChangeListener | undefined): void {
    this.onChange = listener;
  }

  get(id: string): SurfaceRecord | undefined {
    const row = this.sql
      .exec(`SELECT ${SURFACE_COLUMNS} FROM tock_surfaces WHERE id = ?`, id)
      .toArray()[0];
    return row ? this.mapRow(row) : undefined;
  }

  list(opts?: { channelId?: string | null; status?: "open" | "closed" | "all" }): SurfaceRecord[] {
    const status = opts?.status ?? "open";
    const where: string[] = [];
    const params: unknown[] = [];
    if (status !== "all") {
      where.push("status = ?");
      params.push(status);
    }
    if (opts?.channelId) {
      where.push("channel_id = ?");
      params.push(opts.channelId);
    }
    const clause = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const rows = this.sql
      .exec(
        `SELECT ${SURFACE_COLUMNS} FROM tock_surfaces ${clause} ORDER BY updated_at DESC`,
        ...params,
      )
      .toArray();
    return rows.map((r) => this.mapRow(r));
  }

  upsert(input: {
    id?: string;
    channelId?: string | null;
    title?: string;
    palette?: unknown;
    layout: unknown;
    data?: unknown;
  }):
    | { readonly ok: true; readonly surface: SurfaceRecord; readonly warnings: readonly string[] }
    | {
        readonly ok: false;
        readonly problems: readonly { readonly path: string; readonly message: string }[];
      } {
    const checked = validateSurface(input.layout, input.data);
    if (!checked.ok) return { ok: false, problems: checked.problems };

    const id = (input.id?.trim().replace(/[^a-zA-Z0-9._-]/g, "-") || crypto.randomUUID()).slice(
      0,
      64,
    );
    const existing = this.get(id);
    if (existing && existing.channelId && input.channelId && existing.channelId !== input.channelId) {
      return {
        ok: false,
        problems: [
          { path: "/id", message: `Surface id "${id}" belongs to another chat. Pick a different id.` },
        ],
      };
    }
    const title = (input.title ?? existing?.title ?? "").trim().slice(0, 120);
    const palette =
      input.palette !== undefined ? normalizePalette(input.palette) : existing?.palette;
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

    const cutoff = this.sql
      .exec<{ updated_at: number }>(
        `SELECT updated_at FROM tock_surfaces WHERE status = 'open' ORDER BY updated_at DESC LIMIT 1 OFFSET ?`,
        MAX_OPEN_SURFACES,
      )
      .toArray()[0];
    if (cutoff !== undefined) {
      this.sql.exec(
        `UPDATE tock_surfaces SET status = 'closed' WHERE status = 'open' AND updated_at <= ?`,
        cutoff.updated_at,
      );
      pruneByCutoff(this.sql, {
        table: "tock_surfaces",
        orderColumn: "updated_at",
        keep: MAX_CLOSED_SURFACES,
        where: "status = 'closed'",
      });
    }
    this.onChange?.({ action: "upsert", id: record.id, channelId: record.channelId });
    return { ok: true, surface: record, warnings: checked.warnings };
  }

  upsertVisual(input: {
    id?: string;
    channelId?: string | null;
    title?: string;
    spec: unknown;
  }):
    | { readonly ok: true; readonly surface: SurfaceRecord; readonly warnings: readonly string[] }
    | {
        readonly ok: false;
        readonly problems: readonly { readonly path: string; readonly message: string }[];
      } {
    const checked = validateVisualSpec(input.spec);
    if (!checked.ok) return { ok: false, problems: checked.problems };

    const id = (input.id?.trim().replace(/[^a-zA-Z0-9._-]/g, "-") || crypto.randomUUID()).slice(
      0,
      64,
    );
    const existing = this.get(id);
    if (existing && existing.channelId && input.channelId && existing.channelId !== input.channelId) {
      return {
        ok: false,
        problems: [
          { path: "/id", message: `Visual id "${id}" belongs to another chat. Pick a different id.` },
        ],
      };
    }

    const title = (input.title ?? existing?.title ?? "").trim().slice(0, 120);
    const now = Date.now();
    const version = (existing?.version ?? 0) + 1;
    const channelId = input.channelId !== undefined ? input.channelId : (existing?.channelId ?? null);
    const data = checked.spec.state ?? {};
    const specJson = JSON.stringify({
      layout: [],
      data,
      visualSpec: checked.spec,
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
      layout: [],
      data,
      visualSpec: checked.spec,
      status: "open",
      version,
      updatedAt: now,
    };

    const cutoff = this.sql
      .exec<{ updated_at: number }>(
        `SELECT updated_at FROM tock_surfaces WHERE status = 'open' ORDER BY updated_at DESC LIMIT 1 OFFSET ?`,
        MAX_OPEN_SURFACES,
      )
      .toArray()[0];
    if (cutoff !== undefined) {
      this.sql.exec(
        `UPDATE tock_surfaces SET status = 'closed' WHERE status = 'open' AND updated_at <= ?`,
        cutoff.updated_at,
      );
      pruneByCutoff(this.sql, {
        table: "tock_surfaces",
        orderColumn: "updated_at",
        keep: MAX_CLOSED_SURFACES,
        where: "status = 'closed'",
      });
    }
    this.onChange?.({ action: "upsert", id: record.id, channelId: record.channelId });
    return { ok: true, surface: record, warnings: checked.warnings };
  }

  updateVisual(input: {
    id: string;
    title?: string;
    spec?: unknown;
    statePatches?: readonly VisualStatePatch[];
    specPatches?: readonly VisualSpecPatch[];
    status?: "open" | "closed";
    close?: boolean;
  }):
    | { readonly ok: true; readonly surface: SurfaceRecord; readonly warnings: readonly string[] }
    | {
        readonly ok: false;
        readonly error: string;
        readonly problems?: readonly { readonly path: string; readonly message: string }[];
      } {
    const existing = this.get(input.id);
    if (!existing) return { ok: false, error: `Visual "${input.id}" not found.` };
    if (!existing.visualSpec && input.spec === undefined) {
      return { ok: false, error: `Surface "${input.id}" is a legacy surface; pass full spec to upgrade it.` };
    }

    let nextSpec: VisualSpec = existing.visualSpec!;
    let warnings: readonly string[] = [];

    if (input.spec !== undefined) {
      const checked = validateVisualSpec(input.spec);
      if (!checked.ok) return { ok: false, error: "Invalid visual spec.", problems: checked.problems };
      nextSpec = checked.spec;
      warnings = checked.warnings;
    }
    if (input.statePatches?.length) {
      nextSpec = applyVisualStatePatches(nextSpec, input.statePatches);
    }
    if (input.specPatches?.length) {
      nextSpec = applyVisualSpecPatches(nextSpec, input.specPatches);
      const rechecked = validateVisualSpec(nextSpec);
      if (!rechecked.ok) {
        return { ok: false, error: "Spec patch produced an invalid visual spec.", problems: rechecked.problems };
      }
      nextSpec = rechecked.spec;
      warnings = rechecked.warnings;
    }

    const title =
      input.title !== undefined ? input.title.trim().slice(0, 120) : (existing.title ?? "");
    const status: "open" | "closed" =
      input.close || input.status === "closed"
        ? "closed"
        : input.status === "open"
          ? "open"
          : existing.status;
    const now = Date.now();
    const version = existing.version + 1;
    const data = nextSpec.state ?? {};
    const specJson = JSON.stringify({
      layout: [],
      data,
      visualSpec: nextSpec,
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
      layout: [],
      data,
      visualSpec: nextSpec,
      status,
      version,
      updatedAt: now,
    };
    this.onChange?.({ action: "upsert", id: record.id, channelId: record.channelId });
    return { ok: true, surface: record, warnings };
  }

  update(input: {
    id: string;
    title?: string;
    palette?: unknown;
    layout?: unknown;
    dataPatches?: readonly SurfaceDataPatch[];
    close?: boolean;
  }):
    | { readonly ok: true; readonly surface: SurfaceRecord; readonly warnings: readonly string[] }
    | {
        readonly ok: false;
        readonly error: string;
        readonly problems?: readonly { readonly path: string; readonly message: string }[];
      } {
    const existing = this.get(input.id);
    if (!existing) return { ok: false, error: `Surface "${input.id}" not found.` };

    if (existing.visualSpec && input.layout === undefined) {
      return this.updateVisual({
        id: input.id,
        title: input.title,
        statePatches: input.dataPatches,
        close: input.close,
      });
    }

    const nextData = input.dataPatches?.length
      ? applyDataPatches(existing.data, input.dataPatches)
      : existing.data;
    let nextLayout = existing.layout;
    let warnings: readonly string[] = [];
    if (input.layout !== undefined) {
      const checked = validateSurface(input.layout, nextData);
      if (!checked.ok) return { ok: false, error: "Invalid layout.", problems: checked.problems };
      nextLayout = checked.layout;
      warnings = checked.warnings;
    }

    const title =
      input.title !== undefined ? input.title.trim().slice(0, 120) : (existing.title ?? "");
    const palette =
      input.palette !== undefined ? normalizePalette(input.palette) : existing.palette;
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
    this.onChange?.({ action: "upsert", id: record.id, channelId: record.channelId });
    return { ok: true, surface: record, warnings };
  }

  validateAction(
    surfaceId: string,
    version: number,
    target: string,
    values?: Readonly<Record<string, unknown>>,
    channelId?: string | null,
  ):
    | {
        readonly ok: true;
        readonly surface: SurfaceRecord;
        readonly event: string;
        readonly values: Record<string, unknown>;
      }
    | { readonly ok: false; readonly error: string } {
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
    this.sql.exec(
      `UPDATE tock_surfaces SET version = ?, updated_at = ? WHERE id = ?`,
      nextVersion,
      now,
      surface.id,
    );
    const updated: SurfaceRecord = { ...surface, version: nextVersion, updatedAt: now };
    this.onChange?.({ action: "upsert", id: updated.id, channelId: updated.channelId });
    return { ok: true, surface: updated, event: resolved.action.event, values: filtered };
  }

  close(id: string): SurfaceRecord | null {
    const existing = this.get(id);
    if (!existing) return null;
    const now = Date.now();
    this.sql.exec(
      `UPDATE tock_surfaces SET status = 'closed', updated_at = ? WHERE id = ?`,
      now,
      id,
    );
    this.onChange?.({ action: "upsert", id: existing.id, channelId: existing.channelId });
    return { ...existing, status: "closed", updatedAt: now };
  }

  delete(id: string): boolean {
    const deleted = deleteReturningChanged(this.sql, `DELETE FROM tock_surfaces WHERE id = ?`, id);
    if (deleted) this.onChange?.({ action: "delete", id });
    return deleted;
  }

  private mapRow(r: Record<string, unknown>): SurfaceRecord {
    const spec = parseStoredSpec(String(r.spec_json ?? ""));
    const title = String(r.title ?? "");
    return {
      id: String(r.id),
      channelId:
        r.channel_id === null || r.channel_id === undefined ? null : String(r.channel_id),
      ...(title ? { title } : {}),
      ...(spec.palette !== undefined ? { palette: spec.palette } : {}),
      layout: spec.layout,
      data: spec.data,
      ...(spec.visualSpec !== undefined ? { visualSpec: spec.visualSpec } : {}),
      status: r.status === "closed" ? "closed" : "open",
      version: Number(r.version ?? 1),
      updatedAt: Number(r.updated_at ?? 0),
    };
  }
}
