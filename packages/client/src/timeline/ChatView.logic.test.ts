import type { EntryRecord, LiveState } from "@tock/protocol";
import { describe, expect, it } from "vitest";

import { MessageId } from "../contracts";
import { tockTimelineInput } from "../tock/turnItems";
import { shouldReleaseTimelineAnchorForToolActivity } from "./ChatView.logic";
import { deriveTimelineEntriesFromVisibleTurnItems } from "./session-logic";
import { observeTimelineRun } from "./timelineScrollAnchoring";

const T0 = Date.UTC(2026, 11, 1, 9, 0, 0);
const live: LiveState = { run: { taskId: "task", turns: 1 } };
const sent: EntryRecord = { id: "e1", kind: "message", model: [{ role: "user", content: "Tell me a story", timestamp: T0 }] };
const entriesOf = (entries: EntryRecord[], message?: LiveState["generation"]) => {
  const input = tockTimelineInput({ threadId: "t", entries, live: { ...live, ...(message ? { generation: message } : {}) }, steps: {}, now: T0 + 5000 });
  return { input, timelineEntries: deriveTimelineEntriesFromVisibleTurnItems({ visibleTurnItems: input.visibleTurnItems, optimisticMessages: [] }) };
};

describe("new-turn anchoring", () => {
  it("anchors the user message of a run that starts after the chat loaded (observeTimelineRun)", () => {
    const loaded = observeTimelineRun(null, { threadKey: "t", hydrated: true, runId: null, queued: false, messageId: null });
    expect(loaded.anchorMessageId).toBeNull();
    const { input } = entriesOf([sent]);
    const started = observeTimelineRun(loaded.observation, { threadKey: "t", hydrated: true, runId: input.runningRunId, queued: false, messageId: MessageId.make("e1:0") });
    expect(input.runningRunId).toBe("run:e1:0");
    expect(started.anchorMessageId).toBe("e1:0");
  });

  it("keeps the anchor while the reply is only text, and releases it at the run's first tool", () => {
    const anchor = { anchorMessageId: MessageId.make("e1:0"), liveFollowEnabled: true };
    const text = entriesOf([sent], { attempt: 0, message: { role: "assistant", timestamp: T0 + 1000, stopReason: "stop", content: [{ type: "text", text: "Once upon" }] } as never });
    expect(shouldReleaseTimelineAnchorForToolActivity({ ...anchor, runningTurnId: text.input.runningRunId, timelineEntries: text.timelineEntries })).toBe(false);
    const tool = entriesOf([sent], { attempt: 0, message: { role: "assistant", timestamp: T0 + 1000, stopReason: "toolUse", content: [{ type: "toolCall", id: "c1", name: "memory_search", arguments: { query: "x" } }] } as never });
    expect(shouldReleaseTimelineAnchorForToolActivity({ ...anchor, runningTurnId: tool.input.runningRunId, timelineEntries: tool.timelineEntries })).toBe(true);
  });
});
