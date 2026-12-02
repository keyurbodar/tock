import {
  arr,
  bool,
  compile,
  int,
  lit,
  map,
  nullable,
  obj,
  opt,
  str,
  union,
  unknown,
  type Validator,
} from "@earendil-works/pi-schema";
import type { ClientFrame } from "../types.js";

const thinkingLevelSchema = union([
  lit("off"),
  lit("minimal"),
  lit("low"),
  lit("medium"),
  lit("high"),
  lit("xhigh"),
  lit("max"),
]);

const authModeSchema = union([lit("headers"), lit("oauth"), lit("sse")]);
const scheduleTypeSchema = union([lit("cron"), lit("interval"), lit("delayed")]);
const memoryTopicSchema = union([
  lit("role"),
  lit("people"),
  lit("preferences"),
  lit("projects"),
  lit("channel_rules"),
  lit("other"),
]);
const taskStatusSchema = union([
  lit("proposed"),
  lit("working"),
  lit("needs_input"),
  lit("awaiting_approval"),
  lit("suggested_done"),
  lit("to_do"),
  lit("completed"),
  lit("dismissed"),
]);

export const settingsPatchSchema = obj({
  maxSubagents: opt(int({ minimum: 1, maximum: 16 })),
  model: opt(nullable(str())),
  backgroundModel: opt(nullable(str())),
  fallbackModel: opt(nullable(str())),
  timezone: opt(str({ minLength: 1 })),
  proactiveHeartbeat: opt(bool()),
  quietHoursStart: opt(nullable(str({ pattern: "^([01]\\d|2[0-3]):([0-5]\\d)$" }))),
  quietHoursEnd: opt(nullable(str({ pattern: "^([01]\\d|2[0-3]):([0-5]\\d)$" }))),
  morningBriefTime: opt(nullable(str({ pattern: "^([01]\\d|2[0-3]):([0-5]\\d)$" }))),
  memoryPaused: opt(bool()),
});

export const httpProviderCredentialSchema = obj({
  apiKey: str({ minLength: 1 }),
});

export const httpSecretSetSchema = obj({
  name: str({ minLength: 1, maxLength: 128 }),
  value: str({ minLength: 1 }),
  description: opt(str()),
  scopes: opt(str()),
  origin: opt(str()),
});

export const httpSkillUpsertSchema = obj({
  name: opt(str({ minLength: 1 })),
  description: opt(str()),
  bodyMd: str({ minLength: 1 }),
  files: opt(map(str())),
});

export const httpMcpOAuthSchema = obj({
  name: str({ minLength: 1 }),
  url: str({ minLength: 1 }),
});

export const httpCodemodeSchema = obj({
  code: str({ minLength: 1 }),
  params: opt(map(unknown())),
});

export const httpSessionConfigureSchema = obj({
  model: opt(str({ minLength: 1 })),
  thinkingLevel: opt(thinkingLevelSchema),
});

export const httpChatSchema = obj({
  text: str({ minLength: 1 }),
  sessionId: opt(str({ minLength: 1 })),
  model: opt(str({ minLength: 1 })),
  thinkingLevel: opt(thinkingLevelSchema),
});

const routineUpsertInnerSchema = obj({
  id: opt(str({ minLength: 1 })),
  name: str({ minLength: 1 }),
  schedule: str({ minLength: 1 }),
  scheduleType: scheduleTypeSchema,
  prompt: str({ minLength: 1 }),
  checkScript: nullable(str()),
  quietIfUnchanged: bool(),
  enabled: bool(),
  channelId: opt(nullable(str({ minLength: 1 }))),
  watchKind: opt(nullable(union([lit("script"), lit("url"), lit("mcp")]))),
  watchTarget: opt(nullable(str({ minLength: 1 }))),
});


const secretName = str({ minLength: 1, maxLength: 128, pattern: "^[a-zA-Z0-9_.-]+$" });
const clientFrameSchema = union([
  obj({
    id: str({ minLength: 1 }),
    type: lit("chat.send"),
    sessionId: opt(str({ minLength: 1 })),
    text: str({ minLength: 1 }),
    operationId: opt(str({ minLength: 1 })),
    model: opt(str({ minLength: 1 })),
    thinkingLevel: opt(thinkingLevelSchema),
  }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("session.configure"),
    sessionId: opt(str({ minLength: 1 })),
    model: opt(str({ minLength: 1 })),
    thinkingLevel: opt(thinkingLevelSchema),
  }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("chat.subscribe"),
    sessionId: opt(str({ minLength: 1 })),
    cursor: opt(int({ minimum: 0 })),
    streamId: opt(str({ minLength: 1 })),
    seq: opt(int({ minimum: 0 })),
  }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("chat.abort"),
    sessionId: opt(str({ minLength: 1 })),
    operationId: opt(str({ minLength: 1 })),
  }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("ask.answer"),
    sessionId: opt(str({ minLength: 1 })),
    answer: str({ minLength: 1, maxLength: 500 }),
  }),
  obj({ id: str({ minLength: 1 }), type: lit("session.list") }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("session.settled"),
    before: obj({ settledAt: int({ minimum: 0 }), threadId: opt(str({ minLength: 1 })) }),
    limit: int({ minimum: 0, maximum: 100 }),
  }),
  obj({ id: str({ minLength: 1 }), type: lit("session.search"), query: str({ minLength: 1, maxLength: 200 }), limit: opt(int({ minimum: 1, maximum: 50 })) }),
  obj({ id: str({ minLength: 1 }), type: lit("owner.get") }),
  obj({ id: str({ minLength: 1 }), type: lit("session.create"), title: opt(str()) }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("thread.update"),
    threadId: str({ minLength: 1 }),
    title: opt(nullable(str({ maxLength: 200 }))),
    pinned: opt(bool()),
    archived: opt(bool()),
    unread: opt(bool()),
    folder: opt(nullable(str({ maxLength: 80 }))),
    snoozedUntil: opt(nullable(int({ minimum: 0 }))),
  }),
  obj({ id: str({ minLength: 1 }), type: lit("thread.delete"), threadId: str({ minLength: 1 }) }),
  obj({ id: str({ minLength: 1 }), type: lit("thread.read"), threadId: str({ minLength: 1 }), at: int({ minimum: 0 }) }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("session.messages"),
    sessionId: opt(str({ minLength: 1 })),
  }),
  obj({ id: str({ minLength: 1 }), type: lit("settings.get") }),
  obj({ id: str({ minLength: 1 }), type: lit("settings.update"), patch: settingsPatchSchema }),
  obj({ id: str({ minLength: 1 }), type: lit("models.list"), provider: opt(str()) }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("models.refresh"),
    providers: opt(arr(str({ minLength: 1 }))),
  }),
  obj({ id: str({ minLength: 1 }), type: lit("vault.list") }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("vault.set"),
    name: secretName,
    value: str({ minLength: 1 }),
    description: opt(str()),
    scopes: opt(str()),
    origin: opt(str()),
  }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("vault.update"),
    name: str({ minLength: 1 }),
    rename: opt(secretName),
    value: opt(str({ minLength: 1 })),
    description: opt(str()),
    origin: opt(str()),
  }),
  obj({ id: str({ minLength: 1 }), type: lit("vault.delete"), name: str({ minLength: 1 }) }),
  obj({ id: str({ minLength: 1 }), type: lit("mcp.list") }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("mcp.upsert"),
    name: str({ minLength: 1 }),
    url: str({ minLength: 1 }),
    headers: opt(map(str())),
    authMode: opt(authModeSchema),
  }),
  obj({ id: str({ minLength: 1 }), type: lit("mcp.delete"), idOrName: str({ minLength: 1 }) }),
  obj({ id: str({ minLength: 1 }), type: lit("mcp.test"), idOrName: str({ minLength: 1 }) }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("mcp.enable"),
    idOrName: str({ minLength: 1 }),
    enabled: bool(),
  }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("mcp.connectOAuth"),
    name: str({ minLength: 1 }),
    url: str({ minLength: 1 }),
    callbackHost: str({ minLength: 1 }),
  }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("mcp.freshSignIn"),
    idOrName: str({ minLength: 1 }),
    callbackHost: str({ minLength: 1 }),
  }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("mcp.reconnect"),
    idOrName: str({ minLength: 1 }),
    callbackHost: opt(str({ minLength: 1 })),
  }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("mcp.tools"),
    serverName: str({ minLength: 1 }),
    force: opt(bool()),
  }),
  obj({ id: str({ minLength: 1 }), type: lit("mcp.catalog") }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("mcp.registrySearch"),
    query: str(),
    cursor: opt(str()),
  }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("thread.configure"),
    threadId: str({ minLength: 1 }),
    patch: obj({
      brief: opt(nullable(str({ maxLength: 4000 }))),
      model: opt(nullable(str({ maxLength: 120 }))),
      thinkingLevel: opt(nullable(str({ maxLength: 32 }))),
      allowedMcp: opt(nullable(arr(str({ minLength: 1 })))),
      allowedSkills: opt(nullable(arr(str({ minLength: 1 })))),
      emailAlias: opt(nullable(str({ maxLength: 64 }))),
    }),
  }),
  obj({ id: str({ minLength: 1 }), type: lit("routine.list") }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("routine.runs"),
    routineId: opt(str({ minLength: 1 })),
    limit: opt(int({ minimum: 1, maximum: 100 })),
  }),
  obj({ id: str({ minLength: 1 }), type: lit("pipeline.list") }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("pipeline.upsert"),
    pipeline: obj({
      id: opt(str({ minLength: 1 })),
      name: str({ minLength: 1, maxLength: 60 }),
      steps: arr(
        union([
          obj({ kind: lit("channel"), channelId: str({ minLength: 1 }), instructions: str({ minLength: 1 }) }),
          obj({ kind: lit("approval"), note: str() }),
        ]),
        { maxItems: 10 },
      ),
      cron: opt(nullable(str())),
      enabled: opt(bool()),
    }),
  }),
  obj({ id: str({ minLength: 1 }), type: lit("pipeline.delete"), pipelineId: str({ minLength: 1 }) }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("pipeline.run"),
    pipelineId: str({ minLength: 1 }),
    input: opt(str()),
  }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("pipeline.runs"),
    pipelineId: opt(str({ minLength: 1 })),
    limit: opt(int({ minimum: 1, maximum: 50 })),
  }),
  obj({ id: str({ minLength: 1 }), type: lit("workspace.list"), prefix: opt(str()) }),
  obj({ id: str({ minLength: 1 }), type: lit("workspace.read"), path: str({ minLength: 1 }) }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("workspace.write"),
    path: str({ minLength: 1 }),
    content: str(),
  }),
  obj({ id: str({ minLength: 1 }), type: lit("workspace.delete"), path: str({ minLength: 1 }) }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("surface.list"),
    channelId: opt(str({ minLength: 1 })),
    status: opt(union([lit("open"), lit("closed"), lit("all")])),
  }),
  obj({ id: str({ minLength: 1 }), type: lit("surface.get"), surfaceId: str({ minLength: 1 }) }),
  obj({ id: str({ minLength: 1 }), type: lit("surface.close"), surfaceId: str({ minLength: 1 }) }),
  obj({ id: str({ minLength: 1 }), type: lit("surface.delete"), surfaceId: str({ minLength: 1 }) }),
  obj({ id: str({ minLength: 1 }), type: lit("proactive.sync") }),
  obj({ id: str({ minLength: 1 }), type: lit("notifications.list") }),
  obj({ id: str({ minLength: 1 }), type: lit("notifications.flush") }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("routine.upsert"),
    routine: routineUpsertInnerSchema,
  }),
  obj({ id: str({ minLength: 1 }), type: lit("routine.delete"), routineId: str({ minLength: 1 }) }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("task.list"),
    channelId: opt(str({ minLength: 1 })),
    status: opt(union([taskStatusSchema, lit("active"), lit("all")])),
    limit: opt(int({ minimum: 1, maximum: 100 })),
  }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("task.decide"),
    taskId: str({ minLength: 1 }),
    status: taskStatusSchema,
  }),
  obj({ id: str({ minLength: 1 }), type: lit("task.delete"), taskId: str({ minLength: 1 }) }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("action.list"),
    status: opt(union([lit("pending"), lit("approved"), lit("rejected"), lit("executed"), lit("failed"), lit("all")])),
    channelId: opt(str({ minLength: 1 })),
    taskId: opt(str({ minLength: 1 })),
  }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("action.decide"),
    actionId: str({ minLength: 1 }),
    decision: union([lit("approve"), lit("reject")]),
    args: opt(map(unknown())),
  }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("deliverable.list"),
    channelId: opt(str({ minLength: 1 })),
    taskId: opt(str({ minLength: 1 })),
    limit: opt(int({ minimum: 1, maximum: 100 })),
  }),
  obj({ id: str({ minLength: 1 }), type: lit("deliverable.delete"), deliverableId: str({ minLength: 1 }) }),
  obj({ id: str({ minLength: 1 }), type: lit("memory.topics"), channelId: opt(str({ minLength: 1 })) }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("memory.deleteTopic"),
    topic: memoryTopicSchema,
    channelId: opt(str({ minLength: 1 })),
  }),
  obj({ id: str({ minLength: 1 }), type: lit("skill.list") }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("skill.upsert"),
    name: str({ minLength: 1 }),
    description: opt(str()),
    bodyMd: str({ minLength: 1 }),
    files: opt(map(str())),
  }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("skill.update"),
    name: str({ minLength: 1 }),
    description: str({ maxLength: 1024 }),
    bodyMd: str({ minLength: 1 }),
  }),
  obj({ id: str({ minLength: 1 }), type: lit("skill.import"), source: str({ minLength: 1 }) }),
  obj({ id: str({ minLength: 1 }), type: lit("skill.delete"), name: str({ minLength: 1 }) }),
  obj({ id: str({ minLength: 1 }), type: lit("file.list"), sessionId: opt(str()) }),
  obj({ id: str({ minLength: 1 }), type: lit("file.delete"), fileId: str({ minLength: 1 }) }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("push.subscribe"),
    endpoint: str({ minLength: 1 }),
    p256dh: str({ minLength: 1 }),
    auth: str({ minLength: 1 }),
    label: opt(str({ maxLength: 80 })),
  }),
  obj({ id: str({ minLength: 1 }), type: lit("push.list"), endpoint: opt(str({ minLength: 1 })) }),
  obj({ id: str({ minLength: 1 }), type: lit("notes.list") }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("notes.put"),
    notes: arr(
      obj({
        id: str({ minLength: 1, maxLength: 200 }),
        chat: nullable(str({ maxLength: 80 })),
        tone: union([lit("needs"), lit("done"), lit("failed")]),
        title: str({ maxLength: 300 }),
        body: str({ maxLength: 4000 }),
        at: opt(int()),
      }),
      { maxItems: 50 },
    ),
  }),
  obj({ id: str({ minLength: 1 }), type: lit("notes.read"), chat: opt(str({ minLength: 1 })), all: opt(bool()) }),
  obj({ id: str({ minLength: 1 }), type: lit("notes.drop"), ids: arr(str({ minLength: 1, maxLength: 200 }), { maxItems: 50 }) }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("push.unsubscribe"),
    endpoint: str({ minLength: 1 }),
  }),
  obj({ id: str({ minLength: 1 }), type: lit("memory.get"), channelId: opt(str({ minLength: 1 })) }),
  obj({
    id: str({ minLength: 1 }),
    type: lit("memory.search"),
    query: str({ minLength: 1 }),
    limit: opt(int({ minimum: 1, maximum: 50 })),
    channelId: opt(str({ minLength: 1 })),
  }),
  obj({ id: str({ minLength: 1 }), type: lit("ping") }),
]);

export const validators = {
  settingsPatch: compile(settingsPatchSchema),
  httpProviderCredential: compile(httpProviderCredentialSchema),
  httpSecretSet: compile(httpSecretSetSchema),
  httpSkillUpsert: compile(httpSkillUpsertSchema),
  httpMcpOAuth: compile(httpMcpOAuthSchema),
  httpCodemode: compile(httpCodemodeSchema),
  httpSessionConfigure: compile(httpSessionConfigureSchema),
  httpChat: compile(httpChatSchema),
  clientFrame: compile(clientFrameSchema),
};

export function parseClientFrame(
  raw: unknown,
): { ok: true; frame: ClientFrame } | { ok: false; error: string } {
  const res = validators.clientFrame.validate(raw);
  if (!res.ok) {
    return { ok: false, error: res.errors.map((e) => `${e.path || "$"}: ${e.message}`).join("; ") };
  }
  return { ok: true, frame: res.value as ClientFrame };
}

export async function parseJsonBody<T>(
  request: Request,
  validator: Validator<T>,
): Promise<{ ok: true; value: T } | { ok: false; response: Response }> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return {
      ok: false,
      response: Response.json({ ok: false, error: "invalid_json" }, { status: 400 }),
    };
  }
  const res = validator.validate(raw);
  if (!res.ok) {
    return {
      ok: false,
      response: Response.json(
        {
          ok: false,
          error: "invalid_body",
          details: res.errors.map((e) => `${e.path || "$"}: ${e.message}`),
        },
        { status: 400 },
      ),
    };
  }
  return { ok: true, value: res.value };
}
