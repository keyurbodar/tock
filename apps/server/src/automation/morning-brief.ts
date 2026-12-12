import type { EmailThreadRecord } from "../channels/email-mime.js";
import { clipOneLine } from "../lib/text.js";
import type { TaskRecord } from "../storage/Tasks.js";
import type { QueuedNotificationRecord } from "../types.js";
import type { WebhookErrorRecord } from "./Webhooks.js";

export interface MorningBriefSnapshotInput {
  readonly queuedNotifications: readonly Pick<QueuedNotificationRecord, "title" | "body" | "urgency">[];
  readonly dueTasks: readonly Pick<TaskRecord, "id" | "title" | "status" | "dueAt">[];
  readonly recentEmails: readonly Pick<EmailThreadRecord, "fromAddr" | "subject" | "receivedAt">[];
  readonly webhookErrors: readonly Pick<WebhookErrorRecord, "hookId" | "error" | "createdAt">[];
}

export interface MorningBriefSnapshot {
  readonly isEmpty: boolean;
  readonly counts: {
    readonly queuedNotifications: number;
    readonly dueTasks: number;
    readonly recentEmails: number;
    readonly webhookErrors: number;
  };
  readonly text: string;
}

const BRIEF_BUCKET_LIMIT = 10;

function formatBriefBucket<T>(
  heading: string,
  items: readonly T[],
  formatItem: (item: T) => string,
): string | null {
  if (items.length === 0) return null;
  const shown = items.slice(0, BRIEF_BUCKET_LIMIT).map(formatItem);
  if (items.length > BRIEF_BUCKET_LIMIT) {
    shown.push(`- ...and ${items.length - BRIEF_BUCKET_LIMIT} more`);
  }
  return `${heading} (${items.length}):\n${shown.join("\n")}`;
}

/** The overnight state the Morning Brief wakes the model with; empty means the brief is skipped at 0 tokens. */
export function assembleMorningBriefSnapshot(input: MorningBriefSnapshotInput): MorningBriefSnapshot {
  const counts = {
    queuedNotifications: input.queuedNotifications.length,
    dueTasks: input.dueTasks.length,
    recentEmails: input.recentEmails.length,
    webhookErrors: input.webhookErrors.length,
  };
  const isEmpty =
    counts.queuedNotifications === 0 &&
    counts.dueTasks === 0 &&
    counts.recentEmails === 0 &&
    counts.webhookErrors === 0;
  if (isEmpty) {
    return { isEmpty: true, counts, text: "" };
  }

  const sections = [
    formatBriefBucket(
      "Overnight queued notifications",
      input.queuedNotifications,
      (n) => `- [${n.urgency}] ${clipOneLine(n.title, 80)}: ${clipOneLine(n.body, 160)}`,
    ),
    formatBriefBucket("Due tasks", input.dueTasks, (t) => {
      const due = t.dueAt !== null ? ` (due ${new Date(t.dueAt).toISOString()})` : "";
      return `- [${t.status}] ${clipOneLine(t.title, 120)}${due}`;
    }),
    formatBriefBucket(
      "Recent emails",
      input.recentEmails,
      (e) => `- ${clipOneLine(e.fromAddr, 80)}: ${clipOneLine(e.subject, 120)}`,
    ),
    formatBriefBucket(
      "Webhook errors",
      input.webhookErrors,
      (w) => `- [${w.hookId}] ${clipOneLine(w.error, 160)}`,
    ),
  ].filter((section): section is string => section !== null);

  return {
    isEmpty: false,
    counts,
    text: `Morning brief snapshot:\n${sections.join("\n\n")}`,
  };
}
