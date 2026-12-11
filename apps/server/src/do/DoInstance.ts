import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationId, TaskId } from "@earendil-works/pi-durable";
import type { PiHarness } from "agents/harness/pi";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

/** The Durable Object's own handles: its state (sockets, storage, waitUntil) and the pi harness it runs chats on. */
export class DoInstance extends Context.Service<
  DoInstance,
  {
    readonly ctx: DurableObjectState;
    readonly harness: PiHarness;
    /** Starts the DO's lifecycle (scheduler, harness, MCP client) once; later calls wait for the first. */
    readonly lifecycle: { readonly start: () => Promise<void> };
    /** The owner the latest socket or request named. */
    readonly owner: () => string;
  }
>()("@kiko/server/do/DoInstance") {}

/** A pi harness call that rejected. `message` and `code` are the rejection's own, so a socket answer reads as before. */
export class PiError extends Schema.TaggedError<PiError>()("PiError", {
  message: Schema.String,
  code: Schema.optional(Schema.String),
}) {}

/** One pi harness call (or any promise the harness hands back) as an effect that fails with PiError. */
export const pi = <A>(evaluate: () => PromiseLike<A>): Effect.Effect<A, PiError> =>
  Effect.tryPromise({
    try: evaluate,
    catch: (cause) =>
      new PiError({
        message: Predicate.isObject(cause) && typeof cause.message === "string" ? cause.message : String(cause),
        ...(Predicate.isObject(cause) && typeof cause.code === "string" ? { code: cause.code } : {}),
      }),
  });

/** Pi errors meaning the stored conversation no longer exists (orphaned session). */
export function isMissingPiSessionError(err: unknown): boolean {
  const msg = Predicate.isObject(err) && typeof err.message === "string" ? err.message : String(err);
  return (
    msg.includes("Unknown pi session") ||
    msg.includes("Invalid pi session") ||
    msg.includes("Unknown conversation") ||
    msg.includes("not found")
  );
}

/** Aborts a child subagent's conversation and its task in the harness; true when either was running. */
export const cancelSubagentTask = Effect.fnUntraced(function* (piHarness: PiHarness, taskId: string, conversationId?: string) {
  const harness = yield* pi(() => piHarness.pi());
  let cancelled = false;
  const numericConv = conversationId ? Number(conversationId) : NaN;
  if (Number.isSafeInteger(numericConv) && numericConv >= 1) {
    const conv = yield* pi(() => harness.conversation(numericConv as ConversationId, BACKGROUND_CONTEXT));
    if (conv) {
      yield* pi(() => conv.abort(BACKGROUND_CONTEXT, { background: true }));
      cancelled = true;
    }
  }
  const numericTask = Number(taskId);
  if (Number.isSafeInteger(numericTask) && numericTask >= 1 && (yield* pi(() => harness.getTask(numericTask as TaskId, BACKGROUND_CONTEXT)))) {
    if ((yield* pi(() => harness.abortTask(numericTask as TaskId, BACKGROUND_CONTEXT))) === "marked") cancelled = true;
  }
  return cancelled;
});
