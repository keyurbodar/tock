import { defineSignal, type TaskId } from "@earendil-works/pi-durable";
import { lit, obj, str, union } from "@earendil-works/pi-schema";
import { MEMORY_TOPICS, type Mention } from "@kiko/protocol";
import type { ChannelConfig } from "../../channels/channel-config.js";
import type { ThreadRow } from "../../channels/thread-row.js";
import type { Djs } from "../Djs.js";
import type { TaskRecord, Tasks } from "../../storage/Tasks.js";
import type { Mcp } from "../../mcp/Mcp.js";
import type { Memory } from "../../memory/Memory.js";
import type { Skills } from "../../memory/Skills.js";
import type { Files } from "../../files/Files.js";
import type { Settings } from "../../storage/Settings.js";
import type { DomainRuntime } from "../../platform/DomainRuntime.js";
import type * as Effect from "effect/Effect";
import type * as ManagedRuntime from "effect/ManagedRuntime";
import type { SurfaceRecord, Surfaces } from "../../storage/Surfaces.js";
import type { Visuals } from "../../storage/Visuals.js";
import type { Workspace } from "../../files/Workspace.js";
import type { PipelineRecord, PipelineRunRecord } from "../../automation/Pipelines.js";
import type { Routines } from "../../automation/Routines.js";
import type { FollowupRecord } from "../../automation/Followups.js";
import type { FollowupWhenInput } from "../../automation/schedule.js";
import type { Vault } from "../../storage/Vault.js";
import type { NotificationUrgency, NotifyResult } from "../../types.js";
import type {
  WebhookErrorRecord,
  WebhookRecord,
  WebhookUpsertInput,
} from "../../automation/Webhooks.js";
import { clipToolResult, type Guards } from "../Guards.js";
import type { Subagents } from "../Subagents.js";
import type { Plugins } from "../../mcp/Plugins.js";

export interface WorkspaceUpdatedEvent {
  readonly path: string;
  readonly action: "write" | "delete" | "move";
  readonly channelId: string | null;
  readonly toPath?: string;
}

export interface HistoryExcerpt {
  readonly channelId: string;
  readonly role: string;
  readonly text: string;
  readonly timestamp?: number;
}

export interface OwnerAsk {
  kind: "approval" | "question" | "secret" | "feedback";
  question: string;
  summary?: string;
  options: string[];
  questions?: { question: string; options: string[]; multiple?: boolean }[];
}

export const OwnerAnswer = defineSignal({
  name: "kiko.owner-answer",
  version: 1,
  schema: obj({ answer: str() }),
});

/** Every service the domain runtime provides. */
export type DomainServices = ManagedRuntime.ManagedRuntime.Services<DomainRuntime>;

/** pi-durable calls tools, prompt sections and hooks with promises; this is where their domain effects run. */
export const runEffect = <A, E>(
  deps: { readonly domain: DomainRuntime },
  effect: Effect.Effect<A, E, DomainServices>,
  signal?: AbortSignal,
): Promise<A> => deps.domain.runPromise(effect, signal ? { signal } : undefined);

export interface KikoToolsDeps {
  memory: Memory["Service"];
  vault: Vault["Service"];
  guards: Guards["Service"];
  mcp: Mcp["Service"];
  subagents: Subagents["Service"];
  plugins: Plugins["Service"];
  domain: DomainRuntime;
  settings: Settings["Service"];
  routines: Routines["Service"];
  files: Files["Service"];
  skills: Skills["Service"];
  workspace: Workspace["Service"];
  surfaces: Surfaces["Service"];
  visuals: Visuals["Service"];
  tasks: Tasks["Service"];
  djs: Djs["Service"];
  getLastUserQuery: (conversationId: string) => string;
  getVisualContext?: (conversationId: string) => string;
  isBackgroundSession: (conversationId: string) => boolean;
  getChannelForSession: (
    conversationId: string,
  ) => { threadId: string; config: ChannelConfig } | undefined;
  listChannels: () => ThreadRow[];
  createChannel: (input: {
    title: string;
    folder?: string | null;
    brief?: string | null;
    emailAlias?: string | null;
  }) => Promise<{ channelId: string; title: string }>;
  postToChannel: (channelId: string, text: string) => Promise<{ ok: boolean; channelId: string }>;
  readChannelHistory: (channelId: string, limit?: number) => Promise<HistoryExcerpt[]>;
  searchHistory: (query: string, channelId?: string, limit?: number) => Promise<HistoryExcerpt[]>;
  sendEmail: (input: {
    channelId?: string | null;
    to: string;
    subject: string;
    body: string;
    inReplyTo?: string | null;
    references?: string | null;
  }) => Promise<{ ok: boolean; messageId?: string; error?: string }>;
  replyEmail: (input: {
    channelId?: string | null;
    emailId?: string;
    body: string;
  }) => Promise<{ ok: boolean; messageId?: string; error?: string }>;
  listPipelines: () => PipelineRecord[];
  runPipeline: (pipelineId: string, input?: string) => Promise<PipelineRunRecord>;
  resumePipeline?: (runId: string, approved?: boolean, note?: string) => Promise<PipelineRunRecord>;
  onSurfaceUpdated: (surface: SurfaceRecord) => void;
  onTaskUpdated: (task: TaskRecord) => void;
  onWorkspaceUpdated?: (event: WorkspaceUpdatedEvent) => void;
  notifyOwner: (
    title: string,
    body: string,
    urgency?: NotificationUrgency,
    sessionId?: string,
  ) => Promise<NotifyResult>;
  scheduleFollowup: (when: FollowupWhenInput, note: string, sessionId?: string) => Promise<string>;
  listFollowups: (sessionId?: string) => Promise<FollowupRecord[]>;
  cancelFollowup: (scheduleId: string) => Promise<boolean>;
  listWebhooks: () => Promise<WebhookRecord[]>;
  upsertWebhook: (input: WebhookUpsertInput) => Promise<WebhookRecord>;
  deleteWebhook: (id: string) => Promise<boolean>;
  listWebhookErrors: (hookId?: string, limit?: number) => Promise<WebhookErrorRecord[]>;
  onAsk: (sessionId: string, taskId: TaskId, ask: OwnerAsk | null) => void;
  describeMention: (mention: Mention) => string | null;
  onBeforeCompact?: (sessionId: string) => Promise<void>;
  cancelSubagent?: (taskId: string, conversationId?: string) => Promise<boolean>;
  configureSubagentBackgroundModel?: (conversationId: string) => Promise<void>;
  readonly configureSubagentModel?: (
    childConvId: string,
    parentConvId: string,
    background: boolean,
  ) => Promise<void>;
  readonly readSubagentAnswer?: (
    childConvId: string,
    answerEntryId?: unknown,
  ) => Promise<string | null>;
  resolveThreadId?: (conversationId: string) => string;
  bindSubagentThread?: (conversationId: string, parentThreadId: string, title: string) => string;
  watchSubagentSession?: (conversationId: string) => Promise<void>;
  resolveSubagentModelInfo?: (
    parentConversationId: string,
    background: boolean,
  ) => { readonly model: string | null; readonly thinkingLevel: string | null };
}

export function strEnum<const T extends readonly string[]>(values: T) {
  return union(values.map((v: T[number]) => lit<T[number]>(v)));
}

export const MemoryTopicParam = strEnum(MEMORY_TOPICS);

export function channelIdOf(
  deps: Pick<KikoToolsDeps, "getChannelForSession">,
  api: { readonly conversationId: unknown },
): string | null {
  return deps.getChannelForSession(String(api.conversationId))?.threadId ?? null;
}

export function okText(text: string, clip = false) {
  return { output: [{ type: "text" as const, text: clip ? clipToolResult(text) : text }] };
}

export function errText(text: string) {
  return { output: [{ type: "text" as const, text }], isError: true as const };
}

export function okJson(data: unknown, clip = false) {
  const serialized = JSON.stringify(data);
  return {
    output: [{ type: "text" as const, text: clip ? clipToolResult(serialized) : serialized }],
  };
}

export function errJson(error: string, extra?: Record<string, unknown>) {
  return {
    output: [{ type: "text" as const, text: JSON.stringify({ error, ...extra }) }],
    isError: true as const,
  };
}

export function resultJson<T extends { readonly ok: boolean }>(res: T) {
  return res.ok ? okJson(res) : { ...okJson(res), isError: true as const };
}
