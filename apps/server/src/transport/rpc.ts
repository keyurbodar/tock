import type { InputEntry } from "@earendil-works/pi-durable";
import { ROOT_SESSION, type PiHarness, type PiReceipt } from "agents/harness/pi";
import type { RequestTag, ThreadMeta } from "@tock/protocol";
import { summarizeSend } from "../channels/summary.js";
import { isThreadId, type SettledCursor, type ThreadIds, type ThreadRow } from "../channels/threads.js";
import type { DeliverableStore } from "../duet/deliverables.js";
import type { TaskStore } from "../duet/tasks.js";
import { mcpServerView, type McpHub } from "../mcp/mcp.js";
import { searchMcpRegistry } from "../mcp/mcp-catalog.js";
import type { UnifiedMemory } from "../memory/memory.js";
import type { NoteStore } from "../memory/notes.js";
import type { SkillStore } from "../memory/skills.js";
import type { FileStore } from "../persistence/files.js";
import type { SettingsStore } from "../persistence/settings.js";
import type { SurfaceStore } from "../persistence/surfaces.js";
import type { WorkspaceStore } from "../persistence/workspace.js";
import type { PipelineRunRecord, PipelineStore } from "../scheduling/pipelines.js";
import type { PushNotifier } from "../scheduling/push.js";
import type { RoutineStore } from "../scheduling/routines.js";
import type { Vault } from "../secrets/vault.js";
import type { ClientFrame, OwnerSettings, QueuedNotificationRecord, ThinkingLevelOption } from "../types.js";
import { ANSWER_SEND_WINDOW_MS, type PendingAskRecord, type RunStateStore } from "./run-state.js";
import { publicEntries, type SessionStreamHub } from "./stream.js";

export interface WakeSessionOptions {
  readonly sessionId: string;
  readonly text: string;
  readonly runContextQuery?: string;
  readonly visualContext?: string;
  readonly background?: boolean;
  readonly useBackgroundModel?: boolean;
  readonly model?: string;
  readonly thinkingLevel?: ThinkingLevelOption;
  readonly operationId?: string;
  readonly onAbort?: "withdraw" | "keep";
  readonly entry?: InputEntry;
  readonly skipModelSync?: boolean;
}

export interface RpcDispatcherDeps {
  readonly ctx: DurableObjectState;
  readonly harness: PiHarness;
  readonly threads: ThreadIds;
  readonly stream: SessionStreamHub;
  readonly runState: RunStateStore;
  readonly settingsStore: SettingsStore;
  readonly vault: Vault;
  readonly memory: UnifiedMemory;
  readonly mcp: McpHub;
  readonly routines: RoutineStore;
  readonly pipelines: PipelineStore;
  readonly workspace: WorkspaceStore;
  readonly surfaces: SurfaceStore;
  readonly tasks: TaskStore;
  readonly deliverables: DeliverableStore;
  readonly skills: SkillStore;
  readonly files: FileStore;
  readonly push: PushNotifier;
  readonly notes: NoteStore;
  readonly runningSessions: Set<string>;
  readonly getOwner: () => string;
  readonly broadcastMeta: (threadId: string, meta: ThreadMeta) => void;
  readonly syncSessionModel: (sessionId: string) => Promise<void>;
  readonly configureSession: (
    sessionId: string,
    opts: { model?: string; thinkingLevel?: ThinkingLevelOption },
  ) => Promise<unknown>;
  readonly wakeSession: (opts: WakeSessionOptions) => Promise<PiReceipt>;
  readonly endRun: (sessionId: string) => Promise<void>;
  readonly nameThread: (sessionId: string, text: string, preferredModel?: string) => Promise<void>;
  readonly listSessionSummaries: () => Promise<unknown>;
  readonly busySessions: () => Promise<ReadonlySet<string>>;
  readonly listed: (
    rows: readonly ThreadRow[],
    busy: ReadonlySet<string>,
    asks?: ReadonlyMap<string, PendingAskRecord>,
  ) => unknown[];
  readonly updateSettings: (patch: Partial<Omit<OwnerSettings, "updatedAt">>) => Promise<OwnerSettings>;
  readonly listAvailableModels: (provider?: string) => Promise<unknown>;
  readonly refreshModels: (providers?: readonly string[]) => Promise<{ refreshed: boolean; errorCount: number }>;
  readonly executePipeline: (pipelineId: string, inputText: string) => Promise<PipelineRunRecord>;
  readonly resumePipeline: (runId: string, approved?: boolean, note?: string) => Promise<PipelineRunRecord>;
  readonly createVisualShareToken: (
    visualId: string,
    ttlSeconds?: number,
  ) => Promise<{ readonly token: string; readonly urlPath: string; readonly exp?: number }>;
  readonly revokeVisualShareToken: (visualId: string) => boolean;
  readonly syncProactiveRoutines: () => Promise<unknown>;
  readonly flushQueuedNotifications: () => Promise<{ flushed: number; items: QueuedNotificationRecord[] }>;
}

export function publicPayload(threads: ThreadIds, payload: unknown): unknown {
  if (!payload || typeof payload !== "object" || !("sessionId" in payload)) return payload;
  const sessionId = (payload as { sessionId: unknown }).sessionId;
  if (typeof sessionId !== "string" || isThreadId(sessionId)) return payload;
  return { ...payload, sessionId: threads.thread(sessionId) };
}

export async function resolveThread(
  deps: Pick<RpcDispatcherDeps, "threads" | "harness" | "syncSessionModel">,
  frame: ClientFrame,
): Promise<{ frame: ClientFrame; draft?: string }> {
  if (!("sessionId" in frame) || typeof frame.sessionId !== "string" || !isThreadId(frame.sessionId)) {
    return { frame };
  }
  const known = deps.threads.session(frame.sessionId);
  if (known) return { frame: { ...frame, sessionId: known } as ClientFrame };
  if (frame.type !== "chat.send") return { frame, draft: frame.sessionId };
  const session = await deps.harness.sessions.create();
  await deps.syncSessionModel(String(session.id));
  deps.threads.bind(frame.sessionId, String(session.id));
  return { frame: { ...frame, sessionId: String(session.id) } as ClientFrame };
}

/** A chat the server does not have yet (the client minted its id): it holds nothing until the first send binds it. */
export function draftFrame(frame: ClientFrame): unknown {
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
  deps: Pick<RpcDispatcherDeps, "stream" | "runState" | "runningSessions" | "endRun" | "harness">,
  sessionId: string,
  text: string,
  opts: { readonly answeredAsk: boolean },
): Promise<string> {
  const [live, inbox] = await Promise.all([
    deps.stream.conversationDoc(sessionId, "pi.live").catch((err) => {
      console.warn(`takeOverAndFoldBacklog conversationDoc(${sessionId}, pi.live) failed:`, err);
      return undefined;
    }) as Promise<{ run?: unknown } | undefined>,
    deps.stream.conversationDoc(sessionId, "pi.inbox").catch(() => undefined),
  ]);
  const shouldEnd =
    !opts.answeredAsk &&
    (live?.run !== undefined ||
      deps.runState.getPendingAsk(sessionId) !== undefined ||
      deps.runningSessions.has(sessionId));
  if (shouldEnd) {
    await deps.endRun(sessionId);
  }
  const hasInboxItems = Boolean((inbox as { items?: readonly unknown[] } | undefined)?.items?.length);
  if (!hasInboxItems) return text;
  const backlog = await deps.stream.queuedSends(sessionId, shouldEnd ? undefined : inbox);
  if (backlog.length === 0) return text;
  await Promise.all(
    backlog.map((send) => deps.harness.abort({ session: sessionId, operationId: send.operationId })),
  );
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
  deps: RpcDispatcherDeps,
  tag: RequestTag,
  body: Record<string, unknown>,
): Promise<unknown> {
  const { frame, draft } = await resolveThread(deps, { ...body, type: tag } as ClientFrame);
  if (draft !== undefined) return draftFrame(frame);
  switch (frame.type) {
    case "chat.subscribe":
    case "events.subscribe":
      throw new Error("streamed_method");
    case "ask.answer":
      return await deps.runState.answerAsk(frame.sessionId ?? ROOT_SESSION, frame.answer);
    case "session.configure":
      return await deps.configureSession(frame.sessionId ?? ROOT_SESSION, {
        model: frame.model,
        thinkingLevel: frame.thinkingLevel,
      });
    case "chat.send": {
      const sessionId = frame.sessionId ?? ROOT_SESSION;
      const cleanCtx = sanitizeVisualContext(frame.visualContext);
      const threadId = deps.threads.thread(sessionId);
      const resumed = deps.threads.sent(threadId, summarizeSend(frame.text), Date.now());
      if (resumed) deps.broadcastMeta(threadId, resumed);
      const ask = deps.runState.getPendingAsk(sessionId);
      const justAnswered = ask?.answered === true && Date.now() - (ask.answeredAt ?? 0) < ANSWER_SEND_WINDOW_MS;
      const text = await takeOverAndFoldBacklog(deps, sessionId, frame.text, { answeredAsk: justAnswered });
      const receipt = await deps.wakeSession({
        sessionId,
        text,
        runContextQuery: frame.text,
        visualContext: cleanCtx,
        model: frame.model,
        thinkingLevel: frame.thinkingLevel,
        operationId: frame.operationId,
        onAbort: "keep",
      });
      deps.ctx.waitUntil(
        deps.nameThread(sessionId, frame.text, frame.model).catch((err) => {
          console.warn(`nameThread(${sessionId}) failed:`, err);
        }),
      );
      return { ...receipt, queued: await deps.stream.announceQueue(sessionId) };
    }
    case "chat.abort": {
      const sessionId = frame.sessionId ?? ROOT_SESSION;
      const aborted = await deps.harness.abort({ session: sessionId, operationId: frame.operationId });
      const ask = deps.runState.getPendingAsk(sessionId);
      if (ask && frame.operationId === undefined) deps.runState.trackAsk(sessionId, ask.taskId, null);
      if (frame.operationId === undefined && (await deps.stream.queuedSends(sessionId)).length > 0) {
        await deps.harness.session(sessionId).continue();
      }
      if (frame.operationId === undefined && !aborted) {
        deps.runningSessions.delete(sessionId);
        deps.stream.clearLiveSent(deps.threads.thread(sessionId));
        deps.stream.announce("session.status", { sessionId, busy: false });
      }
      return { aborted, queued: await deps.stream.announceQueue(sessionId) };
    }
    case "chat.steer": {
      const sessionId = frame.sessionId ?? ROOT_SESSION;
      const queued = await deps.stream.queuedSends(sessionId);
      const target = queued.find((q) => q.operationId === frame.operationId);
      if (!target) return { accepted: false, queued };
      await deps.harness.abort({ session: sessionId, operationId: frame.operationId });
      await deps.harness.abort({ session: sessionId });
      const steeredOpId = `${frame.operationId}:steer:${Date.now()}`;
      const receipt = await deps.wakeSession({
        sessionId,
        text: target.text,
        operationId: steeredOpId,
        onAbort: "keep",
      });
      return { ...receipt, queued: await deps.stream.announceQueue(sessionId) };
    }
    case "session.list":
      return await deps.listSessionSummaries();
    case "session.settled":
      return {
        threads: deps.listed(
          deps.threads.settledPage(frame.before satisfies SettledCursor, frame.limit),
          await deps.busySessions(),
        ),
      };
    case "session.search":
      return { threads: deps.listed(deps.threads.search(frame.query, frame.limit ?? 20), await deps.busySessions()) };
    case "owner.get": {
      const email = deps.getOwner();
      const local = email.split("@")[0] || email;
      return { email, name: local.charAt(0).toUpperCase() + local.slice(1) };
    }
    case "session.create": {
      const session = await deps.harness.sessions.create();
      await deps.syncSessionModel(session.id);
      return { id: deps.threads.thread(String(session.id)) };
    }
    case "thread.update": {
      const { type: _type, threadId, ...patch } = frame;
      const meta = deps.threads.update(threadId, patch);
      deps.broadcastMeta(threadId, meta);
      return { threadId, meta };
    }
    case "thread.read": {
      const meta = deps.threads.read(frame.threadId, frame.at);
      if (meta) deps.broadcastMeta(frame.threadId, meta);
      return { threadId: frame.threadId, meta: meta ?? deps.threads.meta(frame.threadId) ?? null };
    }
    case "thread.delete": {
      const sessionId = deps.threads.session(frame.threadId);
      deps.runState.clearRunContext(frame.threadId);
      if (sessionId) deps.runState.clearRunContext(sessionId);
      return { deleted: deps.threads.remove(frame.threadId) };
    }
    case "session.messages":
      return publicEntries(await deps.harness.messages({ session: frame.sessionId ?? ROOT_SESSION }));
    case "settings.get":
      return deps.settingsStore.get();
    case "settings.update":
      return await deps.updateSettings(frame.patch);
    case "models.list":
      return deps.listAvailableModels(frame.provider);
    case "models.refresh":
      return await deps.refreshModels(frame.providers);
    case "vault.list":
      return deps.vault.listMeta().filter((meta) => meta.scopes !== "llm");
    case "vault.set":
      if (deps.vault.listMeta().some((meta) => meta.name === frame.name && meta.scopes === "llm")) {
        throw new Error(`secret_exists:${frame.name}`);
      }
      await deps.vault.set(frame.name, frame.value, frame.description, frame.scopes, frame.origin);
      await deps.mcp.invalidateSecret(frame.name);
      return { name: frame.name, saved: true };
    case "vault.update":
      await deps.vault.update(frame.name, {
        rename: frame.rename,
        value: frame.value,
        description: frame.description,
        origin: frame.origin,
      });
      await deps.mcp.invalidateSecret(frame.name);
      if (frame.rename) await deps.mcp.invalidateSecret(frame.rename);
      return { name: frame.rename ?? frame.name, saved: true };
    case "vault.delete": {
      const deleted = deps.vault.delete(frame.name);
      if (deleted) await deps.mcp.invalidateSecret(frame.name);
      return { deleted };
    }
    case "thread.configure": {
      const config = deps.threads.configureChannel(frame.threadId, frame.patch);
      deps.stream.announce("thread.configured", { threadId: frame.threadId, config });
      return config;
    }
    case "mcp.list":
      return deps.mcp.listServerViews();
    case "mcp.upsert":
      return mcpServerView(
        await deps.mcp.upsertServer(frame.name, frame.url, frame.headers, frame.authMode, {
          allowTools: frame.allowTools,
          denyTools: frame.denyTools,
        }),
      );
    case "mcp.test":
      return mcpServerView(await deps.mcp.checkServer(frame.idOrName));
    case "mcp.enable":
      return mcpServerView(await deps.mcp.setEnabled(frame.idOrName, frame.enabled));
    case "mcp.delete":
      return { deleted: await deps.mcp.deleteServer(frame.idOrName) };
    case "mcp.connectOAuth":
      return await deps.mcp.connectOAuth(frame.name, frame.url, frame.callbackHost);
    case "mcp.freshSignIn":
      return await deps.mcp.freshSignIn(frame.idOrName, frame.callbackHost);
    case "mcp.reconnect":
      return await deps.mcp.reconnect(frame.idOrName, frame.callbackHost);
    case "mcp.tools":
      return { tools: await deps.mcp.discoverTools(frame.serverName, frame.force ?? false) };
    case "mcp.registrySearch":
      return await searchMcpRegistry(frame.query, frame.cursor);
    case "routine.list":
      return deps.routines.list();
    case "routine.runs":
      return deps.routines.listRuns(frame.routineId, frame.limit ?? 25);
    case "routine.upsert":
      return await deps.routines.upsert(frame.routine, deps.settingsStore.get().timezone);
    case "routine.delete":
      return { deleted: await deps.routines.delete(frame.routineId) };
    case "pipeline.list":
      return deps.pipelines.list();
    case "pipeline.upsert":
      return await deps.pipelines.upsert(frame.pipeline, (channelId) => Boolean(deps.threads.session(channelId)));
    case "pipeline.delete":
      return { deleted: await deps.pipelines.delete(frame.pipelineId) };
    case "pipeline.run":
      return await deps.executePipeline(frame.pipelineId, frame.input ?? "");
    case "pipeline.resume":
      return await deps.resumePipeline(frame.runId, frame.approved ?? true, frame.note);
    case "pipeline.runs":
      return deps.pipelines.listRuns(frame.pipelineId, frame.limit ?? 20);
    case "workspace.list":
      return { files: deps.workspace.list(frame.prefix) };
    case "workspace.read":
      return { path: frame.path, content: deps.workspace.read(frame.path) };
    case "workspace.write":
      return deps.workspace.write(frame.path, frame.content);
    case "workspace.delete":
      return { deleted: deps.workspace.delete(frame.path) };
    case "surface.list":
      return { surfaces: deps.surfaces.list({ channelId: frame.channelId, status: frame.status }) };
    case "surface.get":
      return { surface: deps.surfaces.get(frame.surfaceId) ?? null };
    case "surface.action": {
      const sessionId = frame.sessionId;
      const channelId = deps.threads.channelConfigBySession(sessionId)?.threadId ?? null;
      const checked = deps.surfaces.validateAction(frame.surfaceId, frame.version, frame.target, frame.values, channelId);
      if (!checked.ok) return { ok: false, error: checked.error };
      deps.stream.announce("surface.updated", checked.surface);
      const payload = JSON.stringify({
        surfaceId: checked.surface.id,
        title: checked.surface.title ?? checked.surface.id,
        event: checked.event,
        values: checked.values,
      });
      const message = `[surface-action] ${payload}`;
      const text = await takeOverAndFoldBacklog(deps, sessionId, message, { answeredAsk: false });
      await deps.wakeSession({ sessionId, text, onAbort: "keep" });
      await deps.stream.announceQueue(sessionId);
      return { ok: true, event: checked.event, surfaceId: checked.surface.id, version: checked.surface.version };
    }
    case "surface.close": {
      const closed = deps.surfaces.close(frame.surfaceId);
      if (closed) deps.stream.announce("surface.updated", closed);
      return { surface: closed };
    }
    case "surface.delete":
      return { deleted: deps.surfaces.delete(frame.surfaceId) };
    case "visual.share":
      return await deps.createVisualShareToken(frame.visualId, frame.ttlSeconds);
    case "visual.unshare":
      return { revoked: deps.revokeVisualShareToken(frame.visualId) };
    case "proactive.sync":
      return await deps.syncProactiveRoutines();
    case "notifications.list":
      return deps.push.listQueued();
    case "notifications.flush":
      return await deps.flushQueuedNotifications();
    case "task.list":
      return { tasks: deps.tasks.list({ channelId: frame.channelId, status: frame.status, limit: frame.limit }) };
    case "task.decide": {
      const task = deps.tasks.decideByOwner(frame.taskId, frame.status);
      deps.stream.announce("task.updated", task);
      return task;
    }
    case "task.delete":
      return { deleted: deps.tasks.delete(frame.taskId) };
    case "deliverable.list":
      return {
        deliverables: deps.deliverables.list({
          channelId: frame.channelId,
          taskId: frame.taskId,
          limit: frame.limit,
        }),
      };
    case "deliverable.delete":
      return { deleted: deps.deliverables.delete(frame.deliverableId) };
    case "memory.topics":
      return { topics: deps.memory.listTopics(frame.channelId) };
    case "memory.deleteTopic":
      return { deleted: deps.memory.deleteTopic(frame.topic, frame.channelId) };
    case "memory.reset":
      return deps.memory.reset(frame.channelId ?? null);
    case "skill.list":
      return deps.skills.list();
    case "skill.upsert":
      return deps.skills.upsert({
        name: frame.name,
        description: frame.description,
        bodyMd: frame.bodyMd,
        files: frame.files,
      });
    case "skill.update":
      return deps.skills.update(frame.name, { description: frame.description, bodyMd: frame.bodyMd });
    case "skill.import":
      return await deps.skills.importSource(frame.source);
    case "skill.delete":
      return { deleted: deps.skills.delete(frame.name) };
    case "file.list":
      return deps.files.list(frame.sessionId);
    case "file.delete":
      return { deleted: await deps.files.delete(frame.fileId) };
    case "push.subscribe":
      return deps.push.subscribe(frame.endpoint, frame.p256dh, frame.auth, frame.label);
    case "push.list":
      return { devices: deps.push.listDevices(frame.endpoint) };
    case "notes.list":
      return deps.notes.list();
    case "notes.put": {
      const changed = deps.notes.put(frame.notes);
      if (changed.length) deps.stream.announce("notes.sync", { put: changed });
      return { changed: changed.length };
    }
    case "notes.read":
      deps.notes.read(frame);
      deps.stream.announce("notes.sync", { read: { chat: frame.chat ?? null, all: frame.all === true } });
      return { ok: true };
    case "notes.drop":
      deps.notes.drop(frame.ids);
      deps.stream.announce("notes.sync", { drop: frame.ids });
      return { ok: true };
    case "push.unsubscribe":
      return { deleted: deps.push.unsubscribe(frame.endpoint) };
    case "memory.get":
      return {
        core: deps.memory.getCore(),
        ...(frame.channelId ? { channel: deps.memory.getChannelMemory(frame.channelId) } : {}),
        recent: deps.memory.recent(10, frame.channelId),
      };
    case "memory.search":
      return await deps.memory.searchHybrid(frame.query, frame.limit ?? 8, frame.channelId);
  }
}
