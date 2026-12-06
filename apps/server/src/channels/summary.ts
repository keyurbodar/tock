import { clipOneLine, extractMessageText } from "../lib/text.js";
import { plainMarkdown } from "./plain.js";

export interface SessionSummary {
  title: string;
  preview: string;
  messageCount: number;
  updatedAt: number | null;
  mine: boolean;
}

interface SummaryEntry {
  readonly model?: readonly SummaryMessage[];
}

interface SummaryMessage {
  readonly role: string;
  readonly content: unknown;
  readonly timestamp?: number;
}

const TITLE_MAX = 80;
const PREVIEW_MAX = 140;

/** A message the owner just sent, as the list's title (when the chat has none yet) and preview, without reading the history. */
export function summarizeSend(text: string): Pick<SessionSummary, "title" | "preview"> {
  const plain = plainMarkdown(text);
  return { title: clipOneLine(plain, TITLE_MAX), preview: clipOneLine(plain, PREVIEW_MAX) };
}

export function summarizeEntries(entries: readonly SummaryEntry[]): SessionSummary {
  return summarizeTailReply(entries, 0, "");
}

/** Fast O(1) incremental turn settlement from just the trailing entries of a turn. */
export function summarizeTailReply(
  tailEntries: readonly SummaryEntry[],
  prevCount: number,
  prevTitle: string,
): SessionSummary {
  let title = prevTitle;
  let preview = "";
  let messageCount = prevCount;
  let updatedAt: number | null = null;
  let mine = false;
  for (const entry of tailEntries) {
    for (const message of entry.model ?? []) {
      if (message.role !== "user" && message.role !== "assistant") continue;
      const text = plainMarkdown(extractMessageText(message.content, " "));
      if (!text.trim()) continue;
      messageCount++;
      if (message.role === "user" && !title) title = clipOneLine(text, TITLE_MAX);
      preview = clipOneLine(text, PREVIEW_MAX);
      mine = message.role === "user";
      if (typeof message.timestamp === "number") updatedAt = message.timestamp;
    }
  }
  return { title, preview, messageCount, updatedAt, mine };
}
