import { describe, expect, test } from "bun:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import type { EntryRecord } from "@tock/protocol"
import type { OrchestrationV2TurnItem, RunId } from "@tock/client/contracts/index"
import { authorOf, parseQuote, withQuote } from "~/chat/quote"
import { QUICK_REACTIONS, reactionKey, toggleMessageReaction, useReactionStore } from "~/chat/reactions"
import {
  SyntaxTokens,
  TimelineRowContent,
  TimelineRowCtx,
  ToolCallBody,
  V2ItemInspector,
  WorkEntryDetailRow,
  type TimelineRowContextValue,
} from "~/components/chat/Timeline"
import { TooltipProvider } from "~/components/ui/tooltip"
import { fixtureEntries, WORKLOG_THREAD_ID } from "~/fixtures/data"
import {
  EMPTY_COMMITTED,
  EMPTY_LIVE,
  extractLiveMessageText,
  extractLiveReasoningText,
  plainText,
  useAppStore,
} from "~/state/app-store"
import {
  DraftCard,
  ProposedPlanCard,
  RoutineCard,
  SecretRequestCard,
  SkillInstallCard,
} from "~/chat/cards"
import {
  BOTTOM_THRESHOLD_PX,
  createChatScroller,
  createTimelineProjector,
  distanceFromBottom,
  toggleSetItem,
} from "./index"

function makeRowCtx(overrides: Partial<TimelineRowContextValue> = {}): TimelineRowContextValue {
  return {
    sessionId: "test-session",
    workspaceRoot: undefined,
    isWorking: false,
    hasLiveWork: false,
    hasLiveStep: false,
    activeTurnStartedAt: null,
    latestRunId: null,
    liveAnswerPreview: null,
    pendingApprovals: new Map(),
    workGroupViewState: {
      scrollPositions: new Map(),
      expandedEntries: new Set(),
    },
    onToggleWorkGroup: () => {},
    onToggleTurnFold: () => {},
    onToggleWorkEntry: () => {},
    Markdown: ({ text, inline }) =>
      inline ? createElement("span", null, text) : createElement("div", null, text),
    renderMessage: (row) => createElement("div", { "data-test-msg": row.message.id }, row.message.text),
    renderAssistantMeta: (row) => createElement("div", { "data-test-meta": row.message.id }),
    ...overrides,
  }
}

describe("T3 Code @tock/client projection pipeline", () => {
  test("produces turn-fold, work-toggle, work, message, and assistant-meta rows from multi-turn fixtures", () => {
    const projector = createTimelineProjector()
    const entries = fixtureEntries[WORKLOG_THREAD_ID]!
    const baseInput = {
      sessionId: WORKLOG_THREAD_ID,
      entries,
      live: null,
      steps: {},
      placed: {},
      parting: null,
      pending: [],
      online: true,
      expandedWorkGroupIds: new Set<string>(),
      expandedRunIds: new Set<RunId>(),
      expandedAttemptIds: new Set<never>(),
      now: Date.now(),
    }

    const collapsed = projector.project(baseInput)
    const kinds = collapsed.rows.map((r) => r.kind)
    expect(kinds).toContain("message")
    expect(kinds).toContain("turn-fold")

    // Both multi-step turns start collapsed behind T3 Code turn-fold chips ("Worked for ...")
    const turnFolds = collapsed.rows.filter(
      (r): r is Extract<(typeof collapsed.rows)[number], { kind: "turn-fold" }> =>
        r.kind === "turn-fold",
    )
    expect(turnFolds.length).toBe(2)

    // Expand the second turn fold -> reveals its work-toggle row
    const latestTurnFold = turnFolds[1]!
    const expandedRun = projector.project({
      ...baseInput,
      expandedRunIds: new Set([latestTurnFold.runId]),
    })
    const expandedTurnFold = expandedRun.rows.find((r) => r.id === latestTurnFold.id)
    expect(expandedTurnFold?.kind === "turn-fold" && expandedTurnFold.expanded).toBe(true)

    const workToggle = expandedRun.rows.find(
      (r): r is Extract<(typeof expandedRun.rows)[number], { kind: "work-toggle" }> =>
        r.kind === "work-toggle",
    )!
    expect(workToggle).toBeDefined()
    expect(workToggle.expanded).toBe(false)
    expect(workToggle.hasFailure).toBe(true)

    // Expand the work-toggle group -> emits an expanded `work` row with all groupedEntries
    const expandedGroup = projector.project({
      ...baseInput,
      expandedRunIds: new Set([latestTurnFold.runId]),
      expandedWorkGroupIds: toggleSetItem(baseInput.expandedWorkGroupIds, workToggle.groupId),
    })
    const expandedToggle = expandedGroup.rows.find((r) => r.id === workToggle.id)
    expect(expandedToggle?.kind === "work-toggle" && expandedToggle.expanded).toBe(true)

    const expandedWorkRow = expandedGroup.rows.find(
      (r) => r.kind === "work" && r.isExpandedToolGroup,
    )
    expect(expandedWorkRow).toBeDefined()
    expect(expandedWorkRow!.kind).toBe("work")
    if (expandedWorkRow!.kind === "work") {
      expect(expandedWorkRow!.groupedEntries.length).toBeGreaterThanOrEqual(4)
      const itemTypes = expandedWorkRow!.groupedEntries.map((e) => e.projectedItem?.item.type)
      expect(itemTypes).toContain("reasoning")
      expect(itemTypes).toContain("file_change")
      expect(itemTypes).toContain("command_execution")
      expect(itemTypes).toContain("dynamic_tool")
    }
  })

  test("projects thinking, working, and assistant-meta rows for live turns and trailing tool calls", () => {
    const projector = createTimelineProjector()
    const now = Date.UTC(2026, 5, 10, 12, 0, 0)

    // Live run with no text yet -> emits thinking row
    const thinkingRes = projector.project({
      sessionId: "live-session",
      entries: [],
      live: { run: { taskId: "task-1", turns: 1 } },
      steps: {},
      placed: {},
      parting: null,
      pending: [],
      online: true,
      expandedWorkGroupIds: new Set(),
      expandedRunIds: new Set(),
      expandedAttemptIds: new Set(),
      fallbackActiveTurnStartedAt: new Date(now).toISOString(),
      now,
    })
    expect(thinkingRes.rows.some((r) => r.kind === "thinking" || r.kind === "working")).toBe(true)
    expect(thinkingRes.input.isWorking).toBe(true)

    // Committed turn where assistant text is followed by a trailing tool call -> emits assistant-meta row
    const trailingToolEntries: EntryRecord[] = [
      {
        id: "e-u1",
        kind: "message",
        model: [{ role: "user", content: "Check status", timestamp: now }],
      },
      {
        id: "e-a1",
        kind: "message",
        model: [
          {
            role: "assistant",
            stopReason: "stop",
            timestamp: now + 1000,
            content: [
              { type: "text", text: "Checking now." },
              { type: "toolCall", id: "tc-1", name: "file_read", arguments: { path: "README.md" } },
            ],
          },
          {
            role: "toolResult",
            toolCallId: "tc-1",
            toolName: "file_read",
            isError: false,
            timestamp: now + 1500,
            content: [{ type: "text", text: "# README" }],
          },
        ],
      },
    ]
    const metaProjector = createTimelineProjector()
    const metaCollapsed = metaProjector.project({
      sessionId: "meta-session",
      entries: trailingToolEntries,
      live: null,
      steps: {},
      placed: {},
      parting: null,
      pending: [],
      online: true,
      expandedWorkGroupIds: new Set(),
      expandedRunIds: new Set(),
      expandedAttemptIds: new Set(),
      now: now + 2000,
    })
    const metaFold = metaCollapsed.rows.find(
      (r): r is Extract<(typeof metaCollapsed.rows)[number], { kind: "turn-fold" }> =>
        r.kind === "turn-fold",
    )!
    expect(metaFold).toBeDefined()
    const metaRes = metaProjector.project({
      sessionId: "meta-session",
      entries: trailingToolEntries,
      live: null,
      steps: {},
      placed: {},
      parting: null,
      pending: [],
      online: true,
      expandedWorkGroupIds: new Set(),
      expandedRunIds: new Set([metaFold.runId]),
      expandedAttemptIds: new Set(),
      now: now + 2000,
    })
    expect(metaRes.rows.some((r) => r.kind === "assistant-meta")).toBe(true)
  })

  test("groups consecutive user messages and pending optimistic sends natively via MessagesTimeline.logic", () => {
    const projector = createTimelineProjector()
    const now = Date.UTC(2026, 5, 10, 12, 0, 0)
    const entries: EntryRecord[] = [
      {
        id: "e1",
        kind: "message",
        model: [{ role: "user", content: "First message", timestamp: now }],
      },
    ]
    const projected = projector.project({
      sessionId: "group-session",
      entries,
      live: null,
      steps: {},
      placed: {},
      parting: null,
      pending: [{ id: "op-2", text: "Second pending", status: "sending" }],
      online: true,
      expandedWorkGroupIds: new Set(),
      expandedRunIds: new Set(),
      expandedAttemptIds: new Set(),
      now,
    })
    const userRows = projected.rows.filter(
      (r): r is Extract<(typeof projected.rows)[number], { kind: "message" }> =>
        r.kind === "message" && r.message.role === "user",
    )
    expect(userRows).toHaveLength(2)
    expect(userRows[0]!.groupedWithNext).toBe(true)
    expect(userRows[1]!.groupedWithNext).toBeFalsy()
  })
})

describe("T3 Code Timeline, WorkEntryDetailRow & V2ItemInspector rendering", () => {
  test("renders WorkGroupToggle, WorkEntryDetailRow, V2ItemInspector, ToolCallBody, and SyntaxTokens with exact T3 Code attributes", () => {
    const projector = createTimelineProjector()
    const entries = fixtureEntries[WORKLOG_THREAD_ID]!
    const initial = projector.project({
      sessionId: WORKLOG_THREAD_ID,
      entries,
      live: null,
      steps: {},
      placed: {},
      parting: null,
      pending: [],
      online: true,
      expandedWorkGroupIds: new Set(),
      expandedRunIds: new Set(),
      expandedAttemptIds: new Set(),
    })

    const turnFolds = initial.rows.filter(
      (r): r is Extract<(typeof initial.rows)[number], { kind: "turn-fold" }> =>
        r.kind === "turn-fold",
    )
    const latestTurnFold = turnFolds.at(-1)!
    const runExpanded = projector.project({
      sessionId: WORKLOG_THREAD_ID,
      entries,
      live: null,
      steps: {},
      placed: {},
      parting: null,
      pending: [],
      online: true,
      expandedWorkGroupIds: new Set(),
      expandedRunIds: new Set([latestTurnFold.runId]),
      expandedAttemptIds: new Set(),
    })

    const toggleRow = runExpanded.rows.find(
      (r): r is Extract<(typeof runExpanded.rows)[number], { kind: "work-toggle" }> =>
        r.kind === "work-toggle",
    )!
    expect(toggleRow.kind).toBe("work-toggle")
    const expanded = projector.project({
      sessionId: WORKLOG_THREAD_ID,
      entries,
      live: null,
      steps: {},
      placed: {},
      parting: null,
      pending: [],
      online: true,
      expandedWorkGroupIds: new Set([toggleRow.groupId]),
      expandedRunIds: new Set([latestTurnFold.runId]),
      expandedAttemptIds: new Set(),
    })
    const expandedWorkRow = expanded.rows.find(
      (r): r is Extract<(typeof expanded.rows)[number], { kind: "work" }> =>
        r.kind === "work" && r.isExpandedToolGroup,
    )!

    const ctx = makeRowCtx({ sessionId: WORKLOG_THREAD_ID })
    const toggleHtml = renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(
          TimelineRowCtx,
          { value: ctx },
          createElement(TimelineRowContent, { row: toggleRow }),
        ),
      ),
    )
    expect(toggleHtml).toContain('data-timeline-row-kind="work-toggle"')
    expect(toggleHtml).toContain('aria-expanded="false"')

    // Render an expanded WorkEntryDetailRow for the dynamic_tool (http_request error with JSON output)
    const dynamicEntry = expandedWorkRow.groupedEntries.find(
      (e) => e.projectedItem?.item.type === "dynamic_tool" && e.toolLifecycleStatus === "failed",
    )!
    expect(dynamicEntry).toBeDefined()

    const detailHtml = renderToStaticMarkup(
      createElement(
        TooltipProvider,
        null,
        createElement(
          TimelineRowCtx,
          { value: ctx },
          createElement(WorkEntryDetailRow, {
            workEntry: dynamicEntry,
            expanded: true,
            toggle: () => {},
          }),
        ),
      ),
    )
    expect(detailHtml).toContain(`data-work-entry-id="${dynamicEntry.id}"`)
    expect(detailHtml).toContain('data-v2-item-type="dynamic_tool"')
    expect(detailHtml).toContain('data-v2-item-visibility="local"')
    expect(detailHtml).toContain('data-v2-item-inspector="dynamic_tool"')
    // SyntaxTokens highlights JSON output with sugar-high spans
    expect(detailHtml).toContain("sh__token--")

    // Render CommandCallBody via V2ItemInspector directly
    const cmdEntry = expandedWorkRow.groupedEntries.find(
      (e) => e.projectedItem?.item.type === "command_execution",
    )!
    const cmdHtml = renderToStaticMarkup(
      createElement(V2ItemInspector, { item: cmdEntry.projectedItem!.item }),
    )
    expect(cmdHtml).toContain('data-v2-item-inspector="command_execution"')
    expect(cmdHtml).toContain("sh__token--")

    // Render ToolCallBody and SyntaxTokens directly
    const toolItem = dynamicEntry.projectedItem!.item as Extract<
      OrchestrationV2TurnItem,
      { type: "dynamic_tool" }
    >
    const toolBodyHtml = renderToStaticMarkup(createElement(ToolCallBody, { item: toolItem }))
    expect(toolBodyHtml).toContain("https://staging.internal/health")
    expect(toolBodyHtml).toContain("sh__token--")

    const syntaxHtml = renderToStaticMarkup(
      createElement(SyntaxTokens, { text: '{"ok": true}', language: "json" }),
    )
    expect(syntaxHtml).toContain("--sh-keyword")
    expect(syntaxHtml).toContain("sh__token--")
  })
})

describe("60Hz streaming isolation (CommittedList vs LiveTurn)", () => {
  test("live token ticks mutate ONLY the live slice and trigger 0 committed slice notifications", () => {
    const sessionId = "isolation-test-session"
    useAppStore.setState((prev) => ({
      committed: {
        ...prev.committed,
        [sessionId]: {
          ...EMPTY_COMMITTED,
          entries: fixtureEntries[WORKLOG_THREAD_ID]!,
          loaded: true,
        },
      },
      live: {
        ...prev.live,
        [sessionId]: EMPTY_LIVE,
      },
    }))

    let committedNotifications = 0
    let prevCommitted = useAppStore.getState().committed[sessionId]
    const unsubCommitted = useAppStore.subscribe((state) => {
      const next = state.committed[sessionId]
      if (next !== prevCommitted) {
        prevCommitted = next
        committedNotifications += 1
      }
    })

    let liveNotifications = 0
    let prevLive = useAppStore.getState().live[sessionId]
    const unsubLive = useAppStore.subscribe((state) => {
      const next = state.live[sessionId]
      if (next !== prevLive) {
        prevLive = next
        liveNotifications += 1
      }
    })

    // Simulate 60 rapid streaming token updates on the live slice
    for (let tick = 1; tick <= 60; tick += 1) {
      useAppStore.setState((prev) => ({
        live: {
          ...prev.live,
          [sessionId]: {
            live: {
              run: { taskId: "stream-run", turns: 1 },
              generation: {
                attempt: 1,
                message: {
                  role: "assistant",
                  stopReason: "stop",
                  timestamp: 1700000000000,
                  content: [{ type: "text", text: `Token stream ${tick}` }],
                },
              },
            },
            streaming: null,
            streamingRev: tick,
            streamingOutputs: {},
            parting: null,
            runActive: true,
          },
        },
      }))
    }

    unsubCommitted()
    unsubLive()

    expect(liveNotifications).toBe(60)
    expect(committedNotifications).toBe(0)
  })

  test("extractLiveMessageText and extractLiveReasoningText resolve streaming blocks by item id", () => {
    const live = {
      run: { taskId: "run-1", turns: 1 },
      generation: {
        attempt: 1,
        message: {
          role: "assistant" as const,
          stopReason: "stop" as const,
          timestamp: 1700000123456,
          content: [
            { type: "thinking" as const, thinking: "Checking files and parsing matrix..." },
            { type: "text" as const, text: "Streaming answer tokens live" },
          ],
        },
      },
    }
    expect(extractLiveReasoningText(live, "1700000123456:0")).toBe(
      "Checking files and parsing matrix...",
    )
    expect(extractLiveMessageText(live, "text:1700000123456:1")).toBe(
      "Streaming answer tokens live",
    )
    expect(extractLiveMessageText(live, "text:1700000123456:1#2")).toBe(
      "Streaming answer tokens live",
    )
  })

  test("unified projection keeps mid-turn committed tool calls inside active Working turn without false Worked fold", () => {
    const projector = createTimelineProjector()
    const t0 = 1_776_000_000_000
    const midTurnEntries = [
      {
        id: "u1",
        kind: "message" as const,
        model: [{ role: "user" as const, content: "please visualise maybe heatmap", timestamp: t0 }],
      },
      {
        id: "a1",
        kind: "message" as const,
        model: [
          {
            role: "assistant" as const,
            stopReason: "toolUse" as const,
            timestamp: t0 + 1_000,
            content: [
              { type: "toolCall" as const, id: "c1", name: "codemode", arguments: { code: "1+1" } },
              { type: "toolCall" as const, id: "c2", name: "read", arguments: { path: "data.txt" } },
            ],
          },
          {
            role: "toolResult" as const,
            toolCallId: "c1",
            toolName: "codemode",
            content: [{ type: "text" as const, text: "2" }],
            isError: false,
            timestamp: t0 + 2_000,
          },
          {
            role: "toolResult" as const,
            toolCallId: "c2",
            toolName: "read",
            content: [{ type: "text" as const, text: "ok" }],
            isError: false,
            timestamp: t0 + 3_000,
          },
        ],
      },
    ]

    const runningProjected = projector.project({
      sessionId: "mid-turn-test",
      entries: midTurnEntries,
      live: {
        run: { taskId: "run-mid", turns: 2 },
        generation: {
          attempt: 1,
          message: {
            role: "assistant",
            stopReason: "stop",
            timestamp: t0 + 4_000,
            content: [{ type: "thinking", thinking: "Parsing the dataset now..." }],
          },
        },
      },
      steps: {},
      placed: {},
      parting: null,
      pending: [],
      online: true,
      expandedWorkGroupIds: new Set(),
      expandedRunIds: new Set(),
      expandedAttemptIds: new Set(),
      now: t0 + 5_000,
    })

    const workingRow = runningProjected.rows.find((row) => row.kind === "working")
    expect(workingRow).toBeDefined()
    expect(workingRow?.kind === "working" ? workingRow.createdAt : null).toBe(
      new Date(t0).toISOString(),
    )
    expect(runningProjected.rows.some((row) => row.kind === "turn-fold")).toBe(false)
    expect(runningProjected.rows.some((row) => row.kind === "work-live")).toBe(true)

    const settledProjected = projector.project({
      sessionId: "mid-turn-test",
      entries: [
        ...midTurnEntries,
        {
          id: "a2",
          kind: "message" as const,
          model: [
            {
              role: "assistant" as const,
              stopReason: "stop" as const,
              timestamp: t0 + 12_000,
              content: [{ type: "text" as const, text: "Heatmap ready." }],
            },
          ],
        },
      ],
      live: null,
      steps: {},
      placed: {},
      parting: null,
      pending: [],
      online: true,
      expandedWorkGroupIds: new Set(),
      expandedRunIds: new Set(),
      expandedAttemptIds: new Set(),
      now: t0 + 12_500,
    })

    expect(settledProjected.rows.some((row) => row.kind === "working")).toBe(false)
    const foldRow = settledProjected.rows.find((row) => row.kind === "turn-fold")
    expect(foldRow).toBeDefined()
    expect(foldRow?.kind === "turn-fold" ? foldRow.label : "").toContain("Worked for")
  })
})

describe("createChatScroller", () => {
  function makeMockScrollEl(initial: { scrollTop: number; scrollHeight: number; clientHeight: number }) {
    const listeners = new Map<string, Set<(event: unknown) => void>>()
    const el = {
      scrollTop: initial.scrollTop,
      scrollHeight: initial.scrollHeight,
      clientHeight: initial.clientHeight,
      offsetWidth: 720,
      clientWidth: 720,
      style: { overflowAnchor: "" },
      parentElement: null,
      getBoundingClientRect: () => ({ top: 0, left: 0, right: 720, bottom: initial.clientHeight, width: 720, height: initial.clientHeight }),
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        const set = listeners.get(type) ?? new Set()
        set.add(fn)
        listeners.set(type, set)
      },
      removeEventListener: (type: string, fn: (event: unknown) => void) => {
        listeners.get(type)?.delete(fn)
      },
      dispatch: (type: string, event: Record<string, unknown>) => {
        for (const fn of listeners.get(type) ?? []) fn(event)
      },
    }
    return el
  }

  test("stays pinned during content growth and disengages on upward wheel intent", () => {
    let session = "scroller-test-1"
    const scroller = createChatScroller(() => session)
    const el = makeMockScrollEl({ scrollTop: 400, scrollHeight: 1000, clientHeight: 600 })
    const detach = scroller.attach(el as unknown as HTMLElement)

    expect(scroller.following()).toBe(true)
    expect(scroller.scrolledUp()).toBe(false)
    expect(el.style.overflowAnchor).toBe("none")

    // Content grows while following -> pins to bottom
    el.scrollHeight = 1300
    scroller.onContentResize()
    expect(el.scrollTop).toBe(700)
    expect(scroller.following()).toBe(true)
    expect(scroller.scrolledUp()).toBe(false)

    // Upward wheel disengages following and enables browser overflow-anchor
    el.scrollTop = 300
    el.dispatch("wheel", { deltaY: -40, ctrlKey: false, target: null })
    expect(scroller.following()).toBe(false)
    expect(scroller.scrolledUp()).toBe(true)
    expect(el.style.overflowAnchor).toBe("auto")

    // Subsequent content growth does NOT yank back to bottom
    el.scrollHeight = 2400
    scroller.onContentResize()
    expect(el.scrollTop).toBe(300)
    expect(scroller.following()).toBe(false)
    expect(scroller.scrolledUp()).toBe(true)

    detach()
  })

  test("anchors toggled disclosure row and never yanks to bottom on content resize", () => {
    const scroller = createChatScroller(() => "scroller-test-2")
    const el = makeMockScrollEl({ scrollTop: 200, scrollHeight: 1600, clientHeight: 600 })
    const detach = scroller.attach(el as unknown as HTMLElement)

    el.dispatch("wheel", { deltaY: -40, ctrlKey: false, target: null })
    expect(scroller.mode()).toBe("free")

    let rowTop = 180
    const fakeRow = {
      isConnected: true,
      getBoundingClientRect: () => ({ top: rowTop }),
    } as unknown as HTMLElement

    scroller.anchor(fakeRow)
    expect(scroller.mode()).toBe("anchored")

    // Disclosure expands below the row; scrollHeight increases by 240px while row stays at 180
    el.scrollHeight = 1840
    scroller.onContentResize()
    expect(el.scrollTop).toBe(200)
    expect(scroller.following()).toBe(false)

    // If virtualizer shifts row down by 30px, holdAnchor compensates scrollTop by +30 (not maxTop!)
    rowTop = 210
    scroller.onContentResize()
    expect(el.scrollTop).toBe(230)
    expect(el.scrollTop).toBeLessThan(el.scrollHeight - el.clientHeight)

    // pinToEnd re-arms following
    scroller.pinToEnd()
    expect(scroller.following()).toBe(true)
    expect(el.scrollTop).toBe(1240)
    expect(distanceFromBottom(el.scrollTop, el.scrollHeight, el.clientHeight)).toBeLessThanOrEqual(
      BOTTOM_THRESHOLD_PX,
    )

    detach()
  })
})

describe("quoted replies (parseQuote / withQuote / authorOf)", () => {
  test("round-trips user and assistant quotes without leaking raw markup into body", () => {
    const userQuoted = withQuote(
      { ref: "entry-1:0", text: "Check [this] item please" },
      "Will do right away",
    )
    const parsedUser = parseQuote(userQuoted)
    expect(parsedUser).toBeDefined()
    expect(parsedUser!.ref).toBe("entry-1:0")
    expect(authorOf(parsedUser!.ref)).toBe("You")
    expect(parsedUser!.excerpt).toBe("Check [this] item please")
    expect(parsedUser!.body).toBe("Will do right away")
    expect(parsedUser!.body).not.toContain("tock-quote:")

    const agentQuoted = withQuote(
      { ref: "text:1700000000:0", text: "const x = 1", kind: "code", partial: true },
      "Why is x 1?",
    )
    const parsedAgent = parseQuote(agentQuoted)
    expect(parsedAgent).toBeDefined()
    expect(authorOf(parsedAgent!.ref)).toBe("Claude")
    expect(parsedAgent!.kind).toBe("code")
    expect(parsedAgent!.partial).toBe(true)
    expect(parsedAgent!.body).toBe("Why is x 1?")
  })

  test("returns undefined for plain messages without a quote lead", () => {
    expect(parseQuote("Just a normal message")).toBeUndefined()
  })
})

describe("tapback reactions", () => {
  test("exposes exact 6 quick tapback reactions matching apps/web", () => {
    expect(QUICK_REACTIONS).toEqual(["👍", "❤️", "😂", "😮", "😢", "🙏"])
    expect(QUICK_REACTIONS).toHaveLength(6)
  })

  test("toggles, switches, and clears message reactions per session and ref", () => {
    const sessionId = "test-session-react"
    const ref = "entry-42:0"
    const key = reactionKey(sessionId, ref)

    toggleMessageReaction(sessionId, ref, "❤️")
    expect(useReactionStore.getState().entries[key]?.emoji).toBe("❤️")

    toggleMessageReaction(sessionId, ref, "👍")
    expect(useReactionStore.getState().entries[key]?.emoji).toBe("👍")

    toggleMessageReaction(sessionId, ref, "👍")
    expect(useReactionStore.getState().entries[key]).toBeUndefined()
  })
})

describe("zero-leak plainText & T3 Code interactive cards", () => {
  test("plainText strips quotes, [Page data], citations, and resolves inline mention tokens", () => {
    const raw =
      '> [Old message](tock-quote:e1:0)\n\n[Page data]\nWriteTo: artifacts/metrics\nFrom the viewer\'s page:\nKind: Selected element\nSource page: dashboard\nIn the page: Latency Chart\n\nCheck @file:f-123/report.pdf and [report \\[v2\\].pdf](tock-file:f-456) plus [Docs](https://example.com)!'
    const clean = plainText(raw)
    expect(clean).not.toContain("@file:")
    expect(clean).not.toContain("tock-file:")
    expect(clean).not.toContain("tock-quote:")
    expect(clean).not.toContain("[Page data]")
    expect(clean).not.toContain("https://example.com")
    expect(clean).toContain("report.pdf")
    expect(clean).toContain("Docs")
  })

  test("T3 Code interactive cards render cleanly via React SSR", () => {
    const secretHtml = renderToStaticMarkup(
      createElement(SecretRequestCard, {
        sessionId: "s1",
        item: {
          id: "sec-1",
          runId: null,
          status: "waiting",
          type: "secret_request",
          title: "Needs LINEAR_API_KEY",
          label: "LINEAR_API_KEY",
          reason: "Sync Linear issues",
          secretStatus: "pending",
          url: "https://linear.app/settings/api",
        } as unknown as Parameters<typeof SecretRequestCard>[0]["item"],
      }),
    )
    expect(secretHtml).toContain("LINEAR_API_KEY")
    expect(secretHtml).toContain("data-1p-ignore")
    expect(secretHtml).toContain("Save securely")
    expect(secretHtml).toContain("Decline")

    const planHtml = renderToStaticMarkup(
      createElement(ProposedPlanCard, {
        sessionId: "s1",
        markdown: "# Rollout Plan\n\n1. Verify checks\n2. Deploy worker",
      }),
    )
    expect(planHtml).toContain("Plan")
    expect(planHtml).toContain("Rollout Plan")
    expect(planHtml).toContain("Implement")

    const draftHtml = renderToStaticMarkup(
      createElement(DraftCard, {
        sessionId: "s1",
        to: "team@tock.dev",
        subject: "Weekly digest",
        body: "All checks green.",
      }),
    )
    expect(draftHtml).toContain("Weekly digest")
    expect(draftHtml).toContain("Discard")
    expect(draftHtml).toContain("Send")

    const routineHtml = renderToStaticMarkup(
      createElement(RoutineCard, {
        name: "Latency audit",
        scheduleType: "interval",
        schedule: "3600",
        prompt: "Check p99 across edge regions",
        enabled: true,
      }),
    )
    expect(routineHtml).toContain("Latency audit")
    expect(routineHtml).toContain("Active")

    const skillHtml = renderToStaticMarkup(
      createElement(SkillInstallCard, {
        name: "deploy-check",
        description: "Runs production smoke verification",
        channels: ["engineering"],
      }),
    )
    expect(skillHtml).toContain("/deploy-check")
    expect(skillHtml).toContain("Saved skill")
  })
})
