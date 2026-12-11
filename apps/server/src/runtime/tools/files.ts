import * as Effect from "effect/Effect";
import { encodeJson } from "../../platform/Json.js";
import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import { arr, bool, lit, map, num, obj, opt, str, union, unknown } from "@earendil-works/pi-schema";
import { Download } from "../../files/Download.js";
import { ARTIFACT_FORMATS } from "../../files/mime.js";
import { toStoredFileSummary } from "../../files/file-model.js";
import { bytesToBase64 } from "../../lib/crypto.js";
import {
  channelIdFromWorkspacePath,
  normalizeWorkspacePrefix,
  resolveWorkspacePath,
} from "../../files/workspace-tree.js";
import { createArtifacts, shareFile } from "../HostActions.js";
import { channelIdOf, errJson, okJson, okText, runEffect, type KikoToolsDeps } from "./helpers.js";

const ArtifactFormatParam = union(ARTIFACT_FORMATS.map((f) => lit(f)));
const ArtifactTableParam = obj({
  headers: opt(arr(str())),
  rows: arr(arr(unknown())),
});
const ArtifactSheetParam = obj({
  name: str({ minLength: 1 }),
  headers: opt(arr(str())),
  rows: arr(arr(unknown())),
});
const ZipEntryParam = obj({
  name: opt(str({ minLength: 1 })),
  fileId: opt(str({ minLength: 1 })),
  workspacePath: opt(str({ minLength: 1 })),
  content: opt(str()),
  base64: opt(str()),
});
const FILE_CREATE_OPTIONAL_FIELDS = {
  format: opt(ArtifactFormatParam),
  mime: opt(str()),
  content: opt(str()),
  markdown: opt(str()),
  title: opt(str()),
  data: opt(unknown()),
  rows: opt(arr(unknown())),
  sheets: opt(arr(ArtifactSheetParam)),
  tables: opt(arr(ArtifactTableParam)),
  entries: opt(arr(ZipEntryParam)),
  base64: opt(str()),
};
const FileCreateSpecParam = obj({
  name: str({ minLength: 1 }),
  ...FILE_CREATE_OPTIONAL_FIELDS,
});
const FileReadParams = obj({
  id: opt(str({ minLength: 1 })),
  query: opt(str({ minLength: 1 })),
  limit: opt(num({ minimum: 1, maximum: 50 })),
  path: opt(str({ minLength: 1 })),
  prefix: opt(str()),
  glob: opt(str()),
  grep: opt(str({ minLength: 1 })),
  find: opt(str()),
  history: opt(bool()),
  tree: opt(bool()),
  depth: opt(num({ minimum: 1, maximum: 10 })),
});
const FileWriteParams = obj({
  name: opt(str({ minLength: 1 })),
  ...FILE_CREATE_OPTIONAL_FIELDS,
  files: opt(arr(FileCreateSpecParam)),
  shareFileId: opt(str({ minLength: 1 })),
  shareWorkspacePath: opt(str({ minLength: 1 })),
  path: opt(str({ minLength: 1 })),
  oldString: opt(str({ minLength: 1 })),
  newString: opt(str()),
  replaceAll: opt(bool()),
  rollbackRevisionId: opt(num()),
  moveTo: opt(str({ minLength: 1 })),
  delete: opt(bool()),
});
const DownloadUrlParams = obj({
  url: str({ minLength: 1 }),
  headers: opt(map(str())),
  name: opt(str({ minLength: 1 })),
  workspacePath: opt(str({ minLength: 1 })),
  extractTo: opt(str({ minLength: 1 })),
});
const SkillReadParams = obj({ name: str(), file: opt(str()) });

const VISION_IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const MAX_VISION_IMAGE_BYTES = 20 * 1024 * 1024;

export function isVisionImageMime(mime: string): boolean {
  return VISION_IMAGE_MIMES.has(mime.toLowerCase().split(";")[0]!.trim());
}

export function createFileTools(deps: KikoToolsDeps): ToolRegistration[] {
  const fileReadTool = defineTool({
    name: "file_read",
    description:
      "Read a stored file by id (extracts PDF/DOCX/XLSX/CSV/ICS text and returns url + @file: ref for all files including PNG/MP4), search stored files by query (FTS5 content + filename/MIME like 'png' or 'mp4'), browse /workspace as a compact ASCII directory tree (tree=true, optional prefix & depth), read/grep/find/glob /workspace files (relative paths default to the current channel's folder; pass history=true for revision history), or omit arguments to list stored files and /workspace files.",
    parameters: FileReadParams,
    replay: "safe",
    execute: (args, api) =>
      runEffect(
        deps,
        Effect.gen(function* () {
          const channelId = yield* channelIdOf(deps, api);
          if (args.id) {
            const extracted = yield* deps.files.readExtracted(args.id);
            if (!extracted) return okJson({ error: "file_not_found" });
            const summary = toStoredFileSummary(extracted.meta);
            if (extracted.text === null) {
              if (
                isVisionImageMime(extracted.meta.mime) &&
                extracted.meta.size <= MAX_VISION_IMAGE_BYTES
              ) {
                const loaded = yield* deps.files.get(args.id);
                if (loaded) {
                  return {
                    output: [
                      {
                        type: "text" as const,
                        text: yield* encodeJson({
                          ...summary,
                          binary: true,
                          ...(extracted.dimensions ? { dimensions: extracted.dimensions } : {}),
                        }),
                      },
                      {
                        type: "image" as const,
                        data: bytesToBase64(loaded.bytes),
                        mimeType: loaded.meta.mime,
                      },
                    ],
                  };
                }
              }
              return okJson({
                ...summary,
                binary: true,
                ...(extracted.dimensions ? { dimensions: extracted.dimensions } : {}),
              });
            }
            const safe = yield* deps.vault.redact(extracted.text.slice(0, 24_000));
            return okJson({
              ...summary,
              kind: extracted.kind,
              text: safe,
              ...(extracted.metadata ? { metadata: extracted.metadata } : {}),
            });
          }
          if (args.query) {
            return okJson(
              {
                query: args.query,
                files: yield* deps.files.searchStored(args.query, args.limit ?? 20),
              },
              true,
            );
          }
          if (args.tree) {
            const rawPrefix = args.prefix?.trim() ? args.prefix : args.path;
            const prefix = rawPrefix
              ? normalizeWorkspacePrefix(rawPrefix, channelId)
              : "/workspace";
            return okText((yield* deps.workspace.tree(prefix, args.depth)) || "(empty)", true);
          }
          if (args.grep) {
            const prefix =
              args.prefix !== undefined
                ? normalizeWorkspacePrefix(args.prefix, channelId)
                : undefined;
            return okJson(
              { grep: args.grep, matches: yield* deps.workspace.grep(args.grep, prefix) },
              true,
            );
          }
          if (args.path && args.history) {
            const norm = resolveWorkspacePath(args.path, channelId);
            return okJson({ path: norm, revisions: yield* deps.workspace.history(norm) });
          }
          if (args.path) {
            const norm = resolveWorkspacePath(args.path, channelId);
            const text = yield* deps.workspace.read(norm);
            return text === null ? okJson({ error: "not_found", path: norm }) : okText(text, true);
          }
          if (args.find !== undefined) {
            return okJson({ workspace: yield* deps.workspace.find(args.find) });
          }
          if (args.glob || args.prefix !== undefined) {
            const entries = yield* args.glob
              ? deps.workspace.glob(args.glob)
              : deps.workspace.list(normalizeWorkspacePrefix(args.prefix, channelId));
            return okJson({ workspace: entries });
          }
          const files = (yield* deps.files.list()).map((f) => ({
            ...f,
            ...toStoredFileSummary(f),
          }));
          return okJson({ files, workspace: yield* deps.workspace.list() });
        }),
      ),
  });

  const fileWriteTool = defineTool({
    name: "file_write",
    description:
      "Create one or more downloadable files (json, md, text, html, xml, svg, ics, csv, tsv, zip, xlsx, pdf, docx, binary) via single spec or parallel files:[...] batch returning { id, name, mime, size, url, ref }; share an existing backend file via shareFileId (0 bytes copied) or copy a /workspace file via shareWorkspacePath; or write/edit/move(moveTo)/delete/rollback a /workspace text file via path (relative paths default to the current channel's folder).",
    parameters: FileWriteParams,
    execute: (args, api) =>
      runEffect(
        deps,
        Effect.gen(function* () {
          const channelId = yield* channelIdOf(deps, api);
          const modeCount =
            Number(Boolean(args.path)) +
            Number(Boolean(args.shareFileId)) +
            Number(Boolean(args.shareWorkspacePath)) +
            Number(Boolean(args.files)) +
            Number(Boolean(args.name) && !args.shareWorkspacePath);
          if (modeCount > 1) return errJson("ambiguous_file_write_mode");

          if (args.path) {
            const norm = resolveWorkspacePath(args.path, channelId);
            if (args.delete) {
              const deleted = yield* deps.workspace.delete(norm);
              if (deleted) {
                yield* deps.onWorkspaceUpdated({
                  path: norm,
                  action: "delete",
                  channelId: channelIdFromWorkspacePath(norm) ?? channelId,
                });
              }
              return okJson({ path: norm, deleted });
            }
            if (args.moveTo) {
              const toNorm = resolveWorkspacePath(args.moveTo, channelId);
              const moved = yield* deps.workspace.move(norm, toNorm);
              yield* deps.onWorkspaceUpdated({
                path: norm,
                toPath: toNorm,
                action: "move",
                channelId: channelIdFromWorkspacePath(toNorm) ?? channelId,
              });
              return okJson(moved);
            }
            if (args.rollbackRevisionId !== undefined) {
              const entry = yield* deps.workspace.rollback(norm, args.rollbackRevisionId);
              yield* deps.onWorkspaceUpdated({
                path: entry.path,
                action: "write",
                channelId: channelIdFromWorkspacePath(entry.path) ?? channelId,
              });
              return okJson({ ...entry, rolledBackTo: args.rollbackRevisionId });
            }
            if (args.oldString !== undefined) {
              const entry = yield* deps.workspace.edit(
                norm,
                args.oldString,
                args.newString ?? "",
                args.replaceAll ?? false,
              );
              yield* deps.onWorkspaceUpdated({
                path: entry.path,
                action: "write",
                channelId: channelIdFromWorkspacePath(entry.path) ?? channelId,
              });
              return okJson(entry);
            }
            if (args.content === undefined) return errJson("content_or_old_string_required");
            const entry = yield* deps.workspace.write(norm, args.content);
            yield* deps.onWorkspaceUpdated({
              path: entry.path,
              action: "write",
              channelId: channelIdFromWorkspacePath(entry.path) ?? channelId,
            });
            return okJson(entry);
          }

          if (args.shareFileId) {
            const shared = yield* shareFile({ kind: "fileId", fileId: args.shareFileId });
            return shared.ok ? okJson(shared.file) : errJson(shared.error, shared.detail);
          }

          if (args.shareWorkspacePath) {
            const shared = yield* shareFile({
              kind: "workspacePath",
              path: resolveWorkspacePath(args.shareWorkspacePath, channelId),
              name: args.name,
              mime: args.mime,
              sourceSessionId: String(api.conversationId),
            });
            return shared.ok ? okJson(shared.file) : errJson(shared.error, shared.detail);
          }

          if (args.files) {
            const created = yield* Effect.result(
              createArtifacts(args.files, { sourceSessionId: String(api.conversationId) }),
            );
            return created._tag === "Success"
              ? okJson({ files: created.success })
              : errJson(created.failure.message);
          }

          if (!args.name) return errJson("name_files_share_or_path_required");
          const created = yield* Effect.result(
            createArtifacts([args], { sourceSessionId: String(api.conversationId) }),
          );
          return created._tag === "Success"
            ? okJson(created.success[0]!)
            : errJson(created.failure.message);
        }),
      ),
  });

  const skillReadTool = defineTool({
    name: "skill_read",
    description: "Load the full instructions or a reference file of an installed skill on demand.",
    parameters: SkillReadParams,
    replay: "safe",
    execute: (args) =>
      runEffect(
        deps,
        Effect.gen(function* () {
          return okText(
            (yield* deps.skills.readFile(args.name, args.file)) ?? `skill_not_found:${args.name}`,
          );
        }),
      ),
  });

  const downloadUrlTool = defineTool({
    name: "download_url",
    description:
      "Download any public file, binary (image, PDF, video, audio, font, zip, release asset), text/code file, GitHub repo archive (.zip), or npm tarball (.tgz) from an https:// URL. Supports origin-locked {{secret:name}} placeholders in url/headers. Omit workspacePath and extractTo to store binaries directly in Files (returns @file:<id>/<name> for preview & download); pass workspacePath to save text/code into /workspace; pass extractTo on a .zip or .tgz/.tar.gz archive to unpack its files into /workspace/<extractTo>/.",
    parameters: DownloadUrlParams,
    execute: (args, api) =>
      runEffect(
        deps,
        Effect.gen(function* () {
          const channelId = yield* channelIdOf(deps, api);
          const workspacePath = args.workspacePath
            ? resolveWorkspacePath(args.workspacePath, channelId)
            : undefined;
          const extractTo = args.extractTo
            ? resolveWorkspacePath(args.extractTo, channelId)
            : undefined;
          const result = yield* Download.use((download) =>
            download.download({
              url: args.url,
              headers: args.headers,
              name: args.name,
              workspacePath,
              extractTo,
              sourceSessionId: String(api.conversationId),
            }),
          );
          return result.ok
            ? okJson(result)
            : errJson(result.error, result.status ? { status: result.status } : undefined);
        }),
      ),
  });

  return [fileReadTool, fileWriteTool, downloadUrlTool, skillReadTool];
}
