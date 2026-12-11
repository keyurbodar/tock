import {
  newArtifactId,
  type ArtifactRecord,
  type ArtifactRefreshPolicy,
  type ArtifactRefreshResult,
  type ArtifactTheme,
  type ArtifactThemePatch,
  type ArtifactUpdatedPayload,
  type ArtifactVersion,
} from "@kiko/protocol";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { sha256Hex } from "../lib/crypto.js";
import { deleteReturningChanged } from "../lib/sql.js";
import { DoStorage } from "../platform/DoStorage.js";
import { DoTasks } from "../platform/DoTasks.js";
import { DomainEvents } from "../platform/DomainEvents.js";
import { encodeJson } from "../platform/Json.js";
import { makeEvaluate, type ArtifactFormulaFailed, type ArtifactSourceFailed, type FormulaRunner } from "./artifact-evaluate.js";
import {
  ARTIFACT_COLUMNS,
  artifactWorkspaceDir,
  draftMirror,
  hashMaterial,
  hasRefreshableLogic,
  isStale,
  mapArtifactRow,
  mapVersionRow,
  normalizeRefreshPolicy,
  publishedMirror,
  REFRESH_INTERVAL_SECONDS,
  resolveArtifactTheme,
  slugify,
  VERSION_COLUMNS,
  type ArtifactDraftInput,
  type HashInput,
  type MirrorFile,
} from "./artifact-model.js";
import { Workspace } from "./Workspace.js";

const LIST_LIMIT = 200;

/** No artifact, or no such version of it. */
export class ArtifactNotFound extends Schema.TaggedError<ArtifactNotFound>()("ArtifactNotFound", {
  id: Schema.String,
  version: Schema.optional(Schema.Number),
}) {
  override get message(): string {
    return this.version === undefined
      ? `artifact_not_found:${this.id}`
      : `artifact_version_not_found:${this.id}:${this.version}`;
  }
}

export type ArtifactEvaluationError = ArtifactNotFound | ArtifactSourceFailed | ArtifactFormulaFailed;

export interface RenderedArtifact {
  readonly html: string;
  readonly version: number;
  readonly manifestHash: string;
}

export interface PublishedArtifact {
  readonly version: ArtifactVersion;
  readonly artifact: ArtifactRecord;
}

/**
 * Versioned, themeable pages compiled from a manifest of sources and formulas, served at /api/artifacts and mirrored
 * into the channel's workspace. Every change announces `artifact.updated` and `domain.changed`.
 */
export class Artifacts extends Context.Service<
  Artifacts,
  {
    readonly list: (channelId?: string) => Effect.Effect<ArtifactRecord[]>;
    readonly get: (id: string) => Effect.Effect<ArtifactRecord | undefined>;
    readonly createOrUpdateDraft: (input: ArtifactDraftInput) => Effect.Effect<ArtifactRecord>;
    readonly updateTheme: (id: string, patch: ArtifactThemePatch) => Effect.Effect<ArtifactRecord, ArtifactNotFound>;
    readonly publish: (
      id: string,
      summary: string,
      runFormula: FormulaRunner,
    ) => Effect.Effect<PublishedArtifact, ArtifactEvaluationError>;
    readonly listVersions: (id: string) => Effect.Effect<ArtifactVersion[]>;
    readonly getVersion: (id: string, version: number) => Effect.Effect<ArtifactVersion | undefined>;
    readonly rollback: (id: string, version: number) => Effect.Effect<PublishedArtifact, ArtifactNotFound>;
    readonly refresh: (id: string, runFormula: FormulaRunner) => Effect.Effect<ArtifactRefreshResult, ArtifactEvaluationError>;
    readonly delete: (id: string) => Effect.Effect<boolean>;
    /** A pinned version, or the latest one after an on-visit refresh when its data is stale; null when unpublished. */
    readonly render: (
      id: string,
      version: number | undefined,
      runFormula: FormulaRunner,
    ) => Effect.Effect<RenderedArtifact | null>;
  }
>()("@kiko/server/files/Artifacts") {}

interface VersionRow {
  readonly artifactId: string;
  readonly version: number;
  readonly summary: string;
  readonly manifestJson: string;
  readonly themeJson: string;
  readonly html: string;
  readonly provenanceJson: string;
  readonly manifestHash: string;
  readonly createdAt: number;
}

type UpdateAction = Exclude<ArtifactUpdatedPayload["action"], "draft" | "delete">;

const stringField = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

const rendered = (version: ArtifactVersion): RenderedArtifact => ({
  html: version.html,
  version: version.version,
  manifestHash: version.manifestHash,
});

const make = Effect.gen(function* () {
  const { sql, storage } = yield* DoStorage;
  const tasks = yield* DoTasks;
  const events = yield* DomainEvents;
  const workspace = yield* Workspace;
  const evaluate = yield* makeEvaluate;
  const renderer = yield* Effect.cached(Effect.promise(() => import("./artifact-render.js")));
  const locks = new Map<string, Semaphore.Semaphore>();

  /** Runs one artifact's mutations one at a time, so concurrent publishes and refreshes never share a version number. */
  const serialized =
    (id: string) =>
    <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E> =>
      Effect.suspend(() => {
        let lock = locks.get(id);
        if (!lock) {
          lock = Semaphore.makeUnsafe(1);
          locks.set(id, lock);
        }
        return lock.withPermit(effect);
      });

  const get = Effect.fn("Artifacts.get")((id: string) =>
    Effect.sync(() => {
      const row = sql.exec(`SELECT ${ARTIFACT_COLUMNS} FROM tock_artifacts WHERE id = ?`, id).toArray()[0];
      return row ? mapArtifactRow(row) : undefined;
    }),
  );

  const list = Effect.fn("Artifacts.list")((channelId?: string) =>
    Effect.sync(() =>
      (channelId
        ? sql.exec(
            `SELECT ${ARTIFACT_COLUMNS} FROM tock_artifacts WHERE channel_id = ? ORDER BY updated_at DESC, id DESC LIMIT ?`,
            channelId,
            LIST_LIMIT,
          )
        : sql.exec(`SELECT ${ARTIFACT_COLUMNS} FROM tock_artifacts ORDER BY updated_at DESC, id DESC LIMIT ?`, LIST_LIMIT)
      )
        .toArray()
        .map(mapArtifactRow),
    ),
  );

  const getVersion = Effect.fn("Artifacts.getVersion")((id: string, version: number) =>
    Effect.sync(() => {
      const row = sql
        .exec(`SELECT ${VERSION_COLUMNS} FROM tock_artifact_versions WHERE artifact_id = ? AND version = ?`, id, version)
        .toArray()[0];
      return row ? mapVersionRow(row) : undefined;
    }),
  );

  const listVersions = Effect.fn("Artifacts.listVersions")((id: string) =>
    Effect.sync(() =>
      sql
        .exec(
          `SELECT ${VERSION_COLUMNS} FROM tock_artifact_versions WHERE artifact_id = ? ORDER BY version DESC LIMIT ?`,
          id,
          LIST_LIMIT,
        )
        .toArray()
        .map(mapVersionRow),
    ),
  );

  const found = Effect.fnUntraced(function* (id: string) {
    const artifact = yield* get(id);
    if (!artifact) return yield* new ArtifactNotFound({ id });
    return artifact;
  });

  const versionOf = Effect.fnUntraced(function* (id: string, version: number) {
    const row = yield* getVersion(id, version);
    if (!row) return yield* new ArtifactNotFound({ id, version });
    return row;
  });

  const insertVersionRow = (row: VersionRow) =>
    sql.exec(
      `INSERT INTO tock_artifact_versions (
        artifact_id, version, summary, manifest_json, theme_json, html, provenance_json, manifest_hash, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      row.artifactId,
      row.version,
      row.summary,
      row.manifestJson,
      row.themeJson,
      row.html,
      row.provenanceJson,
      row.manifestHash,
      row.createdAt,
    );

  /** The workspace copy is derived from SQLite, which already committed; a failed mirror write is logged, not raised. */
  const mirror = (files: readonly MirrorFile[]) =>
    Effect.forEach(files, (file) => workspace.write(file.path, file.content), { discard: true }).pipe(
      Effect.tapError((error) => Effect.logWarning("artifact_mirror_failed", { error: error.message })),
      Effect.ignore,
    );

  const settled = Effect.fnUntraced(function* (action: UpdateAction, artifact: ArtifactRecord) {
    yield* events.changed("artifacts", { action: "upsert", id: artifact.id, channelId: artifact.channelId });
    yield* events.announce("artifact.updated", {
      artifactId: artifact.id,
      action,
      channelId: artifact.channelId,
      publishedVersion: artifact.publishedVersion,
      artifact,
    });
    return artifact;
  });

  const hashOf = (input: HashInput) => Effect.promise(() => sha256Hex(hashMaterial(input)));

  const compile = Effect.fnUntraced(function* (
    artifact: ArtifactRecord,
    theme: ArtifactTheme,
    manifest: Record<string, unknown>,
  ) {
    const { compileArtifactHtml } = yield* renderer;
    const html = compileArtifactHtml({ ...artifact, theme, manifest });
    return { html, manifestHash: yield* hashOf({ ...artifact, theme, manifest }) };
  });

  const syncSchedule = Effect.fnUntraced(function* (
    artifactId: string,
    next: ArtifactRefreshPolicy,
    prev: ArtifactRefreshPolicy | undefined,
    prevJobId: string | null,
  ) {
    const seconds = REFRESH_INTERVAL_SECONDS[next];
    if (!seconds) {
      if (prevJobId) yield* tasks.cancel(prevJobId);
      return null;
    }
    if (prev === next && prevJobId) return prevJobId;
    const job = yield* tasks.every(seconds, "refreshArtifact", { artifactId });
    if (prevJobId && prevJobId !== job.id) yield* tasks.cancel(prevJobId);
    return job.id;
  });

  const writeDraft = Effect.fnUntraced(function* (input: ArtifactDraftInput, provisionalId: string) {
    const now = yield* Clock.currentTimeMillis;
    const existing = yield* get(provisionalId);
    const id = existing?.id ?? provisionalId;
    const title = input.title.trim().slice(0, 160) || existing?.title || "Untitled Artifact";
    const refreshPolicy = normalizeRefreshPolicy(input.refreshPolicy ?? existing?.refreshPolicy);
    const manifest: Record<string, unknown> = {
      ...existing?.manifest,
      ...input.manifest,
      ...(input.sources !== undefined ? { sources: input.sources } : {}),
      ...(input.formulas !== undefined ? { formulas: input.formulas } : {}),
      ...(input.bodyHtml !== undefined ? { bodyHtml: input.bodyHtml } : {}),
      ...(input.markdown !== undefined ? { markdown: input.markdown } : {}),
      ...(input.data !== undefined ? { data: input.data } : {}),
    };
    const { schedulerJobId: prevJobId, ...provenance } = existing?.provenance ?? {};
    const jobId = yield* syncSchedule(id, refreshPolicy, existing?.refreshPolicy, stringField(prevJobId) ?? null);
    const draftId = `draft-${newArtifactId(now).slice(4)}`;
    sql.exec(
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
      slugify(input.slug ?? existing?.slug ?? title),
      title,
      input.kind.trim().toLowerCase() || existing?.kind || "webpage",
      input.format?.trim().toLowerCase() ||
        existing?.format ||
        (input.markdown !== undefined && input.bodyHtml === undefined ? "markdown" : "html"),
      input.channelId !== undefined ? input.channelId : (existing?.channelId ?? null),
      refreshPolicy,
      existing?.publishedVersion ?? 0,
      draftId,
      yield* encodeJson(resolveArtifactTheme(input.theme, existing?.theme)),
      yield* encodeJson(manifest),
      yield* encodeJson(jobId ? { ...provenance, schedulerJobId: jobId } : provenance),
      existing?.lastRefreshedAt ?? null,
      existing?.createdAt ?? now,
      now,
    );
    const record = yield* Effect.orDie(found(id));
    yield* mirror(draftMirror(record, draftId));
    yield* events.changed("artifacts", { action: "upsert", id: record.id, channelId: record.channelId });
    return record;
  });

  const createOrUpdateDraft = Effect.fn("Artifacts.createOrUpdateDraft")(function* (input: ArtifactDraftInput) {
    // A caller-supplied id is kept; one is minted only when absent.
    const provisionalId = input.id?.trim().slice(0, 64) || newArtifactId(yield* Clock.currentTimeMillis);
    return yield* serialized(provisionalId)(writeDraft(input, provisionalId));
  });

  const themeLocked = Effect.fnUntraced(function* (id: string, patch: ArtifactThemePatch) {
    const existing = yield* found(id);
    const theme = resolveArtifactTheme(patch, existing.theme);
    const themeJson = yield* encodeJson(theme);
    const now = yield* Clock.currentTimeMillis;
    if (existing.publishedVersion === 0) {
      sql.exec(`UPDATE tock_artifacts SET theme_json = ?, updated_at = ? WHERE id = ?`, themeJson, now, id);
      const updated = yield* Effect.orDie(found(id));
      if (updated.activeDraftId) yield* mirror(draftMirror(updated, updated.activeDraftId));
      return yield* settled("theme", updated);
    }
    // Recompile the published version's own manifest, never the unpublished draft on the artifact row.
    const published = yield* versionOf(id, existing.publishedVersion);
    const { html, manifestHash } = yield* compile(existing, theme, published.manifest);
    const provenanceJson = yield* encodeJson({ ...existing.provenance, lastPublishedHash: manifestHash });
    storage.transactionSync(() => {
      sql.exec(
        `UPDATE tock_artifact_versions SET theme_json = ?, html = ?, provenance_json = ?, manifest_hash = ? WHERE artifact_id = ? AND version = ?`,
        themeJson,
        html,
        provenanceJson,
        manifestHash,
        id,
        existing.publishedVersion,
      );
      sql.exec(
        `UPDATE tock_artifacts SET theme_json = ?, provenance_json = ?, updated_at = ? WHERE id = ?`,
        themeJson,
        provenanceJson,
        now,
        id,
      );
    });
    const updated = yield* Effect.orDie(found(id));
    yield* mirror(publishedMirror(updated, html));
    return yield* settled("theme", updated);
  });

  const updateTheme = Effect.fn("Artifacts.updateTheme")(function* (id: string, patch: ArtifactThemePatch) {
    return yield* serialized(id)(themeLocked(id, patch));
  });

  const publishLocked = Effect.fnUntraced(function* (id: string, summary: string, runFormula: FormulaRunner) {
    const existing = yield* found(id);
    const manifest = hasRefreshableLogic(existing) ? yield* evaluate(existing, runFormula) : existing.manifest;
    const { html, manifestHash } = yield* compile(existing, existing.theme, manifest);
    const now = yield* Clock.currentTimeMillis;
    const version = existing.publishedVersion + 1;
    const manifestJson = yield* encodeJson(manifest);
    const themeJson = yield* encodeJson(existing.theme);
    const provenanceJson = yield* encodeJson({ ...existing.provenance, lastPublishedHash: manifestHash });
    storage.transactionSync(() => {
      insertVersionRow({
        artifactId: id,
        version,
        summary: summary.trim().slice(0, 500),
        manifestJson,
        themeJson,
        html,
        provenanceJson,
        manifestHash,
        createdAt: now,
      });
      sql.exec(
        `UPDATE tock_artifacts SET manifest_json = ?, published_version = ?, active_draft_id = NULL, provenance_json = ?, last_refreshed_at = ?, updated_at = ? WHERE id = ?`,
        manifestJson,
        version,
        provenanceJson,
        now,
        now,
        id,
      );
    });
    const artifact = yield* Effect.orDie(found(id));
    yield* mirror(publishedMirror(artifact, html));
    yield* settled("publish", artifact);
    return { version: yield* Effect.orDie(versionOf(id, version)), artifact };
  });

  const publish = Effect.fn("Artifacts.publish")(function* (id: string, summary: string, runFormula: FormulaRunner) {
    return yield* serialized(id)(publishLocked(id, summary, runFormula));
  });

  const rollbackLocked = Effect.fnUntraced(function* (id: string, version: number) {
    const existing = yield* found(id);
    const target = yield* versionOf(id, version);
    const now = yield* Clock.currentTimeMillis;
    const next = existing.publishedVersion + 1;
    const schedulerJobId = stringField(existing.provenance.schedulerJobId);
    const manifestJson = yield* encodeJson(target.manifest);
    const themeJson = yield* encodeJson(target.theme);
    const provenanceJson = yield* encodeJson({
      ...target.provenance,
      ...(schedulerJobId ? { schedulerJobId } : {}),
      rolledBackFromVersion: version,
      lastPublishedHash: target.manifestHash,
    });
    storage.transactionSync(() => {
      insertVersionRow({
        artifactId: id,
        version: next,
        summary: `Rollback to v${version}`,
        manifestJson,
        themeJson,
        html: target.html,
        provenanceJson,
        manifestHash: target.manifestHash,
        createdAt: now,
      });
      sql.exec(
        `UPDATE tock_artifacts SET manifest_json = ?, theme_json = ?, provenance_json = ?, published_version = ?, active_draft_id = NULL, updated_at = ? WHERE id = ?`,
        manifestJson,
        themeJson,
        provenanceJson,
        next,
        now,
        id,
      );
    });
    const artifact = yield* Effect.orDie(found(id));
    yield* mirror(publishedMirror(artifact, target.html));
    yield* settled("rollback", artifact);
    return { version: yield* Effect.orDie(versionOf(id, next)), artifact };
  });

  const rollback = Effect.fn("Artifacts.rollback")(function* (id: string, version: number) {
    return yield* serialized(id)(rollbackLocked(id, version));
  });

  const refreshLocked = Effect.fnUntraced(function* (id: string, runFormula: FormulaRunner) {
    const existing = yield* found(id);
    const manifest = yield* evaluate(existing, runFormula);
    const now = yield* Clock.currentTimeMillis;
    const hash = yield* hashOf({ ...existing, manifest });
    const latest = existing.publishedVersion > 0 ? yield* getVersion(id, existing.publishedVersion) : undefined;
    const previousHash =
      latest?.manifestHash ??
      stringField(existing.provenance.lastPublishedHash) ??
      stringField(existing.provenance.lastDataHash) ??
      (yield* hashOf(existing));
    if (hash === previousHash) {
      // Unchanged data writes nothing, except that a stale on-visit artifact records the check so the next view
      // serves without evaluating again.
      if (existing.refreshPolicy === "on-visit" && isStale(existing, now)) {
        sql.exec(`UPDATE tock_artifacts SET last_refreshed_at = ? WHERE id = ?`, now, id);
      }
      return { artifactId: id, changed: false, skipped: true, version: existing.publishedVersion, hash, refreshedAt: now };
    }
    const provenance = {
      ...existing.provenance,
      lastDataHash: hash,
      refreshCount: Number(existing.provenance.refreshCount ?? 0) + 1,
    };
    const manifestJson = yield* encodeJson(manifest);
    if (existing.publishedVersion === 0) {
      sql.exec(
        `UPDATE tock_artifacts SET manifest_json = ?, provenance_json = ?, last_refreshed_at = ?, updated_at = ? WHERE id = ?`,
        manifestJson,
        yield* encodeJson(provenance),
        now,
        now,
        id,
      );
      const artifact = yield* Effect.orDie(found(id));
      if (artifact.activeDraftId) yield* mirror(draftMirror(artifact, artifact.activeDraftId));
      yield* settled("refresh", artifact);
      return { artifactId: id, changed: true, skipped: false, version: 0, hash, refreshedAt: now };
    }
    const { compileArtifactHtml } = yield* renderer;
    const html = compileArtifactHtml({ ...existing, manifest });
    const version = existing.publishedVersion + 1;
    const themeJson = yield* encodeJson(existing.theme);
    const provenanceJson = yield* encodeJson({ ...provenance, lastPublishedHash: hash });
    storage.transactionSync(() => {
      insertVersionRow({
        artifactId: id,
        version,
        summary: "Refreshed data",
        manifestJson,
        themeJson,
        html,
        provenanceJson,
        manifestHash: hash,
        createdAt: now,
      });
      sql.exec(
        `UPDATE tock_artifacts SET manifest_json = ?, provenance_json = ?, published_version = ?, last_refreshed_at = ?, updated_at = ? WHERE id = ?`,
        manifestJson,
        provenanceJson,
        version,
        now,
        now,
        id,
      );
    });
    const artifact = yield* Effect.orDie(found(id));
    yield* mirror(publishedMirror(artifact, html));
    yield* settled("refresh", artifact);
    return { artifactId: id, changed: true, skipped: false, version, hash, refreshedAt: now };
  });

  const refresh = Effect.fn("Artifacts.refresh")(function* (id: string, runFormula: FormulaRunner) {
    return yield* serialized(id)(refreshLocked(id, runFormula));
  });

  const deleteLocked = Effect.fnUntraced(function* (id: string) {
    const existing = yield* get(id);
    if (!existing) return false;
    const jobId = stringField(existing.provenance.schedulerJobId);
    if (jobId) yield* tasks.cancel(jobId);
    const deleted = storage.transactionSync(() => {
      sql.exec(`DELETE FROM tock_artifact_versions WHERE artifact_id = ?`, id);
      return deleteReturningChanged(sql, `DELETE FROM tock_artifacts WHERE id = ?`, id);
    });
    if (!deleted) return false;
    yield* workspace.delete(artifactWorkspaceDir(existing), { recursive: true }).pipe(
      Effect.tapError((error) => Effect.logWarning("artifact_mirror_delete_failed", { error: error.message })),
      Effect.ignore,
    );
    yield* events.changed("artifacts", { action: "delete", id, channelId: existing.channelId });
    yield* events.announce("artifact.updated", {
      artifactId: id,
      action: "delete",
      channelId: existing.channelId,
      artifact: null,
    });
    return true;
  });

  const remove = Effect.fn("Artifacts.delete")(function* (id: string) {
    return yield* serialized(id)(deleteLocked(id));
  });

  const render = Effect.fn("Artifacts.render")(function* (
    id: string,
    version: number | undefined,
    runFormula: FormulaRunner,
  ) {
    if (version !== undefined) {
      const pinned = yield* getVersion(id, version);
      return pinned ? rendered(pinned) : null;
    }
    const artifact = yield* get(id);
    if (!artifact || artifact.publishedVersion <= 0) return null;
    let current = artifact;
    if (artifact.refreshPolicy === "on-visit" && isStale(artifact, yield* Clock.currentTimeMillis)) {
      // A failed refresh still serves the last good version.
      yield* refresh(id, runFormula).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning(`on-visit artifact refresh failed for ${id}`, Cause.squash(cause)),
        ),
      );
      current = (yield* get(id)) ?? artifact;
    }
    const latest = yield* getVersion(id, current.publishedVersion);
    return latest ? rendered(latest) : null;
  });

  return Artifacts.of({
    list,
    get,
    createOrUpdateDraft,
    updateTheme,
    publish,
    listVersions,
    getVersion,
    rollback,
    refresh,
    delete: remove,
    render,
  });
});

export const layer = Layer.effect(Artifacts, make);
