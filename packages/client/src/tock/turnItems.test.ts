import type { AssistantMessage, EntryRecord, LiveState } from "@tock/protocol";
import { describe, expect, it } from "vitest";

import { deriveMessagesTimelineRows } from "../timeline/MessagesTimeline.logic";
import { deriveTimelineEntriesFromVisibleTurnItems } from "../timeline/session-logic";
import { tockTimelineInput, type TockTimelineSource } from "./turnItems";

const T0 = Date.UTC(2026, 10, 30, 9, 0, 0);
const at = (second: number) => T0 + second * 1000;

const turn: EntryRecord[] = [
  { id: "e1", kind: "message", model: [{ role: "user", content: "Check the build", timestamp: at(0) }] },
  {
    id: "e2",
    kind: "message",
    model: [
      {
        role: "assistant",
        timestamp: at(1),
        stopReason: "toolUse",
        content: [
          { type: "thinking", thinking: "Looking at the logs first." },
          { type: "toolCall", id: "call-1", name: "file_read", arguments: { path: "/repo/build.log" } },
          { type: "toolCall", id: "call-2", name: "http_request", arguments: { url: "https://ci.example.com" } },
        ],
      },
      { role: "toolResult", toolCallId: "call-1", toolName: "file_read", content: [{ type: "text", text: "ok" }], isError: false, timestamp: at(3) },
      { role: "toolResult", toolCallId: "call-2", toolName: "http_request", content: [{ type: "text", text: "502" }], isError: true, timestamp: at(4) },
      { role: "assistant", timestamp: at(5), stopReason: "stop", content: [{ type: "text", text: "The build is **green**." }] },
    ],
  },
];

const source = (overrides: Partial<TockTimelineSource> = {}): TockTimelineSource => ({
  threadId: "thread-1",
  entries: turn,
  live: null,
  steps: { [`${at(1)}:0`]: { id: `${at(1)}:0`, kind: "thinking", startedAt: at(1), endedAt: at(2), status: "done" } },
  now: at(10),
  ...overrides,
});

const rowsOf = (input: ReturnType<typeof tockTimelineInput>) =>
  deriveMessagesTimelineRows({
    timelineEntries: deriveTimelineEntriesFromVisibleTurnItems({ visibleTurnItems: input.visibleTurnItems, optimisticMessages: [] }),
    latestRun: input.latestRun,
    runningRunId: input.runningRunId,
    isWorking: input.isWorking,
    activeTurnStartedAt: input.activeTurnStartedAt,
    turnDiffSummaries: [],
    supportsConversationRollback: false,
  });

describe("tockTimelineInput", () => {
  it("records a turn as t3code's turn items, in order, under one run", () => {
    const input = tockTimelineInput(source());
    expect(input.visibleTurnItems.map(({ item }) => [item.type, item.id, item.status])).toEqual([
      ["user_message", "e1:0", "completed"],
      ["reasoning", `${at(1)}:0`, "completed"],
      ["dynamic_tool", "call-1", "completed"],
      ["dynamic_tool", "call-2", "failed"],
      ["assistant_message", `text:${at(5)}:0`, "completed"],
    ]);
    expect(new Set(input.visibleTurnItems.map(({ item }) => item.runId))).toEqual(new Set(["run:e1:0"]));
    expect(input.latestRun).toMatchObject({ runId: "run:e1:0", status: "completed" });
    expect(input.isWorking).toBe(false);
  });

  it("folds a finished turn into t3code's 'Worked for' row above the answer", () => {
    const rows = rowsOf(tockTimelineInput(source()));
    expect(rows.map((row) => row.kind)).toEqual(["message", "turn-fold", "message"]);
    const fold = rows[1];
    expect(fold?.kind === "turn-fold" && fold.label).toBe("Worked for 5s");
  });

  it("streams the live message as running reasoning and tools while the run is working", () => {
    const live: LiveState = {
      run: { taskId: "task-1", turns: 1 },
      generation: {
        attempt: 1,
        message: {
          role: "assistant",
          timestamp: at(6),
          content: [
            { type: "thinking", thinking: "Now the deploy." },
            { type: "toolCall", id: "call-3", name: "codemode", arguments: { code: "deploy()" } },
          ],
        } satisfies AssistantMessage,
      },
      tools: [{ callId: "call-3", name: "codemode", status: "running", output: "deploying…" }],
    };
    const input = tockTimelineInput(source({ live }));
    const tail = input.visibleTurnItems.slice(-2).map(({ item }) => [item.type, item.status]);
    expect(tail).toEqual([
      ["reasoning", "completed"],
      ["dynamic_tool", "running"],
    ]);
    const tool = input.visibleTurnItems.at(-1)?.item;
    expect(tool?.type === "dynamic_tool" && tool.output).toBe("deploying…");
    expect(input.isWorking).toBe(true);
    expect(input.runningRunId).toBe("run:e1:0");
    expect(rowsOf(input).some((row) => row.kind === "work-live" || row.kind === "work")).toBe(true);
  });

  it("marks a stopped turn interrupted and keeps its stop as t3code's run_interrupt_result", () => {
    const stopped: EntryRecord[] = [
      turn[0]!,
      {
        id: "e3",
        kind: "message",
        model: [
          {
            role: "assistant",
            timestamp: at(2),
            stopReason: "aborted",
            content: [{ type: "toolCall", id: "call-9", name: "codemode", arguments: {} }],
          },
        ],
      },
    ];
    const input = tockTimelineInput(source({ entries: stopped }));
    expect(input.visibleTurnItems.map(({ item }) => [item.type, item.status])).toEqual([
      ["user_message", "completed"],
      ["dynamic_tool", "interrupted"],
      ["run_interrupt_result", "completed"],
    ]);
    expect(input.latestRun?.status).toBe("interrupted");
  });

  it("names a routine's run as a scheduled task and drops its tag from the text", () => {
    const routine: EntryRecord = { id: "r1", kind: "tock.routine", data: { name: "standup" }, model: [{ role: "user", content: "[routine:standup] Post the standup", timestamp: at(0) }] };
    const [row] = tockTimelineInput(source({ entries: [routine] })).visibleTurnItems;
    expect(row?.item).toMatchObject({ type: "user_message", text: "Post the standup", scheduledTaskId: "standup", createdBy: "system" });
  });

  it("hands image blocks to t3code as image attachments with data URLs", () => {
    const withImage: EntryRecord = {
      id: "i1",
      kind: "message",
      model: [{ role: "user", timestamp: at(0), content: [{ type: "text", text: "Look" }, { type: "image", data: "AAAA", mimeType: "image/png" }] }],
    };
    const input = tockTimelineInput(source({ entries: [withImage] }));
    expect(input.visibleTurnItems[0]?.item).toMatchObject({ type: "user_message", text: "Look", attachments: [{ type: "image", id: "i1:0:image:1", mimeType: "image/png" }] });
    expect(input.attachmentUrlById.get("i1:0:image:1")).toBe("data:image/png;base64,AAAA");
  });
});
