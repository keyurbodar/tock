import type { InputEntry } from "@earendil-works/pi-durable";
import type { MemoryTopic, QueuedSend, Requests, RequestTag, ThinkingLevel } from "@tock/protocol";
import type * as Schema from "effect/Schema";

type Payload<K extends RequestTag> = Schema.Struct<(typeof Requests)[K]>["Type"];

/**
 * One request as the durable object handles it: the tag, and its payload as `Requests` declares it. The transport
 * decodes the payload with the same table (the RPC group is built from it), so this type is internal now.
 */
export type ClientFrame = { [K in RequestTag]: { readonly type: K } & Payload<K> }[RequestTag];

export type { MemoryTopic, QueuedSend };
export type ThinkingLevelOption = ThinkingLevel;
export type NotificationUrgency = "low" | "normal" | "urgent";
export type McpFailureKind = "auth" | "rate_limited" | "unreachable" | "tool";

export interface WakeSessionOptions {
  readonly sessionId: string;
  readonly threadId?: string | null;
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

export interface OwnerSettings {
  maxSubagents: number;
  model: string | null;
  backgroundModel: string | null;
  timezone: string;
  proactiveHeartbeat: boolean;
  quietHoursStart: string | null;
  quietHoursEnd: string | null;
  morningBriefTime: string | null;
  memoryPaused: boolean;
  updatedAt: number;
}

export interface QueuedNotificationRecord {
  id: string;
  title: string;
  body: string;
  urgency: NotificationUrgency;
  createdAt: number;
}

export interface NotifyResult {
  delivered: boolean;
  queued: boolean;
  urgency: NotificationUrgency;
}

export interface MemoryItem {
  id: string;
  kind: "fact" | "decision" | "summary" | "preference";
  topic?: MemoryTopic;
  content: string;
  keywords?: string;
  sourceSessionId: string | null;
  channelId?: string | null;
  supersededBy: string | null;
  createdAt: number;
}

export interface SecretMeta {
  name: string;
  description: string;
  scopes: string;
  origin: string;
  updatedAt: number;
}

export interface RoutineRecord {
  id: string;
  name: string;
  schedule: string;
  scheduleType: "cron" | "interval" | "delayed" | "daily" | "rrule";
  prompt: string;
  checkScript: string | null;
  quietIfUnchanged: boolean;
  lastHash: string | null;
  enabled: boolean;
  schedulerJobId: string | null;
  lastRunAt: number | null;
  updatedAt: number;
  channelId?: string | null;
  watchKind?: "script" | "url" | "mcp" | null;
  watchTarget?: string | null;
  autoDeleteOnMatch?: boolean;
  surfaceId?: string | null;
}

export type RoutineView = RoutineRecord & {
  nextRunAt: number | null;
  runCount?: number;
  lastRunStatus?: "running" | "done" | "skipped" | "failed" | null;
  lastRunError?: string | null;
  hasActiveRun?: boolean;
};

export interface McpServerRecord {
  id: string;
  name: string;
  url: string;
  headersJson: string;
  authMode: "headers" | "oauth" | "sse";
  managerServerId: string | null;
  enabled: boolean;
  updatedAt: number;
  toolCount: number | null;
  checkedAt: number | null;
  lastError: string | null;
  lastFailureKind?: McpFailureKind | null;
  allowTools?: string[] | null;
  denyTools?: string[] | null;
}

export type McpServerView = Omit<McpServerRecord, "headersJson" | "managerServerId"> & {
  headerNames: string[];
  connectionState?: string;
  authUrl?: string;
};

export interface FileMeta {
  id: string;
  name: string;
  mime: string;
  size: number;
  storageKind: "r2" | "sqlite";
  r2Key?: string | null;
  sessionId: string | null;
  createdAt: number;
}

export interface SkillRecord {
  name: string;
  description: string;
  source: string;
  commitSha: string | null;
  bodyMd: string;
  filesJson: string;
  enabled: boolean;
  updatedAt: number;
  channels?: string[] | null;
}

export interface PushSubscriptionRecord {
  endpoint: string;
  p256dh: string;
  auth: string;
  createdAt: number;
}

export interface PushDevice {
  endpoint: string;
  label: string;
  lastSeenAt: number;
  lastDeliveredAt: number | null;
  failedAt: number | null;
}
