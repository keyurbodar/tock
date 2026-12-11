import { isThreadId, type Threads } from "../channels/Threads.js";
import type { DomainRuntime } from "../platform/DomainRuntime.js";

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
