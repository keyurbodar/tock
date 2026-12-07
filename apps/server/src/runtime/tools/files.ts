import { defineTool, type ToolRegistration } from "@earendil-works/pi-durable";
import { arr, bool, lit, num, obj, opt, str, union, unknown } from "@earendil-works/pi-schema";
import { ARTIFACT_FORMATS } from "../../files/mime.js";
import { searchStoredFiles, toStoredFileSummary } from "../../files/store.js";
import { bytesToBase64 } from "../../lib/crypto.js";
import { normalizeWorkspacePath } from "../../files/workspace.js";
import { createArtifacts, shareFile } from "../host-actions.js";
import { errJson, okJson, okText, type TockToolsDeps } from "./helpers.js";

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
});
const SkillReadParams = obj({ name: str(), file: opt(str()) });
const SaveSkillParams = obj({
  name: str({ minLength: 1 }),
  description: str({ minLength: 1 }),
  bodyMd: str({ minLength: 1 }),
  channels: opt(arr(str({ minLength: 1 }))),
});

const VISION_IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const MAX_VISION_IMAGE_BYTES = 20 * 1024 * 1024;

export function isVisionImageMime(mime: string): boolean {
  return VISION_IMAGE_MIMES.has(mime.toLowerCase().split(";")[0]!.trim());
}

export function createFileTools(deps: TockToolsDeps): ToolRegistration[] {
  const fileReadTool = defineTool({
    name: "file_read",
    description:
      "Read a stored file by id (extracts PDF/DOCX/XLSX/CSV/ICS text and returns url + @file: ref for all files including PNG/MP4), search stored files by query (FTS5 content + filename/MIME like 'png' or 'mp4'), read/grep/find/glob /workspace files (pass history=true for revision history), or omit arguments to list stored files (with url + @file: ref) and /workspace files.",
    parameters: FileReadParams,
    replay: "safe",
    async execute(args) {
      if (args.id) {
        const extracted = await deps.files.readExtracted(args.id);
        if (!extracted) return okJson({ error: "file_not_found" });
        const summary = toStoredFileSummary(extracted.meta);
        if (extracted.text === null) {
          if (isVisionImageMime(extracted.meta.mime) && extracted.meta.size <= MAX_VISION_IMAGE_BYTES) {
            const loaded = await deps.files.get(args.id);
            if (loaded) {
              return {
                output: [
                  {
                    type: "text" as const,
                    text: JSON.stringify({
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
        const safe = await deps.vault.redact(extracted.text.slice(0, 24_000));
        return okJson({
          ...summary,
          kind: extracted.kind,
          text: safe,
          ...(extracted.metadata ? { metadata: extracted.metadata } : {}),
        });
      }
      if (args.query) {
        return okJson(
          { query: args.query, files: searchStoredFiles(deps.files, args.query, args.limit ?? 20) },
          true,
        );
      }
      if (args.grep) {
        return okJson({ grep: args.grep, matches: deps.workspace.grep(args.grep, args.prefix) }, true);
      }
      if (args.path && args.history) {
        const norm = normalizeWorkspacePath(args.path);
        return okJson({ path: norm, revisions: deps.workspace.history(norm) });
      }
      if (args.path) {
        const text = deps.workspace.read(args.path);
        return text === null
          ? okJson({ error: "not_found", path: args.path })
          : okText(text, true);
      }
      if (args.find !== undefined) {
        return okJson({ workspace: deps.workspace.find(args.find) });
      }
      if (args.glob || args.prefix !== undefined) {
        const entries = args.glob
          ? deps.workspace.glob(args.glob)
          : deps.workspace.list(args.prefix);
        return okJson({ workspace: entries });
      }
      const files = deps.files.list().map((f) => ({ ...f, ...toStoredFileSummary(f) }));
      return okJson({ files, workspace: deps.workspace.list() });
    },
  });

  const fileWriteTool = defineTool({
    name: "file_write",
    description:
      "Create one or more downloadable files (json, md, text, html, xml, svg, ics, csv, tsv, zip, xlsx, pdf, docx, binary) via single spec or parallel files:[...] batch returning { id, name, mime, size, url, ref }; share an existing backend file via shareFileId (0 bytes copied) or copy a /workspace file via shareWorkspacePath; or write/edit/rollback a /workspace text file via path.",
    parameters: FileWriteParams,
    async execute(args, api) {
      const modeCount =
        Number(Boolean(args.path)) +
        Number(Boolean(args.shareFileId)) +
        Number(Boolean(args.shareWorkspacePath)) +
        Number(Boolean(args.files)) +
        Number(Boolean(args.name) && !args.shareWorkspacePath);
      if (modeCount > 1) return errJson("ambiguous_file_write_mode");

      if (args.path) {
        if (args.rollbackRevisionId !== undefined) {
          const entry = deps.workspace.rollback(args.path, args.rollbackRevisionId);
          return okJson({ ...entry, rolledBackTo: args.rollbackRevisionId });
        }
        if (args.oldString !== undefined) {
          return okJson(
            deps.workspace.edit(
              args.path,
              args.oldString,
              args.newString ?? "",
              args.replaceAll ?? false,
            ),
          );
        }
        if (args.content === undefined) return errJson("content_or_old_string_required");
        return okJson(deps.workspace.write(args.path, args.content));
      }

      if (args.shareFileId) {
        const shared = await shareFile(deps, { kind: "fileId", fileId: args.shareFileId });
        return shared.ok ? okJson(shared.file) : errJson(shared.error, shared.detail);
      }

      if (args.shareWorkspacePath) {
        const shared = await shareFile(deps, {
          kind: "workspacePath",
          path: args.shareWorkspacePath,
          name: args.name,
          mime: args.mime,
          sourceSessionId: String(api.conversationId),
        });
        return shared.ok ? okJson(shared.file) : errJson(shared.error, shared.detail);
      }

      if (args.files) {
        try {
          const created = await createArtifacts(deps, args.files, {
            sourceSessionId: String(api.conversationId),
          });
          return okJson({ files: created });
        } catch (error) {
          return errJson(error instanceof Error ? error.message : String(error));
        }
      }

      if (!args.name) return errJson("name_files_share_or_path_required");
      try {
        const created = await createArtifacts(deps, [args], {
          sourceSessionId: String(api.conversationId),
        });
        return okJson(created[0]!);
      } catch (error) {
        return errJson(error instanceof Error ? error.message : String(error));
      }
    },
  });

  const skillReadTool = defineTool({
    name: "skill_read",
    description:
      "Load the full instructions or a reference file of an installed skill on demand.",
    parameters: SkillReadParams,
    replay: "safe",
    async execute(args) {
      return okText(deps.skills.readFile(args.name, args.file) ?? `skill_not_found:${args.name}`);
    },
  });

  const saveSkillTool = defineTool({
    name: "save_skill",
    description: "Save or refine a reusable learned skill from a completed workflow.",
    parameters: SaveSkillParams,
    async execute(args) {
      const saved = deps.skills.upsert({
        name: args.name,
        description: args.description,
        source: "learned",
        bodyMd: args.bodyMd,
        channels: args.channels ?? null,
      });
      return okJson({ saved: true, name: saved.name, channels: saved.channels });
    },
  });

  return [fileReadTool, fileWriteTool, skillReadTool, saveSkillTool];
}
