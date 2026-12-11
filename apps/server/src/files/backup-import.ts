import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { parseFrontmatter } from "../memory/Skills.js";
import {
  invalidBackup,
  isDurableObjectStorage,
  ManifestSchema,
  MemoryItemBackupSchema,
  RoutinesArraySchema,
  TasksArraySchema,
  WebhooksArraySchema,
  type MemoryItemBackup,
  type RoutineBackup,
  type TaskBackup,
  type WebhookBackup,
} from "./backup-shared.js";
import { MAX_WORKSPACE_FILE_BYTES } from "./Workspace.js";
import { normalizeWorkspacePath } from "./workspace-tree.js";
import { isZipLimitError, unzipFiltered } from "./zip.js";

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();
const MAX_IMPORT_DECOMPRESSED_BYTES = 50 * 1024 * 1024;

interface ParsedSkillBackup {
  readonly name: string;
  readonly description: string;
  readonly source: string;
  readonly commitSha: string | null;
  readonly bodyMd: string;
  readonly filesJson: string;
  readonly channelsJson: string | null;
  readonly enabled: boolean;
  readonly updatedAt: number;
}

interface ParsedWorkspaceBackup {
  readonly path: string;
  readonly content: string;
  readonly size: number;
}

interface ParsedChannelMemoryBackup {
  readonly channelId: string;
  readonly content: string;
}

interface ParsedBackupPayload {
  readonly coreMemory: string | null;
  readonly memoryItems: readonly MemoryItemBackup[];
  readonly channelMemories: readonly ParsedChannelMemoryBackup[];
  readonly skills: readonly ParsedSkillBackup[];
  readonly workspaceFiles: readonly ParsedWorkspaceBackup[];
  readonly routines: readonly RoutineBackup[];
  readonly tasks: readonly TaskBackup[];
  readonly webhooks: readonly WebhookBackup[];
}

function decodeSchema<S extends Schema.Codec<unknown, unknown, never, never>>(
  schema: S,
  input: unknown,
  label: string,
): S["Type"] {
  const result = Schema.decodeUnknownResult(schema)(input);
  if (Result.isSuccess(result)) return result.success;
  throw invalidBackup(label, result.failure.message);
}

function parseJsonStrict(raw: string, label: string): unknown {
  try {
    return JSON.parse(raw);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw invalidBackup(label, detail);
  }
}

function readJsonEntry<S extends Schema.Codec<unknown, unknown, never, never>>(
  entries: Record<string, Uint8Array>,
  key: string,
  schema: S,
  label: string,
): S["Type"] | undefined {
  const rawBytes = entries[key];
  if (!rawBytes) return undefined;
  return decodeSchema(schema, parseJsonStrict(utf8Decoder.decode(rawBytes), label), label);
}

function parseSkillBackup(fileStem: string, raw: string, now: number): ParsedSkillBackup {
  let parsed: ReturnType<typeof parseFrontmatter>;
  try {
    parsed = parseFrontmatter(raw);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw invalidBackup("skill_frontmatter", `${fileStem}:${detail}`);
  }
  const fields = parsed.fields;
  const rawName = typeof fields.name === "string" ? fields.name : fileStem;
  const name = rawName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/^-|-$/g, "");
  if (!name) {
    throw invalidBackup("skill_name", fileStem);
  }

  const description = typeof fields.description === "string" ? fields.description : "";
  const source =
    typeof fields.source === "string" && fields.source.trim() ? fields.source : "manual";
  const commitSha = typeof fields.commitSha === "string" ? fields.commitSha : null;
  const enabled = typeof fields.enabled === "boolean" ? fields.enabled : true;

  const filesVal = fields.files;
  const filesJson =
    filesVal && typeof filesVal === "object" && !Array.isArray(filesVal)
      ? JSON.stringify(filesVal)
      : "{}";

  const channelsVal = fields.channels;
  const channelsJson = Array.isArray(channelsVal)
    ? JSON.stringify(channelsVal.map((entry) => String(entry)))
    : null;

  const updatedVal = fields.updatedAt;
  const updatedAt =
    typeof updatedVal === "number" && Number.isFinite(updatedVal) ? updatedVal : now;

  return {
    name,
    description,
    source,
    commitSha,
    bodyMd: parsed.body,
    filesJson,
    channelsJson,
    enabled,
    updatedAt,
  };
}

async function parseBackupZip(zipBytes: Uint8Array, now: number): Promise<ParsedBackupPayload> {
  let entries: Record<string, Uint8Array>;
  try {
    entries = await unzipFiltered(zipBytes, {
      acceptName: (name) => !name.endsWith("/"),
      maxTotalBytes: MAX_IMPORT_DECOMPRESSED_BYTES,
    });
  } catch (error) {
    if (isZipLimitError(error)) {
      throw invalidBackup("zip_too_large", error.message);
    }
    const detail = error instanceof Error ? error.message : String(error);
    throw invalidBackup("zip", detail);
  }

  const manifest = readJsonEntry(entries, "manifest.json", ManifestSchema, "manifest");
  if (!manifest) {
    throw invalidBackup("manifest", "missing_manifest_json");
  }

  const coreMemory = entries["memory/core.md"] ? utf8Decoder.decode(entries["memory/core.md"]!) : null;

  const memoryItems: MemoryItemBackup[] = [];
  if (entries["memory/items.jsonl"]) {
    const rawLines = utf8Decoder.decode(entries["memory/items.jsonl"]!).split(/\r?\n/);
    for (let i = 0; i < rawLines.length; i++) {
      const line = rawLines[i]!.trim();
      if (!line) continue;
      const parsed = parseJsonStrict(line, `memory_item_line_${i + 1}`);
      memoryItems.push(decodeSchema(MemoryItemBackupSchema, parsed, `memory_item_line_${i + 1}`));
    }
  }

  const channelMemories: ParsedChannelMemoryBackup[] = [];
  const skills: ParsedSkillBackup[] = [];
  const workspaceFiles: ParsedWorkspaceBackup[] = [];

  for (const [entryPath, bytes] of Object.entries(entries)) {
    if (entryPath.startsWith("memory/channels/") && entryPath.endsWith(".md")) {
      const encodedId = entryPath.slice("memory/channels/".length, -".md".length);
      let channelId: string;
      try {
        channelId = decodeURIComponent(encodedId);
      } catch {
        throw invalidBackup("channel_id", encodedId);
      }
      if (!channelId || channelId.includes("\0")) {
        throw invalidBackup("channel_id", encodedId);
      }
      channelMemories.push({ channelId, content: utf8Decoder.decode(bytes) });
    } else if (entryPath.startsWith("skills/") && entryPath.endsWith(".md")) {
      const stem = entryPath.slice("skills/".length, -".md".length);
      if (stem.includes("/")) {
        throw invalidBackup("skill_path", entryPath);
      }
      skills.push(parseSkillBackup(stem, utf8Decoder.decode(bytes), now));
    } else if (entryPath.startsWith("workspace/")) {
      let normPath: string;
      try {
        normPath = normalizeWorkspacePath(entryPath);
      } catch {
        throw invalidBackup("workspace_path", entryPath.slice("workspace/".length));
      }
      const content = utf8Decoder.decode(bytes);
      const size = utf8Encoder.encode(content).byteLength;
      if (size > MAX_WORKSPACE_FILE_BYTES) {
        throw invalidBackup("workspace_file_too_large", normPath);
      }
      workspaceFiles.push({ path: normPath, content, size });
    }
  }

  const routines = readJsonEntry(entries, "routines.json", RoutinesArraySchema, "routines") ?? [];
  const tasks = readJsonEntry(entries, "tasks.json", TasksArraySchema, "tasks") ?? [];
  const webhooks = readJsonEntry(entries, "webhooks.json", WebhooksArraySchema, "webhooks") ?? [];

  return {
    coreMemory,
    memoryItems,
    channelMemories,
    skills,
    workspaceFiles,
    routines,
    tasks,
    webhooks,
  };
}

function applyBackupRestore(
  sql: SqlStorage,
  payload: ParsedBackupPayload,
  now: number,
): Record<string, number> {
  let coreMemoryCount = 0;
  if (payload.coreMemory !== null) {
    sql.exec(
      `INSERT INTO tock_memory_core (id, content, version, updated_at)
       VALUES (1, ?, 1, ?)
       ON CONFLICT(id) DO UPDATE SET
         content = excluded.content,
         version = tock_memory_core.version + 1,
         updated_at = excluded.updated_at`,
      payload.coreMemory,
      now,
    );
    coreMemoryCount = 1;
  }

  for (const item of payload.memoryItems) {
    const topic = item.topic ?? "other";
    const keywords = item.keywords ?? "";
    sql.exec(
      `INSERT INTO tock_memory_items
         (id, kind, topic, content, keywords, source_session_id, channel_id, superseded_by, embedding, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)
       ON CONFLICT(id) DO UPDATE SET
         kind = excluded.kind,
         topic = excluded.topic,
         content = excluded.content,
         keywords = excluded.keywords,
         source_session_id = excluded.source_session_id,
         channel_id = excluded.channel_id,
         superseded_by = NULL,
         created_at = excluded.created_at`,
      item.id,
      item.kind,
      topic,
      item.content,
      keywords,
      item.sourceSessionId ?? null,
      item.channelId ?? null,
      item.createdAt,
    );
    sql.exec(`DELETE FROM tock_memory_fts WHERE id = ?`, item.id);
    sql.exec(
      `INSERT INTO tock_memory_fts (id, content, keywords) VALUES (?, ?, ?)`,
      item.id,
      item.content,
      keywords,
    );
  }

  for (const ch of payload.channelMemories) {
    sql.exec(
      `INSERT INTO tock_channel_memory (channel_id, content, version, updated_at)
       VALUES (?, ?, 1, ?)
       ON CONFLICT(channel_id) DO UPDATE SET
         content = excluded.content,
         version = tock_channel_memory.version + 1,
         updated_at = excluded.updated_at`,
      ch.channelId,
      ch.content,
      now,
    );
  }

  for (const skill of payload.skills) {
    sql.exec(
      `INSERT INTO tock_skills
         (name, description, source, commit_sha, body_md, files_json, channels_json, enabled, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET
         description = excluded.description,
         source = excluded.source,
         commit_sha = excluded.commit_sha,
         body_md = excluded.body_md,
         files_json = excluded.files_json,
         channels_json = excluded.channels_json,
         enabled = excluded.enabled,
         updated_at = excluded.updated_at`,
      skill.name,
      skill.description,
      skill.source,
      skill.commitSha,
      skill.bodyMd,
      skill.filesJson,
      skill.channelsJson,
      skill.enabled ? 1 : 0,
      skill.updatedAt,
    );
  }

  for (const wf of payload.workspaceFiles) {
    sql.exec(
      `INSERT INTO tock_workspace_files (path, content, size, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(path) DO UPDATE SET
         content = excluded.content,
         size = excluded.size,
         updated_at = excluded.updated_at`,
      wf.path,
      wf.content,
      wf.size,
      now,
    );
    sql.exec(`DELETE FROM tock_workspace_revisions WHERE path = ?`, wf.path);
  }

  for (const routine of payload.routines) {
    sql.exec(
      `INSERT INTO tock_routines
         (id, name, schedule, schedule_type, prompt, check_script, quiet_if_unchanged, last_hash,
          enabled, scheduler_job_id, last_run_at, channel_id, watch_kind, watch_target,
          auto_delete_on_match, surface_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         schedule = excluded.schedule,
         schedule_type = excluded.schedule_type,
         prompt = excluded.prompt,
         check_script = excluded.check_script,
         quiet_if_unchanged = excluded.quiet_if_unchanged,
         last_hash = excluded.last_hash,
         enabled = excluded.enabled,
         last_run_at = excluded.last_run_at,
         channel_id = excluded.channel_id,
         watch_kind = excluded.watch_kind,
         watch_target = excluded.watch_target,
         auto_delete_on_match = excluded.auto_delete_on_match,
         surface_id = excluded.surface_id,
         updated_at = excluded.updated_at`,
      routine.id,
      routine.name,
      routine.schedule,
      routine.scheduleType,
      routine.prompt,
      routine.checkScript ?? null,
      routine.quietIfUnchanged === false ? 0 : 1,
      routine.lastHash ?? null,
      routine.enabled === false ? 0 : 1,
      routine.lastRunAt ?? null,
      routine.channelId ?? null,
      routine.watchKind ?? null,
      routine.watchTarget ?? null,
      routine.autoDeleteOnMatch === true ? 1 : 0,
      routine.surfaceId ?? null,
      routine.updatedAt ?? now,
    );
  }

  for (const task of payload.tasks) {
    sql.exec(
      `INSERT INTO tock_tasks
         (id, title, description, status, channel_id, source, summary, due_at,
          created_at, updated_at, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         description = excluded.description,
         status = excluded.status,
         channel_id = excluded.channel_id,
         source = excluded.source,
         summary = excluded.summary,
         due_at = excluded.due_at,
         created_at = excluded.created_at,
         updated_at = excluded.updated_at,
         completed_at = excluded.completed_at`,
      task.id,
      task.title,
      task.description ?? "",
      task.status ?? "proposed",
      task.channelId ?? null,
      task.source ?? "agent",
      task.summary ?? "",
      task.dueAt ?? null,
      task.createdAt,
      task.updatedAt,
      task.completedAt ?? null,
    );
  }

  for (const hook of payload.webhooks) {
    sql.exec(
      `INSERT INTO tock_webhooks
         (id, name, secret_name, filter_script, channel_id, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         secret_name = excluded.secret_name,
         filter_script = excluded.filter_script,
         channel_id = excluded.channel_id,
         enabled = excluded.enabled,
         updated_at = excluded.updated_at`,
      hook.id,
      hook.name,
      hook.secretName,
      hook.filterScript ?? null,
      hook.channelId ?? null,
      hook.enabled === false ? 0 : 1,
      hook.createdAt,
      hook.updatedAt,
    );
  }

  return {
    coreMemory: coreMemoryCount,
    memoryItems: payload.memoryItems.length,
    channelMemories: payload.channelMemories.length,
    skills: payload.skills.length,
    workspaceFiles: payload.workspaceFiles.length,
    routines: payload.routines.length,
    tasks: payload.tasks.length,
    webhooks: payload.webhooks.length,
  };
}

export async function importPortableZip(
  target: SqlStorage | DurableObjectStorage,
  zipBytes: Uint8Array,
): Promise<{ restored: Record<string, number> }> {
  const now = Date.now();
  const payload = await parseBackupZip(zipBytes, now);
  const restored = isDurableObjectStorage(target)
    ? target.transactionSync(() => applyBackupRestore(target.sql, payload, now))
    : applyBackupRestore(target, payload, now);
  return { restored };
}
