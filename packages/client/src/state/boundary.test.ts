import { describe, expect, it } from "@effect/vitest"
import * as Schema from "effect/Schema"
import { decodeEach, Entries, SessionList, ThreadRow } from "@tock/protocol"

const row = (id: string, extra: Record<string, unknown> = {}) => ({ id, title: "Plan the offsite", preview: "you: hi", messageCount: 2, updatedAt: 10, busy: false, meta: { title: null, readAt: 0, pinned: false }, ...extra })

describe("the list boundary", () => {
  it("drops the one bad row of session.list and keeps the rest", () => {
    const list = Schema.decodeSync(SessionList)({ threads: [row("a"), null, { title: "no id" }, row("b"), 42], olderSettled: null })
    expect(list.threads.map((thread) => thread.id)).toEqual(["a", "b"])
  })

  it("keeps a row whose fields an older build stored differently, with defaults in their place", () => {
    const [kept] = Schema.decodeSync(SessionList)({ threads: [{ id: "old", title: null, meta: { icon: "not-an-icon", pinned: "yes" } }], olderSettled: "garbage" }).threads
    expect(kept).toMatchObject({ id: "old", title: "", busy: false, needs: null, meta: { icon: null, pinned: false, readAt: 0 } })
  })

  it("decodes a cached list from IndexedDB item by item and counts what it dropped", () => {
    const cached = decodeEach(ThreadRow)([row("a"), undefined, "x", row("c")])
    expect(cached.items.map((thread) => thread.id)).toEqual(["a", "c"])
    expect(cached.dropped).toBe(2)
    expect(decodeEach(ThreadRow)(undefined)).toEqual({ items: [], dropped: 0 })
  })

  it("keeps an entry whose unknown message is left out, and pi's own fields on it", () => {
    const [entry] = Schema.decodeSync(Entries)([
      { id: "7", kind: "pi.assistant", head: "self", model: [{ role: "assistant", content: [{ type: "text", text: "hi", textSignature: "s" }, { type: "mystery" }], api: "faux" }, { role: "custom" }] },
      { kind: "no id" },
    ])
    expect(entry).toMatchObject({ id: "7", head: "self" })
    expect(entry!.model).toEqual([{ role: "assistant", content: [{ type: "text", text: "hi", textSignature: "s" }], api: "faux" }])
  })
})
