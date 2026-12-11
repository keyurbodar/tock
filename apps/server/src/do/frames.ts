import { ROOT_SESSION } from "agents/harness/pi";
import { isThreadId, type Threads } from "../channels/Threads.js";
import type { DomainRuntime } from "../platform/DomainRuntime.js";
import type { ClientFrame } from "../types.js";
import type { KikoContext } from "./context.js";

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

export async function resolveThread(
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

export async function takeOverAndFoldBacklog(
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

export function sanitizeVisualContext(visualContext: string | undefined): string {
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
