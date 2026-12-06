import { describe, expect, it } from "bun:test"
import type { AssistantMessage, EntryRecord, LiveState } from "@tock/protocol"
import { tockTimelineInput } from "@tock/client/tock/turnItems"
import { buildItems } from "~/chat/items"
import { createIncrementalBlockSplitter, splitOpenUISegments } from "~/components/chat/splitOpenUISegments"

const userEntry = (id: string, text: string, timestamp: number): EntryRecord => ({
  id,
  kind: "pi.message",
  data: null,
  model: [{ role: "user", content: text, timestamp }],
})

const assistantMessage = (text: string, timestamp: number, stopReason: AssistantMessage["stopReason"] = "stop"): AssistantMessage => ({
  role: "assistant",
  content: [{ type: "text", text }],
  timestamp,
  api: "anthropic-messages",
  provider: "anthropic",
  model: "claude",
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  stopReason,
})

const assistantEntry = (id: string, message: AssistantMessage): EntryRecord => ({
  id,
  kind: "pi.message",
  data: null,
  model: [message],
})

const liveWith = (message: AssistantMessage, taskId = "task-1"): LiveState => ({
  run: { taskId, turns: 1 },
  generation: { attempt: 1, message },
  tools: [],
})

describe("streaming row-key monotonicity (send -> ack -> placed)", () => {
  it("keeps assistant text row key identical across streaming -> parting -> committed entry", () => {
    const tUser = 1_700_000_000_000
    const tReply = 1_700_000_001_000
    const uEntry = userEntry("e-1", "Hello", tUser)

    // Phase 1: streaming live delta
    const streamingMsg = assistantMessage("Hello there", tReply, "stop")
    const phase1 = buildItems([uEntry], liveWith(streamingMsg), [], true, tReply)
    const phase1Reply = phase1.find((item) => item.kind === "text")
    expect(phase1Reply?.key).toBe(`text:${tReply}:0`)
    expect(phase1Reply?.kind === "text" && phase1Reply.streaming).toBe(true)

    // Phase 2: more tokens arrive while streaming -> key never changes
    const streamingMsg2 = assistantMessage("Hello there, how can I help today?", tReply, "stop")
    const phase2 = buildItems([uEntry], liveWith(streamingMsg2), [], true, tReply + 500)
    const phase2Reply = phase2.find((item) => item.kind === "text")
    expect(phase2Reply?.key).toBe(phase1Reply?.key)

    // Phase 3: live clears, parting holds the reply for the handoff frame -> key stays identical
    const phase3 = buildItems([uEntry], null, [], true, tReply + 800, streamingMsg2)
    const phase3Reply = phase3.find((item) => item.kind === "text")
    expect(phase3Reply?.key).toBe(phase1Reply?.key)
    expect(phase3Reply?.kind === "text" && phase3Reply.streaming).toBe(false)

    // Phase 4: committed entry lands from server (with parting still briefly set) -> zero duplication, identical key
    const committed = assistantEntry("e-2", streamingMsg2)
    const phase4 = buildItems([uEntry, committed], null, [], true, tReply + 1_000, streamingMsg2)
    const phase4Replies = phase4.filter((item) => item.kind === "text")
    expect(phase4Replies.length).toBe(1)
    expect(phase4Replies[0]?.key).toBe(phase1Reply?.key)

    // User bubble key is also stable from send through reply settlement
    const userKeys = [phase1, phase2, phase3, phase4].map((items) => items.find((i) => i.kind === "user")?.key)
    expect(userKeys).toEqual(["user:0", "user:0", "user:0", "user:0"])
  })

  it("keeps OrchestrationV2 turnItem ids monotonic across live -> parting -> committed in tockTimelineInput", () => {
    const tUser = 1_700_000_010_000
    const tReply = 1_700_000_011_000
    const uEntry = userEntry("u-1", "Run check", tUser)
    const partial = assistantMessage("Checking status", tReply)
    const finalMsg = assistantMessage("Checking status — all green.", tReply)

    const liveProjection = tockTimelineInput({
      threadId: "thread-1",
      entries: [uEntry],
      live: liveWith(partial),
      steps: {},
      now: tReply,
    })
    const partingProjection = tockTimelineInput({
      threadId: "thread-1",
      entries: [uEntry],
      live: null,
      parting: finalMsg,
      steps: {},
      now: tReply + 500,
    })
    const placedProjection = tockTimelineInput({
      threadId: "thread-1",
      entries: [uEntry, assistantEntry("a-1", finalMsg)],
      live: null,
      parting: finalMsg,
      steps: {},
      now: tReply + 1_000,
    })

    const assistantIds = (proj: ReturnType<typeof tockTimelineInput>) =>
      proj.visibleTurnItems.filter((entry) => entry.item.type === "assistant_message").map((entry) => String(entry.item.id))

    expect(assistantIds(liveProjection)).toEqual([`text:${tReply}:0`])
    expect(assistantIds(partingProjection)).toEqual([`text:${tReply}:0`])
    expect(assistantIds(placedProjection)).toEqual([`text:${tReply}:0`])
  })

  it("never drops a parting reply while a subsequent live reply begins streaming", () => {
    const tUser = 1_700_000_020_000
    const tFirst = 1_700_000_021_000
    const tSecond = 1_700_000_022_000
    const uEntry = userEntry("u-1", "Two steps", tUser)
    const first = assistantMessage("Step one complete.", tFirst)
    const second = assistantMessage("Starting step two...", tSecond)

    const items = buildItems([uEntry], liveWith(second), [], true, tSecond, first)
    const textKeys = items.filter((item) => item.kind === "text").map((item) => item.key)
    expect(textKeys).toEqual([`text:${tFirst}:0`, `text:${tSecond}:0`])
  })
})

describe("incremental markdown prefix stability during streaming", () => {
  it("preserves every settled block verbatim as new markdown paragraphs, lists, and code fences stream in", () => {
    const full = [
      "First paragraph explaining the architecture cleanly.",
      "",
      "Second paragraph with **bold** and `inline code`.",
      "",
      "```ts",
      "export function greet(name: string) {",
      "  return `hello ${name}`",
      "}",
      "```",
      "",
      "- Item one",
      "- Item two",
      "",
      "Final summary paragraph.",
    ].join("\n")

    const splitter = createIncrementalBlockSplitter()
    let previousSealed: string[] = []
    let splitFrames = 0
    for (let len = 1; len <= full.length; len += 3) {
      const prefix = full.slice(0, len)
      const blocks = splitter.push(prefix)
      if (blocks.length === 0) continue
      splitFrames += 1
      // Every sealed block from earlier frames must stay byte-identical at the same index.
      for (let i = 0; i < previousSealed.length; i += 1) {
        expect(blocks[i]).toBe(previousSealed[i])
      }
      // All blocks strictly before the active trailing block are sealed.
      if (blocks.length > 1) {
        previousSealed = blocks.slice(0, blocks.length - 1)
      }
    }
    expect(splitFrames).toBeGreaterThan(20)

    const finalBlocks = splitter.push(full)
    expect(finalBlocks.length).toBeGreaterThanOrEqual(4)
    expect(finalBlocks.join("")).toBe(full)
  })

  it("keeps settled prose + openui segment prefixes stable as trailing content streams", () => {
    const full = [
      "Here is the live breakdown:",
      "",
      "```openui",
      'root = Card([Text("Ready")])',
      "```",
      "",
      "Everything above is verified and complete.",
    ].join("\n")

    const beforeClose = full.slice(0, full.indexOf("Everything"))
    const segsBefore = splitOpenUISegments(beforeClose, true)
    const segsAfter = splitOpenUISegments(full, false)

    expect(segsBefore.length).toBeGreaterThanOrEqual(2)
    expect(segsAfter.length).toBe(3)
    expect(segsAfter[0]).toEqual(segsBefore[0])
    expect(segsAfter[1]).toEqual(segsBefore[1])
  })
})
