// t3code:packages/contracts/src/assistantCitations.ts. The constants are verbatim; the AssistantCitation schema is
// rewritten as a plain decoder with the same checks (ids trimmed, non-empty and at most ASSISTANT_CITATION_MAX_ID_LENGTH,
// text non-blank, offsets non-negative safe integers with end > start, context and comment lengths), so Effect Schema
// stays out of the web bundle.
import type { AssistantCitation } from "./index";

export type { AssistantCitation } from "./index";

export const ASSISTANT_CITATION_MAX_TEXT_LENGTH = 8_000;
export const ASSISTANT_CITATION_MAX_COMMENT_LENGTH = 8_000;
export const ASSISTANT_CITATION_CONTEXT_LENGTH = 32;
// Provider message IDs nest and re-encode their thread and turn IDs, so they outgrow a few hundred characters.
export const ASSISTANT_CITATION_MAX_ID_LENGTH = 4_096;

const isId = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length <= ASSISTANT_CITATION_MAX_ID_LENGTH &&
  value.trim() === value &&
  value.length > 0;
const isOffset = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isContext = (value: unknown): value is string =>
  typeof value === "string" && value.length <= ASSISTANT_CITATION_CONTEXT_LENGTH;

/** Positions are UTF-16 offsets, not Markdown offsets. */
export function decodeAssistantCitation(input: Record<string, unknown>): AssistantCitation | null {
  const { version, environmentId, threadId, messageId, text, comment, start, end, prefix, suffix } = input;
  if (version !== 1 || !isId(environmentId) || !isId(threadId) || !isId(messageId)) return null;
  if (typeof text !== "string" || text.length === 0 || text.length > ASSISTANT_CITATION_MAX_TEXT_LENGTH) return null;
  if (comment !== undefined && (typeof comment !== "string" || comment.length > ASSISTANT_CITATION_MAX_COMMENT_LENGTH)) return null;
  if (!isOffset(start) || !isOffset(end) || !isContext(prefix) || !isContext(suffix)) return null;
  if (!(end > start && text.trim().length > 0)) return null;
  return {
    version: 1,
    environmentId,
    threadId,
    messageId,
    text,
    start,
    end,
    prefix,
    suffix,
    ...(comment === undefined ? {} : { comment }),
  } as AssistantCitation;
}
