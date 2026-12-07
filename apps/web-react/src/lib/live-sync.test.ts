/// <reference types="bun" />
import { describe, expect, it } from "bun:test"
import { createLiveSyncHub, normalizeAppEvent, type DomainChangeEvent } from "./live-sync"
import { queryClient } from "./query-client"

describe("web-react live-sync + TanStack Query bridge", () => {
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
  })

  it("invalidates TanStack Query domain keys on domain.changed and isolates listener faults", () => {
    const hub = createLiveSyncHub()
    const invalidated: unknown[] = []
    const origInvalidate = queryClient.invalidateQueries.bind(queryClient)
    queryClient.invalidateQueries = ((filters?: unknown) => {
      invalidated.push(filters)
      return Promise.resolve()
    }) as typeof queryClient.invalidateQueries

    try {
      const seen: DomainChangeEvent[] = []
      hub.onDomainChange("files", () => {
        throw new Error("boom")
      })
      const off = hub.onDomainChange(["files", "schedules"], (ev) => seen.push(ev))

      hub.dispatchEvent({
        seq: 1,
        event: "domain.changed",
        payload: { domain: "files", action: "upsert", id: "file-1" },
      })
      hub.dispatchEvent({
        seq: 2,
        event: "domain.changed",
        payload: { domain: "schedules", action: "delete", id: "sched-1" },
      })
      hub.dispatchReconnect()

      expect(seen.map((e) => `${e.domain}:${e.action}:${e.id}`)).toEqual([
        "files:upsert:file-1",
        "schedules:delete:sched-1",
      ])
      expect(invalidated).toEqual([
        { queryKey: ["files"] },
        { queryKey: ["schedules"] },
        undefined,
      ])

      off()
    } finally {
      queryClient.invalidateQueries = origInvalidate
    }
  })
})
