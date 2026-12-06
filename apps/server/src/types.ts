import type { McpFailureKind } from "./mcp/mcp.js";
import type { SendEmailBinding } from "./channels/email.js";
import type { MemoryTopic } from "./memory/memory.js";
import type { TockDO } from "./do.js";
import type { OAuthStore } from "./mcp/oauth-store.js";

export interface WorkersAiBinding {
  run(model: string, input: { text: string[] }): Promise<{ data?: number[][] }>;
}

export interface Env {
  TOCK_DO: DurableObjectNamespace<TockDO>;
  OAUTH_STORE?: DurableObjectNamespace<OAuthStore>;
  SEND_EMAIL?: SendEmailBinding;
  FILES?: R2Bucket;
  AI?: WorkersAiBinding;
  EMBEDDING_MODEL?: string;
  VAULT_MASTER_KEY: string;
  TOCK_ACCESS_KEY?: string;
  ASSETS?: Fetcher;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  DEV_ALLOW_ANON?: string;
  /** Default chat model as provider/id; unset means opencode-go/deepseek-v4.1-flash (tock/demo only under DEV_ALLOW_ANON). */
  TOCK_MODEL?: string;
  /** Default model for background turns (routines, webhooks, email). */
  BACKGROUND_MODEL?: string;
  /** Seeded on boot into the vault as llm:opencode-go when that credential is absent. */
  OPENCODE_API_KEY?: string;
  DEFAULT_TIMEZONE?: string;
  AI_GATEWAY_URL?: string;
  EMAIL_DOMAIN?: string;
  EMAIL_OWNER?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
}

export type ThinkingLevelOption = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
export type NotificationUrgency = "low" | "normal" | "urgent";

export interface OwnerSettings {
  maxSubagents: number;
  model: string | null;
  backgroundModel: string | null;
  fallbackModel: string | null;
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

/** A send pi holds queued behind the running work, keyed by the client's operationId. */
export interface QueuedSend {
  operationId: string;
  text: string;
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
  sourceSessionId: string | null;
  channelId?: string | null;
  supersededBy: string | null;
  createdAt: number;
}

export interface OpenItem {
  id: string;
  title: string;
  context: string;
  sessionId: string | null;
  channelId?: string | null;
  status: "open" | "resolved";
  dueAt: number | null;
  updatedAt: number;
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
  scheduleType: "cron" | "interval" | "delayed" | "daily";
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
  surfaceId?: string | null;
}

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

export type { ClientFrame } from "./runtime/schemas.js";
