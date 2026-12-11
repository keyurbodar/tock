import {
  ARTIFACT_REFRESH_POLICIES,
  MAIN_THREAD_ID,
  newArtifactId,
  type ArtifactRecord,
  type ArtifactRefreshPolicy,
  type ArtifactRefreshResult,
  type ArtifactTheme,
  type ArtifactThemePatch,
  type ArtifactVersion,
} from "@kiko/protocol";
import { sha256Hex } from "../lib/crypto.js";
import { publicUrl, readCapped } from "../lib/http.js";
import { deleteReturningChanged, type StoreChangeListener } from "../lib/sql.js";
import {
  compileArtifactHtml,
  DEFAULT_ARTIFACT_PALETTE,
  resolveArtifactTheme,
} from "./artifact-render.js";

export type {
  ArtifactRecord,
  ArtifactRefreshPolicy,
  ArtifactRefreshResult,
  ArtifactTheme,
  ArtifactThemePatch,
  ArtifactVersion,
};

const ARTIFACT_REFRESH_INTERVAL_SECONDS: Readonly<Partial<Record<ArtifactRefreshPolicy, number>>> =
  {
    "5m": 5 * 60,
    "1h": 60 * 60,
    "1d": 24 * 60 * 60,
    "1w": 7 * 24 * 60 * 60,
  };

const DEFAULT_ON_VISIT_STALE_MS = 5 * 60 * 1000;
const MAX_SOURCE_HTTP_BYTES = 2 * 1024 * 1024;

export interface ArtifactSourceSpec {
  readonly id: string;
  readonly kind: "http" | "workspace" | "inline";
  readonly url?: string;
  readonly path?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly data?: unknown;
}

export interface ArtifactFormulaSpec {
  readonly id: string;
  readonly code: string;
}

export interface ArtifactDraftInput {
  readonly id?: string;
  readonly slug?: string;
  readonly title: string;
  readonly kind: string;
  readonly format?: string;
  readonly channelId?: string | null;
  readonly theme?: ArtifactThemePatch | Partial<ArtifactTheme>;
  readonly sources?: readonly ArtifactSourceSpec[];
  readonly formulas?: readonly ArtifactFormulaSpec[];
  readonly bodyHtml?: string;
  readonly markdown?: string;
  readonly data?: Record<string, unknown>;
  readonly refreshPolicy?: ArtifactRefreshPolicy;
  readonly manifest?: Record<string, unknown>;
}

export interface ArtifactWorkspaceLike {
  read(path: string): string | null;
  write(path: string, content: string): unknown;
  delete(path: string): boolean;
  list(prefix?: string): readonly { readonly path: string }[];
}

export interface ArtifactSchedulerLike {
  every(
    intervalSeconds: number,
    callback: "refreshArtifact",
    payload: { artifactId: string },
  ): Promise<{ id: string }>;
  cancel(id: string): Promise<boolean>;
}

export type ArtifactFormulaRunner = (
  code: string,
  params: Record<string, unknown>,
) => Promise<unknown>;

export type ArtifactFetchFn = (input: string, init?: RequestInit) => Promise<Response>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function parseJsonRecord(raw: unknown): Record<string, unknown> {
  if (raw === null || raw === undefined) return {};
  if (typeof raw !== "string") {
    throw new Error(`corrupt_artifact_json:${typeof raw}`);
  }
  if (!raw.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch (error) {
    // Never silently treat corrupt stored JSON as `{}` — a later write would
    // overwrite the stored value with the empty default and destroy data.
    throw new Error("corrupt_artifact_json:invalid_json", { cause: error });
  }
  if (!isRecord(parsed)) {
    throw new Error("corrupt_artifact_json:not_an_object");
  }
  return parsed;
}

function clampArtifactLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return 200;
  return Math.max(1, Math.min(200, Math.floor(limit)));
}

function slugify(raw: string): string {
  return (
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "artifact"
  );
}

function channelKeyFor(channelId: string | null | undefined): string {
  const trimmed = channelId?.trim() ?? "";
  if (!trimmed || trimmed === MAIN_THREAD_ID || trimmed === "main" || trimmed === "root")
    return "main";
  return trimmed.replace(/[^a-zA-Z0-9._-]/g, "-");
}

function normalizeRefreshPolicy(policy: string | undefined): ArtifactRefreshPolicy {
  return policy && (ARTIFACT_REFRESH_POLICIES as readonly string[]).includes(policy)
    ? (policy as ArtifactRefreshPolicy)
    : "on-visit";
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!isRecord(value)) return value;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    if (value[key] !== undefined) out[key] = canonicalize(value[key]);
  }
  return out;
}

async function computeArtifactHash(input: {
  readonly title: string;
  readonly kind: string;
  readonly format: string;
  readonly theme: ArtifactTheme;
  readonly manifest: Record<string, unknown>;
}): Promise<string> {
  return sha256Hex(JSON.stringify(canonicalize(input)));
}

function sanitizeDirSegment(raw: string): string {
  return (
    raw
      .trim()
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "artifact"
  );
}

export function artifactWorkspaceDir(
  channelId: string | null | undefined,
  slug: string,
  artifactId?: string,
): string {
  const base = `/workspace/channels/${channelKeyFor(channelId)}/artifacts/${slugify(slug)}`;
  // Include the artifact id so two artifacts with the same slug/title in a
  // channel never overwrite each other's workspace mirror.
  return artifactId ? `${base}-${sanitizeDirSegment(artifactId)}` : base;
}

export function artifactDraftDir(
  channelId: string | null | undefined,
  slug: string,
  draftId: string,
  artifactId?: string,
): string {
  return `${artifactWorkspaceDir(channelId, slug, artifactId)}/drafts/${draftId}`;
}

const ARTIFACT_COLUMNS =
  "id, slug, title, kind, format, channel_id, refresh_policy, published_version, active_draft_id, theme_json, manifest_json, provenance_json, last_refreshed_at, created_at, updated_at";

const VERSION_COLUMNS =
  "artifact_id, version, summary, manifest_json, theme_json, html, provenance_json, manifest_hash, created_at";

export class ArtifactStore {
  private readonly sql: SqlStorage;
  private readonly workspace?: ArtifactWorkspaceLike;
  private readonly scheduler?: ArtifactSchedulerLike;
  private readonly fetchFn: ArtifactFetchFn;
  private readonly storage?: Pick<DurableObjectStorage, "transactionSync">;
  private readonly locks = new Map<string, Promise<void>>();
  private onChange?: StoreChangeListener;

  constructor(
    sql: SqlStorage,
    opts?: {
      readonly workspace?: ArtifactWorkspaceLike;
      readonly scheduler?: ArtifactSchedulerLike;
      readonly fetchFn?: ArtifactFetchFn;
      readonly storage?: Pick<DurableObjectStorage, "transactionSync">;
    },
  ) {
    this.sql = sql;
    this.workspace = opts?.workspace;
    this.scheduler = opts?.scheduler;
    this.fetchFn = opts?.fetchFn ?? ((input, init) => fetch(input, init));
    this.storage = opts?.storage;
  }

  setOnChange(listener: StoreChangeListener | undefined): void {
    this.onChange = listener;
  }

  /** Serialize mutating operations per artifact so concurrent publishes/refreshes can't interleave version allocation or clobber each other. */
  private async withArtifactLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(id) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = previous.then(
      () => current,
      () => current,
    );
    this.locks.set(id, chained);
    await previous.catch(() => undefined);
    try {
      return await fn();
    } finally {
      release();
      if (this.locks.get(id) === chained) this.locks.delete(id);
    }
  }

  private runAtomic<T>(fn: () => T): T {
    if (this.storage) return this.storage.transactionSync(fn);
    try {
      this.sql.exec("BEGIN");
    } catch {
      return fn();
    }
    try {
      const result = fn();
      this.sql.exec("COMMIT");
      return result;
    } catch (error) {
      try {
        this.sql.exec("ROLLBACK");
      } catch {
        // ignore rollback failure; original error wins
      }
      throw error;
    }
  }

  list(channelId?: string, opts?: number | { readonly limit?: number }): ArtifactRecord[] {
    const limit = clampArtifactLimit(typeof opts === "number" ? opts : opts?.limit);
    const rows = channelId
      ? this.sql
          .exec(
            `SELECT ${ARTIFACT_COLUMNS} FROM tock_artifacts WHERE channel_id = ? ORDER BY updated_at DESC, id DESC LIMIT ?`,
            channelId,
            limit,
          )
          .toArray()
      : this.sql
          .exec(
            `SELECT ${ARTIFACT_COLUMNS} FROM tock_artifacts ORDER BY updated_at DESC, id DESC LIMIT ?`,
            limit,
          )
          .toArray();
    return rows.map((r) => this.mapArtifactRow(r));
  }

  get(id: string): ArtifactRecord | undefined {
    const row = this.sql
      .exec(`SELECT ${ARTIFACT_COLUMNS} FROM tock_artifacts WHERE id = ?`, id)
      .toArray()[0];
    return row ? this.mapArtifactRow(row) : undefined;
  }

  async createOrUpdateDraft(input: ArtifactDraftInput): Promise<ArtifactRecord> {
    // Caller-supplied ids (including legacy ids like "rev-dash") are preserved; only mint when absent.
    const provisionalId = input.id?.trim().slice(0, 64) || newArtifactId();
    return this.withArtifactLock(provisionalId, () =>
      this.createOrUpdateDraftLocked(input, provisionalId),
    );
  }

  private async createOrUpdateDraftLocked(
    input: ArtifactDraftInput,
    provisionalId: string,
  ): Promise<ArtifactRecord> {
    const existing = this.get(provisionalId);
    const id = existing?.id ?? provisionalId;
    const title = input.title.trim().slice(0, 160) || existing?.title || "Untitled Artifact";
    const slug = slugify(input.slug ?? existing?.slug ?? title);
    const kind = input.kind.trim().toLowerCase() || existing?.kind || "webpage";
    const format =
      input.format?.trim().toLowerCase() ||
      existing?.format ||
      (input.markdown !== undefined && input.bodyHtml === undefined ? "markdown" : "html");
    const channelId =
      input.channelId !== undefined ? input.channelId : (existing?.channelId ?? null);
    const refreshPolicy = normalizeRefreshPolicy(input.refreshPolicy ?? existing?.refreshPolicy);
    const theme = resolveArtifactTheme(input.theme, existing?.theme);

    const nextManifest: Record<string, unknown> = {
      ...existing?.manifest,
      ...input.manifest,
      ...(input.sources !== undefined ? { sources: input.sources } : {}),
      ...(input.formulas !== undefined ? { formulas: input.formulas } : {}),
      ...(input.bodyHtml !== undefined ? { bodyHtml: input.bodyHtml } : {}),
      ...(input.markdown !== undefined ? { markdown: input.markdown } : {}),
      ...(input.data !== undefined ? { data: input.data } : {}),
    };

    const now = Date.now();
    const draftId = `draft-${newArtifactId(now).slice(4)}`;
    const prevProvenance = existing?.provenance ?? {};
    const prevJobId =
      typeof prevProvenance.schedulerJobId === "string" ? prevProvenance.schedulerJobId : null;
    const schedulerJobId = await this.syncSchedule(
      id,
      refreshPolicy,
      existing?.refreshPolicy,
      prevJobId,
    );

    const provenance: Record<string, unknown> = { ...prevProvenance };
    if (schedulerJobId) provenance.schedulerJobId = schedulerJobId;
    else delete provenance.schedulerJobId;

    this.sql.exec(
      `INSERT INTO tock_artifacts (
        id, slug, title, kind, format, channel_id, refresh_policy,
        published_version, active_draft_id, theme_json, manifest_json,
        provenance_json, last_refreshed_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        slug = excluded.slug, title = excluded.title, kind = excluded.kind, format = excluded.format,
        channel_id = excluded.channel_id, refresh_policy = excluded.refresh_policy,
        active_draft_id = excluded.active_draft_id, theme_json = excluded.theme_json,
        manifest_json = excluded.manifest_json, provenance_json = excluded.provenance_json,
        updated_at = excluded.updated_at`,
      id,
      slug,
      title,
      kind,
      format,
      channelId,
      refreshPolicy,
      existing?.publishedVersion ?? 0,
      draftId,
      JSON.stringify(theme),
      JSON.stringify(nextManifest),
      JSON.stringify(provenance),
      existing?.lastRefreshedAt ?? null,
      existing?.createdAt ?? now,
      now,
    );

    const record = this.get(id)!;
    this.writeDraftToWorkspace(record, draftId);
    this.onChange?.({ action: "upsert", id: record.id, channelId: record.channelId });
    return record;
  }

  async updateTheme(id: string, themePatch: ArtifactThemePatch): Promise<ArtifactRecord> {
    return this.withArtifactLock(id, async () => {
      const existing = this.get(id);
      if (!existing) throw new Error(`artifact_not_found:${id}`);
      const nextTheme = resolveArtifactTheme(themePatch, existing.theme);
      const now = Date.now();

      if (existing.publishedVersion > 0) {
        // Compile from the PUBLISHED version's stored manifest — never the
        // unpublished draft manifest sitting on the artifact row.
        const published = this.getVersion(id, existing.publishedVersion);
        if (!published) {
          throw new Error(`artifact_version_not_found:${id}:${existing.publishedVersion}`);
        }
        const { html, manifestHash } = await this.compileAndHash(
          existing,
          nextTheme,
          published.manifest,
        );
        const nextProvenance = { ...existing.provenance, lastPublishedHash: manifestHash };
        this.runAtomic(() => {
          this.sql.exec(
            `UPDATE tock_artifact_versions SET theme_json = ?, html = ?, provenance_json = ?, manifest_hash = ? WHERE artifact_id = ? AND version = ?`,
            JSON.stringify(nextTheme),
            html,
            JSON.stringify(nextProvenance),
            manifestHash,
            existing.id,
            existing.publishedVersion,
          );
          this.sql.exec(
            `UPDATE tock_artifacts SET theme_json = ?, provenance_json = ?, updated_at = ? WHERE id = ?`,
            JSON.stringify(nextTheme),
            JSON.stringify(nextProvenance),
            now,
            existing.id,
          );
        });
        const updated = this.get(id)!;
        this.writePublishedToWorkspace(updated, html);
        this.onChange?.({ action: "upsert", id: updated.id, channelId: updated.channelId });
        return updated;
      }

      this.sql.exec(
        `UPDATE tock_artifacts SET theme_json = ?, updated_at = ? WHERE id = ?`,
        JSON.stringify(nextTheme),
        now,
        existing.id,
      );
      const updated = this.get(id)!;
      if (updated.activeDraftId) this.writeDraftToWorkspace(updated, updated.activeDraftId);
      this.onChange?.({ action: "upsert", id: updated.id, channelId: updated.channelId });
      return updated;
    });
  }

  async publish(
    id: string,
    summary = "",
    runFormulaFn?: ArtifactFormulaRunner,
  ): Promise<ArtifactVersion> {
    return this.withArtifactLock(id, async () => this.publishLocked(id, summary, runFormulaFn));
  }

  private async publishLocked(
    id: string,
    summary = "",
    runFormulaFn?: ArtifactFormulaRunner,
  ): Promise<ArtifactVersion> {
    const existing = this.get(id);
    if (!existing) throw new Error(`artifact_not_found:${id}`);
    const now = Date.now();

    let resolvedManifest = existing.manifest;
    const sources = Array.isArray(existing.manifest.sources)
      ? (existing.manifest.sources as ArtifactSourceSpec[])
      : [];
    const formulas = Array.isArray(existing.manifest.formulas)
      ? (existing.manifest.formulas as ArtifactFormulaSpec[])
      : [];
    if (formulas.length > 0 && !runFormulaFn) {
      throw new Error("artifact_formula_runner_required");
    }
    if (sources.length > 0 || (formulas.length > 0 && runFormulaFn)) {
      const sourceData = await this.evaluateSources(sources);
      const computedData =
        formulas.length > 0 && runFormulaFn
          ? await this.evaluateFormulas(existing, formulas, sourceData, runFormulaFn)
          : {};
      const prevData = isRecord(existing.manifest.data) ? existing.manifest.data : {};
      resolvedManifest = {
        ...existing.manifest,
        data: { ...prevData, ...sourceData, ...computedData },
      };
    }

    const { html, manifestHash } = await this.compileAndHash(
      existing,
      existing.theme,
      resolvedManifest,
    );
    const nextVersion = existing.publishedVersion + 1;
    const nextProvenance = { ...existing.provenance, lastPublishedHash: manifestHash };

    this.runAtomic(() => {
      this.insertVersionRow(
        existing.id,
        nextVersion,
        summary.trim().slice(0, 500),
        resolvedManifest,
        existing.theme,
        html,
        nextProvenance,
        manifestHash,
        now,
      );
      this.sql.exec(
        `UPDATE tock_artifacts SET manifest_json = ?, published_version = ?, active_draft_id = NULL, provenance_json = ?, last_refreshed_at = ?, updated_at = ? WHERE id = ?`,
        JSON.stringify(resolvedManifest),
        nextVersion,
        JSON.stringify(nextProvenance),
        now,
        now,
        existing.id,
      );
    });

    const updated = this.get(id)!;
    this.writePublishedToWorkspace(updated, html);
    this.onChange?.({ action: "upsert", id: updated.id, channelId: updated.channelId });
    return this.getVersion(id, nextVersion)!;
  }

  listVersions(id: string, opts?: number | { readonly limit?: number }): ArtifactVersion[] {
    const limit = clampArtifactLimit(typeof opts === "number" ? opts : opts?.limit);
    return this.sql
      .exec(
        `SELECT ${VERSION_COLUMNS} FROM tock_artifact_versions WHERE artifact_id = ? ORDER BY version DESC LIMIT ?`,
        id,
        limit,
      )
      .toArray()
      .map((r) => this.mapVersionRow(r));
  }

  getVersion(id: string, version: number): ArtifactVersion | undefined {
    const row = this.sql
      .exec(
        `SELECT ${VERSION_COLUMNS} FROM tock_artifact_versions WHERE artifact_id = ? AND version = ?`,
        id,
        version,
      )
      .toArray()[0];
    return row ? this.mapVersionRow(row) : undefined;
  }

  async rollback(id: string, version: number): Promise<ArtifactVersion> {
    return this.withArtifactLock(id, async () => this.rollbackLocked(id, version));
  }

  private async rollbackLocked(id: string, version: number): Promise<ArtifactVersion> {
    const existing = this.get(id);
    if (!existing) throw new Error(`artifact_not_found:${id}`);
    const target = this.getVersion(id, version);
    if (!target) throw new Error(`artifact_version_not_found:${id}:${version}`);

    const now = Date.now();
    const nextVersion = existing.publishedVersion + 1;
    const schedulerJobId =
      typeof existing.provenance.schedulerJobId === "string"
        ? existing.provenance.schedulerJobId
        : undefined;
    const nextProvenance: Record<string, unknown> = {
      ...target.provenance,
      ...(schedulerJobId ? { schedulerJobId } : {}),
      rolledBackFromVersion: version,
      lastPublishedHash: target.manifestHash,
    };

    this.runAtomic(() => {
      this.insertVersionRow(
        existing.id,
        nextVersion,
        `Rollback to v${version}`,
        target.manifest,
        target.theme,
        target.html,
        nextProvenance,
        target.manifestHash,
        now,
      );
      this.sql.exec(
        `UPDATE tock_artifacts SET manifest_json = ?, theme_json = ?, provenance_json = ?, published_version = ?, active_draft_id = NULL, updated_at = ? WHERE id = ?`,
        JSON.stringify(target.manifest),
        JSON.stringify(target.theme),
        JSON.stringify(nextProvenance),
        nextVersion,
        now,
        existing.id,
      );
    });

    const updated = this.get(id)!;
    this.writePublishedToWorkspace(updated, target.html);
    this.onChange?.({ action: "upsert", id: updated.id, channelId: updated.channelId });
    return this.getVersion(id, nextVersion)!;
  }

  hasRefreshableLogic(artifact: ArtifactRecord): boolean {
    const sources = Array.isArray(artifact.manifest.sources) ? artifact.manifest.sources : [];
    const formulas = Array.isArray(artifact.manifest.formulas) ? artifact.manifest.formulas : [];
    return sources.length > 0 || formulas.length > 0;
  }

  isStale(artifact: ArtifactRecord, now = Date.now()): boolean {
    if (!this.hasRefreshableLogic(artifact)) return false;
    const customTtl =
      typeof artifact.manifest.staleAfterMs === "number" &&
      Number.isFinite(artifact.manifest.staleAfterMs)
        ? Math.max(1_000, artifact.manifest.staleAfterMs)
        : DEFAULT_ON_VISIT_STALE_MS;
    return now - (artifact.lastRefreshedAt ?? artifact.updatedAt) >= customTtl;
  }

  async refresh(id: string, runFormulaFn?: ArtifactFormulaRunner): Promise<ArtifactRefreshResult> {
    return this.withArtifactLock(id, async () => this.refreshLocked(id, runFormulaFn));
  }

  private async refreshLocked(
    id: string,
    runFormulaFn?: ArtifactFormulaRunner,
  ): Promise<ArtifactRefreshResult> {
    const existing = this.get(id);
    if (!existing) throw new Error(`artifact_not_found:${id}`);

    const now = Date.now();
    const sourceData = await this.evaluateSources(
      Array.isArray(existing.manifest.sources)
        ? (existing.manifest.sources as ArtifactSourceSpec[])
        : [],
    );
    const computedData = await this.evaluateFormulas(
      existing,
      Array.isArray(existing.manifest.formulas)
        ? (existing.manifest.formulas as ArtifactFormulaSpec[])
        : [],
      sourceData,
      runFormulaFn,
    );

    const prevData = isRecord(existing.manifest.data) ? existing.manifest.data : {};
    const nextManifest: Record<string, unknown> = {
      ...existing.manifest,
      data: { ...prevData, ...sourceData, ...computedData },
    };

    const nextHash = await computeArtifactHash({
      title: existing.title,
      kind: existing.kind,
      format: existing.format,
      theme: existing.theme,
      manifest: nextManifest,
    });

    const latestVersion =
      existing.publishedVersion > 0 ? this.getVersion(id, existing.publishedVersion) : undefined;
    const previousHash =
      latestVersion?.manifestHash ??
      (typeof existing.provenance.lastPublishedHash === "string"
        ? existing.provenance.lastPublishedHash
        : typeof existing.provenance.lastDataHash === "string"
          ? existing.provenance.lastDataHash
          : await computeArtifactHash(existing));

    if (nextHash === previousHash) {
      // Unchanged data still counts as refreshed: bump last_refreshed_at so
      // isStale() clears instead of re-evaluating on every visit.
      this.sql.exec(
        `UPDATE tock_artifacts SET last_refreshed_at = ? WHERE id = ?`,
        now,
        existing.id,
      );
      return {
        artifactId: id,
        changed: false,
        skipped: true,
        version: existing.publishedVersion,
        hash: nextHash,
        refreshedAt: now,
      };
    }

    const nextProvenance: Record<string, unknown> = {
      ...existing.provenance,
      lastDataHash: nextHash,
      refreshCount: Number(existing.provenance.refreshCount ?? 0) + 1,
    };

    if (existing.publishedVersion > 0) {
      const html = compileArtifactHtml({ ...existing, manifest: nextManifest });
      const nextVersion = existing.publishedVersion + 1;
      nextProvenance.lastPublishedHash = nextHash;
      this.runAtomic(() => {
        this.insertVersionRow(
          existing.id,
          nextVersion,
          "Refreshed data",
          nextManifest,
          existing.theme,
          html,
          nextProvenance,
          nextHash,
          now,
        );
        this.sql.exec(
          `UPDATE tock_artifacts SET manifest_json = ?, provenance_json = ?, published_version = ?, last_refreshed_at = ?, updated_at = ? WHERE id = ?`,
          JSON.stringify(nextManifest),
          JSON.stringify(nextProvenance),
          nextVersion,
          now,
          now,
          existing.id,
        );
      });
      this.writePublishedToWorkspace(this.get(id)!, html);
      this.onChange?.({ action: "upsert", id, channelId: existing.channelId });
      return {
        artifactId: id,
        changed: true,
        skipped: false,
        version: nextVersion,
        hash: nextHash,
        refreshedAt: now,
      };
    }

    this.sql.exec(
      `UPDATE tock_artifacts SET manifest_json = ?, provenance_json = ?, last_refreshed_at = ?, updated_at = ? WHERE id = ?`,
      JSON.stringify(nextManifest),
      JSON.stringify(nextProvenance),
      now,
      now,
      existing.id,
    );
    const updated = this.get(id)!;
    if (updated.activeDraftId) this.writeDraftToWorkspace(updated, updated.activeDraftId);
    this.onChange?.({ action: "upsert", id, channelId: updated.channelId });
    return {
      artifactId: id,
      changed: true,
      skipped: false,
      version: 0,
      hash: nextHash,
      refreshedAt: now,
    };
  }

  async delete(id: string): Promise<boolean> {
    return this.withArtifactLock(id, async () => this.deleteLocked(id));
  }

  private async deleteLocked(id: string): Promise<boolean> {
    const existing = this.get(id);
    if (!existing) return false;
    const jobId =
      typeof existing.provenance.schedulerJobId === "string"
        ? existing.provenance.schedulerJobId
        : null;
    if (jobId && this.scheduler) await this.scheduler.cancel(jobId);
    let deleted = false;
    this.runAtomic(() => {
      this.sql.exec(`DELETE FROM tock_artifact_versions WHERE artifact_id = ?`, id);
      deleted = deleteReturningChanged(this.sql, `DELETE FROM tock_artifacts WHERE id = ?`, id);
    });
    if (deleted && this.workspace) {
      const dir = artifactWorkspaceDir(existing.channelId, existing.slug, existing.id);
      const prefix = `${dir}/`;
      for (const entry of this.workspace.list("/workspace/channels")) {
        if (entry.path === dir || entry.path.startsWith(prefix)) {
          this.workspace.delete(entry.path);
        }
      }
    }
    if (deleted) this.onChange?.({ action: "delete", id, channelId: existing.channelId });
    return deleted;
  }

  private async evaluateSources(
    sources: readonly ArtifactSourceSpec[],
  ): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    for (const source of sources) {
      if (!source || typeof source.id !== "string" || !source.id) continue;
      if (source.kind === "inline") {
        out[source.id] = source.data;
      } else if (source.kind === "workspace" && source.path) {
        const raw = this.workspace?.read(source.path) ?? null;
        if (raw !== null) {
          try {
            out[source.id] = JSON.parse(raw);
          } catch {
            out[source.id] = raw;
          }
        }
      } else if (source.kind === "http" && source.url) {
        const checked = publicUrl(source.url);
        if (!checked) throw new Error(`artifact_source_disallowed_url:${source.id}`);
        const res = await this.fetchFn(checked.href, {
          method: "GET",
          ...(source.headers ? { headers: source.headers } : {}),
        });
        if (!res.ok) throw new Error(`artifact_source_http_${res.status}:${source.id}`);
        const bytes = await readCapped(res.body, MAX_SOURCE_HTTP_BYTES);
        if (bytes === null) throw new Error(`artifact_source_too_large:${source.id}`);
        const text = new TextDecoder().decode(bytes);
        if ((res.headers.get("content-type") ?? "").includes("json")) {
          out[source.id] = JSON.parse(text);
        } else {
          try {
            out[source.id] = JSON.parse(text);
          } catch {
            out[source.id] = text;
          }
        }
      }
    }
    return out;
  }

  private async evaluateFormulas(
    artifact: ArtifactRecord,
    formulas: readonly ArtifactFormulaSpec[],
    sourceData: Record<string, unknown>,
    runFormulaFn?: ArtifactFormulaRunner,
  ): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    for (const formula of formulas) {
      if (
        !formula ||
        typeof formula.id !== "string" ||
        !formula.id ||
        typeof formula.code !== "string"
      )
        continue;
      if (!runFormulaFn) throw new Error(`artifact_formula_runner_required:${formula.id}`);
      out[formula.id] = await runFormulaFn(formula.code, {
        sources: sourceData,
        data: { ...sourceData, ...out },
        artifact: {
          id: artifact.id,
          slug: artifact.slug,
          title: artifact.title,
          kind: artifact.kind,
        },
      });
    }
    return out;
  }

  private async compileAndHash(
    artifact: ArtifactRecord,
    theme: ArtifactTheme,
    manifest: Record<string, unknown>,
  ): Promise<{ readonly html: string; readonly manifestHash: string }> {
    const html = compileArtifactHtml({
      id: artifact.id,
      slug: artifact.slug,
      title: artifact.title,
      kind: artifact.kind,
      format: artifact.format,
      theme,
      manifest,
    });
    const manifestHash = await computeArtifactHash({
      title: artifact.title,
      kind: artifact.kind,
      format: artifact.format,
      theme,
      manifest,
    });
    return { html, manifestHash };
  }

  private insertVersionRow(
    artifactId: string,
    version: number,
    summary: string,
    manifest: Record<string, unknown>,
    theme: ArtifactTheme,
    html: string,
    provenance: Record<string, unknown>,
    manifestHash: string,
    createdAt: number,
  ): void {
    this.sql.exec(
      `INSERT INTO tock_artifact_versions (
        artifact_id, version, summary, manifest_json, theme_json, html, provenance_json, manifest_hash, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      artifactId,
      version,
      summary,
      JSON.stringify(manifest),
      JSON.stringify(theme),
      html,
      JSON.stringify(provenance),
      manifestHash,
      createdAt,
    );
  }

  private async syncSchedule(
    artifactId: string,
    nextPolicy: ArtifactRefreshPolicy,
    prevPolicy: ArtifactRefreshPolicy | undefined,
    prevJobId: string | null,
  ): Promise<string | null> {
    if (!this.scheduler) return prevJobId;
    const nextSeconds = ARTIFACT_REFRESH_INTERVAL_SECONDS[nextPolicy];
    if (!nextSeconds) {
      if (prevJobId) await this.scheduler.cancel(prevJobId);
      return null;
    }
    if (prevPolicy === nextPolicy && prevJobId) return prevJobId;
    const job = await this.scheduler.every(nextSeconds, "refreshArtifact", { artifactId });
    if (prevJobId && prevJobId !== job.id) await this.scheduler.cancel(prevJobId);
    return job.id;
  }

  private writeDraftToWorkspace(artifact: ArtifactRecord, draftId: string): void {
    if (!this.workspace) return;
    const dir = artifactDraftDir(artifact.channelId, artifact.slug, draftId, artifact.id);
    this.workspace.write(`${dir}/manifest.json`, JSON.stringify(artifact.manifest, null, 2));
    this.workspace.write(`${dir}/theme.json`, JSON.stringify(artifact.theme, null, 2));
    if (typeof artifact.manifest.bodyHtml === "string")
      this.workspace.write(`${dir}/body.html`, artifact.manifest.bodyHtml);
    if (typeof artifact.manifest.markdown === "string")
      this.workspace.write(`${dir}/content.md`, artifact.manifest.markdown);
  }

  private writePublishedToWorkspace(artifact: ArtifactRecord, html: string): void {
    if (!this.workspace) return;
    const dir = artifactWorkspaceDir(artifact.channelId, artifact.slug, artifact.id);
    this.workspace.write(`${dir}/manifest.json`, JSON.stringify(artifact.manifest, null, 2));
    this.workspace.write(`${dir}/theme.json`, JSON.stringify(artifact.theme, null, 2));
    this.workspace.write(`${dir}/index.html`, html);
  }

  private mapArtifactRow(r: Record<string, SqlStorageValue>): ArtifactRecord {
    const rawTheme = parseJsonRecord(r.theme_json);
    const theme = resolveArtifactTheme({
      palette: typeof rawTheme.palette === "string" ? rawTheme.palette : DEFAULT_ARTIFACT_PALETTE,
      ...(rawTheme as Partial<ArtifactTheme>),
    });
    return {
      id: String(r.id),
      slug: String(r.slug),
      title: String(r.title),
      kind: String(r.kind),
      format: String(r.format),
      channelId: r.channel_id === null || r.channel_id === undefined ? null : String(r.channel_id),
      refreshPolicy: normalizeRefreshPolicy(
        typeof r.refresh_policy === "string" ? r.refresh_policy : undefined,
      ),
      publishedVersion: Number(r.published_version ?? 0),
      activeDraftId:
        r.active_draft_id === null || r.active_draft_id === undefined
          ? null
          : String(r.active_draft_id),
      theme,
      manifest: parseJsonRecord(r.manifest_json),
      provenance: parseJsonRecord(r.provenance_json),
      lastRefreshedAt:
        r.last_refreshed_at === null || r.last_refreshed_at === undefined
          ? null
          : Number(r.last_refreshed_at),
      createdAt: Number(r.created_at ?? 0),
      updatedAt: Number(r.updated_at ?? 0),
    };
  }

  private mapVersionRow(r: Record<string, SqlStorageValue>): ArtifactVersion {
    const rawTheme = parseJsonRecord(r.theme_json);
    const theme = resolveArtifactTheme({
      palette: typeof rawTheme.palette === "string" ? rawTheme.palette : DEFAULT_ARTIFACT_PALETTE,
      ...(rawTheme as Partial<ArtifactTheme>),
    });
    return {
      artifactId: String(r.artifact_id),
      version: Number(r.version),
      summary: String(r.summary ?? ""),
      manifest: parseJsonRecord(r.manifest_json),
      theme,
      html: String(r.html ?? ""),
      provenance: parseJsonRecord(r.provenance_json),
      manifestHash: String(r.manifest_hash ?? ""),
      createdAt: Number(r.created_at ?? 0),
    };
  }
}
