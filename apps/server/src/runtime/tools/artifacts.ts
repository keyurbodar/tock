import { defineExtension, defineTool, type Extension } from "@earendil-works/pi-durable";
import { arr, bool, map, num, obj, opt, str, unknown } from "@earendil-works/pi-schema";
import { ARTIFACT_REFERENCE_SPECS } from "@tock/artifact-runtime";
import {
  ARTIFACT_REFRESH_POLICIES,
  type ArtifactRefreshPolicy,
  type ArtifactThemePatch,
  type ArtifactUpdatedPayload,
} from "@tock/protocol";
import { validateArtifactBindings } from "../../storage/artifact-render.js";
import {
  artifactDraftDir,
  artifactWorkspaceDir,
  type ArtifactFormulaRunner,
  type ArtifactFormulaSpec,
  type ArtifactSourceSpec,
  type ArtifactStore,
} from "../../storage/artifacts.js";
import { errJson, okJson, strEnum } from "./helpers.js";

export interface ArtifactToolsDeps {
  readonly artifacts: ArtifactStore;
  readonly runFormula: ArtifactFormulaRunner;
  readonly getChannelForSession: (conversationId: string) => { readonly threadId: string } | undefined;
  readonly onArtifactUpdated: (payload: ArtifactUpdatedPayload) => void;
}

const ARTIFACT_SPEC_DOC = {
  overview:
    "Author durable, versioned, zero-LLM-refreshable artifacts (Data dashboards, Web pages, Markdown docs) stored in SQLite and mirrored into /workspace/channels/<channelId>/artifacts/<slug>/.",
  actions: [
    "spec: Read this reference spec on demand.",
    "draft: Create or update an artifact draft in /workspace/channels/<channelId>/artifacts/<slug>/drafts/<draftId>/.",
    "publish: Compile HTML, increment publishedVersion, create an immutable checkpoint served at /api/artifacts/<id>/v/<version>, and clear activeDraftId.",
    "refresh: Re-evaluate sources and formulas without calling an LLM; skips all SQLite writes if SHA-256 hash is unchanged.",
    "rollback: Restore any prior published checkpoint as a new immutable version.",
    "list / get / delete: Inspect or remove artifacts.",
  ],
  kinds: ["data", "webpage", "markdown", "document", "dashboard", "presentation", "design"],
  formats: ["html", "markdown", "json"],
  defaultTheme: {
    palette: "sunset",
    palettes: ["sunset", "ocean", "forest", "slate", "midnight", "paper"],
    modes: ["auto", "light", "dark"],
    densities: ["compact", "comfortable", "spacious"],
    cssVars: [
      "--artifact-bg",
      "--artifact-surface",
      "--artifact-fg",
      "--artifact-fg-muted",
      "--artifact-border",
      "--artifact-accent",
      "--artifact-chart-1..6",
    ],
  },
  refreshPolicies: {
    "on-visit": "Default. Zero idle alarms ($0 idle cost); refreshes lazily on HTTP view when stale.",
    "5m": "Scheduled zero-LLM refresh every 5 minutes.",
    "1h": "Scheduled zero-LLM refresh every hour.",
    "1d": "Scheduled zero-LLM refresh every day.",
    "1w": "Scheduled zero-LLM refresh every week.",
    manual: "Never auto-refreshes; only via explicit refresh action.",
  },
  sources: [
    { kind: "inline", fields: ["id", "data"] },
    { kind: "workspace", fields: ["id", "path"] },
    { kind: "http", fields: ["id", "url", "headers?"] },
  ],
  formulas:
    "Each formula { id, code } runs inside the djs WASM sandbox with params = { sources, data, artifact } and returns JSON-serializable data.",
  httpRoutes: {
    latest: "/api/artifacts/:id (Cache-Control: private, no-cache)",
    immutable: "/api/artifacts/:id/v/:version (Cache-Control: private, max-age=31536000, immutable)",
  },
};

const ArtifactSourceParam = obj({
  id: str({ minLength: 1 }),
  kind: strEnum(["http", "workspace", "inline"]),
  url: opt(str()),
  path: opt(str()),
  headers: opt(map(str())),
  data: opt(unknown()),
});

const ArtifactFormulaParam = obj({
  id: str({ minLength: 1 }),
  code: str({ minLength: 1 }),
});

const ArtifactThemeParam = obj({
  palette: opt(str()),
  mode: opt(strEnum(["light", "dark", "auto"])),
  accent: opt(str()),
  background: opt(str()),
  surface: opt(str()),
  foreground: opt(str()),
  fontSans: opt(str()),
  fontMono: opt(str()),
  radius: opt(str()),
  density: opt(strEnum(["compact", "comfortable", "spacious"])),
  customVars: opt(map(str())),
});

const ArtifactManageParams = obj({
  action: strEnum(["spec", "draft", "publish", "refresh", "rollback", "list", "get", "delete"]),
  id: opt(str({ minLength: 1 })),
  artifactId: opt(str({ minLength: 1 })),
  slug: opt(str()),
  title: opt(str()),
  kind: opt(str()),
  format: opt(str()),
  channelId: opt(str()),
  refreshPolicy: opt(strEnum(ARTIFACT_REFRESH_POLICIES)),
  theme: opt(ArtifactThemeParam),
  sources: opt(arr(ArtifactSourceParam)),
  formulas: opt(arr(ArtifactFormulaParam)),
  bodyHtml: opt(str()),
  markdown: opt(str()),
  data: opt(map(unknown())),
  summary: opt(str()),
  version: opt(num({ minimum: 1 })),
  includeHtml: opt(bool()),
});

export function createArtifactsExtension(deps: ArtifactToolsDeps): Extension {
  const artifactManageTool = defineTool({
    name: "artifact_manage",
    description:
      "Author, publish, refresh, inspect, rollback, or delete durable Artifacts (Data, Web Page, Markdown). Call action='spec' to read the reference spec, action='draft' to save drafts in /workspace/channels/<id>/artifacts/<slug>/drafts/..., action='publish' for immutable versioned checkpoints, action='refresh' for zero-LLM source+formula updates.",
    parameters: ArtifactManageParams,
    async execute(args, api) {
      const targetId = args.artifactId ?? args.id;
      const sessionChannelId = deps.getChannelForSession(String(api.conversationId))?.threadId ?? null;

      switch (args.action) {
        case "spec":
          return okJson({ ok: true, spec: ARTIFACT_SPEC_DOC, references: ARTIFACT_REFERENCE_SPECS });

        case "list": {
          const artifacts = deps.artifacts.list(args.channelId);
          return okJson({ ok: true, artifacts });
        }

        case "get": {
          if (!targetId) return errJson("artifact_id_required");
          const artifact = deps.artifacts.get(targetId);
          if (!artifact) return errJson(`artifact_not_found:${targetId}`);
          const versions = deps.artifacts.listVersions(targetId);
          const latest = artifact.publishedVersion > 0 ? deps.artifacts.getVersion(targetId, artifact.publishedVersion) : undefined;
          const dataMap = artifact.manifest.data && typeof artifact.manifest.data === "object" && !Array.isArray(artifact.manifest.data)
            ? (artifact.manifest.data as Record<string, unknown>)
            : {};
          return okJson({
            ok: true,
            artifact,
            versions: versions.map((v) => ({
              version: v.version,
              summary: v.summary,
              bytes: v.html.length,
              createdAt: v.createdAt,
            })),
            resolvedSources: Object.keys(dataMap),
            ...(args.includeHtml && latest ? { html: latest.html } : {}),
            workspaceDir: artifactWorkspaceDir(artifact.channelId, artifact.slug),
          });
        }

        case "draft": {
          const title = args.title?.trim() || (targetId ? deps.artifacts.get(targetId)?.title : undefined);
          if (!title) return errJson("artifact_title_required");
          const kind = args.kind?.trim() || (targetId ? deps.artifacts.get(targetId)?.kind : undefined) || "webpage";
          const channelId = args.channelId !== undefined ? args.channelId : sessionChannelId;
          const artifact = await deps.artifacts.createOrUpdateDraft({
            id: targetId,
            slug: args.slug,
            title,
            kind,
            format: args.format,
            channelId,
            theme: args.theme as ArtifactThemePatch | undefined,
            sources: args.sources as readonly ArtifactSourceSpec[] | undefined,
            formulas: args.formulas as readonly ArtifactFormulaSpec[] | undefined,
            bodyHtml: args.bodyHtml,
            markdown: args.markdown,
            data: args.data,
            refreshPolicy: args.refreshPolicy as ArtifactRefreshPolicy | undefined,
          });
          deps.onArtifactUpdated({
            artifactId: artifact.id,
            action: "draft",
            channelId: artifact.channelId,
            publishedVersion: artifact.publishedVersion,
            artifact,
          });
          return okJson({
            ok: true,
            artifact,
            draftDir: artifact.activeDraftId
              ? artifactDraftDir(artifact.channelId, artifact.slug, artifact.activeDraftId)
              : artifactWorkspaceDir(artifact.channelId, artifact.slug),
            urlPath: `/api/artifacts/${encodeURIComponent(artifact.id)}`,
          });
        }

        case "publish": {
          if (!targetId) return errJson("artifact_id_required");
          try {
            const version = await deps.artifacts.publish(targetId, args.summary ?? "", deps.runFormula);
            const artifact = deps.artifacts.get(targetId)!;
            const dataMap = artifact.manifest.data && typeof artifact.manifest.data === "object" && !Array.isArray(artifact.manifest.data)
              ? (artifact.manifest.data as Record<string, unknown>)
              : {};
            const warnings = validateArtifactBindings(version.html, dataMap);
            deps.onArtifactUpdated({
              artifactId: artifact.id,
              action: "publish",
              channelId: artifact.channelId,
              publishedVersion: artifact.publishedVersion,
              artifact,
            });
            return okJson({
              ok: true,
              artifactId: artifact.id,
              version: version.version,
              summary: version.summary,
              bytes: version.html.length,
              resolvedSources: Object.keys(dataMap),
              warnings,
              urlPath: `/api/artifacts/${encodeURIComponent(artifact.id)}`,
              immutableUrlPath: `/api/artifacts/${encodeURIComponent(artifact.id)}/v/${version.version}`,
            });
          } catch (err) {
            return errJson(err instanceof Error ? err.message : String(err));
          }
        }

        case "refresh": {
          if (!targetId) return errJson("artifact_id_required");
          try {
            const result = await deps.artifacts.refresh(targetId, deps.runFormula);
            if (result.changed) {
              const artifact = deps.artifacts.get(targetId) ?? null;
              deps.onArtifactUpdated({
                artifactId: targetId,
                action: "refresh",
                channelId: artifact?.channelId ?? null,
                publishedVersion: result.version,
                artifact,
              });
            }
            return okJson({ ok: true, ...result });
          } catch (err) {
            return errJson(err instanceof Error ? err.message : String(err));
          }
        }

        case "rollback": {
          if (!targetId) return errJson("artifact_id_required");
          if (typeof args.version !== "number" || !Number.isInteger(args.version) || args.version < 1) {
            return errJson("artifact_version_required");
          }
          try {
            const version = await deps.artifacts.rollback(targetId, args.version);
            const artifact = deps.artifacts.get(targetId)!;
            deps.onArtifactUpdated({
              artifactId: artifact.id,
              action: "rollback",
              channelId: artifact.channelId,
              publishedVersion: artifact.publishedVersion,
              artifact,
            });
            return okJson({ ok: true, version, artifact });
          } catch (err) {
            return errJson(err instanceof Error ? err.message : String(err));
          }
        }

        case "delete": {
          if (!targetId) return errJson("artifact_id_required");
          const existing = deps.artifacts.get(targetId);
          const deleted = await deps.artifacts.delete(targetId);
          if (deleted) {
            deps.onArtifactUpdated({
              artifactId: targetId,
              action: "delete",
              channelId: existing?.channelId ?? null,
              artifact: null,
            });
          }
          return okJson({ ok: true, deleted });
        }
      }
    },
  });

  return defineExtension({
    name: "tock.artifacts",
    tools: [artifactManageTool],
  });
}
