import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "fflate";

const MAX_IMPORT_DECOMPRESSED_BYTES = 50 * 1024 * 1024;
const MAX_WORKSPACE_FILE_BYTES = 512 * 1024;
const INVALID_BACKUP_PREFIX = "invalid_backup_";

export class InvalidBackupError extends Schema.TaggedError<
  InvalidBackupError,
  { readonly brand: unique symbol }
>()("InvalidBackupError", {
  code: Schema.String,
  message: Schema.String,
}) {}

function invalidBackup(code: string, detail?: string): InvalidBackupError {
  return new InvalidBackupError({
    code,
    message: detail ? `${INVALID_BACKUP_PREFIX}${code}:${detail}` : `${INVALID_BACKUP_PREFIX}${code}`,
  });
}

const isInvalidBackupTagged = Schema.is(InvalidBackupError);

export function isInvalidBackupError(error: unknown): error is Error {
  if (isInvalidBackupTagged(error)) return true;
  return error instanceof Error && error.message.startsWith(INVALID_BACKUP_PREFIX);
}

const ManifestSchema = Schema.Struct({
  version: Schema.Literal(1),
  exportedAt: Schema.String.check(Schema.isMinLength(1)),
  counts: Schema.Struct({
    memoryItems: Schema.Number,
    channelMemories: Schema.Number,
    skills: Schema.Number,
    workspaceFiles: Schema.Number,
    routines: Schema.Number,
    tasks: Schema.Number,
    webhooks: Schema.Number,
  }),
});

const MemoryItemBackupSchema = Schema.Struct({
  id: Schema.String.check(Schema.isMinLength(1)),
  kind: Schema.Literals(["fact", "decision", "summary", "preference"]),
  topic: Schema.optional(Schema.String),
  content: Schema.String,
  keywords: Schema.optional(Schema.String),
  sourceSessionId: Schema.optional(Schema.NullOr(Schema.String)),
  channelId: Schema.optional(Schema.NullOr(Schema.String)),
  createdAt: Schema.Number,
});

const RoutineBackupSchema = Schema.Struct({
  id: Schema.String.check(Schema.isMinLength(1)),
  name: Schema.String.check(Schema.isMinLength(1)),
  schedule: Schema.String.check(Schema.isMinLength(1)),
  scheduleType: Schema.String.check(Schema.isMinLength(1)),
  prompt: Schema.String,
  checkScript: Schema.optional(Schema.NullOr(Schema.String)),
  quietIfUnchanged: Schema.optional(Schema.Boolean),
  lastHash: Schema.optional(Schema.NullOr(Schema.String)),
  enabled: Schema.optional(Schema.Boolean),
  lastRunAt: Schema.optional(Schema.NullOr(Schema.Number)),
  channelId: Schema.optional(Schema.NullOr(Schema.String)),
  watchKind: Schema.optional(Schema.NullOr(Schema.String)),
  watchTarget: Schema.optional(Schema.NullOr(Schema.String)),
  autoDeleteOnMatch: Schema.optional(Schema.Boolean),
  surfaceId: Schema.optional(Schema.NullOr(Schema.String)),
  updatedAt: Schema.optional(Schema.Number),
});

const TaskBackupSchema = Schema.Struct({
  id: Schema.String.check(Schema.isMinLength(1)),
  title: Schema.String.check(Schema.isMinLength(1)),
  description: Schema.optional(Schema.String),
  status: Schema.optional(Schema.String),
  channelId: Schema.optional(Schema.NullOr(Schema.String)),
  source: Schema.optional(Schema.String),
  summary: Schema.optional(Schema.String),
  dueAt: Schema.optional(Schema.NullOr(Schema.Number)),
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
  completedAt: Schema.optional(Schema.NullOr(Schema.Number)),
});

const WebhookBackupSchema = Schema.Struct({
  id: Schema.String.check(Schema.isMinLength(1)),
  name: Schema.String.check(Schema.isMinLength(1)),
  secretName: Schema.String.check(Schema.isMinLength(1)),
  filterScript: Schema.optional(Schema.NullOr(Schema.String)),
  channelId: Schema.optional(Schema.NullOr(Schema.String)),
  enabled: Schema.optional(Schema.Boolean),
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
});

const RoutinesArraySchema = Schema.Array(RoutineBackupSchema);
const TasksArraySchema = Schema.Array(TaskBackupSchema);
const WebhooksArraySchema = Schema.Array(WebhookBackupSchema);

export type BackupManifest = typeof ManifestSchema.Type;
type MemoryItemBackup = typeof MemoryItemBackupSchema.Type;
type RoutineBackup = typeof RoutineBackupSchema.Type;
type TaskBackup = typeof TaskBackupSchema.Type;
type WebhookBackup = typeof WebhookBackupSchema.Type;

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

function isDurableObjectStorage(
  target: SqlStorage | DurableObjectStorage,
): target is DurableObjectStorage {
  return "sql" in target && "transactionSync" in target && typeof target.transactionSync === "function";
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

function stripLeadingFrontmatter(md: string): string {
  const m = md.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?([\s\S]*)$/);
  return m ? m[1]! : md;
}

function serializeSkillMarkdown(row: {
  name: string;
  description: string;
  source: string;
  commitSha: string | null;
  bodyMd: string;
  filesJson: string;
  channelsJson: string | null;
  enabled: boolean;
  updatedAt: number;
}): string {
  const filesObj: unknown = JSON.parse(row.filesJson);
  const channelsArr: unknown = row.channelsJson ? JSON.parse(row.channelsJson) : null;

  const headerLines = [
    "---",
    `name: ${JSON.stringify(row.name)}`,
    `description: ${JSON.stringify(row.description)}`,
    `source: ${JSON.stringify(row.source)}`,
    `enabled: ${row.enabled ? "true" : "false"}`,
    ...(row.commitSha !== null ? [`commitSha: ${JSON.stringify(row.commitSha)}`] : []),
    ...(channelsArr !== null ? [`channels: ${JSON.stringify(channelsArr)}`] : []),
    ...(filesObj && typeof filesObj === "object" && Object.keys(filesObj).length > 0
      ? [`files: ${JSON.stringify(filesObj)}`]
      : []),
    `updatedAt: ${row.updatedAt}`,
    "---",
  ];
  const body = stripLeadingFrontmatter(row.bodyMd);
  return `${headerLines.join("\n")}\n${body}`;
}

function parseFrontmatterScalar(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    return JSON.parse(trimmed);
  } catch {
    if (trimmed === "true") return true;
    if (trimmed === "false") return false;
    if (trimmed === "null") return null;
    return trimmed.replace(/^["']|["']$/g, "");
  }
}

function parseSkillMarkdown(fileStem: string, raw: string, now: number): ParsedSkillBackup {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const fields = new Map<string, unknown>();
  let bodyMd = raw;

  if (m) {
    bodyMd = m[2]!;
    for (const line of m[1]!.split(/\r?\n/)) {
      const colon = line.indexOf(":");
      if (colon <= 0) continue;
      const key = line.slice(0, colon).trim();
      const val = line.slice(colon + 1);
      fields.set(key, parseFrontmatterScalar(val));
    }
  }

  const rawName = typeof fields.get("name") === "string" ? String(fields.get("name")) : fileStem;
  const name = rawName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/^-|-$/g, "");
  if (!name) {
    throw invalidBackup("skill_name", fileStem);
  }

  const description = typeof fields.get("description") === "string" ? String(fields.get("description")) : "";
  const source = typeof fields.get("source") === "string" && String(fields.get("source")).trim()
    ? String(fields.get("source"))
    : "manual";
  const commitVal = fields.get("commitSha");
  const commitSha = typeof commitVal === "string" ? commitVal : null;
  const enabledVal = fields.get("enabled");
  const enabled = typeof enabledVal === "boolean" ? enabledVal : true;

  const filesVal = fields.get("files");
  const filesJson =
    filesVal && typeof filesVal === "object" && !Array.isArray(filesVal)
      ? JSON.stringify(filesVal)
      : "{}";

  const channelsVal = fields.get("channels");
  const channelsJson = Array.isArray(channelsVal)
    ? JSON.stringify(channelsVal.map((entry) => String(entry)))
    : null;

  const updatedVal = fields.get("updatedAt");
  const updatedAt =
    typeof updatedVal === "number" && Number.isFinite(updatedVal) ? updatedVal : now;

  return {
    name,
    description,
    source,
    commitSha,
    bodyMd,
    filesJson,
    channelsJson,
    enabled,
    updatedAt,
  };
}

function normalizeImportedWorkspacePath(relPath: string): string {
  const cleaned = relPath.trim().replace(/\\/g, "/").replace(/^\/+/, "");
  const parts = cleaned.split("/").filter(Boolean);
  if (parts.length === 0) {
    throw invalidBackup("workspace_path", relPath);
  }
  for (const part of parts) {
    if (part === "." || part === ".." || /[\0\r\n]/.test(part)) {
      throw invalidBackup("workspace_path", relPath);
    }
  }
  return `/workspace/${parts.join("/")}`;
}

export function exportPortableZip(target: SqlStorage | DurableObjectStorage): Uint8Array {
  const sql = isDurableObjectStorage(target) ? target.sql : target;
  const files: Zippable = {};

  const coreRow = sql
    .exec<{ content: string }>(`SELECT content FROM tock_memory_core WHERE id = 1`)
    .toArray()[0];
  files["memory/core.md"] = strToU8(coreRow ? String(coreRow.content ?? "") : "");

  const memoryRows = sql
    .exec<{
      id: string;
      kind: string;
      topic: string;
      content: string;
      keywords: string;
      source_session_id: string | null;
      channel_id: string | null;
      created_at: number;
    }>(
      `SELECT id, kind, topic, content, keywords, source_session_id, channel_id, created_at
       FROM tock_memory_items
       WHERE superseded_by IS NULL
       ORDER BY created_at ASC, id ASC`,
    )
    .toArray();
  const itemsJsonl = memoryRows
    .map((r) =>
      JSON.stringify({
        id: String(r.id),
        kind: String(r.kind),
        topic: String(r.topic ?? "other"),
        content: String(r.content),
        keywords: String(r.keywords ?? ""),
        sourceSessionId: r.source_session_id ? String(r.source_session_id) : null,
        channelId: r.channel_id ? String(r.channel_id) : null,
        createdAt: Number(r.created_at),
      }),
    )
    .join("\n");
  files["memory/items.jsonl"] = strToU8(itemsJsonl ? `${itemsJsonl}\n` : "");

  const channelRows = sql
    .exec<{ channel_id: string; content: string }>(
      `SELECT channel_id, content FROM tock_channel_memory ORDER BY channel_id ASC`,
    )
    .toArray();
  for (const r of channelRows) {
    const encodedId = encodeURIComponent(String(r.channel_id));
    files[`memory/channels/${encodedId}.md`] = strToU8(String(r.content ?? ""));
  }

  const skillRows = sql
    .exec<{
      name: string;
      description: string;
      source: string;
      commit_sha: string | null;
      body_md: string;
      files_json: string;
      channels_json: string | null;
      enabled: number;
      updated_at: number;
    }>(
      `SELECT name, description, source, commit_sha, body_md, files_json, channels_json, enabled, updated_at
       FROM tock_skills
       ORDER BY name ASC`,
    )
    .toArray();
  for (const r of skillRows) {
    const name = String(r.name);
    files[`skills/${name}.md`] = strToU8(
      serializeSkillMarkdown({
        name,
        description: String(r.description ?? ""),
        source: String(r.source ?? "manual"),
        commitSha: r.commit_sha ? String(r.commit_sha) : null,
        bodyMd: String(r.body_md ?? ""),
        filesJson: String(r.files_json ?? "{}"),
        channelsJson: r.channels_json ? String(r.channels_json) : null,
        enabled: Number(r.enabled) !== 0,
        updatedAt: Number(r.updated_at),
      }),
    );
  }

  const workspaceRows = sql
    .exec<{ path: string; content: string }>(
      `SELECT path, content FROM tock_workspace_files ORDER BY path ASC`,
    )
    .toArray();
  for (const r of workspaceRows) {
    const rel = String(r.path).replace(/^\/+/, "").replace(/^workspace\/+/, "");
    if (!rel) continue;
    files[`workspace/${rel}`] = strToU8(String(r.content ?? ""));
  }

  const routineRows = sql
    .exec<{
      id: string;
      name: string;
      schedule: string;
      schedule_type: string;
      prompt: string;
      check_script: string | null;
      quiet_if_unchanged: number;
      last_hash: string | null;
      enabled: number;
      last_run_at: number | null;
      channel_id: string | null;
      watch_kind: string | null;
      watch_target: string | null;
      auto_delete_on_match: number;
      surface_id: string | null;
      updated_at: number;
    }>(
      `SELECT id, name, schedule, schedule_type, prompt, check_script, quiet_if_unchanged, last_hash,
              enabled, last_run_at, channel_id, watch_kind, watch_target, auto_delete_on_match,
              surface_id, updated_at
       FROM tock_routines
       ORDER BY id ASC`,
    )
    .toArray();
  const routines = routineRows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    schedule: String(r.schedule),
    scheduleType: String(r.schedule_type),
    prompt: String(r.prompt),
    checkScript: r.check_script ? String(r.check_script) : null,
    quietIfUnchanged: Number(r.quiet_if_unchanged) !== 0,
    lastHash: r.last_hash ? String(r.last_hash) : null,
    enabled: Number(r.enabled) !== 0,
    lastRunAt: r.last_run_at !== null && r.last_run_at !== undefined ? Number(r.last_run_at) : null,
    channelId: r.channel_id ? String(r.channel_id) : null,
    watchKind: r.watch_kind ? String(r.watch_kind) : null,
    watchTarget: r.watch_target ? String(r.watch_target) : null,
    autoDeleteOnMatch: Number(r.auto_delete_on_match) !== 0,
    surfaceId: r.surface_id ? String(r.surface_id) : null,
    updatedAt: Number(r.updated_at),
  }));
  files["routines.json"] = strToU8(JSON.stringify(routines, null, 2));

  const taskRows = sql
    .exec<{
      id: string;
      title: string;
      description: string;
      status: string;
      channel_id: string | null;
      source: string;
      summary: string;
      due_at: number | null;
      created_at: number;
      updated_at: number;
      completed_at: number | null;
    }>(
      `SELECT id, title, description, status, channel_id, source, summary, due_at,
              created_at, updated_at, completed_at
       FROM tock_tasks
       ORDER BY created_at ASC, id ASC`,
    )
    .toArray();
  const tasks = taskRows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    description: String(r.description ?? ""),
    status: String(r.status ?? "proposed"),
    channelId: r.channel_id ? String(r.channel_id) : null,
    source: String(r.source ?? "agent"),
    summary: String(r.summary ?? ""),
    dueAt: r.due_at !== null && r.due_at !== undefined ? Number(r.due_at) : null,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
    completedAt:
      r.completed_at !== null && r.completed_at !== undefined ? Number(r.completed_at) : null,
  }));
  files["tasks.json"] = strToU8(JSON.stringify(tasks, null, 2));

  const webhookRows = sql
    .exec<{
      id: string;
      name: string;
      secret_name: string;
      filter_script: string | null;
      channel_id: string | null;
      enabled: number;
      created_at: number;
      updated_at: number;
    }>(
      `SELECT id, name, secret_name, filter_script, channel_id, enabled, created_at, updated_at
       FROM tock_webhooks
       ORDER BY created_at ASC, id ASC`,
    )
    .toArray();
  const webhooks = webhookRows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    secretName: String(r.secret_name),
    filterScript: r.filter_script ? String(r.filter_script) : null,
    channelId: r.channel_id ? String(r.channel_id) : null,
    enabled: Number(r.enabled) !== 0,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }));
  files["webhooks.json"] = strToU8(JSON.stringify(webhooks, null, 2));

  const manifest: BackupManifest = {
    version: 1,
    exportedAt: new Date().toISOString(),
    counts: {
      memoryItems: memoryRows.length,
      channelMemories: channelRows.length,
      skills: skillRows.length,
      workspaceFiles: workspaceRows.length,
      routines: routines.length,
      tasks: tasks.length,
      webhooks: webhooks.length,
    },
  };
  files["manifest.json"] = strToU8(JSON.stringify(manifest, null, 2));

  return zipSync(files, { level: 1 });
}

function parseBackupZip(zipBytes: Uint8Array, now: number): ParsedBackupPayload {
  let entries: Record<string, Uint8Array>;
  let sizeExceeded = false;
  try {
    let totalDecompressed = 0;
    entries = unzipSync(zipBytes, {
      filter: (file) => {
        if (sizeExceeded || file.name.endsWith("/")) return false;
        if (totalDecompressed + file.originalSize > MAX_IMPORT_DECOMPRESSED_BYTES) {
          sizeExceeded = true;
          return false;
        }
        totalDecompressed += file.originalSize;
        return true;
      },
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw invalidBackup("zip", detail);
  }
  if (sizeExceeded) {
    throw invalidBackup("zip_too_large");
  }

  const manifestBytes = entries["manifest.json"];
  if (!manifestBytes) {
    throw invalidBackup("manifest", "missing_manifest_json");
  }
  decodeSchema(
    ManifestSchema,
    parseJsonStrict(strFromU8(manifestBytes), "manifest"),
    "manifest",
  );

  const coreMemory = entries["memory/core.md"] ? strFromU8(entries["memory/core.md"]!) : null;

  const memoryItems: MemoryItemBackup[] = [];
  if (entries["memory/items.jsonl"]) {
    const rawLines = strFromU8(entries["memory/items.jsonl"]!).split(/\r?\n/);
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
      channelMemories.push({ channelId, content: strFromU8(bytes) });
    } else if (entryPath.startsWith("skills/") && entryPath.endsWith(".md")) {
      const stem = entryPath.slice("skills/".length, -".md".length);
      if (stem.includes("/")) {
        throw invalidBackup("skill_path", entryPath);
      }
      skills.push(parseSkillMarkdown(stem, strFromU8(bytes), now));
    } else if (entryPath.startsWith("workspace/")) {
      const rel = entryPath.slice("workspace/".length);
      const normPath = normalizeImportedWorkspacePath(rel);
      const content = strFromU8(bytes);
      const size = strToU8(content).byteLength;
      if (size > MAX_WORKSPACE_FILE_BYTES) {
        throw invalidBackup("workspace_file_too_large", normPath);
      }
      workspaceFiles.push({ path: normPath, content, size });
    }
  }

  const routines = entries["routines.json"]
    ? decodeSchema(RoutinesArraySchema, parseJsonStrict(strFromU8(entries["routines.json"]!), "routines"), "routines")
    : [];
  const tasks = entries["tasks.json"]
    ? decodeSchema(TasksArraySchema, parseJsonStrict(strFromU8(entries["tasks.json"]!), "tasks"), "tasks")
    : [];
  const webhooks = entries["webhooks.json"]
    ? decodeSchema(WebhooksArraySchema, parseJsonStrict(strFromU8(entries["webhooks.json"]!), "webhooks"), "webhooks")
    : [];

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

export function importPortableZip(
  target: SqlStorage | DurableObjectStorage,
  zipBytes: Uint8Array,
): { restored: Record<string, number> } {
  const now = Date.now();
  const payload = parseBackupZip(zipBytes, now);
  const restored = isDurableObjectStorage(target)
    ? target.transactionSync(() => applyBackupRestore(target.sql, payload, now))
    : applyBackupRestore(target, payload, now);
  return { restored };
}
