import { fillSentence, TOOL_SENTENCES } from "@tock/protocol/work-log/sentences";
import {
  FOLLOWUPS_TOOL,
  type AssistantMessage,
  type EntryRecord,
  type LiveState,
  type Message,
  type StepsById,
  type ToolResultMessage,
  type ToolSlot,
} from "@tock/protocol";
import * as DateTime from "effect/DateTime";

import {
  MessageId,
  RunId,
  ScheduledTaskId,
  ThreadId,
  TurnItemId,
  type ChatImageAttachment,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2TurnItem,
  type OrchestrationV2TurnItemStatus,
} from "../contracts";
import type { TimelineLatestRun } from "../timeline/MessagesTimeline.logic";

/** What Tock's server sends for one chat: the stored entries, the live run and the recorded step times. */
export interface TockTimelineSource {
  readonly threadId: string;
  readonly entries: ReadonlyArray<EntryRecord>;
  readonly live: LiveState | null;
  readonly steps: StepsById;
  /** The run's last message, kept for the frame between live clearing and its saved copy landing. */
  readonly parting?: AssistantMessage | null;
  readonly now: number;
}

/** t3code's own inputs: the projected turn items session-logic turns into timeline entries, and the run state. */
export interface TockTimelineInput {
  readonly visibleTurnItems: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  readonly attachmentUrlById: ReadonlyMap<string, string>;
  readonly latestRun: TimelineLatestRun | null;
  readonly runningRunId: RunId | null;
  readonly isWorking: boolean;
  readonly activeTurnStartedAt: string | null;
}

type ItemBody = DistributiveOmit<OrchestrationV2TurnItem, keyof ItemBase> & { readonly title?: string | null };
type ItemBase = Pick<
  OrchestrationV2TurnItem,
  | "id"
  | "threadId"
  | "runId"
  | "nodeId"
  | "providerThreadId"
  | "providerTurnId"
  | "nativeItemRef"
  | "parentItemId"
  | "ordinal"
  | "status"
  | "title"
  | "startedAt"
  | "completedAt"
  | "updatedAt"
>;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

const ROUTINE_TAG = (name: string) => `[routine:${name}] `;

/**
 * Maps Tock's protocol onto t3code's OrchestrationV2 turn items, one item per thing t3code would record:
 * a user message starts a run, an assistant text block is an assistant_message, a thinking block is a
 * reasoning item and a tool call (with its result, live output slot and step times) is a dynamic_tool.
 * Everything after this is t3code's code.
 */
export function tockTimelineInput(source: TockTimelineSource): TockTimelineInput {
  const threadId = ThreadId.make(source.threadId);
  const items: OrchestrationV2TurnItem[] = [];
  const attachmentUrlById = new Map<string, string>();
  const results = new Map<string, { readonly message: ToolResultMessage; readonly aborted: boolean }>();
  for (const entry of source.entries)
    for (const message of entry.model ?? [])
      if (message.role === "toolResult") results.set(message.toolCallId, { message, aborted: abortedResult(entry.data) });
  const slots = new Map<string, ToolSlot>((source.live?.tools ?? []).map((slot) => [slot.callId, slot]));
  const running = source.live?.run !== undefined;

  let runId: RunId | null = null;
  let runStartedAt: number | null = null;
  let lastAt = 0;
  let lastStop: AssistantMessage["stopReason"];
  const time = (at: number | undefined | null) => DateTime.makeUnsafe((lastAt = at ?? lastAt));
  const push = (id: string, at: number | undefined | null, endedAt: number | null, status: OrchestrationV2TurnItemStatus, body: ItemBody) => {
    const startedAt = time(at);
    items.push({
      id: TurnItemId.make(id),
      threadId,
      runId,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: items.length,
      status,
      title: null,
      startedAt,
      completedAt: endedAt === null ? null : DateTime.makeUnsafe(endedAt),
      updatedAt: endedAt === null ? startedAt : DateTime.makeUnsafe(endedAt),
      ...body,
    } as OrchestrationV2TurnItem);
  };

  const user = (entry: EntryRecord, message: Extract<Message, { role: "user" }>, key: string) => {
    runId = RunId.make(`run:${key}`);
    runStartedAt = message.timestamp ?? lastAt;
    lastStop = undefined;
    const blocks = typeof message.content === "string" ? [{ type: "text" as const, text: message.content }] : message.content;
    const text = blocks.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
    const attachments = blocks.flatMap((block, index): ChatImageAttachment[] => {
      if (block.type !== "image") return [];
      const id = `${key}:image:${index}`;
      attachmentUrlById.set(id, `data:${block.mimeType};base64,${block.data}`);
      return [{ type: "image", id, name: `image-${index + 1}`, mimeType: block.mimeType, sizeBytes: Math.floor((block.data.length * 3) / 4) }];
    });
    const routine = routineName(entry);
    push(key, message.timestamp, message.timestamp ?? null, "completed", {
      type: "user_message",
      messageId: MessageId.make(key),
      text: routine !== undefined && text.startsWith(ROUTINE_TAG(routine)) ? text.slice(ROUTINE_TAG(routine).length) : text,
      attachments,
      inputIntent: "turn_start",
      createdBy: routine === undefined ? "user" : "system",
      creationSource: routine === undefined ? "web" : "server",
      ...(routine === undefined ? {} : { scheduledTaskId: ScheduledTaskId.make(routine) }),
    });
  };

  const assistant = (message: AssistantMessage, key: string, streaming: boolean) => {
    const at = message.timestamp;
    message.content.forEach((block, index) => {
      const last = index === message.content.length - 1;
      if (block.type === "text") {
        if (block.text.trim() === "") return;
        const id = at === undefined ? `${key}:${index}` : `text:${at}:${index}`;
        const live = streaming && last;
        push(id, at, live ? null : (at ?? null), live ? "running" : "completed", { type: "assistant_message", messageId: MessageId.make(id), text: block.text, streaming: live });
        return;
      }
      if (block.type === "thinking") {
        if (block.thinking.trim() === "") return;
        const id = `${at ?? key}:${index}`;
        const record = source.steps[id];
        const live = streaming && last;
        push(id, record?.startedAt ?? at, live ? null : (record?.endedAt ?? at ?? null), live ? "running" : "completed", { type: "reasoning", text: block.thinking, streaming: live });
        return;
      }
      if (block.name === FOLLOWUPS_TOOL) return;
      const result = results.get(block.id);
      const slot = slots.get(block.id);
      const unfinished = result === undefined && (streaming || (running && slot?.status !== "done"));
      const cancelled = result === undefined ? !unfinished && message.stopReason === "aborted" : result.aborted;
      const status: OrchestrationV2TurnItemStatus = unfinished ? "running" : cancelled ? "interrupted" : result?.message.isError ? "failed" : "completed";
      const output = unfinished ? slot?.output : result && resultText(result.message);
      const record = source.steps[block.id];
      // t3code labels a tool by the title its provider gives (session-logic: title ?? toolName); Tock's tools carry it as a
      // description argument.
      // Tock's own tools speak in Tock's step sentences ("Searched memory for rain"), the title t3code's provider would give.
      const description = typeof block.arguments.description === "string" ? block.arguments.description.trim() : "";
      const known = TOOL_SENTENCES[block.name];
      const sentence = known ? fillSentence(known.status[status === "running" ? "inProgress" : status === "interrupted" ? "stopped" : status === "failed" ? "failed" : "completed"], known.object?.(block.arguments)) : null;
      push(block.id, record?.startedAt ?? at, unfinished ? null : (record?.endedAt ?? result?.message.timestamp ?? at ?? null), status, {
        type: "dynamic_tool",
        title: description !== "" ? description : sentence,
        toolName: block.name,
        input: block.arguments,
        ...(output === undefined ? {} : { output }),
      });
    });
    if (streaming) return;
    lastStop = message.stopReason;
    if (message.stopReason === "aborted")
      push(`${key}:stopped`, at, at ?? null, "completed", { type: "run_interrupt_result", message: "Stopped" });
    if (message.stopReason === "error" && message.errorMessage)
      push(`${key}:error`, at, at ?? null, "failed", { type: "error", failure: { message: message.errorMessage, code: null, retryable: null, class: "provider_error" } });
  };

  for (const entry of source.entries)
    (entry.model ?? []).forEach((message, index) => {
      const key = `${entry.id}:${index}`;
      if (message.role === "user") user(entry, message, key);
      else if (message.role === "assistant") assistant(message, key, false);
    });
  const savedAt = new Set(
    source.entries.flatMap((entry) => (entry.model ?? []).flatMap((m) => (m.role === "assistant" && m.timestamp !== undefined ? [m.timestamp] : []))),
  );
  const unsaved = (message: AssistantMessage) => message.timestamp === undefined || !savedAt.has(message.timestamp);
  const generation = source.live?.generation;
  // The message that just finished keeps its place until its entry lands, also while the next one streams.
  if (source.parting && unsaved(source.parting) && source.parting.timestamp !== generation?.message?.timestamp) assistant(source.parting, "parting", false);
  if (generation?.message && unsaved(generation.message)) assistant(generation.message, "live", true);
  if (generation?.retry)
    push("live:retry", source.now, null, "running", {
      type: "error",
      failure: { message: generation.retry.error, code: null, retryable: true, class: "provider_error" },
      retry: { attempt: generation.attempt, maxAttempts: null, retryDelayMs: Math.max(0, generation.retry.at - source.now) },
    });
  const failure = source.live?.runFailure;
  if (!running && failure && failure.reason !== "aborted" && lastStop !== "error")
    push("live:failure", lastAt, lastAt, "failed", {
      type: "error",
      title: "The run stopped",
      failure: { message: failure.detail ?? failure.reason, code: failure.reason, retryable: null, class: "unknown" },
    });

  const visibleTurnItems = items.map(
    (item, position): OrchestrationV2ProjectedTurnItem => ({ position, visibility: "local", sourceThreadId: threadId, sourceItemId: item.id, item }),
  );
  const startedAt = runStartedAt === null ? null : new Date(runStartedAt).toISOString();
  const latestRun: TimelineLatestRun | null =
    runId === null
      ? null
      : {
          runId,
          status: running ? "running" : lastStop === "aborted" || failure?.reason === "aborted" ? "interrupted" : lastStop === "error" || failure ? "failed" : "completed",
          startedAt,
          completedAt: running ? null : new Date(lastAt).toISOString(),
        };
  return {
    visibleTurnItems,
    attachmentUrlById,
    latestRun,
    runningRunId: running ? runId : null,
    isWorking: running,
    activeTurnStartedAt: running ? startedAt : null,
  };
}

const resultText = (message: ToolResultMessage) => message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");

const routineName = (entry: EntryRecord) => {
  if (entry.kind !== "tock.routine") return undefined;
  const data = entry.data;
  return typeof data === "object" && data !== null && "name" in data && typeof data.name === "string" ? data.name : undefined;
};

const abortedResult = (data: unknown) =>
  typeof data === "object" &&
  data !== null &&
  "diagnostics" in data &&
  Array.isArray(data.diagnostics) &&
  data.diagnostics.some((diagnostic: unknown) => typeof diagnostic === "object" && diagnostic !== null && "code" in diagnostic && diagnostic.code === "aborted");
