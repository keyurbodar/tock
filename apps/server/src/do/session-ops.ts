import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { getSupportedThinkingLevels, type ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { EntryRecord } from "@earendil-works/pi-durable";
import { ROOT_SESSION } from "agents/harness/pi";
import { fileParts, MAIN_THREAD_ID, splitMentions } from "@kiko/protocol";
import { isWithinQuietHours } from "../automation/push.js";
import { nameChannel } from "../channels/namer.js";
import { Backup } from "../files/Backup.js";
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
import { createCloudflarePhotonImages } from "@earendil-works/pi-durable/images/cloudflare";
import { fitImage } from "@earendil-works/pi-durable/images/fit";
import { isVisionImageMime } from "../runtime/tools/files.js";
import type { KikoContext } from "./context.js";

const USER_IMAGE_LIMITS = { maxWidth: 2000, maxHeight: 2000, maxBytes: Math.floor(4.5 * 1024 * 1024) } as const;
const MAX_RAW_USER_IMAGE_BYTES = 20 * 1024 * 1024;
const photonImages = createCloudflarePhotonImages();

export async function buildUserInput(
  ctx: KikoContext,
  text: string,
): Promise<string | Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }>> {
  const fileIds: string[] = [];
  const seen = new Set<string>();
  const addId = (id: string | undefined) => {
    if (!id || seen.has(id) || fileIds.length >= 4) return;
    seen.add(id);
    fileIds.push(id);
  };
  for (const m of text.matchAll(/\((?:kiko|tock)-file:([\w-]+)\)/g)) addId(m[1]);
  for (const m of text.matchAll(/@file:"?([\w-]+)\//g)) addId(m[1]);
  if (fileIds.length === 0) return text;

  const images: Array<{ type: "image"; data: string; mimeType: string }> = [];
  const notes: string[] = [];
  for (const id of fileIds) {
    const loaded = await ctx.domain.runPromise(ctx.files.get(id)).catch(() => null);
    if (!loaded) continue;
    if (!isVisionImageMime(loaded.meta.mime) || loaded.bytes.byteLength > MAX_RAW_USER_IMAGE_BYTES) continue;
    const fitted = await fitImage(loaded.bytes, loaded.meta.mime, USER_IMAGE_LIMITS, photonImages);
    if (fitted.kind === "fitted") {
      images.push(fitted.image);
      notes.push(...fitted.notes);
    } else {
      notes.push(fitted.note);
    }
  }
  if (images.length === 0) return text;
  const contentText = notes.length > 0 ? `${text}\n\n[Image notes: ${notes.join("; ")}]` : text;
  return [{ type: "text", text: contentText }, ...images];
}

const VALID_THINKING_LEVELS = new Set<ThinkingLevelOption>(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);

export async function syncSessionModel(ctx: KikoContext, sessionId: string): Promise<void> {
  await ctx.modelsReadyNow();
  const chCfg = ctx.domain.runSync(ctx.threads.channelConfigBySession(sessionId))?.config;
  const creds = await ctx.credentials.list().catch(() => []);
  const configuredProviders = new Set(creds.map((c) => c.providerId));
  const configuredSpec = chCfg?.model ?? ctx.domain.runSync(ctx.settingsStore.get()).model;
  let spec: string | null = null;
  if (configuredSpec) {
    const parsedCandidate = parseModelSpec(configuredSpec);
    if (
      parsedCandidate &&
      resolveModel(ctx.models, configuredSpec, ctx.env) &&
      (configuredProviders.size === 0 || configuredProviders.has(parsedCandidate.provider))
    ) {
      spec = configuredSpec;
    }
  }
  if (!spec && configuredProviders.size > 0) {
    for (const providerId of configuredProviders) {
      const first = ctx.models.getModels(providerId)?.[0];
      if (first) {
        spec = `${providerId}/${first.id}`;
        break;
      }
    }
  }
  if (!spec) {
    const fallback = chatModelSpec(ctx.env, configuredSpec);
    spec = resolveModel(ctx.models, fallback, ctx.env) ? fallback : defaultModelSpec(ctx.env);
  }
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
  ctx: KikoContext,
  sessionId: string,
  text: string,
  preferredModel?: string,
): Promise<void> {
  const threadId = ctx.domain.runSync(ctx.threads.thread(sessionId));
  if (threadId === MAIN_THREAD_ID || ctx.domain.runSync(ctx.threads.named(threadId)) || ctx.naming.has(threadId)) return;
  ctx.naming.add(threadId);
  try {
    await ctx.modelsReadyNow();
    const cfg = ctx.domain.runSync(ctx.settingsStore.get());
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
              { sessionId: `kiko-name-${sessionId}`, signal },
            );
            return reply.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
          }
        : null,
    );
    const meta = ctx.domain.runSync(ctx.threads.name(threadId, named));
    if (meta) ctx.broadcastMeta(threadId, meta);
  } finally {
    ctx.naming.delete(threadId);
  }
}

export async function consolidateSessionMemory(
  ctx: KikoContext,
  sessionId: string,
  preloadedEntries?: readonly EntryRecord[],
): Promise<void> {
  const cfg = ctx.domain.runSync(ctx.settingsStore.get());
  if (cfg.memoryPaused) return;
  await ctx.modelsReadyNow();
  const entries = preloadedEntries
    ? preloadedEntries.slice(-20)
    : [...(await ctx.harness.session(sessionId).entries({ order: "descending" }, 20)).items].reverse();
  if (entries.length === 0) return;
  const spec = chatModelSpec(ctx.env, cfg.backgroundModel || cfg.model);
  const model = usesDemo(spec) ? undefined : resolveModel(ctx.models, spec, ctx.env);
  if (!model) return;
  const channelId = ctx.domain.runSync(ctx.threads.channelConfigBySession(sessionId))?.threadId ?? null;
  try {
    await ctx.domain.runPromise(ctx.memory.consolidateWithModel(
      ctx.models,
      model,
      sessionId,
      entries.map((e) => JSON.stringify(e)).join("\n"),
      (text) => ctx.vault.redact(text),
      channelId,
    ));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    ctx.domain.runSync(ctx.memory.recordConsolidationFailure(sessionId, msg));
    console.warn(`consolidateSessionMemory failed for ${sessionId}:`, msg);
  }
}

export async function notifyOwner(
  ctx: KikoContext,
  title: string,
  body: string,
  urgency: NotificationUrgency = "normal",
  sessionId?: string,
): Promise<NotifyResult> {
  const cfg = ctx.domain.runSync(ctx.settingsStore.get());
  if (isWithinQuietHours(new Date(), cfg.timezone, cfg.quietHoursStart, cfg.quietHoursEnd) && urgency !== "urgent") {
    const queued = ctx.push.enqueue(title, body, urgency);
    ctx.announce("notification.queued", queued);
    return { delivered: false, queued: true, urgency };
  }
  const ts = Date.now();
  ctx.domain.runSync(ctx.notes.put([{ id: `push:${ts}`, chat: sessionId ?? null, tone: urgency === "urgent" ? "needs" : "done", title, body, at: ts }]));
  ctx.announce("notification.push", { title, body, urgency, ts, ...(sessionId ? { sessionId } : {}) });
  if (ctx.stream.watchers() === 0) await ctx.push.deliverOffline(title, body, urgency, sessionId);
  return { delivered: true, queued: false, urgency };
}

export async function flushQueuedNotifications(
  ctx: KikoContext,
): Promise<{ flushed: number; items: QueuedNotificationRecord[] }> {
  const items = ctx.push.drainQueued();
  if (items.length > 0) {
    const summary = items.map((n) => `- [${n.urgency}] ${n.title}: ${n.body}`).join("\n");
    ctx.announce("notification.digest", { count: items.length, items, ts: Date.now() });
    await ctx.push.deliverOffline(`Kiko Digest (${items.length})`, summary, "normal");
  }
  return { flushed: items.length, items };
}

export async function importBackupAndSync(
  ctx: KikoContext,
  bytes: Uint8Array,
): Promise<{ restored: Record<string, number> }> {
  const result = await ctx.domain.runPromise(Backup.use((backup) => backup.importZip(bytes)));
  ctx.domain.runSync(ctx.memory.invalidateCaches());
  await ctx.routines.resyncAll(ctx.domain.runSync(ctx.settingsStore.get()).timezone);
  return result;
}

export async function listAvailableModels(
  ctx: KikoContext,
  provider?: string,
): Promise<Array<{ provider: string; id: string; name: string; reasoning: boolean; thinkingLevels: ModelThinkingLevel[]; contextWindow: number; cost: { input: number; output: number } }>> {
  await ctx.modelsReadyNow();
  let providers: string[];
  if (provider) {
    providers = [provider];
  } else {
    const creds = await ctx.credentials.list();
    const connectedIds = new Set(creds.map((c) => c.providerId));
    providers = ctx.models
      .getProviders()
      .map((p) => p.id)
      .filter((id) => connectedIds.has(id));
  }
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

/**
 * When a user connects a provider via OAuth or API key, if the current default model
 * is unset or points to an unconnected provider (e.g. legacy default), automatically
 * point settings.model at a valid model from the newly connected provider.
 */
export async function syncDefaultModelOnProviderConnect(
  ctx: KikoContext,
  providerId: string,
): Promise<void> {
  await ctx.modelsReadyNow();
  const providerModels = ctx.models.getModels(providerId);
  if (providerModels.length === 0) return;
  const creds = await ctx.credentials.list();
  const connectedIds = new Set(creds.map((c) => c.providerId));
  const current = ctx.domain.runSync(ctx.settingsStore.get()).model;
  const currentProvider = current ? parseModelSpec(current)?.provider : undefined;
  if (currentProvider && connectedIds.has(currentProvider)) return;
  const preferred = providerModels.find((m) => m.reasoning) ?? providerModels[0]!;
  ctx.domain.runSync(ctx.settingsStore.update({ model: `${preferred.provider}/${preferred.id}` }));
  ctx.announce("domain.changed", { domain: "settings", action: "upsert", id: "default" });
}

export async function configureSession(
  ctx: KikoContext,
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
  // Persist onto the thread row so reloads (syncSessionModel reads the channel
  // config) keep the choice, and broadcast thread.meta so other tabs follow.
  const threadId =
    ctx.domain.runSync(ctx.threads.threadOfSession(sessionId)) ?? (sessionId === ROOT_SESSION ? MAIN_THREAD_ID : undefined);
  if (threadId) {
    const prev = ctx.domain.runSync(ctx.threads.channelConfig(threadId));
    const modelChanged = opts.model !== undefined && prev?.model !== opts.model;
    const thinkingChanged = opts.thinkingLevel !== undefined && prev?.thinkingLevel !== opts.thinkingLevel;
    if (prev && (modelChanged || thinkingChanged)) {
      ctx.domain.runSync(ctx.threads.configureChannel(threadId, {
        ...(opts.model !== undefined ? { model: opts.model } : {}),
        ...(opts.thinkingLevel !== undefined ? { thinkingLevel: opts.thinkingLevel } : {}),
      }));
      const meta = ctx.domain.runSync(ctx.threads.meta(threadId));
      if (meta) ctx.broadcastMeta(threadId, meta);
    }
  }
  return { sessionId, model: parsedModel ?? undefined, thinkingLevel: opts.thinkingLevel };
}

export async function updateSettings(
  ctx: KikoContext,
  patch: Partial<Omit<OwnerSettings, "updatedAt">>,
): Promise<OwnerSettings> {
  for (const k of ["model", "backgroundModel"] as const) {
    if (patch[k] && !allowedSpec(ctx.env, patch[k])) throw new Error("invalid_model_spec");
  }
  const updated = ctx.domain.runSync(ctx.settingsStore.update(patch));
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
