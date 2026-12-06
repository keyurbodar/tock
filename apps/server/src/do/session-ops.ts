import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationId, EntryRecord, TaskId } from "@earendil-works/pi-durable";
import { getSupportedThinkingLevels, type CredentialStore, type ModelThinkingLevel, type MutableModels } from "@earendil-works/pi-ai";
import { ROOT_SESSION, type PiHarness, type PiReceipt } from "agents/harness/pi";
import { fileParts, MAIN_THREAD_ID, splitMentions, type Mention, type ThreadMeta } from "@tock/protocol";
import { nameChannel } from "../channels/namer.js";
import type { ThreadIds } from "../channels/threads.js";
import type { ConversationSqliteStorage } from "../db/conversation-storage.js";
import type { Env } from "../env.js";
import { capUtf8Bytes } from "../lib/text.js";
import type { McpHub, McpToolDef } from "../mcp/mcp.js";
import type { UnifiedMemory } from "../memory/memory.js";
import type { NoteStore } from "../memory/notes.js";
import type { SkillStore } from "../memory/skills.js";
import { importPortableZip } from "../persistence/export.js";
import type { FileStore } from "../persistence/files.js";
import type { SettingsStore } from "../persistence/settings.js";
import { signShareToken, type HtmlVisualStore } from "../persistence/visuals.js";
import {
  allowedSpec,
  chatModelSpec,
  parseModelSpec,
  resolveModel,
  usesDemo,
} from "../runtime/models.js";
import { isWithinQuietHours, type PushNotifier } from "../scheduling/push.js";
import {
  resolveFollowupWhen,
  type FollowupRecord,
  type FollowupWhenInput,
  type RoutineStore,
} from "../scheduling/routines.js";
import type { Vault } from "../secrets/vault.js";
import type { WakeSessionOptions } from "../transport/rpc.js";
import { inputText, type SessionStreamHub } from "../transport/stream.js";
import type {
  FileMeta,
  NotificationUrgency,
  NotifyResult,
  OwnerSettings,
  QueuedNotificationRecord,
  ThinkingLevelOption,
} from "../types.js";

const MAX_INDEXED_TEXT_BYTES = 64 * 1024;
const VALID_THINKING_LEVELS = new Set<ThinkingLevelOption>(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);

function isFollowupPayload(payload: unknown): payload is { readonly sessionId: string; readonly note: string } {
  return (
    typeof payload === "object" &&
    payload !== null &&
    "sessionId" in payload &&
    "note" in payload &&
    typeof payload.sessionId === "string" &&
    typeof payload.note === "string"
  );
}

export interface SessionOpsDeps {
  readonly ctx: DurableObjectState;
  readonly env: Env;
  readonly harness: PiHarness;
  readonly threads: ThreadIds;
  readonly settingsStore: SettingsStore;
  readonly vault: Vault;
  readonly memory: UnifiedMemory;
  readonly mcp: McpHub;
  readonly files: FileStore;
  readonly skills: SkillStore;
  readonly routines: RoutineStore;
  readonly push: PushNotifier;
  readonly notes: NoteStore;
  readonly models: MutableModels;
  readonly credentials: CredentialStore;
  readonly stream: SessionStreamHub;
  readonly scheduler: {
    set(when: Date | string | number, callback: "runFollowup", payload: { sessionId: string; note: string }): Promise<{ id: string }>;
    list(): Promise<Array<{ id: string; callback: string; payload: unknown; time: number; type: string }>>;
    get(id: string): Promise<{ callback: string } | undefined>;
    cancel(id: string): Promise<boolean>;
  };
  readonly syncedModels: Map<string, string>;
  readonly naming: Set<string>;
  readonly modelsReadyNow: () => Promise<void>;
  readonly getPiStorage: () => ConversationSqliteStorage | null;
  readonly broadcastMeta: (threadId: string, meta: ThreadMeta) => void;
  readonly wakeSession: (opts: WakeSessionOptions) => Promise<PiReceipt>;
  readonly warn: (key: string, message: string, cause: unknown) => void;
}

export async function syncSessionModel(deps: SessionOpsDeps, sessionId: string): Promise<void> {
  const chCfg = deps.threads.channelConfigBySession(sessionId)?.config;
  const parsed = parseModelSpec(chatModelSpec(deps.env, chCfg?.model ?? deps.settingsStore.get().model));
  const thinking =
    chCfg?.thinkingLevel && VALID_THINKING_LEVELS.has(chCfg.thinkingLevel as ThinkingLevelOption)
      ? (chCfg.thinkingLevel as ThinkingLevelOption)
      : undefined;
  if (!parsed && !thinking) return;
  const key = `${parsed?.provider ?? ""}/${parsed?.id ?? ""}|${thinking ?? ""}`;
  if (deps.syncedModels.get(sessionId) === key) return;
  if (thinking) {
    const conv = await deps.harness.conversation(sessionId);
    await conv.configure(
      { ...(parsed ? { model: { provider: parsed.provider, modelId: parsed.id } } : {}), thinkingLevel: thinking },
      BACKGROUND_CONTEXT,
    );
  } else if (parsed) {
    await deps.harness.session(sessionId).setModel(parsed);
  }
  deps.syncedModels.set(sessionId, key);
}

export async function nameThread(
  deps: SessionOpsDeps,
  sessionId: string,
  text: string,
  preferredModel?: string,
): Promise<void> {
  const threadId = deps.threads.thread(sessionId);
  if (threadId === MAIN_THREAD_ID || deps.threads.named(threadId) || deps.naming.has(threadId)) return;
  deps.naming.add(threadId);
  try {
    await deps.modelsReadyNow();
    const cfg = deps.settingsStore.get();
    const spec = chatModelSpec(deps.env, cfg.backgroundModel || deps.env.BACKGROUND_MODEL || preferredModel || cfg.model);
    const resolved = resolveModel(deps.models, spec, deps.env);
    const model = resolved && !String(resolved.api).startsWith("faux") ? resolved : undefined;
  const plain = splitMentions(text)
    .map((p) => (typeof p === "string" ? p : p.kind === "file" ? fileParts(p.value).name : p.kind === "channel" ? "" : p.value))
    .join("");
    const named = await nameChannel(
      plain,
      model
        ? async (systemPrompt, prompt, signal) => {
            const reply = await deps.models.completeSimple(
              model,
              { systemPrompt, messages: [{ role: "user", content: prompt, timestamp: Date.now() }] },
              { sessionId: `tock-name-${sessionId}`, signal },
            );
            return reply.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
          }
        : null,
    );
    const meta = deps.threads.name(threadId, named);
    if (meta) deps.broadcastMeta(threadId, meta);
  } finally {
    deps.naming.delete(threadId);
  }
}

export async function readChannelHistory(deps: SessionOpsDeps, channelId: string, limit = 15) {
  const session = channelId ? deps.threads.session(channelId) : ROOT_SESSION;
  if (!session) return [];
  const clamped = Math.max(1, Math.min(50, limit));
  const page = await deps.harness.session(session).entries({ order: "descending" }, Math.min(150, clamped * 3));
  const out: Array<{ channelId: string; role: string; text: string; timestamp?: number }> = [];
  for (const entry of [...page.items].reverse()) {
    const rec = entry as unknown as {
      role?: string;
      content?: unknown;
      timestamp?: number;
      model?: readonly { role?: string; content?: unknown; timestamp?: number }[];
      data?: { role?: string; content?: unknown; timestamp?: number };
    };
    const items = rec.model?.length
      ? rec.model
      : [{ role: rec.role ?? rec.data?.role, content: rec.content ?? rec.data?.content, timestamp: rec.timestamp ?? rec.data?.timestamp }];
    for (const m of items) {
      if (m.role !== "user" && m.role !== "assistant") continue;
      const text = inputText(m.content).trim();
      if (!text) continue;
      out.push({ channelId: channelId || ROOT_SESSION, role: m.role, text: text.slice(0, 1200), timestamp: m.timestamp });
    }
  }
  return out.slice(-clamped);
}

export function searchHistory(deps: SessionOpsDeps, query: string, channelId?: string, limit = 10) {
  const needle = query.trim();
  if (!needle) return [];
  const piStorage = deps.getPiStorage();
  if (!piStorage) throw new Error("pi_storage_not_initialized");
  return piStorage.searchTranscript(needle, channelId, limit).map((hit) => ({
    channelId: hit.channelId,
    role: hit.role,
    text: hit.text.slice(0, 1200),
    ...(hit.timestamp !== undefined ? { timestamp: hit.timestamp } : {}),
  }));
}

export async function createChannelByAgent(
  deps: SessionOpsDeps,
  input: { title: string; folder?: string | null; brief?: string | null; emailAlias?: string | null },
) {
  const session = await deps.harness.sessions.create();
  await syncSessionModel(deps, session.id);
  const channelId = deps.threads.thread(String(session.id));
  deps.threads.update(channelId, { title: input.title, folder: input.folder ?? null });
  if (input.brief || input.emailAlias) {
    deps.threads.configureChannel(channelId, { brief: input.brief ?? null, emailAlias: input.emailAlias ?? null });
  }
  deps.stream.announce("thread.created", { threadId: channelId, title: input.title, folder: input.folder ?? null });
  return { channelId, title: input.title };
}

export async function postToChannel(deps: SessionOpsDeps, channelId: string, text: string) {
  const targetSession = deps.threads.session(channelId);
  if (!targetSession) throw new Error(`unknown_channel:${channelId}`);
  await deps.wakeSession({
    sessionId: targetSession,
    text: `[channel-handoff] ${text}`,
    runContextQuery: text,
    background: true,
    entry: { kind: "tock.handoff", data: { channelId } },
  });
  return { ok: true, channelId };
}

export async function consolidateSessionMemory(
  deps: SessionOpsDeps,
  sessionId: string,
  preloadedEntries?: readonly EntryRecord[],
): Promise<void> {
  const cfg = deps.settingsStore.get();
  if (cfg.memoryPaused) return;
  await deps.modelsReadyNow();
  const entries = preloadedEntries
    ? preloadedEntries.slice(-20)
    : [...(await deps.harness.session(sessionId).entries({ order: "descending" }, 20)).items].reverse();
  if (entries.length === 0) return;
  const spec = chatModelSpec(deps.env, cfg.backgroundModel || cfg.model);
  const model = usesDemo(spec) ? undefined : resolveModel(deps.models, spec, deps.env);
  if (!model) return;
  const channelId = deps.threads.channelConfigBySession(sessionId)?.threadId ?? null;
  try {
    await deps.memory.consolidateWithModel(
      deps.models,
      model,
      sessionId,
      entries.map((e) => JSON.stringify(e)).join("\n"),
      (text) => deps.vault.redact(text),
      channelId,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    deps.memory.recordConsolidationFailure(sessionId, msg);
    console.warn(`consolidateSessionMemory failed for ${sessionId}:`, msg);
  }
}

export async function notifyOwner(
  deps: SessionOpsDeps,
  title: string,
  body: string,
  urgency: NotificationUrgency = "normal",
  sessionId?: string,
): Promise<NotifyResult> {
  const cfg = deps.settingsStore.get();
  if (isWithinQuietHours(new Date(), cfg.timezone, cfg.quietHoursStart, cfg.quietHoursEnd) && urgency !== "urgent") {
    const queued = deps.push.enqueue(title, body, urgency);
    deps.stream.announce("notification.queued", queued);
    return { delivered: false, queued: true, urgency };
  }
  const ts = Date.now();
  deps.notes.put([{ id: `push:${ts}`, chat: sessionId ?? null, tone: urgency === "urgent" ? "needs" : "done", title, body, at: ts }]);
  deps.stream.announce("notification.push", { title, body, urgency, ts, ...(sessionId ? { sessionId } : {}) });
  if (deps.stream.watchers() === 0) await deps.push.deliverOffline(title, body, urgency, sessionId);
  return { delivered: true, queued: false, urgency };
}

export async function flushQueuedNotifications(
  deps: SessionOpsDeps,
): Promise<{ flushed: number; items: QueuedNotificationRecord[] }> {
  const items = deps.push.drainQueued();
  if (items.length > 0) {
    const summary = items.map((n) => `- [${n.urgency}] ${n.title}: ${n.body}`).join("\n");
    deps.stream.announce("notification.digest", { count: items.length, items, ts: Date.now() });
    await deps.push.deliverOffline(`Tock Digest (${items.length})`, summary, "normal");
  }
  return { flushed: items.length, items };
}

export function describeMention(deps: Pick<SessionOpsDeps, "threads" | "skills">, mention: Mention): string | null {
  switch (mention.kind) {
    case "channel": {
      const meta = deps.threads.meta(mention.value);
      return meta ? `the chat "${meta.title || "untitled"}" (id ${mention.value})` : null;
    }
    case "file": {
      const { id, name } = fileParts(mention.value);
      return `the file "${name}" (file id ${id}; read it with your file tools)`;
    }
    case "skill": {
      const skill = deps.skills.get(mention.value);
      return skill ? `the skill ${skill.name}: ${skill.description} (call skill_read to load it)` : null;
    }
    case "helper":
      return mention.value === "toast" ? "you, toast" : null;
    case "app":
      return `the connected app ${mention.value}`;
    case "date":
      return `the time ${mention.value}`;
    default:
      return `a ${mention.kind} named ${mention.value}`;
  }
}

export async function cancelSubagentTask(deps: SessionOpsDeps, taskId: string, conversationId?: string): Promise<boolean> {
  const pi = await deps.harness.pi();
  let cancelled = false;
  const numericConv = conversationId ? Number(conversationId) : NaN;
  if (Number.isSafeInteger(numericConv) && numericConv >= 1) {
    const conv = await pi.conversation(numericConv as ConversationId, BACKGROUND_CONTEXT);
    if (conv) {
      await conv.abort(BACKGROUND_CONTEXT, { background: true });
      cancelled = true;
    }
  }
  const numericTask = Number(taskId);
  if (Number.isSafeInteger(numericTask) && numericTask >= 1) {
    if ((await pi.abortTask(numericTask as TaskId, BACKGROUND_CONTEXT)) === "marked") cancelled = true;
  }
  return cancelled;
}

export async function configureSubagentBackgroundModel(deps: SessionOpsDeps, conversationId: string): Promise<void> {
  const parsed = parseModelSpec(allowedSpec(deps.env, deps.settingsStore.get().backgroundModel || deps.env.BACKGROUND_MODEL));
  if (parsed) await deps.harness.session(conversationId).setModel(parsed);
}

export async function scheduleFollowup(
  deps: SessionOpsDeps,
  when: FollowupWhenInput,
  note: string,
  sessionId = ROOT_SESSION,
): Promise<string> {
  const resolved = resolveFollowupWhen(when, deps.settingsStore.get().timezone);
  const job = await deps.scheduler.set(resolved, "runFollowup", { sessionId, note });
  return job.id;
}

export async function listFollowups(deps: SessionOpsDeps, sessionId?: string): Promise<FollowupRecord[]> {
  const out: FollowupRecord[] = [];
  for (const s of await deps.scheduler.list()) {
    if (s.callback !== "runFollowup" || !isFollowupPayload(s.payload)) continue;
    if (sessionId && s.payload.sessionId !== sessionId) continue;
    out.push({
      id: s.id,
      sessionId: s.payload.sessionId,
      note: s.payload.note,
      runAt: s.time * 1000,
      type: s.type === "delayed" ? "delayed" : "scheduled",
    });
  }
  return out.sort((a, b) => a.runAt - b.runAt);
}

export async function cancelFollowup(deps: SessionOpsDeps, scheduleId: string): Promise<boolean> {
  const existing = await deps.scheduler.get(scheduleId);
  return existing?.callback === "runFollowup" ? deps.scheduler.cancel(scheduleId) : false;
}

export async function registerR2File(
  deps: SessionOpsDeps,
  input: { id: string; name: string; mime: string; size: number; r2Key: string; sessionId?: string | null },
): Promise<FileMeta> {
  const now = Date.now();
  const sessionId = input.sessionId ?? null;
  deps.ctx.storage.sql.exec(
    `INSERT INTO tock_files (id, name, mime, size, storage_kind, r2_key, blob_data, extracted_json, session_id, created_at)
     VALUES (?, ?, ?, ?, 'r2', ?, NULL, NULL, ?, ?)`,
    input.id,
    input.name,
    input.mime,
    input.size,
    input.r2Key,
    sessionId,
    now,
  );
  deps.ctx.waitUntil(
    deps.files
      .readExtracted(input.id)
      .then((extracted) => {
        const text = extracted?.text?.trim();
        if (!text || !deps.files.getMeta(input.id)) return;
        deps.ctx.storage.sql.exec(
          `INSERT INTO tock_files_fts (file_id, name, mime, text, created_at) VALUES (?, ?, ?, ?, ?)`,
          input.id,
          input.name,
          input.mime,
          capUtf8Bytes(text, MAX_INDEXED_TEXT_BYTES),
          String(now),
        );
      })
      .catch((err) => deps.warn(`r2-extract:${input.id}`, "deferred R2 extraction failed", err)),
  );
  return { id: input.id, name: input.name, mime: input.mime, size: input.size, storageKind: "r2", sessionId, createdAt: now };
}

export async function importBackupAndSync(
  deps: SessionOpsDeps,
  bytes: Uint8Array,
): Promise<{ restored: Record<string, number> }> {
  const result = await importPortableZip(deps.ctx.storage, bytes);
  deps.memory.invalidateCaches();
  const timezone = deps.settingsStore.get().timezone;
  for (const r of deps.routines.list()) {
    if (!r.enabled && !r.schedulerJobId) continue;
    await deps.routines.upsert(
      {
        id: r.id, name: r.name, schedule: r.schedule, scheduleType: r.scheduleType, prompt: r.prompt,
        checkScript: r.checkScript, quietIfUnchanged: r.quietIfUnchanged, enabled: r.enabled,
        channelId: r.channelId, watchKind: r.watchKind, watchTarget: r.watchTarget,
        autoDeleteOnMatch: r.autoDeleteOnMatch, surfaceId: r.surfaceId,
      },
      timezone,
    );
  }
  return result;
}

export async function listAvailableModels(
  deps: SessionOpsDeps,
  provider?: string,
): Promise<Array<{ provider: string; id: string; name: string; reasoning: boolean; thinkingLevels: ModelThinkingLevel[]; contextWindow: number; cost: { input: number; output: number } }>> {
  await deps.modelsReadyNow();
  const providers = provider ? [provider] : deps.models.getProviders().map((p) => p.id);
  return providers.flatMap((pid) =>
    deps.models.getModels(pid).map((m) => ({
      provider: m.provider,
      id: m.id,
      name: m.name,
      reasoning: m.reasoning,
      thinkingLevels: getSupportedThinkingLevels(m),
      contextWindow: m.contextWindow,
      cost: { input: m.cost.input, output: m.cost.output },
    })),
  );
}

export function indexMcpTools(
  mcp: McpHub,
  serverName: string,
  tools: ReadonlyArray<{ name: string; description: string; inputSchemaJson: string; readOnly: boolean }>,
): { indexed: string[] } {
  const defs: McpToolDef[] = tools.map((t) => ({
    serverName,
    name: t.name,
    description: t.description,
    inputSchema: JSON.parse(t.inputSchemaJson || "{}") as Record<string, unknown>,
    readOnly: t.readOnly,
  }));
  return { indexed: mcp.indexTools(serverName, defs).map((t) => t.name) };
}

export function searchMcpTools(mcp: McpHub, query: string, opts?: { serverName?: string; limit?: number }) {
  const res = mcp.searchTools(query, opts);
  return {
    matches: res.matches,
    tools: res.tools.map((t) => ({
      serverName: t.serverName,
      name: t.name,
      description: t.description,
      inputSchemaJson: JSON.stringify(t.inputSchema),
      readOnly: t.readOnly,
    })),
  };
}

export async function configureSession(
  deps: Pick<SessionOpsDeps, "harness" | "env">,
  sessionId: string,
  opts: { model?: string; thinkingLevel?: ThinkingLevelOption },
) {
  const conv = await deps.harness.conversation(sessionId);
  const parsedModel = opts.model ? parseModelSpec(allowedSpec(deps.env, opts.model)) : undefined;
  if (opts.model && !parsedModel) throw new Error("invalid_model_spec");
  await conv.configure(
    {
      ...(parsedModel ? { model: { provider: parsedModel.provider, modelId: parsedModel.id } } : {}),
      ...(opts.thinkingLevel ? { thinkingLevel: opts.thinkingLevel } : {}),
    },
    BACKGROUND_CONTEXT,
  );
  return { sessionId, model: parsedModel ?? undefined, thinkingLevel: opts.thinkingLevel };
}

export async function updateSettings(
  deps: Pick<SessionOpsDeps, "env" | "settingsStore" | "harness" | "syncedModels" | "routines">,
  patch: Partial<Omit<OwnerSettings, "updatedAt">>,
): Promise<OwnerSettings> {
  for (const k of ["model", "backgroundModel"] as const) {
    if (patch[k] && !allowedSpec(deps.env, patch[k])) throw new Error("invalid_model_spec");
  }
  const updated = deps.settingsStore.update(patch);
  if (patch.model) {
    const parsed = parseModelSpec(patch.model);
    if (parsed) {
      await deps.harness.session(ROOT_SESSION).setModel(parsed);
      deps.syncedModels.set(ROOT_SESSION, `${parsed.provider}/${parsed.id}`);
    }
  }
  if (patch.proactiveHeartbeat !== undefined || patch.morningBriefTime !== undefined || patch.timezone !== undefined) {
    await deps.routines.syncBuiltins(updated, patch.timezone !== undefined);
  }
  return updated;
}

export async function createVisualShareToken(
  visuals: HtmlVisualStore,
  owner: string,
  masterKey: string,
  visualId: string,
  ttlSeconds?: number,
) {
  if (!visuals.get(visualId)) throw new Error(`visual_not_found:${visualId}`);
  const nonce = crypto.randomUUID().replace(/-/g, "");
  visuals.setShareToken(visualId, nonce);
  const exp = ttlSeconds !== undefined ? Date.now() + ttlSeconds * 1000 : undefined;
  const token = await signShareToken(
    { owner, visualId, nonce, ...(exp !== undefined ? { exp } : {}) },
    masterKey,
  );
  return { token, urlPath: `/p/${token}`, ...(exp !== undefined ? { exp } : {}) };
}
