import { describe, expect, test } from "bun:test"
import type { EntryRecord } from "@tock/protocol"
import {
  BOTTOM_THRESHOLD_PX,
  computeUserBubbleGrouping,
  distanceFromBottom,
  extractLiveAssistantView,
  INITIAL_SCROLLER_STATE,
  normalizeCommittedRows,
  reduceScrollerState,
  type NormalizedRow,
  type NormalizedUserRow,
} from "./index"

function userRow(id: string, text = id): NormalizedUserRow {
  return {
    kind: "user",
    id,
    text,
    attachments: [],
    tail: false,
    groupNext: false,
  }
}

describe("computeUserBubbleGrouping", () => {
  test("gives a standalone user bubble a tail and no groupNext", () => {
    const rows: NormalizedRow[] = [userRow("u1"), { kind: "assistant", id: "a1", text: "Hi" }]
    const grouped = computeUserBubbleGrouping(rows)
    const u1 = grouped[0] as NormalizedUserRow
    expect(u1.tail).toBe(true)
    expect(u1.groupNext).toBe(false)
  })

  test("only puts data-tail on the last bubble in a consecutive user run", () => {
    const rows: NormalizedRow[] = [
      userRow("u1"),
      userRow("u2"),
      userRow("u3"),
      { kind: "assistant", id: "a1", text: "Got all three" },
      userRow("u4"),
    ]
    const grouped = computeUserBubbleGrouping(rows)
    const [u1, u2, u3, , u4] = grouped as [
      NormalizedUserRow,
      NormalizedUserRow,
      NormalizedUserRow,
      NormalizedRow,
      NormalizedUserRow,
    ]

    expect(u1.tail).toBe(false)
    expect(u1.groupNext).toBe(true)

    expect(u2.tail).toBe(false)
    expect(u2.groupNext).toBe(true)

    expect(u3.tail).toBe(true)
    expect(u3.groupNext).toBe(false)

    expect(u4.tail).toBe(true)
    expect(u4.groupNext).toBe(false)
  })

  test("breaks user runs across day separators and worklogs", () => {
    const rows: NormalizedRow[] = [
      userRow("u1"),
      { kind: "day", id: "d1", label: "Today" },
      userRow("u2"),
      { kind: "worklog", id: "w1", steps: [] },
      userRow("u3"),
    ]
    const grouped = computeUserBubbleGrouping(rows)
    expect((grouped[0] as NormalizedUserRow).tail).toBe(true)
    expect((grouped[0] as NormalizedUserRow).groupNext).toBe(false)
    expect((grouped[2] as NormalizedUserRow).tail).toBe(true)
    expect((grouped[2] as NormalizedUserRow).groupNext).toBe(false)
    expect((grouped[4] as NormalizedUserRow).tail).toBe(true)
    expect((grouped[4] as NormalizedUserRow).groupNext).toBe(false)
  })

  test("groups committed user messages seamlessly with trailing pending sends", () => {
    const now = Date.UTC(2026, 5, 10, 12, 0, 0)
    const entries: EntryRecord[] = [
      {
        id: "e1",
        kind: "message",
        model: [{ role: "user", content: "First message", timestamp: now }],
      },
    ]
    const { rows } = normalizeCommittedRows({
      sessionId: "thread-1",
      entries,
      steps: {},
      placed: {},
      pending: [{ id: "op-2", text: "Second pending", status: "sending" }],
      error: null,
      now,
    })

    const userRows = rows.filter((r): r is NormalizedUserRow => r.kind === "user")
    expect(userRows).toHaveLength(2)
    expect(userRows[0]!.tail).toBe(false)
    expect(userRows[0]!.groupNext).toBe(true)
    expect(userRows[1]!.tail).toBe(true)
    expect(userRows[1]!.groupNext).toBe(false)
    expect(userRows[1]!.status).toBe("sending")
  })
})

describe("reduceScrollerState", () => {
  test("stays pinned during programmatic streaming content growth", () => {
    let state = INITIAL_SCROLLER_STATE
    expect(state.following).toBe(true)
    expect(state.scrolledUp).toBe(false)

    // Scroll container starts at bottom: scrollHeight=1000, clientHeight=600, scrollTop=400.
    state = reduceScrollerState(state, {
      type: "scroll",
      scrollTop: 400,
      scrollHeight: 1000,
      clientHeight: 600,
      programmatic: true,
    })
    expect(state.following).toBe(true)
    expect(state.scrolledUp).toBe(false)

    // Content grows to 1300px while scrollTop is still 400 (before rAF pins to bottom).
    state = reduceScrollerState(state, {
      type: "content_growth",
      scrollHeight: 1300,
      clientHeight: 600,
    })
    expect(state.following).toBe(true)
    expect(state.scrolledUp).toBe(false)

    // Browser fires scroll event with unchanged scrollTop=400 while scrollHeight grew.
    state = reduceScrollerState(state, {
      type: "scroll",
      scrollTop: 400,
      scrollHeight: 1300,
      clientHeight: 600,
      programmatic: false,
    })
    expect(state.following).toBe(true)
    expect(state.scrolledUp).toBe(false)
  })

  test("disengages immediately on upward wheel intent and stays disengaged during growth", () => {
    let state = INITIAL_SCROLLER_STATE

    state = reduceScrollerState(state, {
      type: "wheel",
      deltaY: -40,
      distanceFromBottom: 120,
    })
    expect(state.following).toBe(false)
    expect(state.scrolledUp).toBe(true)

    // Streaming appends more content while user is reading history -> MUST NOT re-pin.
    state = reduceScrollerState(state, {
      type: "content_growth",
      scrollHeight: 2400,
      clientHeight: 600,
    })
    expect(state.following).toBe(false)
    expect(state.scrolledUp).toBe(true)
  })

  test("disengages on upward touch drag and scrollbar drag up", () => {
    let state = reduceScrollerState(INITIAL_SCROLLER_STATE, {
      type: "scroll",
      scrollTop: 500,
      scrollHeight: 1100,
      clientHeight: 600,
      programmatic: true,
    })

    // User drags scrollbar upward from 500 -> 300.
    state = reduceScrollerState(state, {
      type: "scroll",
      scrollTop: 300,
      scrollHeight: 1100,
      clientHeight: 600,
      programmatic: false,
    })
    expect(state.following).toBe(false)
    expect(state.scrolledUp).toBe(true)

    // Reset and test touch drag downward (scrolling content up).
    state = reduceScrollerState(state, { type: "reset" })
    expect(state.following).toBe(true)

    state = reduceScrollerState(state, {
      type: "touch_drag",
      deltaY: 24,
      distanceFromBottom: 80,
    })
    expect(state.following).toBe(false)
    expect(state.scrolledUp).toBe(true)
  })

  test("re-engages when scrolling back within bottom threshold or clicking jump_to_bottom", () => {
    let state = reduceScrollerState(INITIAL_SCROLLER_STATE, {
      type: "wheel",
      deltaY: -50,
      distanceFromBottom: 300,
    })
    expect(state.following).toBe(false)
    expect(state.scrolledUp).toBe(true)

    // Scroll back within BOTTOM_THRESHOLD_PX (e.g., 20px from bottom).
    const scrollTopNearBottom = 1500 - 600 - Math.min(20, BOTTOM_THRESHOLD_PX)
    expect(distanceFromBottom(scrollTopNearBottom, 1500, 600)).toBeLessThanOrEqual(BOTTOM_THRESHOLD_PX)

    state = reduceScrollerState(state, {
      type: "scroll",
      scrollTop: scrollTopNearBottom,
      scrollHeight: 1500,
      clientHeight: 600,
      programmatic: false,
    })
    expect(state.following).toBe(true)
    expect(state.scrolledUp).toBe(false)

    // Scroll up again and click Jump to bottom.
    state = reduceScrollerState(state, {
      type: "wheel",
      deltaY: -50,
      distanceFromBottom: 400,
    })
    expect(state.scrolledUp).toBe(true)

    state = reduceScrollerState(state, { type: "jump_to_bottom" })
    expect(state.following).toBe(true)
    expect(state.scrolledUp).toBe(false)
  })
})

describe("extractLiveAssistantView", () => {
  test("extracts streaming thinking, tools with live output, and streaming text", () => {
    const view = extractLiveAssistantView({
      live: {
        run: { taskId: "t1", turns: 1 },
        tools: [{ callId: "call-1", name: "file_read", status: "running" }],
      },
      streaming: {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "Inspecting file" },
          { type: "toolCall", id: "call-1", name: "file_read", arguments: { path: "README.md" } },
          { type: "text", text: "Here is what I found" },
        ],
      },
      streamingOutputs: { "call-1": "hello world" },
      parting: null,
    })

    expect(view.steps).toHaveLength(2)
    expect(view.steps[0]!.kind).toBe("thinking")
    expect(view.steps[1]!.toolName).toBe("file_read")
    expect(view.steps[1]!.status).toBe("running")
    expect(view.steps[1]!.output).toBe("hello world")
    expect(view.text).toBe("Here is what I found")
    expect(view.isStreamingText).toBe(true)
  })

  test("falls back to parting reply when streaming is cleared", () => {
    const view = extractLiveAssistantView({
      live: null,
      streaming: null,
      streamingOutputs: {},
      parting: {
        role: "assistant",
        content: [{ type: "text", text: "Final parting response" }],
      },
    })

    expect(view.text).toBe("Final parting response")
    expect(view.isStreamingText).toBe(false)
  })
})
