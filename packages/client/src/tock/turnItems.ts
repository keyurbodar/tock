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
import { HTML_RENDER_DEFAULT_HEIGHT } from "@tock/protocol/html-render";
import {
  applyDataPatches,
  formatSurfaceActionMessage,
  normalizePalette,
  parseStreamingSurface,
  validateSurface,
  type SurfaceDataPatch,
  type SurfaceDocument,
} from "@tock/protocol/surface";
import * as DateTime from "effect/DateTime";

import {
  MessageId,
  NodeId,
  PlanId,
  RunAttemptId,
  RunId,
  RuntimeRequestId,
  ScheduledTaskId,
  ThreadId,
  TurnItemId,
  type ChatImageAttachment,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2RunAttempt,
  type OrchestrationV2TurnItem,
  type OrchestrationV2TurnItemStatus,
  type OrchestrationV2UserInputQuestion,
  type ProviderApprovalOption,
} from "../contracts";
import type { ThreadPendingApproval } from "../state/threadRequests";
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

export type TockTimelineCard =
  | { readonly type: "surface"; readonly surface: SurfaceDocument }
  | { readonly type: "routine"; readonly name: string; readonly scheduleType: string; readonly schedule: string; readonly prompt: string; readonly enabled?: boolean }
  | { readonly type: "skill"; readonly name: string; readonly description?: string; readonly channels?: readonly string[] }
  | { readonly type: "draft"; readonly to?: string; readonly subject?: string; readonly body: string; readonly channel?: string };

/** t3code's own inputs: the projected turn items session-logic turns into timeline entries, and the run state. */
export interface TockTimelineInput {
  readonly visibleTurnItems: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  readonly attempts: ReadonlyArray<OrchestrationV2RunAttempt>;
  readonly attachmentUrlById: ReadonlyMap<string, string>;
  readonly cardsById: ReadonlyMap<string, TockTimelineCard>;
  readonly latestRun: TimelineLatestRun | null;
  readonly runningRunId: RunId | null;
  readonly isWorking: boolean;
  readonly activeTurnStartedAt: string | null;
  /** t3code's pendingApprovals: the approvals waiting on the owner, which pause the live work row. */
  readonly pendingApprovals: ReadonlyArray<ThreadPendingApproval>;
  /**
   * The asks waiting on the owner that t3code docks above the composer (ComposerPendingUserInputPanel): a question or a
   * feedback request. Approvals dock as pendingApprovals. Oldest first; the composer shows the first.
   */
  readonly pendingQuestions: ReadonlyArray<PendingQuestion>;
}

export interface PendingQuestion {
  readonly requestId: string;
  /** t3code's UserInputQuestion, as its ComposerPendingUserInputPanel reads it. */
  readonly questions: ReadonlyArray<OrchestrationV2UserInputQuestion>;
  /** t3code's ThreadPendingUserInput.dismissible: the owner may decline it without answering. */
  readonly dismissible: boolean;
}

/** The tools that pause for the owner; t3code records them as approval, user input and secret requests. */
export const ASK_TOOLS = new Set(["ask_owner", "request_secret", "request_feedback"]);

/** What Tock's ask_owner offers, in t3code's approval options (Tock's run reads "Approve" or "Deny"). */
export const ASK_APPROVAL_OPTIONS: ReadonlyArray<ProviderApprovalOption> = [
  { decision: "decline", label: "Decline" },
  { decision: "accept", label: "Approve" },
];

const askIsApproval = (args: Record<string, unknown>) => {
  if (args.kind === "question") return false;
  if (args.kind === "approval") return true;
  const listed = (value: unknown) => Array.isArray(value) && value.some((option) => typeof option === "string");
  return !listed(args.options) && !(Array.isArray(args.questions) && args.questions.length > 0);
};

const askQuestions = (args: Record<string, unknown>, fallback: string, header = "Question") => {
  const strings = (value: unknown) => (Array.isArray(value) ? value.filter((option): option is string => typeof option === "string") : []);
  const asked = Array.isArray(args.questions)
    ? args.questions.flatMap((entry: unknown) =>
        typeof entry === "object" && entry !== null && "question" in entry && typeof entry.question === "string"
          ? [{ question: entry.question, options: strings("options" in entry ? entry.options : []), multiSelect: "multiple" in entry && entry.multiple === true }]
          : [],
      )
    : [];
  const list = asked.length > 0 ? asked : [{ question: fallback, options: strings(args.options), multiSelect: args.multiple === true }];
  return list.map((question, index) => ({
    id: `q${index}`,
    header,
    question: question.question,
    options: question.options.map((label) => ({ label, description: "" })),
    multiSelect: question.multiSelect,
  }));
};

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

/**
 * How t3code would have recorded a Tock tool, by the kind Tock's step sentences give it: its run tools execute (a shell
 * command item), its file reads read (the provider's Read tool, which classifyToolActivity counts as a read) and its file
 * writes edit (a file change item). The rest stay dynamic tools, counted as tools.
 */
const READ_TOOL = "Read";
const toolKind = (name: string) => {
  const sentence = TOOL_SENTENCES[name];
  if (sentence?.kind === "run") return "execute";
  if (sentence?.kind === "read") return "read";
  return sentence?.kind === "write" && sentence.action === "edit" ? "edit" : undefined;
};

/** A step starts after its message; this absorbs the server's clock between the two writes. */
const STEP_CLOCK_SLACK_MS = 1_000;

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
  const cardsById = new Map<string, TockTimelineCard>();
  const surfaceCardBySurfaceId = new Map<string, { readonly cardId: string; readonly createdInRunId: RunId | null; readonly createdInTurn: string }>();
  const htmlItemIdByVisualId = new Map<string, TurnItemId>();
  /**
   * A provider can reuse a tool call id in a later turn, so results are kept in order and a call takes the first result
   * after its own message; the live and parting replies, not stored yet, take the newest.
   */
  const results = new Map<string, Array<{ readonly position: number; readonly message: ToolResultMessage; readonly aborted: boolean }>>();
  let position = 0;
  for (const entry of source.entries)
    for (const message of entry.model ?? []) {
      position += 1;
      if (message.role === "toolResult") results.set(message.toolCallId, [...(results.get(message.toolCallId) ?? []), { position, message, aborted: abortedResult(entry.data) }]);
    }
  let reading = Number.POSITIVE_INFINITY;
  const resultFor = (callId: string) => {
    const list = results.get(callId);
    return reading === Number.POSITIVE_INFINITY ? list?.at(-1) : list?.find((result) => result.position > reading);
  };
  /** The server records steps by call id too; a record from before this call's own message belongs to an earlier call. */
  const stepFor = (callId: string, at: number | undefined) => {
    const record = source.steps[callId];
    return record && (at === undefined || record.startedAt >= at - STEP_CLOCK_SLACK_MS) ? record : undefined;
  };
  const slots = new Map<string, ToolSlot>((source.live?.tools ?? []).map((slot) => [slot.callId, slot]));
  const running = source.live?.run !== undefined;

  let runId: RunId | null = null;
  let runStartedAt: number | null = null;
  /** When the latest send (a turn start or a steer) went out: the live timer counts from here, not from the run's first message. */
  let attemptStartedAt: number | null = null;
  let lastAt = 0;
  let lastStop: AssistantMessage["stopReason"];
  let attemptOrdinal = 1;
  let attemptStartIndex = 0;
  let steeredFromRunId: RunId | null = null;
  const attempts: OrchestrationV2RunAttempt[] = [];
  const pendingApprovals: ThreadPendingApproval[] = [];
  const pendingQuestions: PendingQuestion[] = [];
  /** A request_secret waiting on the owner parks the run as an ask does, though it docks as its own card. */
  let secretWaiting = false;
  /**
   * t3code keeps one error item per provider turn and updates it while the provider retries (ClaudeAdapterV2 api_retry):
   * "Retrying provider (n)", then "Provider recovered (n retries)" or "Provider error after n retries". Tock saves each
   * failed try as its own message, so a run of them is one item.
   */
  let errorChain: { readonly id: string; readonly startedAt: number | undefined; endedAt: number | undefined; count: number; message: string } | null = null;
  const flushErrors = (outcome: "recovered" | "settled" | "retrying", retryDelayMs: number | null = null) => {
    const chain = errorChain;
    if (chain === null) return;
    errorChain = null;
    const status: OrchestrationV2TurnItemStatus = outcome === "recovered" ? "completed" : outcome === "retrying" ? "running" : "failed";
    const retries = outcome === "settled" ? chain.count - 1 : chain.count;
    push(chain.id, chain.startedAt, outcome === "retrying" ? null : (chain.endedAt ?? null), status, {
      type: "error",
      failure: { message: chain.message, code: null, retryable: outcome === "settled" ? null : true, class: "provider_error" },
      ...(retries > 0 ? { retry: { attempt: retries, maxAttempts: null, retryDelayMs } } : {}),
    });
  };
  const time = (at: number | undefined | null) => DateTime.makeUnsafe((lastAt = at ?? lastAt));
  /** Item ids are unique even when a provider reuses a call id: a repeat takes its occurrence as a suffix. */
  const usedIds = new Map<string, number>();
  const push = (id: string, at: number | undefined | null, endedAt: number | null, status: OrchestrationV2TurnItemStatus, body: ItemBody): TurnItemId => {
    const startedAt = time(at);
    const seen = usedIds.get(id) ?? 0;
    usedIds.set(id, seen + 1);
    const itemId = TurnItemId.make(seen === 0 ? id : `${id}#${seen}`);
    items.push({
      id: itemId,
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
    return itemId;
  };

  const user = (entry: EntryRecord, message: Extract<Message, { role: "user" }>, key: string) => {
    flushErrors("settled");
    const isSteer = steeredFromRunId !== null;
    if (isSteer) {
      runId = steeredFromRunId;
      steeredFromRunId = null;
      attemptOrdinal += 1;
    } else {
      runId = RunId.make(`run:${key}`);
      runStartedAt = message.timestamp ?? lastAt;
      attemptOrdinal = 1;
    }
    attemptStartIndex = items.length + 1;
    attemptStartedAt = message.timestamp ?? lastAt;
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
    let displayText = routine !== undefined && text.startsWith(ROUTINE_TAG(routine)) ? text.slice(ROUTINE_TAG(routine).length) : text;
    if (displayText.startsWith("[surface-action] ")) {
      displayText = formatSurfaceActionMessage(displayText);
    }
    push(key, message.timestamp, message.timestamp ?? null, "completed", {
      type: "user_message",
      messageId: MessageId.make(key),
      text: displayText,
      attachments,
      inputIntent: isSteer ? "steer" : "turn_start",
      createdBy: routine === undefined ? "user" : "system",
      creationSource: routine === undefined ? "web" : "server",
      ...(routine === undefined ? {} : { scheduledTaskId: ScheduledTaskId.make(routine) }),
    });
  };

  const assistant = (message: AssistantMessage, key: string, streaming: boolean, followedByUser = false, turnKey = key) => {
    const at = message.timestamp;
    if (message.stopReason !== "error" && message.content.length > 0) flushErrors("recovered");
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
      const result = resultFor(block.id);
      if (ASK_TOOLS.has(block.name)) {
        // t3code receives an ask whole (user-input.requested): one whose arguments are still streaming is the model
        // still writing, so it shows nothing yet. The harness runs a call only once its arguments are final, so a slot
        // for it means they are.
        if (streaming && !slots.has(block.id)) return;
        const answered = result !== undefined;
        // The run waited on the owner, not on the model: once it resumes, its timer counts from the answer.
        const answeredAt = answered ? result.message.timestamp : undefined;
        if (answeredAt !== undefined && answeredAt > (attemptStartedAt ?? 0)) attemptStartedAt = answeredAt;
        // An ask waits until it is answered or its run is aborted, live run or not: the run parks on it.
        const stopped = !answered && message.stopReason === "aborted";
        const askStatus: OrchestrationV2TurnItemStatus = answered ? (result.aborted ? "interrupted" : "completed") : stopped ? "interrupted" : "waiting";
        const record = stepFor(block.id, at);
        const args = block.arguments;
        const text = (value: unknown) => (typeof value === "string" ? value : "");
        const known = TOOL_SENTENCES[block.name];
        const title = known ? fillSentence(known.status[askStatus === "waiting" ? "inProgress" : askStatus === "interrupted" ? "stopped" : "completed"], known.object?.(args)) : null;
        const startedAt = record?.startedAt ?? at;
        const endedAt = askStatus === "waiting" ? null : (record?.endedAt ?? result?.message.timestamp ?? at ?? null);
        const requestId = RuntimeRequestId.make(block.id);
        if (block.name === "request_secret") {
          const reply = result ? resultText(result.message) : "";
          const secretStatus = askStatus === "waiting" ? "pending" : askStatus === "interrupted" ? "cancelled" : /"stored"\s*:\s*true/.test(reply) ? "saved" : "declined";
          const secretTitle = known
            ? fillSentence(
                known.status[
                  secretStatus === "pending"
                    ? "inProgress"
                    : secretStatus === "cancelled"
                      ? "stopped"
                      : secretStatus === "declined" && "declined" in known.status
                        ? "declined"
                        : "completed"
                ],
                known.object?.(args),
              )
            : title;
          push(block.id, startedAt, endedAt, askStatus, {
            type: "secret_request",
            title: secretTitle,
            label: text(args.name) || "SECRET",
            reason: text(args.purpose),
            secretStatus,
            ...(text(args.origin) ? { url: text(args.origin) } : {}),
            ...(text(args.name) ? { placeholder: text(args.name) } : {}),
          });
          if (askStatus === "waiting") secretWaiting = true;
          return;
        }
        if (block.name === "ask_owner" && askIsApproval(args)) {
          push(block.id, startedAt, endedAt, askStatus, {
            type: "approval_request",
            title,
            requestId,
            requestKind: "permission",
            prompt: text(args.question),
            ...(text(args.summary) ? { reason: text(args.summary) } : {}),
            options: ASK_APPROVAL_OPTIONS,
          });
          if (askStatus === "waiting")
            pendingApprovals.push({
              requestId,
              requestKind: "permission",
              createdAt: new Date(startedAt ?? lastAt).toISOString(),
              detail: text(args.question),
              ...(text(args.summary) ? { reason: text(args.summary) } : {}),
              options: ASK_APPROVAL_OPTIONS,
              responseCapability: "live",
            });
          return;
        }
        const questions = block.name === "request_feedback" ? askQuestions({ options: ["Good", "Needs work"] }, text(args.question), "Feedback") : askQuestions(args, text(args.question));
        push(block.id, startedAt, endedAt, askStatus, { type: "user_input_request", title, requestId, questions });
        if (askStatus === "waiting")
          pendingQuestions.push({ requestId: block.id, questions, dismissible: true });
        return;
      }
      const slot = slots.get(block.id);
      const unfinished = result === undefined && (streaming || (running && slot?.status !== "done"));
      const cancelled = result === undefined ? !unfinished && message.stopReason === "aborted" : result.aborted;
      const status: OrchestrationV2TurnItemStatus = unfinished ? "running" : cancelled ? "interrupted" : result?.message.isError ? "failed" : "completed";
      const output = unfinished ? slot?.output : result && (result.message.content.some((part) => part.type === "image") ? { content: result.message.content } : resultText(result.message));
      const record = stepFor(block.id, at);
      // t3code labels a tool by the title its provider gives (session-logic: title ?? toolName); Tock's tools carry it as a
      // description argument.
      // Tock's own tools speak in Tock's step sentences ("Searched memory for rain"), the title t3code's provider would give.
      const description = typeof block.arguments.description === "string" ? block.arguments.description.trim() : "";
      const known = TOOL_SENTENCES[block.name];
      const sentence = known ? fillSentence(known.status[status === "running" ? "inProgress" : status === "interrupted" ? "stopped" : status === "failed" ? "failed" : "completed"], known.object?.(block.arguments)) : null;
      const title = description !== "" ? description : sentence;
      const kind = toolKind(block.name);
      const args = block.arguments;
      const startAt = record?.startedAt ?? at;
      const endAt = unfinished ? null : (record?.endedAt ?? result?.message.timestamp ?? at ?? null);

      // Progressive streaming previews for show_surface and html_render while tool arguments stream in:
      // cards materialize live with airy foggy emergence and shaped skullet blueprints instead of waiting 20-40s.
      if (status === "running" && block.name === "show_surface") {
        const partial = parseStreamingSurface(args);
        if (partial.layout.length > 0 || partial.title || partial.pendingTail) {
          const surfaceId = partial.id || block.id;
          const surface: SurfaceDocument = {
            id: surfaceId,
            version: 0,
            ...(partial.title ? { title: partial.title } : {}),
            ...(partial.palette !== undefined ? { palette: partial.palette } : {}),
            layout: partial.layout,
            data: partial.data,
            status: "open",
            updatedAt: startAt ?? Date.now(),
            streaming: true,
            ...(partial.pendingTail ? { pendingTail: partial.pendingTail } : {}),
          };
          const existing = surfaceCardBySurfaceId.get(surface.id);
          if (existing) {
            cardsById.set(existing.cardId, { type: "surface", surface });
            return;
          }
          const itemId = push(block.id, startAt, null, "running", {
            type: "dynamic_tool",
            title: surface.title ?? null,
            toolName: "t3-code.send_to_user",
            input: {},
            output: {},
          });
          const cardId = String(itemId);
          items[items.length - 1] = {
            ...items[items.length - 1]!,
            output: { sentMessage: `tock-card:${cardId}` },
          } as OrchestrationV2TurnItem;
          cardsById.set(cardId, { type: "surface", surface });
          surfaceCardBySurfaceId.set(surface.id, { cardId, createdInRunId: runId, createdInTurn: turnKey });
          return;
        }
      }

      if (status === "running" && (block.name === "html_render" || block.name === "render_html")) {
        const visualTitle = typeof args.title === "string" && args.title.trim() ? args.title.trim() : "Visual";
        const height = typeof args.height === "number" && Number.isFinite(args.height) ? args.height : HTML_RENDER_DEFAULT_HEIGHT;
        push(block.id, startAt, null, "running", {
          type: "dynamic_tool",
          title: visualTitle,
          toolName: "t3-code.html_render",
          input: {},
          output: {
            htmlRender: {
              attachmentId: `streaming:${block.id}`,
              title: visualTitle,
              height,
            },
          },
        });
        return;
      }

      // Completed card tools become first-class t3code timeline rows (proposed-plan, html-render, or sent-message),
      // suppressing their redundant completed work-log tool pill while keeping the live working chip while running.
      if (status === "completed") {
        const parsed = parseResultObject(result?.message);
        const strArg = (v: unknown) => (typeof v === "string" ? v : "");

        if (block.name === "propose_plan") {
          const planTitle = strArg(parsed?.title) || strArg(args.title) || "Proposed plan";
          const rawMarkdown =
            strArg(parsed?.markdown) ||
            strArg(args.markdown) ||
            [
              Array.isArray(args.steps) ? args.steps.map((step, i) => `${i + 1}. ${String(step)}`).join("\n") : "",
              strArg(args.notes),
            ]
              .filter(Boolean)
              .join("\n\n");
          if (rawMarkdown) {
            const markdown = /^#\s+/.test(rawMarkdown.trimStart()) ? rawMarkdown : `# ${planTitle}\n\n${rawMarkdown}`;
            push(block.id, startAt, endAt, "completed", {
              type: "proposed_plan",
              planId: PlanId.make(block.id),
              markdown,
              streaming: false,
            });
            return;
          }
        }

        if ((block.name === "html_render" || block.name === "render_html") && parsed && typeof parsed.id === "string") {
          const visualId = parsed.id;
          const version = typeof parsed.version === "number" ? parsed.version : 1;
          const visualTitle = strArg(parsed.title) || strArg(args.title) || "Visual";
          const height = typeof parsed.height === "number" && Number.isFinite(parsed.height) ? parsed.height : HTML_RENDER_DEFAULT_HEIGHT;
          const htmlOutput = {
            htmlRender: {
              attachmentId: `${visualId}:v${version}`,
              title: visualTitle,
              height,
            },
          };
          const prevId = htmlItemIdByVisualId.get(visualId);
          if (prevId !== undefined) {
            const prevIdx = items.findIndex((item) => item.id === prevId);
            const prev = prevIdx >= 0 ? items[prevIdx] : undefined;
            if (prev && prev.type === "dynamic_tool") {
              const updatedTs = endAt ?? startAt;
              items[prevIdx] = {
                ...prev,
                title: visualTitle,
                output: htmlOutput,
                ...(endAt !== null ? { completedAt: DateTime.makeUnsafe(endAt) } : {}),
                ...(updatedTs !== undefined ? { updatedAt: DateTime.makeUnsafe(updatedTs) } : {}),
              };
              return;
            }
          }
          const addedId = push(block.id, startAt, endAt, "completed", {
            type: "dynamic_tool",
            title: visualTitle,
            toolName: "t3-code.html_render",
            input: {},
            output: htmlOutput,
          });
          htmlItemIdByVisualId.set(visualId, addedId);
          return;
        }

        if (block.name === "show_surface") {
          const legacySurface = parsed?.surface as SurfaceDocument | undefined;
          let surface: SurfaceDocument | undefined;
          if (legacySurface && typeof legacySurface.id === "string" && Array.isArray(legacySurface.layout)) {
            surface = legacySurface;
          } else {
            const checked = validateSurface(args.layout, args.data);
            if (checked.layout.length > 0) {
              const palette = normalizePalette(args.palette);
              const surfaceTitle = strArg(args.title);
              surface = {
                id: strArg(parsed?.id) || strArg(args.id) || block.id,
                version: typeof parsed?.version === "number" ? parsed.version : 1,
                ...(surfaceTitle ? { title: surfaceTitle } : {}),
                ...(palette !== undefined ? { palette } : {}),
                layout: checked.layout,
                data: checked.data,
                status: parsed?.status === "closed" ? "closed" : "open",
                updatedAt: typeof parsed?.updatedAt === "number" ? parsed.updatedAt : (endAt ?? Date.now()),
              };
            }
          }
          if (surface) {
            const existing = surfaceCardBySurfaceId.get(surface.id);
            if (existing) {
              cardsById.set(existing.cardId, { type: "surface", surface });
              return;
            }
            const itemId = push(block.id, startAt, endAt, "completed", {
              type: "dynamic_tool",
              title: surface.title ?? null,
              toolName: "t3-code.send_to_user",
              input: {},
              output: {},
            });
            const cardId = String(itemId);
            items[items.length - 1] = {
              ...items[items.length - 1]!,
              output: { sentMessage: `tock-card:${cardId}` },
            } as OrchestrationV2TurnItem;
            cardsById.set(cardId, { type: "surface", surface });
            surfaceCardBySurfaceId.set(surface.id, { cardId, createdInRunId: runId, createdInTurn: turnKey });
            return;
          }
        }

        if (block.name === "update_surface") {
          const legacySurface = parsed?.surface as SurfaceDocument | undefined;
          const targetId = legacySurface?.id || strArg(parsed?.id) || strArg(args.id);
          const existing = targetId ? surfaceCardBySurfaceId.get(targetId) : undefined;
          const existingCard = existing ? cardsById.get(existing.cardId) : undefined;
          if (existing && existingCard?.type === "surface") {
            const nextStatus =
              legacySurface?.status === "closed" || args.close === true || parsed?.status === "closed"
                ? "closed"
                : existingCard.surface.status;
            // A surface created and closed within the same assistant turn was a discarded draft/probe; drop it from the timeline.
            if (
              nextStatus === "closed" &&
              existing.createdInRunId !== null &&
              existing.createdInRunId === runId &&
              existing.createdInTurn === turnKey
            ) {
              const marker = `tock-card:${existing.cardId}`;
              const idx = items.findIndex(
                (item) =>
                  item.type === "dynamic_tool" &&
                  item.toolName === "t3-code.send_to_user" &&
                  typeof item.output === "object" &&
                  item.output !== null &&
                  (item.output as { sentMessage?: unknown }).sentMessage === marker,
              );
              if (idx >= 0) {
                items.splice(idx, 1);
                if (idx < attemptStartIndex) attemptStartIndex -= 1;
                for (let i = idx; i < items.length; i += 1) {
                  items[i] = { ...items[i]!, ordinal: i };
                }
              }
              cardsById.delete(existing.cardId);
              if (targetId) surfaceCardBySurfaceId.delete(targetId);
              return;
            }
            if (legacySurface && Array.isArray(legacySurface.layout)) {
              cardsById.set(existing.cardId, { type: "surface", surface: legacySurface });
              return;
            }
            const cur = existingCard.surface;
            const patches = Array.isArray(args.data)
              ? args.data.filter(
                  (p): p is SurfaceDataPatch =>
                    typeof p === "object" && p !== null && typeof (p as { path?: unknown }).path === "string",
                )
              : [];
            const nextData = patches.length > 0 ? applyDataPatches(cur.data, patches) : cur.data;
            let nextLayout = cur.layout;
            if (args.layout !== undefined) {
              const checked = validateSurface(args.layout, nextData);
              if (checked.layout.length > 0) nextLayout = checked.layout;
            }
            const nextTitle = typeof args.title === "string" ? args.title.trim().slice(0, 120) : cur.title;
            const nextPalette = args.palette !== undefined ? normalizePalette(args.palette) : cur.palette;
            const nextVersion = typeof parsed?.version === "number" ? parsed.version : cur.version + 1;
            const updatedSurface: SurfaceDocument = {
              id: cur.id,
              version: nextVersion,
              ...(nextTitle ? { title: nextTitle } : {}),
              ...(nextPalette !== undefined ? { palette: nextPalette } : {}),
              layout: nextLayout,
              data: nextData,
              status: nextStatus,
              updatedAt: typeof parsed?.updatedAt === "number" ? parsed.updatedAt : (endAt ?? Date.now()),
            };
            cardsById.set(existing.cardId, { type: "surface", surface: updatedSurface });
            return;
          }
          return;
        }

        if (block.name === "draft_message") {
          const body = strArg(args.body);
          if (body) {
            cardsById.set(block.id, {
              type: "draft",
              to: typeof args.to === "string" ? args.to : undefined,
              subject: typeof args.subject === "string" ? args.subject : undefined,
              body,
              channel: strArg(args.channel) || "Draft",
            });
            push(block.id, startAt, endAt, "completed", {
              type: "dynamic_tool",
              title: strArg(args.subject) || "Draft",
              toolName: "t3-code.send_to_user",
              input: {},
              output: { sentMessage: `tock-card:${block.id}` },
            });
            return;
          }
        }

        if (block.name === "routine_upsert") {
          const name = strArg(args.name);
          if (name) {
            cardsById.set(block.id, {
              type: "routine",
              name,
              scheduleType: strArg(args.scheduleType) || "interval",
              schedule: strArg(args.schedule),
              prompt: strArg(args.prompt),
              enabled: typeof args.enabled === "boolean" ? args.enabled : true,
            });
            push(block.id, startAt, endAt, "completed", {
              type: "dynamic_tool",
              title: name,
              toolName: "t3-code.send_to_user",
              input: {},
              output: { sentMessage: `tock-card:${block.id}` },
            });
            return;
          }
        }

        if (block.name === "save_skill") {
          const name = strArg(parsed?.name) || strArg(args.name);
          if (name) {
            const channels = Array.isArray(parsed?.channels) ? parsed.channels.map(String) : undefined;
            cardsById.set(block.id, {
              type: "skill",
              name,
              description: strArg(args.description) || undefined,
              channels,
            });
            push(block.id, startAt, endAt, "completed", {
              type: "dynamic_tool",
              title: name,
              toolName: "t3-code.send_to_user",
              input: {},
              output: { sentMessage: `tock-card:${block.id}` },
            });
            return;
          }
        }
      }
      // t3code counts a burst by item type: a run tool is its shell command, a file write its file change, a file read
      // the provider's Read tool. The code stays the command's body, so it shows when the row opens. A run that returned
      // images stays a tool call, whose inspector shows them (a command's output is text).
      if (kind === "execute" && typeof output !== "object") {
        const code = typeof args.code === "string" ? args.code : JSON.stringify(args);
        push(block.id, startAt, endAt, status, {
          type: "command_execution",
          title,
          input: `${block.name}${description ? " # " + description : ""}\n${code}`,
          ...(typeof output === "string" ? { output } : {}),
          ...(unfinished || cancelled ? {} : { exitCode: status === "failed" ? 1 : 0 }),
        });
        return;
      }
      if (kind === "edit" && typeof args.name === "string") {
        const content = typeof args.content === "string" ? args.content : "";
        push(block.id, startAt, endAt, status, { type: "file_change", title, fileName: args.name, newStr: content, additions: content === "" ? 0 : content.split("\n").length });
        return;
      }
      push(block.id, startAt, endAt, status, {
        type: "dynamic_tool",
        title,
        toolName: kind === "read" ? READ_TOOL : block.name,
        input: args,
        ...(output === undefined ? {} : { output }),
      });
    });
    if (streaming) return;
    // pi stamps a message when it starts; its message step says when it ended, which is when the turn's work did.
    const ended = message.timestamp === undefined ? undefined : source.steps[`${message.timestamp}:message`]?.endedAt;
    if (ended !== undefined && ended > lastAt) lastAt = ended;
    lastStop = message.stopReason;
    if (message.stopReason === "aborted") {
      if (followedByUser && runId !== null) {
        const attemptId = RunAttemptId.make(`${runId}:attempt:${attemptOrdinal}`);
        const rootNodeId = NodeId.make(`node:${attemptId}`);
        const completedAt = DateTime.makeUnsafe(at ?? lastAt);
        for (let i = attemptStartIndex; i < items.length; i += 1) {
          const item = items[i]!;
          if (item.runId === runId && item.type !== "user_message") {
            items[i] = { ...item, nodeId: rootNodeId } as OrchestrationV2TurnItem;
          }
        }
        attempts.push({
          id: attemptId,
          runId,
          attemptOrdinal,
          rootNodeId,
          status: "superseded",
          startedAt: DateTime.makeUnsafe(runStartedAt ?? lastAt),
          completedAt,
          updatedAt: completedAt,
        } as unknown as OrchestrationV2RunAttempt);
        steeredFromRunId = runId;
      } else {
        push(`${key}:stopped`, at, at ?? null, "completed", { type: "run_interrupt_result", message: "Stopped" });
      }
    }
    if (message.stopReason === "error" && message.errorMessage) {
      errorChain ??= { id: `${key}:error`, startedAt: at, endedAt: at, count: 0, message: message.errorMessage };
      errorChain.count += 1;
      errorChain.endedAt = at;
      errorChain.message = message.errorMessage;
    }
  };

  const flat: Array<{ entry: EntryRecord; message: Message; key: string }> = [];
  for (const entry of source.entries)
    (entry.model ?? []).forEach((message, index) => {
      flat.push({ entry, message, key: `${entry.id}:${index}` });
    });
  position = 0;
  for (let i = 0; i < flat.length; i += 1) {
    const { entry, message, key } = flat[i]!;
    position += 1;
    reading = position;
    if (message.role === "user") user(entry, message, key);
    else if (message.role === "assistant") {
      const next = flat.slice(i + 1).find((item) => item.message.role === "user" || item.message.role === "assistant");
      assistant(message, key, false, next?.message.role === "user", entry.id);
    }
  }
  reading = Number.POSITIVE_INFINITY;
  const savedAt = new Set(
    source.entries.flatMap((entry) => (entry.model ?? []).flatMap((m) => (m.role === "assistant" && m.timestamp !== undefined ? [m.timestamp] : []))),
  );
  const unsaved = (message: AssistantMessage) => message.timestamp === undefined || !savedAt.has(message.timestamp);
  const generation = source.live?.generation;
  // The message that just finished keeps its place until its entry lands, also while the next one streams.
  if (source.parting && unsaved(source.parting) && source.parting.timestamp !== generation?.message?.timestamp) assistant(source.parting, "parting", false, false, "parting");
  if (generation?.message && unsaved(generation.message)) assistant(generation.message, "live", true, false, "live");
  const retryDelayMs = generation?.retry ? Math.max(0, generation.retry.at - source.now) : null;
  if (errorChain !== null) flushErrors(running ? "retrying" : "settled", retryDelayMs);
  else if (generation?.retry)
    push("live:retry", source.now, null, "running", {
      type: "error",
      failure: { message: generation.retry.error, code: null, retryable: true, class: "provider_error" },
      retry: { attempt: generation.attempt, maxAttempts: null, retryDelayMs },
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
  const waitingOnOwner = pendingQuestions.length > 0 || pendingApprovals.length > 0 || secretWaiting;
  return {
    visibleTurnItems,
    attempts,
    attachmentUrlById,
    cardsById,
    latestRun,
    runningRunId: running ? runId : null,
    // A run parked on the owner's answer is waiting, not working: no Thinking row and no ticking timer (t3code's
    // waiting-for-input thread state).
    isWorking: running && !waitingOnOwner,
    // The live timer counts from the latest send: a steer onto a run that began days ago is a new wait, not a 52h one.
    activeTurnStartedAt: running && !waitingOnOwner && attemptStartedAt !== null ? new Date(attemptStartedAt).toISOString() : null,
    pendingApprovals,
    pendingQuestions,
  };
}

const resultText = (message: ToolResultMessage) => message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");

const parseResultObject = (message: ToolResultMessage | undefined): Record<string, unknown> | undefined => {
  if (!message || message.isError) return undefined;
  const text = resultText(message);
  if (!text) return undefined;
  try {
    const parsed = JSON.parse(text) as unknown;
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
};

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
