import { DEFAULT_PALETTE_ID } from "@kiko/artifacts/theme";
import {
  ARTIFACT_REFRESH_POLICIES,
  MAIN_THREAD_ID,
  type ArtifactRecord,
  type ArtifactRefreshPolicy,
  type ArtifactTheme,
  type ArtifactThemePatch,
  type ArtifactVersion,
} from "@kiko/protocol";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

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

/** Seconds between scheduled refreshes; a policy without an entry schedules nothing. */
export const REFRESH_INTERVAL_SECONDS: Readonly<Partial<Record<ArtifactRefreshPolicy, number>>> = {
  "5m": 5 * 60,
  "1h": 60 * 60,
  "1d": 24 * 60 * 60,
  "1w": 7 * 24 * 60 * 60,
};

const DEFAULT_ON_VISIT_STALE_MS = 5 * 60 * 1000;

export const ARTIFACT_COLUMNS =
  "id, slug, title, kind, format, channel_id, refresh_policy, published_version, active_draft_id, theme_json, manifest_json, provenance_json, last_refreshed_at, created_at, updated_at";

export const VERSION_COLUMNS =
  "artifact_id, version, summary, manifest_json, theme_json, html, provenance_json, manifest_hash, created_at";

export const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Predicate.isObject(value) && !Array.isArray(value);

export function resolveArtifactTheme(
  patch?: ArtifactThemePatch | Partial<ArtifactTheme> | null,
  base?: ArtifactTheme | null,
): ArtifactTheme {
  const prev: Record<string, unknown> = {
    palette: DEFAULT_PALETTE_ID,
    mode: "auto",
    density: "comfortable",
    ...base,
  };
  if (patch) {
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      if (value === null) {
        delete prev[key];
      } else if (key === "customVars" && isPlainRecord(value)) {
        prev.customVars = {
          ...(prev.customVars as Record<string, string> | undefined),
          ...(value as Record<string, string>),
        };
      } else {
        prev[key] = value;
      }
    }
  }
  const palette =
    typeof prev.palette === "string" && prev.palette.trim()
      ? prev.palette.trim().toLowerCase()
      : DEFAULT_PALETTE_ID;
  return { ...(prev as unknown as ArtifactTheme), palette };
}

export function slugify(raw: string): string {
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
  if (!trimmed || trimmed === MAIN_THREAD_ID || trimmed === "main" || trimmed === "root") return "main";
  return trimmed.replace(/[^a-zA-Z0-9._-]/g, "-");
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

export function normalizeRefreshPolicy(policy: string | undefined): ArtifactRefreshPolicy {
  return policy && (ARTIFACT_REFRESH_POLICIES as readonly string[]).includes(policy)
    ? (policy as ArtifactRefreshPolicy)
    : "on-visit";
}

type DirOwner = Pick<ArtifactRecord, "id" | "slug" | "channelId">;

/** The artifact's mirror under its channel; the id suffix keeps two artifacts with one slug apart. */
export function artifactWorkspaceDir(artifact: DirOwner): string {
  return `/workspace/channels/${channelKeyFor(artifact.channelId)}/artifacts/${slugify(artifact.slug)}-${sanitizeDirSegment(artifact.id)}`;
}

export function artifactDraftDir(artifact: DirOwner, draftId: string): string {
  return `${artifactWorkspaceDir(artifact)}/drafts/${draftId}`;
}

export interface MirrorFile {
  readonly path: string;
  readonly content: string;
}

/** The files a draft leaves in the workspace: manifest, theme, and its body or markdown when it has one. */
export function draftMirror(artifact: ArtifactRecord, draftId: string): readonly MirrorFile[] {
  const dir = artifactDraftDir(artifact, draftId);
  const files: MirrorFile[] = [
    { path: `${dir}/manifest.json`, content: JSON.stringify(artifact.manifest, null, 2) },
    { path: `${dir}/theme.json`, content: JSON.stringify(artifact.theme, null, 2) },
  ];
  if (typeof artifact.manifest.bodyHtml === "string") files.push({ path: `${dir}/body.html`, content: artifact.manifest.bodyHtml });
  if (typeof artifact.manifest.markdown === "string") files.push({ path: `${dir}/content.md`, content: artifact.manifest.markdown });
  return files;
}

/** The files the published version leaves in the workspace: manifest, theme and the compiled page. */
export function publishedMirror(artifact: ArtifactRecord, html: string): readonly MirrorFile[] {
  const dir = artifactWorkspaceDir(artifact);
  return [
    { path: `${dir}/manifest.json`, content: JSON.stringify(artifact.manifest, null, 2) },
    { path: `${dir}/theme.json`, content: JSON.stringify(artifact.theme, null, 2) },
    { path: `${dir}/index.html`, content: html },
  ];
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!isPlainRecord(value)) return value;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    if (value[key] !== undefined) out[key] = canonicalize(value[key]);
  }
  return out;
}

export interface HashInput {
  readonly title: string;
  readonly kind: string;
  readonly format: string;
  readonly theme: ArtifactTheme;
  readonly manifest: Record<string, unknown>;
}

/** The key-sorted JSON whose SHA-256 identifies a rendered version. */
export const hashMaterial = (input: HashInput): string =>
  JSON.stringify(
    canonicalize({
      title: input.title,
      kind: input.kind,
      format: input.format,
      theme: input.theme,
      manifest: input.manifest,
    }),
  );

export const sourcesOf = (manifest: Record<string, unknown>): readonly ArtifactSourceSpec[] =>
  Array.isArray(manifest.sources) ? (manifest.sources as ArtifactSourceSpec[]) : [];

export const formulasOf = (manifest: Record<string, unknown>): readonly ArtifactFormulaSpec[] =>
  Array.isArray(manifest.formulas) ? (manifest.formulas as ArtifactFormulaSpec[]) : [];

export const hasRefreshableLogic = (artifact: ArtifactRecord): boolean =>
  sourcesOf(artifact.manifest).length > 0 || formulasOf(artifact.manifest).length > 0;

/** True once refreshable data is older than the manifest's `staleAfterMs` (five minutes by default). */
export function isStale(artifact: ArtifactRecord, now: number): boolean {
  if (!hasRefreshableLogic(artifact)) return false;
  const staleAfter = artifact.manifest.staleAfterMs;
  const ttl =
    typeof staleAfter === "number" && Number.isFinite(staleAfter) ? Math.max(1_000, staleAfter) : DEFAULT_ON_VISIT_STALE_MS;
  return now - (artifact.lastRefreshedAt ?? artifact.updatedAt) >= ttl;
}

const decodeRecordColumn = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

/** A stored JSON object. Corrupt JSON is a defect: reading it as {} would let the next write destroy the row's data. */
const recordColumn = (raw: SqlStorageValue | undefined, column: string): Record<string, unknown> =>
  Option.getOrThrowWith(decodeRecordColumn(raw), () => new Error(`corrupt_artifact_json:${column}`));

const nullableNumber = (raw: SqlStorageValue | undefined): number | null =>
  raw === null || raw === undefined ? null : Number(raw);

const nullableString = (raw: SqlStorageValue | undefined): string | null =>
  raw === null || raw === undefined ? null : String(raw);

export function mapArtifactRow(r: Record<string, SqlStorageValue>): ArtifactRecord {
  return {
    id: String(r.id),
    slug: String(r.slug),
    title: String(r.title),
    kind: String(r.kind),
    format: String(r.format),
    channelId: nullableString(r.channel_id),
    refreshPolicy: normalizeRefreshPolicy(typeof r.refresh_policy === "string" ? r.refresh_policy : undefined),
    publishedVersion: Number(r.published_version ?? 0),
    activeDraftId: nullableString(r.active_draft_id),
    theme: resolveArtifactTheme(recordColumn(r.theme_json, "theme_json")),
    manifest: recordColumn(r.manifest_json, "manifest_json"),
    provenance: recordColumn(r.provenance_json, "provenance_json"),
    lastRefreshedAt: nullableNumber(r.last_refreshed_at),
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0),
  };
}

export function mapVersionRow(r: Record<string, SqlStorageValue>): ArtifactVersion {
  return {
    artifactId: String(r.artifact_id),
    version: Number(r.version),
    summary: String(r.summary ?? ""),
    manifest: recordColumn(r.manifest_json, "manifest_json"),
    theme: resolveArtifactTheme(recordColumn(r.theme_json, "theme_json")),
    html: String(r.html ?? ""),
    provenance: recordColumn(r.provenance_json, "provenance_json"),
    manifestHash: String(r.manifest_hash ?? ""),
    createdAt: Number(r.created_at ?? 0),
  };
}
