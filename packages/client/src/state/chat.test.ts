import { describe, expect, it } from "@effect/vitest"
import * as DateTime from "effect/DateTime"
import * as Schema from "effect/Schema"
import { ChatEvent, type AssistantMessage, type EntryRecord, type LiveState, type StepRecord } from "@tock/protocol"
import { applyLocalEvent, applyServerEvent, initialChatState, isWorking, liveView, partingAnswer, pendingSends, snapshotOf, type ChatState, type LocalEvent } from "./chat"
import { tockTimelineInput } from "../tock/turnItems"

type Event = ChatEvent | LocalEvent
const isLocal = (event: Event): event is LocalEvent => event.type === "send" || event.type === "acked" || event.type === "failed" || event.type === "missing" || event.type === "dismiss"
const apply = (state: ChatState, event: Event) => (isLocal(event) ? applyLocalEvent(state, event) : applyServerEvent(state, event))
const fold = (events: readonly Event[], from: ChatState = initialChatState) => events.reduce(apply, from)
/** What a person sees of a chat: everything a view derives, which is what the properties compare. */
const view = (state: ChatState) => ({
  seq: state.seq,
  stale: state.stale,
  entries: state.entries.map((entry) => entry.id),
  live: liveView(state),
  parting: partingAnswer(state),
  steps: state.steps,
  pending: pendingSends(state),
  working: isWorking(state, true),
  error: state.error,
})

/** A small seeded generator (mulberry32), so every property run is reproducible from its seed. */
const random = (seed: number) => {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const user = (id: number, text: string): EntryRecord => ({ id: String(id), kind: "pi.user", model: [{ role: "user", content: text, timestamp: id }] })
const answer = (id: number, at: number, text: string): EntryRecord => ({ id: String(id), kind: "pi.assistant", model: [{ role: "assistant", content: [{ type: "text", text }], timestamp: at }] })
const streamed = (at: number, text: string): AssistantMessage => ({ role: "assistant", content: [{ type: "text", text }], timestamp: at })

/**
 * A plausible chat stream: a snapshot, then turns. Each turn is a send (local), its ack, the run starting with the user
 * entry placed, streamed text (a full message, then appends), tool steps, sends queued behind it, and the run ending
 * with the answer saved. Server events carry consecutive sequences; streaming events carry the current one.
 */
function script(seed: number): Event[] {
  const next = random(seed)
  const events: Event[] = [{ type: "snapshot", streamId: "s1", seq: 0, entries: [], live: null, streaming: null, rev: 0, steps: [], queued: [], placed: [] }]
  let seq = 0
  let id = 0
  let rev = 0
  const turns = 1 + Math.floor(next() * 4)
  for (let turn = 0; turn < turns; turn++) {
    const op = `op-${seed}-${turn}`
    const text = `ask ${turn}`
    events.push({ type: "send", operationId: op, text, at: turn })
    if (next() < 0.5) events.push({ type: "acked", operationId: op })
    const userId = ++id
    const run: LiveState = { run: { taskId: `t${turn}`, turns: 1 }, generation: { attempt: 1 } }
    events.push({ type: "update", seq: ++seq, entries: [user(userId, text)], live: run, placed: [{ operationId: op, entryId: String(userId) }] })
    if (!events.some((event) => event.type === "acked" && event.operationId === op)) events.push({ type: "acked", operationId: op, entryId: String(userId) })
    const at = 1000 + turn
    events.push({ type: "streaming", seq, rev: ++rev, message: streamed(at, "Hel") })
    const appends = Math.floor(next() * 4)
    for (let n = 0; n < appends; n++) events.push({ type: "streaming", seq, rev: ++rev, append: [{ index: 0, text: `lo${n}` }] })
    if (next() < 0.6) {
      const step: StepRecord = { id: `call-${turn}`, kind: "tool", startedAt: turn, status: "running" }
      events.push({ type: "update", seq: ++seq, steps: [step], live: { ...run, tools: [{ callId: step.id, name: "codemode", status: "running" }] } })
      events.push({ type: "streaming", seq, rev: ++rev, outputs: { [step.id]: "line 1" } })
      events.push({ type: "update", seq: ++seq, steps: [{ ...step, status: "done", endedAt: turn + 1 }] })
    }
    if (next() < 0.3) events.push({ type: "update", seq: ++seq, queued: [{ operationId: `q-${turn}`, text: "later" }] })
    events.push({ type: "update", seq: ++seq, entries: [answer(++id, at, "Hello")], live: null, queued: [] })
    events.push({ type: "synced", seq })
  }
  return events
}

const Seed = Schema.Int

describe("applyServerEvent", () => {
  it.prop("applying an event twice is applying it once", [Seed], ([seed]) => {
    const events = script(seed)
    const twice = events.flatMap((event): Event[] => (isLocal(event) && event.type === "send" ? [event] : [event, event]))
    expect(view(fold(twice))).toEqual(view(fold(events)))
  })

  it.prop("an event at or below the projection's sequence is skipped, and a hole marks it stale until a snapshot", [Seed, Seed], ([seed, pick]) => {
    const events = script(seed)
    const logged = events.flatMap((event, index) => (event.type === "update" ? [index] : []))
    const at = logged[Math.abs(pick) % logged.length]!
    const replayed = [...events.slice(0, at + 1), ...events.slice(0, at + 1).filter((event) => event.type === "update"), ...events.slice(at + 1)]
    expect(view(fold(replayed))).toEqual(view(fold(events)))
    const holed = fold(events.filter((_, index) => index !== at))
    expect(holed.stale).toBe(true)
    expect(holed.seq).toBe((events[at] as { seq: number }).seq - 1)
    const healed = applyServerEvent(holed, snapshotOf(fold(events)))
    expect(view(healed)).toEqual(view(fold(events)))
  })

  it.prop("a send's ack commutes with the server's events: any order shows the same chat", [Seed, Seed], ([seed, shuffle]) => {
    const events = script(seed)
    const next = random(shuffle)
    const acks = events.filter((event): event is Extract<LocalEvent, { type: "acked" }> => event.type === "acked")
    const rest = events.filter((event) => event.type !== "acked")
    const moved: Event[] = [...rest]
    for (const ack of acks) {
      const sentAt = moved.findIndex((event) => event.type === "send" && event.operationId === ack.operationId)
      moved.splice(sentAt + 1 + Math.floor(next() * (moved.length - sentAt)), 0, ack)
    }
    expect(view(fold(moved))).toEqual(view(fold(events)))
  })

  it.prop("a snapshot at n, then the events after it, is the stream folded from the start", [Seed, Seed], ([seed, pick]) => {
    const events = script(seed).filter((event) => !isLocal(event))
    const n = 1 + (Math.abs(pick) % events.length)
    const snapshot = snapshotOf(fold(events.slice(0, n)))
    const resumed = fold(events.slice(n), applyServerEvent(initialChatState, Schema.decodeUnknownSync(ChatEvent)(JSON.parse(JSON.stringify(Schema.encodeSync(ChatEvent)(snapshot))))))
    expect(view(resumed)).toEqual(view(fold(events)))
  })
})

describe("the bugs this reducer makes impossible", () => {
  const start: ChatEvent = { type: "snapshot", streamId: "s", seq: 0, entries: [], live: null, streaming: null, rev: 0, steps: [], queued: [], placed: [] }

  it("a sent message is drawn once: as a pending bubble until its entry lands, then only by the transcript", () => {
    let state = fold([start, { type: "send", operationId: "op", text: "hey", at: 1 }])
    expect(pendingSends(state)).toEqual([{ id: "op", text: "hey", status: "sending" }])
    state = applyLocalEvent(state, { type: "acked", operationId: "op", entryId: "1" })
    expect(pendingSends(state)).toHaveLength(1)
    state = applyServerEvent(state, { type: "update", seq: 1, entries: [user(1, "hey")], live: { run: { taskId: "t", turns: 1 } } })
    expect(pendingSends(state)).toEqual([])
    expect(state.entries).toHaveLength(1)
  })

  it("Working clears when the run ends, with nothing written beside the chat", () => {
    let state = fold([start, { type: "send", operationId: "op", text: "hey", at: 1 }, { type: "acked", operationId: "op", entryId: "1" }])
    state = applyServerEvent(state, { type: "update", seq: 1, entries: [user(1, "hey")], live: { run: { taskId: "t", turns: 1 }, generation: { attempt: 1 } } })
    expect(isWorking(state, true)).toBe(true)
    state = applyServerEvent(state, { type: "update", seq: 2, entries: [answer(2, 5, "On it.")], live: null })
    expect(isWorking(state, true)).toBe(false)
  })

  it("a send made offline is not work until the server takes it", () => {
    const state = fold([start, { type: "send", operationId: "op", text: "hey", at: 1 }])
    expect(isWorking(state, false)).toBe(false)
    expect(isWorking(state, true)).toBe(true)
  })

  it("an acked send settles from recent entries even if a DO restart lost in-memory placements", () => {
    let state = fold([start, { type: "send", operationId: "op", text: "hey", at: 1 }, { type: "acked", operationId: "op" }])
    expect(pendingSends(state)).toHaveLength(1)
    state = applyServerEvent(state, { type: "snapshot", streamId: "s", seq: 2, entries: [user(1, "hey")], live: null, streaming: null, rev: 0, steps: [], queued: [], placed: [] })
    expect(pendingSends(state)).toEqual([])
    expect(isWorking(state, true)).toBe(false)
  })

  it("a stale error clears automatically when a new run starts", () => {
    let state = fold([start, { type: "update", seq: 1, error: "Temporary failure" }])
    expect(state.error).toBe("Temporary failure")
    state = applyServerEvent(state, { type: "update", seq: 2, live: { run: { taskId: "t", turns: 1 } } })
    expect(state.error).toBeNull()
  })

  it("a streamed answer stays drawn until its entry lands, even when the run's live state cleared first", () => {
    let state = fold([start, { type: "update", seq: 1, entries: [user(1, "hey")], live: { run: { taskId: "t", turns: 1 }, generation: { attempt: 1 } } }])
    state = applyServerEvent(state, { type: "streaming", seq: 1, rev: 1, message: streamed(9, "Hello") })
    expect(liveView(state)?.generation?.message).toEqual(streamed(9, "Hello"))
    state = applyServerEvent(state, { type: "update", seq: 2, live: { run: { taskId: "t", turns: 1 } } })
    expect(partingAnswer(state)).toEqual(streamed(9, "Hello"))
    state = applyServerEvent(state, { type: "update", seq: 3, entries: [answer(2, 9, "Hello")], live: null })
    expect(partingAnswer(state)).toBeNull()
    expect(liveView(state)).toBeNull()
  })

  it("the work log refreshes from every step record the stream carries", () => {
    const step: StepRecord = { id: "call", kind: "tool", startedAt: 1, status: "running" }
    let state = fold([start, { type: "update", seq: 1, steps: [step] }])
    expect(state.steps.call?.status).toBe("running")
    state = applyServerEvent(state, { type: "update", seq: 2, steps: [{ ...step, status: "done", endedAt: 2 }] })
    expect(state.steps.call).toMatchObject({ status: "done", endedAt: 2 })
  })

  it("a step record reaches the work log row the timeline draws", () => {
    const call = (id: string, at: number): EntryRecord => ({
      id: String(at),
      kind: "pi.assistant",
      model: [{ role: "assistant", content: [{ type: "toolCall", id, name: "codemode", arguments: { code: "return 1" } }], timestamp: at }],
    })
    const result = (id: string, at: number): EntryRecord => ({
      id: `${at}-result`,
      kind: "pi.tool",
      model: [{ role: "toolResult", toolCallId: id, toolName: "codemode", content: [{ type: "text", text: "1" }], isError: false, timestamp: at }],
    })
    const step: StepRecord = { id: "call", kind: "tool", startedAt: 1_000, endedAt: 1_250, status: "done" }
    const state = fold([
      start,
      { type: "update", seq: 1, entries: [user(1, "run it"), call("call", 1_010)], live: { run: { taskId: "t", turns: 1 }, tools: [{ callId: "call", name: "codemode", status: "running" }] } },
      { type: "update", seq: 2, steps: [step] },
      { type: "update", seq: 3, entries: [result("call", 1_260)], live: null },
    ])
    expect(state.steps.call).toEqual(step)
    const row = tockTimelineInput({ threadId: "t", entries: state.entries, live: liveView(state), steps: state.steps, now: 2_000 }).visibleTurnItems.find(({ item }) => item.type === "command_execution")?.item
    expect(row).toMatchObject({ type: "command_execution", status: "completed" })
    if (row?.type !== "command_execution") throw new Error("the timeline read no command row")
    if (row.startedAt === null || row.completedAt === null) throw new Error("the timeline read no step times")
    expect(DateTime.toEpochMillis(row.startedAt)).toBe(step.startedAt)
    expect(DateTime.toEpochMillis(row.completedAt)).toBe(step.endedAt)
  })

  it("a reconnect after the run ended clears Working and leaves one bubble per message", () => {
    let state = fold([
      start,
      { type: "update", seq: 1, entries: [user(1, "hey")], live: { run: { taskId: "t", turns: 1 }, generation: { attempt: 1 } } },
      { type: "streaming", seq: 1, rev: 1, message: streamed(9, "Hello") },
    ])
    expect(isWorking(state, true)).toBe(true)
    const resumed: ChatEvent = { type: "snapshot", streamId: "s", seq: 2, entries: [user(1, "hey"), answer(2, 9, "Hello")], live: null, streaming: null, rev: 0, steps: [], queued: [], placed: [] }
    state = applyServerEvent(state, resumed)
    expect(isWorking(state, true)).toBe(false)
    expect(state.entries.map((entry) => entry.id)).toEqual(["1", "2"])
    expect(liveView(state)).toBeNull()
    expect(partingAnswer(state)).toBeNull()
    expect(pendingSends(state)).toEqual([])
  })

  it("a refused send leaves with its reason instead of waiting forever", () => {
    const state = fold([start, { type: "send", operationId: "op", text: "hey", at: 1 }, { type: "failed", operationId: "op", error: "Too long" }])
    expect(pendingSends(state)).toEqual([])
    expect(state.error).toBe("Too long")
    expect(isWorking(state, true)).toBe(false)
  })

  it("does not evict an unsaved streamed answer when an unrelated entry arrives after the run stops", () => {
    let state = fold([start, { type: "update", seq: 1, entries: [user(1, "hey")], live: { run: { taskId: "t", turns: 1 }, generation: { attempt: 1 } } }])
    state = applyServerEvent(state, { type: "streaming", seq: 1, rev: 1, message: streamed(99, "Final reply") })
    // Run stops before assistant entry lands, moving streamed answer into unsaved
    state = applyServerEvent(state, { type: "update", seq: 2, live: null })
    expect(partingAnswer(state)).toEqual(streamed(99, "Final reply"))
    // An unrelated entry (e.g. a follow-up user message or tool result) arrives first: unsaved must stay!
    state = applyServerEvent(state, { type: "update", seq: 3, entries: [user(2, "next")] })
    expect(partingAnswer(state)).toEqual(streamed(99, "Final reply"))
    // Once the matching assistant entry (timestamp 99) lands, unsaved evicts cleanly
    state = applyServerEvent(state, { type: "update", seq: 4, entries: [answer(3, 99, "Final reply")] })
    expect(partingAnswer(state)).toBeNull()
  })

  it("renders streaming answer and thinking even when the initial live run had no generation field", () => {
    const state = fold([
      start,
      { type: "update", seq: 1, entries: [user(1, "hey")], live: { run: { taskId: "t", turns: 0 } } },
      { type: "streaming", seq: 1, rev: 1, message: streamed(9, "Streaming live!") },
    ])
    const view = liveView(state)
    expect(view?.generation?.message?.content).toEqual([{ type: "text", text: "Streaming live!" }])
  })
})
