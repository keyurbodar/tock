/// <reference types="bun" />
import { describe, expect, it } from "bun:test"
import { createRoot } from "solid-js"
import type { AppEvent } from "@tock/protocol"
import {
  createDomainCoalescer,
  createLiveQuery,
  createLiveSyncHub,
  normalizeAppEvent,
  type DomainChangeEvent,
} from "./live-sync"

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function flushMicrotasks(turns = 8): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve()
  }
}

describe("live-sync", () => {
  it("coalesces burst invalidations into one in-flight call plus one trailing run and recovers after errors", async () => {
    let calls = 0
    const first = deferred()
    const second = deferred()
    const run = createDomainCoalescer(async () => {
      calls += 1
      if (calls === 1) await first.promise
      else if (calls === 2) await second.promise
      else if (calls === 3) throw new Error("transient failure")
    })

    const p1 = run()
    const p2 = run()
    const p3 = run()
    expect(p2).toBe(p1)
    expect(p3).toBe(p1)
    expect(calls).toBe(1)

    first.resolve()
    await flushMicrotasks()
    expect(calls).toBe(2)

    second.resolve()
    await p1
    expect(calls).toBe(2)

    await expect(run()).rejects.toThrow("transient failure")
    await run()
    expect(calls).toBe(4)
  })

  it("normalizes canonical domain.changed and legacy AppEvents consistently", () => {
    const canonical = normalizeAppEvent({
      seq: 1,
      event: "domain.changed",
      payload: { domain: "workspace", action: "upsert", id: "/workspace/notes.md", channelId: "ch-1" },
    })
    expect(canonical).toEqual({
      domain: "workspace",
      action: "upsert",
      id: "/workspace/notes.md",
      channelId: "ch-1",
      sourceEvent: "domain.changed",
      payload: { domain: "workspace", action: "upsert", id: "/workspace/notes.md", channelId: "ch-1" },
    })

    const wsDelete = normalizeAppEvent({
      seq: 2,
      event: "workspace.updated",
      payload: { action: "delete", path: "/workspace/old.md", channelId: null },
    })
    expect(wsDelete?.domain).toBe("workspace")
    expect(wsDelete?.action).toBe("delete")
    expect(wsDelete?.id).toBe("/workspace/old.md")

    const artifactDelete = normalizeAppEvent({
      seq: 3,
      event: "artifact.updated",
      payload: { artifactId: "art-1", action: "delete", channelId: "ch-1" },
    })
    expect(artifactDelete?.domain).toBe("artifacts")
    expect(artifactDelete?.action).toBe("delete")
    expect(artifactDelete?.id).toBe("art-1")

    const ignored = normalizeAppEvent({
      event: "session.status",
      payload: { sessionId: "s-1", busy: false },
    } as AppEvent)
    expect(ignored).toBeNull()
  })

  it("isolates subscriber faults and unsubscribes cleanly on the hub", () => {
    const hub = createLiveSyncHub()
    const seen: DomainChangeEvent[] = []
    let reconnects = 0

    hub.onDomainChange("files", () => {
      throw new Error("boom")
    })
    const offFiles = hub.onDomainChange(["files", "schedules"], (ev) => {
      seen.push(ev)
    })
    const offReconnect = hub.onReconnect(() => {
      reconnects += 1
    })

    hub.dispatchEvent({
      seq: 1,
      event: "domain.changed",
      payload: { domain: "files", action: "upsert", id: "f-1" },
    })
    hub.dispatchEvent({
      seq: 2,
      event: "domain.changed",
      payload: { domain: "schedules", action: "delete", id: "r-1" },
    })
    hub.dispatchReconnect()

    expect(seen.map((e) => `${e.domain}:${e.action}:${e.id}`)).toEqual([
      "files:upsert:f-1",
      "schedules:delete:r-1",
    ])
    expect(reconnects).toBe(1)

    offFiles()
    offReconnect()
    hub.dispatchEvent({
      seq: 3,
      event: "domain.changed",
      payload: { domain: "files", action: "delete", id: "f-1" },
    })
    hub.dispatchReconnect()

    expect(seen).toHaveLength(2)
    expect(reconnects).toBe(1)
  })

  it("drives createLiveQuery reactively on matching domain events and reconnects and cleans up on dispose", async () => {
    const hub = createLiveSyncHub()
    let loadCount = 0
    let currentValue = "v1"

    let dispose!: () => void
    let readData!: () => string
    createRoot((clean) => {
      dispose = clean
      const query = createLiveQuery({
        source: hub,
        domains: "workspace",
        initial: "",
        match: (ev) => !ev.id || ev.id === "/workspace/doc.md",
        load: async () => {
          loadCount += 1
          return currentValue
        },
      })
      readData = query.data
    })

    await flushMicrotasks()
    expect(loadCount).toBe(1)
    expect(readData()).toBe("v1")

    // Non-matching path is ignored.
    currentValue = "v-ignored"
    hub.dispatchDomain({ domain: "workspace", action: "upsert", id: "/workspace/other.md" })
    await flushMicrotasks()
    expect(loadCount).toBe(1)
    expect(readData()).toBe("v1")

    // Matching path triggers a live reload.
    currentValue = "v2"
    hub.dispatchDomain({ domain: "workspace", action: "upsert", id: "/workspace/doc.md" })
    await flushMicrotasks()
    expect(loadCount).toBe(2)
    expect(readData()).toBe("v2")

    // Reconnect reconciles the query.
    currentValue = "v3"
    hub.dispatchReconnect()
    await flushMicrotasks()
    expect(loadCount).toBe(3)
    expect(readData()).toBe("v3")

    // Disposing the Solid root unsubscribes completely.
    dispose()
    currentValue = "v4"
    hub.dispatchDomain({ domain: "workspace", action: "upsert", id: "/workspace/doc.md" })
    hub.dispatchReconnect()
    await flushMicrotasks()
    expect(loadCount).toBe(3)
  })
})
