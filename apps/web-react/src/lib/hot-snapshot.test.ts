import type { EntryRecord } from "@kiko/protocol"
import { describe, expect, it } from "vitest"
import { toHotEntryPreview } from "./hot-snapshot"

const at = (seconds: number) => Date.UTC(2026, 11, 11, 9, 0, seconds)

describe("the L0 preview of a transcript entry", () => {
  it("never shows a tool's output as something Yuki said", () => {
    const toolOnly: EntryRecord = {
      id: "t1",
      kind: "message",
      model: [{ role: "toolResult", toolCallId: "call-1", toolName: "codemode", content: [{ type: "text", text: '{"shown":3}' }], isError: false, timestamp: at(2) }],
    }
    expect(toHotEntryPreview(toolOnly)).toBeNull()
  })

  it("keeps Yuki's words around a tool call and drops the tool's output", () => {
    const turn: EntryRecord = {
      id: "a1",
      kind: "message",
      model: [
        { role: "assistant", timestamp: at(1), stopReason: "toolUse", content: [{ type: "toolCall", id: "call-1", name: "codemode", arguments: { code: "return 1" } }] },
        { role: "toolResult", toolCallId: "call-1", toolName: "codemode", content: [{ type: "text", text: '{"slowest":210}' }], isError: false, timestamp: at(2) },
        { role: "assistant", timestamp: at(3), stopReason: "stop", content: [{ type: "text", text: "The slowest step took 210 ms." }] },
      ],
    }
    expect(toHotEntryPreview(turn)).toEqual({ id: "a1", role: "assistant", text: "The slowest step took 210 ms.", timestamp: at(3) })
  })

  it("keeps what the owner said as the owner's", () => {
    const asked: EntryRecord = { id: "u1", kind: "message", model: [{ role: "user", content: "Which step is slowest?", timestamp: at(0) }] }
    expect(toHotEntryPreview(asked)).toEqual({ id: "u1", role: "user", text: "Which step is slowest?", timestamp: at(0) })
  })
})

describe("hot snapshot owner", () => {
  it("keeps the backend it was written for, so another backend's rows are never painted", async () => {
    const { readHotSnapshot } = await import("./hot-snapshot")
    const store = new Map<string, string>()
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
    storage.setItem("kiko:l0:v2", JSON.stringify({ v: 1, schemaVersion: (await import("./idb")).CACHE_SCHEMA_VERSION, savedAt: Date.now(), owner: "https://yuki.example.workers.dev", sessions: [{ id: "main", title: "Yuki", updatedAt: 1 }] }))
    expect(readHotSnapshot(storage)?.owner).toBe("https://yuki.example.workers.dev")
  })
})
