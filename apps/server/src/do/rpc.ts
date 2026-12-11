import { historyPage, toolOutput } from "./chat-history.js";
import type { DomainRuntime } from "../platform/DomainRuntime.js";
import { ROOT_SESSION } from "agents/harness/pi";
import { MAIN_THREAD_ID, type RequestTag, type WorkspaceSearchHit } from "@kiko/protocol";
import { executePipeline, resumePipeline } from "../automation/pipeline-runner.js";
import {
  disconnectProvider,
  getProviderOAuthStatus,
  listPiProviders,
  startProviderOAuth,
  submitProviderOAuthPrompt,
  validateAndSaveProviderApiKey,
} from "../runtime/provider-auth.js";
import { executeRoutine } from "../automation/routine-runner.js";
import { summarizeSend } from "../channels/summary.js";
import { isThreadId, type SettledCursor, type Threads } from "../channels/Threads.js";
import { searchStoredFiles } from "../files/store.js";
import {
  channelIdFromWorkspacePath,
  folderFromWorkspacePath,
  normalizeWorkspacePath,
} from "../files/workspace.js";
import { searchMcpRegistry } from "../mcp/catalog.js";
import { mcpServerView } from "../mcp/policy.js";
import type { ClientFrame } from "../types.js";
import { cancelSubagentTask, refreshArtifactWithBroadcast, type KikoContext } from "./context.js";
import { ANSWER_SEND_WINDOW_MS } from "./run-state.js";
import * as ops from "./session-ops.js";
import { publicEntries } from "./stream-diff.js";

/** Pi errors meaning the stored conversation no longer exists (orphaned session). */
export function isMissingPiSessionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes("Unknown pi session") ||
    msg.includes("Invalid pi session") ||
    msg.includes("Unknown conversation") ||
    msg.includes("not found")
  );
}

export function publicPayload(domain: DomainRuntime, threads: Threads["Service"], payload: unknown): unknown {
  if (!payload || typeof payload !== "object" || !("sessionId" in payload)) return payload;
  const sessionId = (payload as { sessionId: unknown }).sessionId;
  if (typeof sessionId !== "string" || isThreadId(sessionId)) return payload;
  // Read path: never create a phantom thread row just to translate an id.
  return { ...payload, sessionId: domain.runSync(threads.threadOfSession(sessionId)) ?? sessionId };
}

async function resolveThread(
  ctx: KikoContext,
  frame: ClientFrame,
): Promise<{ frame: ClientFrame; draft?: string }> {
  if (!("sessionId" in frame) || typeof frame.sessionId !== "string" || !isThreadId(frame.sessionId)) {
    return { frame };
  }
  const known = ctx.domain.runSync(ctx.threads.session(frame.sessionId));
  if (known) {
    // Rebind orphaned legacy sessions (e.g. from pre-SQLite storage upgrades) before sending.
    if (known !== ROOT_SESSION && frame.type === "chat.send") {
      try {
        await ctx.harness.session(known).messages();
      } catch (err) {
        if (isMissingPiSessionError(err)) {
          const fresh = await ctx.harness.sessions.create();
          await ctx.syncSessionModel(String(fresh.id));
          ctx.domain.runSync(ctx.threads.rebind(frame.sessionId, String(fresh.id)));
          return { frame: { ...frame, sessionId: String(fresh.id) } as ClientFrame };
        }
      }
    }
    return { frame: { ...frame, sessionId: known } as ClientFrame };
  }
  if (frame.type !== "chat.send") return { frame, draft: frame.sessionId };
  const session = await ctx.harness.sessions.create();
  await ctx.syncSessionModel(String(session.id));
  ctx.domain.runSync(ctx.threads.bind(frame.sessionId, String(session.id)));
  return { frame: { ...frame, sessionId: String(session.id) } as ClientFrame };
}

/** A chat the server does not have yet (the client minted its id): it holds nothing until the first send binds it. */
function draftFrame(frame: ClientFrame): unknown {
  switch (frame.type) {
    case "session.messages":
    case "file.list":
      return [];
    case "chat.abort":
      return { aborted: false };
    default:
      throw new Error("unknown_thread");
  }
}

async function takeOverAndFoldBacklog(
  ctx: KikoContext,
  sessionId: string,
  text: string,
  opts: { readonly answeredAsk: boolean },
): Promise<string> {
  const [live, inbox] = await Promise.all([
    ctx.stream.conversationDoc(sessionId, "pi.live").catch((err) => {
      console.warn(`takeOverAndFoldBacklog conversationDoc(${sessionId}, pi.live) failed:`, err);
      return undefined;
    }) as Promise<{ run?: unknown } | undefined>,
    ctx.stream.conversationDoc(sessionId, "pi.inbox").catch(() => undefined),
  ]);
  const shouldEnd =
    !opts.answeredAsk &&
    (live?.run !== undefined ||
      ctx.runState.getPendingAsk(sessionId) !== undefined ||
      ctx.runningSessions.has(sessionId));
  if (shouldEnd) {
    await ctx.endRun(sessionId);
  }
  const hasInboxItems = Boolean((inbox as { items?: readonly unknown[] } | undefined)?.items?.length);
  if (!hasInboxItems) return text;
  const backlog = await ctx.stream.queuedSends(sessionId, shouldEnd ? undefined : inbox);
  if (backlog.length === 0) return text;
  await Promise.all(
    backlog.map((send) => ctx.harness.abort({ session: sessionId, operationId: send.operationId })),
  );
  const foldedPlaced = backlog.map((send) => ({ operationId: send.operationId, entryId: "folded" }));
  if (foldedPlaced.length > 0) {
    ctx.stream.change(ctx.domain.runSync(ctx.threads.thread(sessionId)), { placed: foldedPlaced, queued: [] });
  }
  return [...backlog.map((send) => send.text), text].join("\n\n");
}

function sanitizeVisualContext(visualContext: string | undefined): string {
  if (!visualContext) return "";
  return [...visualContext]
    .map((ch) => {
      const c = ch.charCodeAt(0);
      return c < 32 && c !== 10 && c !== 9 ? " " : ch;
    })
    .join("")
    .trim()
    .slice(0, 2000);
}

/**
 * One request from a client: the transport decoded the payload with the `Requests` schema table,
 * so the tag picks the work and nothing is re-validated here.
 */
export async function dispatchRpcRequest(
  ctx: KikoContext,
  tag: RequestTag,
  body: Record<string, unknown>,
): Promise<unknown> {
  const { frame, draft } = await resolveThread(ctx, { ...body, type: tag } as ClientFrame);
  if (draft !== undefined) return draftFrame(frame);
  switch (frame.type) {
    case "chat.subscribe":
    case "events.subscribe":
      throw new Error("streamed_method");
    case "chat.history":
      return await historyPage(ctx, frame.sessionId, frame.before, frame.limit);
    case "chat.toolOutput":
      return await toolOutput(ctx, frame.sessionId, frame.entryId);
    case "ask.answer":
      return await ctx.runState.answerAsk(frame.sessionId ?? ROOT_SESSION, frame.answer);
    case "session.configure":
      return await ops.configureSession(ctx, frame.sessionId ?? ROOT_SESSION, {
        model: frame.model,
        thinkingLevel: frame.thinkingLevel,
      });
    case "chat.send": {
      const sessionId = frame.sessionId ?? ROOT_SESSION;
      const cleanCtx = sanitizeVisualContext(frame.visualContext);
      const threadId = ctx.domain.runSync(ctx.threads.thread(sessionId));
      const resumed = ctx.domain.runSync(ctx.threads.sent(threadId, summarizeSend(frame.text), Date.now()));
      if (resumed) ctx.broadcastMeta(threadId, resumed);
      const ask = ctx.runState.getPendingAsk(sessionId);
      const justAnswered = ask?.answered === true && Date.now() - (ask.answeredAt ?? 0) < ANSWER_SEND_WINDOW_MS;
      ctx.beginWake(sessionId);
      let receipt: Awaited<ReturnType<KikoContext["wakeSession"]>>;
      try {
        const text = await takeOverAndFoldBacklog(ctx, sessionId, frame.text, { answeredAsk: justAnswered });
        receipt = await ctx.wakeSession({
          sessionId,
          // Always carry the thread id so ensureLiveSession rebinds a healed
          // fresh pi session to this thread instead of spawning a ghost.
          threadId,
          text,
          runContextQuery: frame.text,
          visualContext: cleanCtx,
          model: frame.model,
          thinkingLevel: frame.thinkingLevel,
          operationId: frame.operationId,
          onAbort: "keep",
        });
      } finally {
        ctx.endWake(sessionId);
      }
      ctx.ctx.waitUntil(
        ops.nameThread(ctx, sessionId, frame.text, frame.model).catch((err) => {
          console.warn(`nameThread(${sessionId}) failed:`, err);
        }),
      );
      return { ...receipt, queued: await ctx.stream.announceQueue(sessionId) };
    }
    case "chat.abort": {
      const sessionId = frame.sessionId ?? ROOT_SESSION;
      const aborted = await ctx.harness.abort({ session: sessionId, operationId: frame.operationId });
      const ask = ctx.runState.getPendingAsk(sessionId);
      if (ask && frame.operationId === undefined) ctx.runState.trackAsk(sessionId, ask.taskId, null);
      if (frame.operationId === undefined && (await ctx.stream.queuedSends(sessionId)).length > 0) {
        await ctx.stream.ensureSessionWatch(sessionId);
        await ctx.harness.session(sessionId).continue();
      }
      if (frame.operationId === undefined && !aborted) {
        ctx.runningSessions.delete(sessionId);
        ctx.stream.clearLiveSent(ctx.domain.runSync(ctx.threads.threadOfSession(sessionId)) ?? sessionId);
        ctx.announce("session.status", { sessionId, busy: false });
      }
      return { aborted, queued: await ctx.stream.announceQueue(sessionId) };
    }
    case "chat.steer": {
      const sessionId = frame.sessionId ?? ROOT_SESSION;
      const queued = await ctx.stream.queuedSends(sessionId);
      const target = queued.find((q) => q.operationId === frame.operationId);
      if (!target) return { accepted: false, queued };
      ctx.beginWake(sessionId);
      let receipt: Awaited<ReturnType<KikoContext["wakeSession"]>>;
      try {
        await ctx.harness.abort({ session: sessionId, operationId: frame.operationId });
        await ctx.harness.abort({ session: sessionId });
        const steeredOpId = `${frame.operationId}:steer:${Date.now()}`;
        receipt = await ctx.wakeSession({
          sessionId,
          threadId: ctx.domain.runSync(ctx.threads.threadOfSession(sessionId)) ?? null,
          text: target.text,
          operationId: steeredOpId,
          onAbort: "keep",
        });
      } finally {
        ctx.endWake(sessionId);
      }
      return { ...receipt, queued: await ctx.stream.announceQueue(sessionId) };
    }
    case "session.list":
      return await ctx.listSessionSummaries();
    case "session.settled":
      return {
        threads: ctx.listed(
          ctx.domain.runSync(ctx.threads.settledPage(frame.before satisfies SettledCursor, frame.limit)),
          await ctx.busySessions(),
        ),
      };
    case "session.search":
      return { threads: ctx.listed(ctx.domain.runSync(ctx.threads.search(frame.query, frame.limit ?? 20)), await ctx.busySessions()) };
    case "owner.get": {
      const email = ctx.getOwner();
      const local = email.split("@")[0] || email;
      return { email, name: local.charAt(0).toUpperCase() + local.slice(1) };
    }
    case "session.create": {
      const session = await ctx.harness.sessions.create();
      await ctx.syncSessionModel(String(session.id));
      const threadId =
        frame.threadId && isThreadId(frame.threadId) && !ctx.domain.runSync(ctx.threads.session(frame.threadId))
          ? (ctx.domain.runSync(ctx.threads.bind(frame.threadId, String(session.id))), frame.threadId)
          : ctx.domain.runSync(ctx.threads.thread(String(session.id)));
      const title = frame.title?.trim();
      if (title) {
        const meta = ctx.domain.runSync(ctx.threads.update(threadId, { title }));
        ctx.broadcastMeta(threadId, meta);
      }
      return { id: threadId };
    }
    case "thread.update": {
      const { type: _type, threadId, ...patch } = frame;
      const meta = ctx.domain.runSync(ctx.threads.update(threadId, patch));
      ctx.broadcastMeta(threadId, meta);
      return { threadId, meta };
    }
    case "thread.read": {
      const meta = ctx.domain.runSync(ctx.threads.read(frame.threadId, frame.at));
      if (meta) ctx.broadcastMeta(frame.threadId, meta);
      return { threadId: frame.threadId, meta: meta ?? ctx.domain.runSync(ctx.threads.meta(frame.threadId)) ?? null };
    }
    case "thread.delete": {
      const sessionId = ctx.domain.runSync(ctx.threads.session(frame.threadId));
      ctx.runState.clearRunContext(frame.threadId);
      if (sessionId) ctx.runState.clearRunContext(sessionId);
      // Release before removing the row so stream caches keyed by the
      // session/thread ids are dropped with the thread.
      ctx.stream.releaseThreadState(sessionId ?? frame.threadId);
      return { deleted: ctx.domain.runSync(ctx.threads.remove(frame.threadId)) };
    }
    case "session.messages":
      return publicEntries(await ctx.harness.messages({ session: frame.sessionId ?? ROOT_SESSION }));
    case "settings.get":
      return ctx.domain.runSync(ctx.settingsStore.get());
    case "settings.update":
      return await ops.updateSettings(ctx, frame.patch);
    case "models.list":
      return ops.listAvailableModels(ctx, frame.provider);
    case "models.refresh": {
      const refreshed = await ctx.refreshModels(frame.providers);
      ctx.announce("domain.changed", { domain: "models", action: "upsert", id: "refresh" });
      return refreshed;
    }
    case "providers.list":
      await ctx.modelsReadyNow();
      return await listPiProviders(ctx.models, ctx.credentials);
    case "providers.setApiKey": {
      await ctx.modelsReadyNow();
      const saved = await validateAndSaveProviderApiKey(
        ctx.models,
        ctx.credentials,
        frame.providerId,
        frame.apiKey,
      );
      await ops.syncDefaultModelOnProviderConnect(ctx, frame.providerId);
      ctx.announce("domain.changed", { domain: "models", action: "upsert", id: frame.providerId });
      return saved;
    }
    case "providers.oauthStart":
      await ctx.modelsReadyNow();
      return await startProviderOAuth(ctx.models, frame.providerId);
    case "providers.oauthSubmit": {
      const res = await submitProviderOAuthPrompt(frame.flowId, frame.value);
      if (res.status === "completed") {
        await ops.syncDefaultModelOnProviderConnect(ctx, res.providerId);
        ctx.announce("domain.changed", { domain: "models", action: "upsert", id: res.providerId });
      }
      return res;
    }
    case "providers.oauthStatus": {
      const res = getProviderOAuthStatus(frame.flowId);
      if (res.status === "completed") {
        await ops.syncDefaultModelOnProviderConnect(ctx, res.providerId);
        ctx.announce("domain.changed", { domain: "models", action: "upsert", id: res.providerId });
      }
      return res;
    }
    case "providers.disconnect": {
      await ctx.modelsReadyNow();
      const res = await disconnectProvider(ctx.models, frame.providerId);
      ctx.announce("domain.changed", { domain: "models", action: "delete", id: frame.providerId });
      return res;
    }
    case "vault.list":
      return ctx.domain.runSync(ctx.vault.listMeta()).filter((meta) => meta.scopes !== "llm");
    case "vault.set":
      if (ctx.domain.runSync(ctx.vault.listMeta()).some((meta) => meta.name === frame.name && meta.scopes === "llm")) {
        throw new Error(`secret_exists:${frame.name}`);
      }
      await ctx.domain.runPromise(ctx.vault.set(frame.name, frame.value, frame.description, frame.scopes, frame.origin));
      await ctx.domain.runPromise(ctx.mcp.invalidateSecret(frame.name));
      return { name: frame.name, saved: true };
    case "vault.update":
      await ctx.domain.runPromise(ctx.vault.update(frame.name, {
        rename: frame.rename,
        value: frame.value,
        description: frame.description,
        origin: frame.origin,
      }));
      await ctx.domain.runPromise(ctx.mcp.invalidateSecret(frame.name));
      if (frame.rename) await ctx.domain.runPromise(ctx.mcp.invalidateSecret(frame.rename));
      return { name: frame.rename ?? frame.name, saved: true };
    case "vault.delete": {
      const deleted = ctx.domain.runSync(ctx.vault.delete(frame.name));
      if (deleted) await ctx.domain.runPromise(ctx.mcp.invalidateSecret(frame.name));
      return { deleted };
    }
    case "thread.configure": {
      const config = ctx.domain.runSync(ctx.threads.configureChannel(frame.threadId, frame.patch));
      ctx.announce("thread.configured", { threadId: frame.threadId, config });
      return config;
    }
    case "mcp.list":
      return ctx.domain.runSync(ctx.mcp.listServerViews());
    case "mcp.upsert": {
      const view = mcpServerView(
        await ctx.domain.runPromise(ctx.mcp.upsertServer(frame.name, frame.url, frame.headers, frame.authMode, {
          allowTools: frame.allowTools,
          denyTools: frame.denyTools,
        })),
      );
      ctx.announce("domain.changed", { domain: "mcp", action: "upsert", id: view.name });
      return view;
    }
    case "mcp.test": {
      const view = mcpServerView(await ctx.domain.runPromise(ctx.mcp.checkServer(frame.idOrName)));
      ctx.announce("domain.changed", { domain: "mcp", action: "refresh", id: view.name });
      return view;
    }
    case "mcp.enable": {
      const view = mcpServerView(await ctx.domain.runPromise(ctx.mcp.setEnabled(frame.idOrName, frame.enabled)));
      ctx.announce("domain.changed", { domain: "mcp", action: "upsert", id: view.name });
      return view;
    }
    case "mcp.delete": {
      const deleted = await ctx.domain.runPromise(ctx.mcp.deleteServer(frame.idOrName));
      if (deleted) ctx.announce("domain.changed", { domain: "mcp", action: "delete", id: frame.idOrName });
      return { deleted };
    }
    case "mcp.connectOAuth": {
      const res = await ctx.domain.runPromise(ctx.mcp.connectOAuth(frame.name, frame.url, frame.callbackHost));
      ctx.announce("domain.changed", { domain: "mcp", action: "upsert", id: frame.name });
      return res;
    }
    case "mcp.freshSignIn": {
      const res = await ctx.domain.runPromise(ctx.mcp.freshSignIn(frame.idOrName, frame.callbackHost));
      ctx.announce("domain.changed", { domain: "mcp", action: "refresh", id: frame.idOrName });
      return res;
    }
    case "mcp.reconnect": {
      const res = await ctx.domain.runPromise(ctx.mcp.reconnect(frame.idOrName, frame.callbackHost));
      ctx.announce("domain.changed", { domain: "mcp", action: "refresh", id: frame.idOrName });
      return res;
    }
    case "mcp.tools":
      return { tools: await ctx.domain.runPromise(ctx.mcp.discoverTools(frame.serverName, frame.force ?? false)) };
    case "mcp.composioToolkit": {
      const res = await ctx.domain.runPromise(ctx.mcp.manageComposioToolkit(frame.slug, frame.action ?? "connect"));
      ctx.announce("domain.changed", { domain: "catalog", action: "refresh" });
      return res;
    }
    case "mcp.registrySearch":
      return await searchMcpRegistry(frame.query, frame.cursor);
    case "catalog.sources.list":
      return ctx.catalog.listSources();
    case "catalog.sources.add":
      return await ctx.catalog.addSource({ kind: frame.kind, label: frame.label, url: frame.url });
    case "catalog.sources.toggle":
      return ctx.catalog.toggleSource(frame.id, { enabled: frame.enabled, autoSync: frame.autoSync });
    case "catalog.sources.remove": {
      const deleted = ctx.catalog.removeSource(frame.id);
      if (deleted && frame.uninstallPlugins !== false) {
        const removedCount = ctx.plugins.uninstallBySource(frame.id);
        if (removedCount > 0) {
          ctx.announce("domain.changed", { domain: "plugins", action: "delete", id: frame.id });
          ctx.announce("domain.changed", { domain: "skills", action: "refresh" });
        }
      }
      return { deleted };
    }
    case "catalog.explore":
      return await ctx.catalog.explore({
        query: frame.query,
        kind: frame.kind,
        category: frame.category,
        forceRefresh: frame.forceRefresh,
      });
    case "catalog.refresh":
      return await ctx.catalog.refresh(frame.sourceId);
    case "catalog.tools":
      return { tools: await ctx.catalog.fetchItemTools(frame.itemId) };
    case "catalog.inspectPlugin":
      return await ctx.plugins.inspectRemote({ slug: frame.slug, repoUrl: frame.repoUrl });
    case "catalog.readRepoFile":
      return await ctx.plugins.readRemoteFile(frame.repoUrl, frame.path);
    case "plugin.list":
      return ctx.plugins.list();
    case "plugin.install":
      return await ctx.plugins.install({
        slug: frame.slug,
        repoUrl: frame.repoUrl,
        sourceId: frame.sourceId,
      });
    case "plugin.toggle":
      return ctx.plugins.toggle(frame.slug, frame.enabled);
    case "plugin.uninstall":
      return { deleted: ctx.plugins.uninstall(frame.slug) };
    case "plugin.refresh":
      return await ctx.plugins.refresh(frame.slug);
    case "plugin.readFile":
      return await ctx.plugins.readFile(frame.slug, frame.path);
    case "plugin.upload":
      return await ctx.plugins.uploadArchive(frame.filename, frame.contentBase64);
    case "routine.list":
      return await ctx.routines.listViews(ctx.domain.runSync(ctx.settingsStore.get()).timezone);
    case "routine.runs":
      return ctx.routines.listRuns(frame.routineId, frame.limit ?? 25).map((r) => ({
        ...r,
        threadId: r.sessionId
          ? (ctx.domain.runSync(ctx.threads.threadOfSession(r.sessionId)) ?? (r.sessionId === ROOT_SESSION ? MAIN_THREAD_ID : null))
          : null,
      }));
    case "routine.upsert": {
      const tz = ctx.domain.runSync(ctx.settingsStore.get()).timezone;
      const saved = await ctx.routines.upsert(frame.routine, tz);
      return await ctx.routines.toView(saved, tz);
    }
    case "routine.delete":
      return { deleted: await ctx.routines.delete(frame.routineId) };
    case "routine.runNow": {
      const res = await executeRoutine(ctx, frame.routineId, false, { manual: true });
      if (res.ran) {
        ctx.announce("domain.changed", { domain: "schedules", action: "refresh", id: frame.routineId });
      }
      return {
        started: res.ran,
        routineId: frame.routineId,
        ...(res.runId ? { runId: res.runId } : {}),
      };
    }
    case "routine.stopRun": {
      const run = ctx.routines.getActiveRun(frame.routineId, frame.runId);
      if (!run) {
        return { stopped: false, routineId: frame.routineId };
      }
      if (run.sessionId) {
        const withdrawn = run.operationId
          ? await ctx.harness.withdraw(run.sessionId, run.operationId).catch(() => false)
          : false;
        if (!withdrawn) {
          await ctx.endRun(run.sessionId).catch(() => undefined);
        }
      }
      ctx.routines.finishRun(run.id, { status: "skipped", summary: "Stopped by user" });
      ctx.announce("domain.changed", { domain: "schedules", action: "refresh", id: frame.routineId });
      return { stopped: true, routineId: frame.routineId, runId: run.id };
    }
    case "pipeline.list":
      return ctx.pipelines.list();
    case "pipeline.upsert":
      return await ctx.pipelines.upsert(frame.pipeline, (channelId) => Boolean(ctx.domain.runSync(ctx.threads.session(channelId))));
    case "pipeline.delete":
      return { deleted: await ctx.pipelines.delete(frame.pipelineId) };
    case "pipeline.run":
      return await executePipeline(ctx, frame.pipelineId, frame.input ?? "");
    case "pipeline.resume":
      return await resumePipeline(ctx, frame.runId, frame.approved ?? true, frame.note);
    case "pipeline.runs":
      return ctx.pipelines.listRuns(frame.pipelineId, frame.limit ?? 20);
    case "workspace.list": {
      const listOpts =
        frame.includeScratch !== undefined ? { includeScratch: frame.includeScratch } : undefined;
      return {
        files: ctx.workspace.list(frame.prefix, listOpts),
        folders: ctx.workspace.listFolders(frame.prefix, listOpts),
      };
    }
    case "workspace.read": {
      const norm = normalizeWorkspacePath(frame.path);
      const entry = ctx.workspace.readEntry(norm);
      if (!entry) {
        return {
          path: norm,
          content: null,
          size: 0,
          updatedAt: 0,
          ...(frame.includeHistory ? { revisions: [] } : {}),
        };
      }
      return {
        path: entry.path,
        content: entry.content,
        size: entry.size,
        updatedAt: entry.updatedAt,
        ...(frame.includeHistory ? { revisions: ctx.workspace.history(entry.path) } : {}),
      };
    }
    case "workspace.write": {
      const written = ctx.workspace.write(frame.path, frame.content);
      ctx.announce("workspace.updated", {
        path: written.path,
        action: "write",
        channelId: channelIdFromWorkspacePath(written.path),
      });
      return written;
    }
    case "workspace.move": {
      const moved = ctx.workspace.move(frame.fromPath, frame.toPath);
      ctx.announce("workspace.updated", {
        path: moved.from,
        toPath: moved.to,
        action: "move",
        channelId: channelIdFromWorkspacePath(moved.to) ?? channelIdFromWorkspacePath(moved.from),
      });
      return moved;
    }
    case "workspace.mkdir": {
      const created = ctx.workspace.mkdir(frame.path);
      ctx.announce("workspace.updated", {
        path: created.path,
        action: "write",
        channelId: channelIdFromWorkspacePath(created.path),
      });
      return created;
    }
    case "workspace.delete": {
      const norm = normalizeWorkspacePath(frame.path);
      const { deleted, deletedCount } = ctx.workspace.deleteDetailed(norm, {
        recursive: frame.recursive,
      });
      if (deleted) {
        ctx.announce("workspace.updated", {
          path: norm,
          action: "delete",
          channelId: channelIdFromWorkspacePath(norm),
        });
      }
      return { deleted, deletedCount };
    }
    case "subagent.list": {
      if (frame.childThreadId) {
        const record = ctx.subagents.getByChildThreadId(frame.childThreadId);
        const parent = ctx.domain.runSync(ctx.threads.parentOf(frame.childThreadId));
        const parentId = frame.parentThreadId ?? record?.parentThreadId;
        const subagents = parentId
          ? ctx.subagents.listByParent(parentId)
          : record
            ? [record]
            : [];
        return { subagents, parent };
      }
      if (frame.parentThreadId) {
        return {
          subagents: ctx.subagents.listByParent(frame.parentThreadId),
          parent: ctx.domain.runSync(ctx.threads.parentOf(frame.parentThreadId)),
        };
      }
      return { subagents: [], parent: null };
    }
    case "subagent.stop": {
      const slot = ctx.subagents.getByTaskId(frame.taskId);
      const active = Boolean(slot && (slot.status === "queued" || slot.status === "running"));
      if (active && slot) {
        await cancelSubagentTask(ctx, frame.taskId, slot.conversationId);
        ctx.subagents.release(frame.taskId, { status: "cancelled", summary: "Stopped by user" });
      }
      return { stopped: active, taskId: frame.taskId };
    }
    case "subagent.stopAll": {
      const active = ctx.subagents.listActiveByParent(frame.parentThreadId);
      for (const sub of active) {
        await cancelSubagentTask(ctx, sub.taskId, sub.conversationId);
        ctx.subagents.release(sub.taskId, { status: "cancelled", summary: "Stopped by user" });
      }
      return { stoppedIds: active.map((s) => s.taskId) };
    }
    case "workspace.rollback": {
      const entry = ctx.workspace.rollback(frame.path, frame.revisionId);
      const content = ctx.workspace.read(entry.path) ?? "";
      ctx.announce("workspace.updated", {
        path: entry.path,
        action: "write",
        channelId: channelIdFromWorkspacePath(entry.path),
      });
      return {
        path: entry.path,
        content,
        size: entry.size,
        updatedAt: entry.updatedAt,
      };
    }
    case "workspace.search": {
      const limit = frame.limit ?? 20;
      const toChannelId = (sid: string | null | undefined): string | null => {
        if (!sid) return null;
        if (isThreadId(sid)) return sid;
        return ctx.domain.runSync(ctx.threads.threadOfSession(sid)) ?? (sid === ROOT_SESSION ? MAIN_THREAD_ID : sid);
      };
      const wsHits = ctx.workspace.search(frame.query, limit);
      const fileHits = searchStoredFiles(ctx.files, frame.query, limit);
      const seenByChannelName = new Set<string>();
      const hits: WorkspaceSearchHit[] = [];

      for (const hit of wsHits) {
        const name = hit.path.slice(hit.path.lastIndexOf("/") + 1);
        const channelId = channelIdFromWorkspacePath(hit.path);
        const dedupKey = `${channelId ?? "__shared__"}:${name.toLowerCase()}`;
        seenByChannelName.add(dedupKey);
        hits.push({
          source: "workspace",
          id: hit.path,
          name,
          folder: folderFromWorkspacePath(hit.path),
          channelId,
          size: hit.size,
          updatedAt: hit.updatedAt,
          ...(hit.snippet ? { snippet: hit.snippet } : {}),
        });
      }

      for (const item of fileHits) {
        if (hits.length >= limit) break;
        const channelId = toChannelId(item.sessionId);
        const dedupKey = `${channelId ?? "__shared__"}:${item.name.toLowerCase()}`;
        if (seenByChannelName.has(dedupKey)) continue;
        seenByChannelName.add(dedupKey);
        const folder = channelId
          ? `channels/${channelId === MAIN_THREAD_ID ? "main" : channelId}`
          : "shared";
        hits.push({
          source: "file",
          id: item.id,
          name: item.name,
          folder,
          channelId,
          size: item.size,
          updatedAt: item.createdAt,
          mime: item.mime,
          ...(item.snippet ? { snippet: item.snippet } : {}),
        });
      }

      return { hits: hits.slice(0, limit) };
    }
    case "surface.list":
      return { surfaces: await ctx.domain.runPromise(ctx.surfaces.list({ channelId: frame.channelId, status: frame.status })) };
    case "surface.get":
      return { surface: await ctx.domain.runPromise(ctx.surfaces.get(frame.surfaceId)) ?? null };
    case "surface.action": {
      const sessionId = frame.sessionId;
      const channelId = ctx.domain.runSync(ctx.threads.channelConfigBySession(sessionId))?.threadId ?? null;
      const checked = await ctx.domain.runPromise(ctx.surfaces.validateAction(frame.surfaceId, frame.version, frame.target, frame.values, channelId));
      if (!checked.ok) return { ok: false, error: checked.error };
      ctx.announce("surface.updated", checked.surface);
      const payload = JSON.stringify({
        surfaceId: checked.surface.id,
        title: checked.surface.title ?? checked.surface.id,
        event: checked.event,
        values: checked.values,
      });
      const message = `[surface-action] ${payload}`;
      const text = await takeOverAndFoldBacklog(ctx, sessionId, message, { answeredAsk: false });
      await ctx.wakeSession({ sessionId, threadId: channelId, text, onAbort: "keep" });
      await ctx.stream.announceQueue(sessionId);
      return { ok: true, event: checked.event, surfaceId: checked.surface.id, version: checked.surface.version };
    }
    case "surface.close": {
      const closed = await ctx.domain.runPromise(ctx.surfaces.close(frame.surfaceId));
      if (closed) ctx.announce("surface.updated", closed);
      return { surface: closed };
    }
    case "surface.delete":
      return { deleted: await ctx.domain.runPromise(ctx.surfaces.delete(frame.surfaceId)) };
    case "visual.share":
      return await ctx.domain.runPromise(ctx.visuals.createShareToken(
        frame.visualId,
        ctx.getOwner(),
        ctx.env.VAULT_MASTER_KEY ?? "",
        frame.ttlSeconds,
      ));
    case "visual.unshare":
      return { revoked: ctx.domain.runSync(ctx.visuals.setShareToken(frame.visualId, null)) !== null };
    case "artifact.list":
      return { artifacts: ctx.artifacts.list(frame.channelId) };
    case "artifact.get":
      return { artifact: ctx.artifacts.get(frame.artifactId) ?? null };
    case "artifact.theme.update": {
      const artifact = await ctx.artifacts.updateTheme(frame.artifactId, frame.theme);
      ctx.announce("artifact.updated", {
        artifactId: artifact.id,
        action: "theme",
        channelId: artifact.channelId,
        publishedVersion: artifact.publishedVersion,
        artifact,
      });
      return { artifact };
    }
    case "artifact.refresh":
      return await refreshArtifactWithBroadcast(ctx, frame.artifactId);
    case "artifact.publish": {
      const version = await ctx.artifacts.publish(frame.artifactId, frame.summary ?? "");
      const artifact = ctx.artifacts.get(frame.artifactId)!;
      ctx.announce("artifact.updated", {
        artifactId: artifact.id,
        action: "publish",
        channelId: artifact.channelId,
        publishedVersion: artifact.publishedVersion,
        artifact,
      });
      return { version, artifact };
    }
    case "artifact.versions":
      return { versions: ctx.artifacts.listVersions(frame.artifactId) };
    case "artifact.rollback": {
      const version = await ctx.artifacts.rollback(frame.artifactId, frame.version);
      const artifact = ctx.artifacts.get(frame.artifactId)!;
      ctx.announce("artifact.updated", {
        artifactId: artifact.id,
        action: "rollback",
        channelId: artifact.channelId,
        publishedVersion: artifact.publishedVersion,
        artifact,
      });
      return { version, artifact };
    }
    case "artifact.delete": {
      const existing = ctx.artifacts.get(frame.artifactId);
      const deleted = await ctx.artifacts.delete(frame.artifactId);
      if (deleted) {
        ctx.announce("artifact.updated", {
          artifactId: frame.artifactId,
          action: "delete",
          channelId: existing?.channelId ?? null,
          artifact: null,
        });
      }
      return { deleted };
    }
    case "proactive.sync":
      return await ctx.routines.syncBuiltins(ctx.domain.runSync(ctx.settingsStore.get()));
    case "notifications.list":
      return ctx.push.listQueued();
    case "notifications.flush":
      return await ops.flushQueuedNotifications(ctx);
    case "task.list":
      return { tasks: ctx.domain.runSync(ctx.tasks.list({ channelId: frame.channelId, status: frame.status, limit: frame.limit })) };
    case "task.decide": {
      const task = ctx.domain.runSync(ctx.tasks.decideByOwner(frame.taskId, frame.status));
      ctx.announce("task.updated", task);
      return task;
    }
    case "task.delete":
      return { deleted: ctx.domain.runSync(ctx.tasks.delete(frame.taskId)) };
    case "deliverable.list":
      return {
        deliverables: ctx.domain.runSync(ctx.deliverables.list({
          channelId: frame.channelId,
          taskId: frame.taskId,
          limit: frame.limit,
        })),
      };
    case "deliverable.delete":
      return { deleted: ctx.domain.runSync(ctx.deliverables.delete(frame.deliverableId)) };
    case "memory.topics":
      return { topics: ctx.domain.runSync(ctx.memory.listTopics(frame.channelId)) };
    case "memory.deleteTopic":
      return { deleted: ctx.domain.runSync(ctx.memory.deleteTopic(frame.topic, frame.channelId)) };
    case "memory.reset":
      return ctx.domain.runSync(ctx.memory.reset(frame.channelId ?? null));
    case "skill.list":
      return ctx.domain.runSync(ctx.skills.list());
    case "skill.upsert":
      return ctx.domain.runSync(ctx.skills.upsert({
        name: frame.name,
        description: frame.description,
        bodyMd: frame.bodyMd,
        files: frame.files,
      }));
    case "skill.update":
      return ctx.domain.runSync(ctx.skills.update(frame.name, { description: frame.description, bodyMd: frame.bodyMd }));
    case "skill.import":
      return await ctx.domain.runPromise(ctx.skills.importSource(frame.source));
    case "skill.delete":
      return { deleted: ctx.domain.runSync(ctx.skills.delete(frame.name)) };
    case "file.list":
      return ctx.files.list(frame.sessionId).map((f) => ({
        ...f,
        sessionId: f.sessionId
          ? isThreadId(f.sessionId)
            ? f.sessionId
            : (ctx.domain.runSync(ctx.threads.threadOfSession(f.sessionId)) ??
              (f.sessionId === ROOT_SESSION ? MAIN_THREAD_ID : f.sessionId))
          : null,
      }));
    case "file.delete":
      return { deleted: await ctx.files.delete(frame.fileId) };
    case "push.subscribe":
      return ctx.push.subscribe(frame.endpoint, frame.p256dh, frame.auth, frame.label);
    case "push.list":
      return { devices: ctx.push.listDevices(frame.endpoint) };
    case "notes.list":
      return ctx.domain.runSync(ctx.notes.list());
    case "notes.put": {
      const changed = ctx.domain.runSync(ctx.notes.put(frame.notes));
      if (changed.length) ctx.announce("notes.sync", { put: changed });
      return { changed: changed.length };
    }
    case "notes.read":
      ctx.domain.runSync(ctx.notes.read(frame));
      ctx.announce("notes.sync", { read: { chat: frame.chat ?? null, all: frame.all === true } });
      return { ok: true };
    case "notes.drop":
      ctx.domain.runSync(ctx.notes.drop(frame.ids));
      ctx.announce("notes.sync", { drop: frame.ids });
      return { ok: true };
    case "push.unsubscribe":
      return { deleted: ctx.push.unsubscribe(frame.endpoint) };
    case "memory.get":
      return {
        core: ctx.domain.runSync(ctx.memory.getCore()),
        ...(frame.channelId ? { channel: ctx.domain.runSync(ctx.memory.getChannelMemory(frame.channelId)) } : {}),
        recent: ctx.domain.runSync(ctx.memory.recent(10, frame.channelId)),
      };
    case "memory.search":
      return await ctx.domain.runPromise(ctx.memory.searchHybrid(frame.query, frame.limit ?? 8, frame.channelId));
  }
}
