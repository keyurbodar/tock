import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { getSupportedThinkingLevels, type ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { EntryRecord } from "@earendil-works/pi-durable";
import { ROOT_SESSION } from "agents/harness/pi";
import { fileParts, MAIN_THREAD_ID, splitMentions } from "@tock/protocol";
import { isWithinQuietHours } from "../automation/push.js";
import { nameChannel } from "../channels/namer.js";
import { importPortableZip } from "../files/backup-import.js";
import {
  allowedSpec,
  chatModelSpec,
  defaultModelSpec,
  parseModelSpec,
  resolveModel,
  usesDemo,
} from "../runtime/models.js";
import type {
  NotificationUrgency,
  NotifyResult,
  OwnerSettings,
  QueuedNotificationRecord,
  ThinkingLevelOption,
} from "../types.js";
import type { TockContext } from "./context.js";

const VALID_THINKING_LEVELS = new Set<ThinkingLevelOption>(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);

export async function syncSessionModel(ctx: TockContext, sessionId: string): Promise<void> {
  await ctx.modelsReadyNow();
  const chCfg = ctx.threads.channelConfigBySession(sessionId)?.config;
  const candidate = chatModelSpec(ctx.env, chCfg?.model ?? ctx.settingsStore.get().model);
  const spec = resolveModel(ctx.models, candidate, ctx.env) ? candidate : defaultModelSpec(ctx.env);
  const parsed = parseModelSpec(spec);
  const thinking =
    chCfg?.thinkingLevel && VALID_THINKING_LEVELS.has(chCfg.thinkingLevel as ThinkingLevelOption)
      ? (chCfg.thinkingLevel as ThinkingLevelOption)
      : undefined;
  if (!parsed && !thinking) return;
  const key = `${parsed?.provider ?? ""}/${parsed?.id ?? ""}|${thinking ?? ""}`;
  if (ctx.syncedModels.get(sessionId) === key) return;
  if (thinking) {
    const conv = await ctx.harness.conversation(sessionId);
    await conv.configure(
      { ...(parsed ? { model: { provider: parsed.provider, modelId: parsed.id } } : {}), thinkingLevel: thinking },
      BACKGROUND_CONTEXT,
    );
  } else if (parsed) {
    await ctx.harness.session(sessionId).setModel(parsed);
  }
  ctx.syncedModels.set(sessionId, key);
}

export async function nameThread(
  ctx: TockContext,
  sessionId: string,
  text: string,
  preferredModel?: string,
): Promise<void> {
  const threadId = ctx.threads.thread(sessionId);
  if (threadId === MAIN_THREAD_ID || ctx.threads.named(threadId) || ctx.naming.has(threadId)) return;
  ctx.naming.add(threadId);
  try {
    await ctx.modelsReadyNow();
    const cfg = ctx.settingsStore.get();
    const spec = chatModelSpec(ctx.env, cfg.backgroundModel || ctx.env.BACKGROUND_MODEL || preferredModel || cfg.model);
    const resolved = resolveModel(ctx.models, spec, ctx.env);
    const model = resolved && !String(resolved.api).startsWith("faux") ? resolved : undefined;
    const plain = splitMentions(text)
      .map((p) => (typeof p === "string" ? p : p.kind === "file" ? fileParts(p.value).name : p.kind === "channel" ? "" : p.value))
      .join("");
    const named = await nameChannel(
      plain,
      model
        ? async (systemPrompt, prompt, signal) => {
            const reply = await ctx.models.completeSimple(
              model,
              { systemPrompt, messages: [{ role: "user", content: prompt, timestamp: Date.now() }] },
              { sessionId: `tock-name-${sessionId}`, signal },
            );
            return reply.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
          }
        : null,
    );
    const meta = ctx.threads.name(threadId, named);
    if (meta) ctx.broadcastMeta(threadId, meta);
  } finally {
    ctx.naming.delete(threadId);
  }
}

export async function consolidateSessionMemory(
  ctx: TockContext,
  sessionId: string,
  preloadedEntries?: readonly EntryRecord[],
): Promise<void> {
  const cfg = ctx.settingsStore.get();
  if (cfg.memoryPaused) return;
  await ctx.modelsReadyNow();
  const entries = preloadedEntries
    ? preloadedEntries.slice(-20)
    : [...(await ctx.harness.session(sessionId).entries({ order: "descending" }, 20)).items].reverse();
  if (entries.length === 0) return;
  const spec = chatModelSpec(ctx.env, cfg.backgroundModel || cfg.model);
  const model = usesDemo(spec) ? undefined : resolveModel(ctx.models, spec, ctx.env);
  if (!model) return;
  const channelId = ctx.threads.channelConfigBySession(sessionId)?.threadId ?? null;
  try {
    await ctx.memory.consolidateWithModel(
      ctx.models,
      model,
      sessionId,
      entries.map((e) => JSON.stringify(e)).join("\n"),
      (text) => ctx.vault.redact(text),
      channelId,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    ctx.memory.recordConsolidationFailure(sessionId, msg);
    console.warn(`consolidateSessionMemory failed for ${sessionId}:`, msg);
  }
}

export async function notifyOwner(
  ctx: TockContext,
  title: string,
  body: string,
  urgency: NotificationUrgency = "normal",
  sessionId?: string,
): Promise<NotifyResult> {
  const cfg = ctx.settingsStore.get();
  if (isWithinQuietHours(new Date(), cfg.timezone, cfg.quietHoursStart, cfg.quietHoursEnd) && urgency !== "urgent") {
    const queued = ctx.push.enqueue(title, body, urgency);
    ctx.announce("notification.queued", queued);
    return { delivered: false, queued: true, urgency };
  }
  const ts = Date.now();
  ctx.notes.put([{ id: `push:${ts}`, chat: sessionId ?? null, tone: urgency === "urgent" ? "needs" : "done", title, body, at: ts }]);
  ctx.announce("notification.push", { title, body, urgency, ts, ...(sessionId ? { sessionId } : {}) });
  if (ctx.stream.watchers() === 0) await ctx.push.deliverOffline(title, body, urgency, sessionId);
  return { delivered: true, queued: false, urgency };
}

export async function flushQueuedNotifications(
  ctx: TockContext,
): Promise<{ flushed: number; items: QueuedNotificationRecord[] }> {
  const items = ctx.push.drainQueued();
  if (items.length > 0) {
    const summary = items.map((n) => `- [${n.urgency}] ${n.title}: ${n.body}`).join("\n");
    ctx.announce("notification.digest", { count: items.length, items, ts: Date.now() });
    await ctx.push.deliverOffline(`Tock Digest (${items.length})`, summary, "normal");
  }
  return { flushed: items.length, items };
}

export async function importBackupAndSync(
  ctx: TockContext,
  bytes: Uint8Array,
): Promise<{ restored: Record<string, number> }> {
  const result = await importPortableZip(ctx.ctx.storage, bytes);
  ctx.memory.invalidateCaches();
  await ctx.routines.resyncAll(ctx.settingsStore.get().timezone);
  return result;
}

export async function listAvailableModels(
  ctx: TockContext,
  provider?: string,
): Promise<Array<{ provider: string; id: string; name: string; reasoning: boolean; thinkingLevels: ModelThinkingLevel[]; contextWindow: number; cost: { input: number; output: number } }>> {
  await ctx.modelsReadyNow();
  const providers = provider ? [provider] : ctx.models.getProviders().map((p) => p.id);
  return providers.flatMap((pid) =>
    ctx.models.getModels(pid).map((m) => ({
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

export async function configureSession(
  ctx: TockContext,
  sessionId: string,
  opts: { model?: string; thinkingLevel?: ThinkingLevelOption },
) {
  const conv = await ctx.harness.conversation(sessionId);
  const parsedModel = opts.model ? parseModelSpec(allowedSpec(ctx.env, opts.model)) : undefined;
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
  ctx: TockContext,
  patch: Partial<Omit<OwnerSettings, "updatedAt">>,
): Promise<OwnerSettings> {
  for (const k of ["model", "backgroundModel"] as const) {
    if (patch[k] && !allowedSpec(ctx.env, patch[k])) throw new Error("invalid_model_spec");
  }
  const updated = ctx.settingsStore.update(patch);
  if (patch.model) {
    const parsed = parseModelSpec(patch.model);
    if (parsed) {
      await ctx.harness.session(ROOT_SESSION).setModel(parsed);
      ctx.syncedModels.set(ROOT_SESSION, `${parsed.provider}/${parsed.id}`);
    }
  }
  if (patch.proactiveHeartbeat !== undefined || patch.morningBriefTime !== undefined || patch.timezone !== undefined) {
    await ctx.routines.syncBuiltins(updated, patch.timezone !== undefined);
  }
  return updated;
}
