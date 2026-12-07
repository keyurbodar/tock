/// <reference types="bun" />
import { beforeEach, describe, expect, it } from "bun:test"
import * as Effect from "effect/Effect"
import * as PubSub from "effect/PubSub"
import * as SubscriptionRef from "effect/SubscriptionRef"
import type { AppEvent, ArtifactRecord, PayloadOf, RequestTag, ResponseOf } from "@tock/protocol"
import { setRpcTransport, type ConnectionState, type RpcTransport } from "~/lib/rpc"
import { addTask, registerWorkspaceSource, setWorkspace, workspace } from "~/state/workspace"
import { createLiveWorkspaceSource } from "./live"

type CallHandler = <Tag extends RequestTag>(tag: Tag, payload: PayloadOf<Tag>) => Promise<ResponseOf<Tag>>

function installMockRpc(handler: CallHandler): void {
  const stateRef = Effect.runSync(SubscriptionRef.make<ConnectionState>("open"))
  const appEvents = Effect.runSync(PubSub.unbounded<AppEvent>())
  const transport: RpcTransport = {
    stateRef,
    appEvents,
    state: "open",
    start() {},
    reconnectNow() {},
    onState() {
      return () => {}
    },
    call: handler,
    subscribe() {
      return () => {}
    },
  }
  setRpcTransport(transport)
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function sampleArtifact(overrides: Partial<ArtifactRecord> = {}): ArtifactRecord {
  return {
    id: "art-1",
    slug: "budget",
    title: "Q4 Budget",
    kind: "dashboard",
    format: "html",
    channelId: null,
    publishedVersion: 1,
    activeDraftId: null,
    theme: { palette: "sunset" },
    manifest: {},
    provenance: {},
    refreshPolicy: "on-visit",
    updatedAt: 1_700_000_000_000,
    createdAt: 1_700_000_000_000,
    lastRefreshedAt: null,
    ...overrides,
  }
}

async function flushMicrotasks(turns = 6): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve()
  }
}

describe("createLiveWorkspaceSource", () => {
  beforeEach(() => {
    setWorkspace({
      tasks: [],
      leaving: {},
      makes: [],
      changed: [],
      files: [],
      workspaceFiles: [],
      artifacts: [],
      schedules: [],
    })
  })

  it("coalesces concurrent refresh() calls into exactly one trailing refresh", async () => {
    let taskListCalls = 0
    const firstBatch = deferred<{ tasks: { id: string; title: string; status: string }[] }>()
    const secondBatch = deferred<{ tasks: { id: string; title: string; status: string }[] }>()

    installMockRpc((async (tag: RequestTag) => {
      if (tag === "task.list") {
        taskListCalls += 1
        return taskListCalls === 1 ? firstBatch.promise : secondBatch.promise
      }
      if (tag === "routine.list") return []
      if (tag === "artifact.list") return { artifacts: [] }
      if (tag === "deliverable.list") return []
      if (tag === "file.list") return []
      if (tag === "workspace.list") return { files: [] }
      return {} as never
    }) as CallHandler)

    const source = createLiveWorkspaceSource()
    const p1 = source.refresh!()
    // Multiple refresh calls arrive while the first is in flight
    const p2 = source.refresh!()
    const p3 = source.refresh!()

    expect(p2).toBe(p1)
    expect(p3).toBe(p1)
    expect(taskListCalls).toBe(1)

    firstBatch.resolve({ tasks: [{ id: "t-1", title: "First snapshot", status: "working" }] })
    await flushMicrotasks()

    // Exactly one trailing refresh should now be in flight
    expect(taskListCalls).toBe(2)
    expect(workspace.tasks.map((t) => t.title)).toEqual(["First snapshot"])

    secondBatch.resolve({
      tasks: [
        { id: "t-1", title: "First snapshot", status: "working" },
        { id: "t-2", title: "Trailing update", status: "working" },
      ],
    })
    await p1

    expect(taskListCalls).toBe(2)
    expect(workspace.tasks.map((t) => t.title)).toEqual(["First snapshot", "Trailing update"])
  })

  it("coalesces workspace.updated events into one trailing workspace.list refresh", async () => {
    let wsListCalls = 0
    const first = deferred<{ files: { path: string; size: number; updatedAt: number }[] }>()
    const second = deferred<{ files: { path: string; size: number; updatedAt: number }[] }>()

    installMockRpc((async (tag: RequestTag) => {
      if (tag === "workspace.list") {
        wsListCalls += 1
        return wsListCalls === 1 ? first.promise : second.promise
      }
      return {} as never
    }) as CallHandler)

    const source = createLiveWorkspaceSource()
    source.onWorkspaceEvent!({ action: "write", path: "notes/a.md" })
    source.onWorkspaceEvent!({ action: "write", path: "notes/b.md" })
    source.onWorkspaceEvent!({ action: "write", path: "notes/c.md" })

    expect(wsListCalls).toBe(1)

    first.resolve({ files: [{ path: "notes/a.md", size: 10, updatedAt: 1 }] })
    await flushMicrotasks()

    expect(wsListCalls).toBe(2)
    expect(workspace.workspaceFiles.map((f) => f.path)).toEqual(["notes/a.md"])

    second.resolve({
      files: [
        { path: "notes/a.md", size: 10, updatedAt: 1 },
        { path: "notes/b.md", size: 20, updatedAt: 2 },
        { path: "notes/c.md", size: 30, updatedAt: 3 },
      ],
    })
    await flushMicrotasks()

    expect(wsListCalls).toBe(2)
    expect(workspace.workspaceFiles.map((f) => f.path)).toEqual(["notes/a.md", "notes/b.md", "notes/c.md"])
  })

  it("fetches and upserts newly created artifacts via artifact.get when payload lacks inline artifact", async () => {
    const requestedIds: string[] = []
    const created = sampleArtifact({ id: "art-new", title: "Live Launch Plan", publishedVersion: 1 })

    installMockRpc((async (tag: RequestTag, payload: unknown) => {
      if (tag === "artifact.get") {
        requestedIds.push((payload as { artifactId: string }).artifactId)
        return { artifact: created }
      }
      return {} as never
    }) as CallHandler)

    const source = createLiveWorkspaceSource()
    source.onArtifactEvent!({ artifactId: "art-new", action: "publish", publishedVersion: 1 })
    await flushMicrotasks()

    expect(requestedIds).toEqual(["art-new"])
    expect(workspace.artifacts.length).toBe(1)
    expect(workspace.artifacts[0]?.id).toBe("art-new")
    expect(workspace.artifacts[0]?.title).toBe("Live Launch Plan")
  })

  it("falls back to refresh() when artifact.get fails for an unseen artifact", async () => {
    let artifactListCalls = 0
    const created = sampleArtifact({ id: "art-fallback", title: "Recovered Artifact" })

    installMockRpc((async (tag: RequestTag) => {
      if (tag === "artifact.get") {
        throw new Error("transient rpc error")
      }
      if (tag === "artifact.list") {
        artifactListCalls += 1
        return { artifacts: [created] }
      }
      if (tag === "task.list") return []
      if (tag === "routine.list") return []
      if (tag === "deliverable.list") return []
      if (tag === "file.list") return []
      if (tag === "workspace.list") return { files: [] }
      return {} as never
    }) as CallHandler)

    const source = createLiveWorkspaceSource()
    source.onArtifactEvent!({ artifactId: "art-fallback", action: "publish", publishedVersion: 1 })
    await flushMicrotasks(12)

    expect(artifactListCalls).toBe(1)
    expect(workspace.artifacts.map((a) => a.id)).toEqual(["art-fallback"])
  })

  it("updates existing artifact version in place without calling artifact.get", async () => {
    let artifactGetCalls = 0
    installMockRpc((async (tag: RequestTag) => {
      if (tag === "artifact.get") artifactGetCalls += 1
      return { artifact: null } as never
    }) as CallHandler)

    setWorkspace({ artifacts: [sampleArtifact({ id: "art-1", publishedVersion: 1 })] })
    const source = createLiveWorkspaceSource()
    source.onArtifactEvent!({ artifactId: "art-1", action: "publish", publishedVersion: 3 })
    await flushMicrotasks()

    expect(artifactGetCalls).toBe(0)
    expect(workspace.artifacts[0]?.publishedVersion).toBe(3)
  })

  it("validates schedule fields before optimistic mutation in toggleScheduleEnabled", async () => {
    let upsertCalls = 0
    installMockRpc((async (tag: RequestTag) => {
      if (tag === "routine.upsert") upsertCalls += 1
      return {} as never
    }) as CallHandler)

    setWorkspace({
      schedules: [
        {
          id: "sched-invalid",
          name: "Incomplete",
          cron: "0 9 * * *",
          schedule: "0 9 * * *",
          humanSchedule: "0 9 * * *",
          channelId: null,
          nextRunAt: null,
          enabled: false,
          prompt: "   ",
        },
      ],
    })

    const source = createLiveWorkspaceSource()
    await source.toggleScheduleEnabled!("sched-invalid", true)

    expect(upsertCalls).toBe(0)
    expect(workspace.schedules[0]?.enabled).toBe(false)
  })

  it("rolls back optimistic schedule toggle when routine.upsert rejects", async () => {
    const pendingUpsert = deferred<unknown>()
    installMockRpc((async (tag: RequestTag) => {
      if (tag === "routine.upsert") return pendingUpsert.promise
      return {} as never
    }) as CallHandler)

    setWorkspace({
      schedules: [
        {
          id: "sched-1",
          name: "Morning brief",
          cron: "0 8 * * *",
          schedule: "0 8 * * *",
          scheduleType: "cron",
          humanSchedule: "0 8 * * *",
          channelId: null,
          nextRunAt: null,
          enabled: true,
          prompt: "Summarize my day",
        },
      ],
    })

    const source = createLiveWorkspaceSource()
    const togglePromise = source.toggleScheduleEnabled!("sched-1", false)

    // Optimistically toggled while RPC is in flight
    expect(workspace.schedules[0]?.enabled).toBe(false)

    pendingUpsert.reject(new Error("server unavailable"))
    await expect(togglePromise).rejects.toThrow("server unavailable")

    // Rolled back to previous value
    expect(workspace.schedules[0]?.enabled).toBe(true)
  })

  it("hands off live addTask to chat.send without scheduling fixture mock replies", async () => {
    const sentTexts: string[] = []
    installMockRpc((async (tag: RequestTag, payload: unknown) => {
      if (tag === "chat.send") {
        sentTexts.push((payload as { text: string }).text)
        return { accepted: true }
      }
      return {} as never
    }) as CallHandler)

    const source = createLiveWorkspaceSource()
    registerWorkspaceSource(source)

    let asked = false
    addTask("Review Q4 metrics", () => {
      asked = true
    })
    await flushMicrotasks()

    expect(sentTexts).toEqual(["Review Q4 metrics"])
    expect(asked).toBe(false)
    expect(workspace.tasks[0]?.note).toBe("Sent to chat")
    expect(workspace.tasks[0]?.note).not.toContain("another test")
  })

  it("marks live task idle with honest note when chat.send handoff fails", async () => {
    installMockRpc((async (tag: RequestTag) => {
      if (tag === "chat.send") throw new Error("offline")
      return {} as never
    }) as CallHandler)

    const source = createLiveWorkspaceSource()
    registerWorkspaceSource(source)

    addTask("Draft weekly update", () => {})
    await flushMicrotasks()

    expect(workspace.tasks[0]?.status).toBe("idle")
    expect(workspace.tasks[0]?.note).toBe("Couldn’t send to chat")
  })

  it("updates workspace files, stored files, schedules, and deletions live on domain.changed", async () => {
    installMockRpc((async (tag: RequestTag) => {
      if (tag === "workspace.list") {
        return { files: [{ path: "/workspace/codemode.md", size: 42, updatedAt: 1000 }] }
      }
      if (tag === "file.list") {
        return [{ id: "file-9", name: "deck.pdf", mime: "application/pdf", size: 2048, sessionId: null, createdAt: 2000 }]
      }
      if (tag === "routine.list") {
        return [
          {
            id: "sched-9",
            name: "Daily Digest",
            schedule: "09:00",
            scheduleType: "daily",
            prompt: "Summarize updates",
            enabled: true,
            channelId: null,
          },
        ]
      }
      if (tag === "task.list") return { tasks: [] }
      if (tag === "deliverable.list") return { deliverables: [] }
      return {} as never
    }) as CallHandler)

    setWorkspace({
      tasks: [{ id: "t-del", title: "Old task", status: "idle", note: "", age: "1h" }],
      makes: [{ id: "d-del", title: "Old doc", type: "Document", when: "1h" }],
      changed: [{ id: "d-del", title: "Old doc", type: "Document", when: "1h" }],
    })

    const source = createLiveWorkspaceSource()
    source.onDomainEvent!({ domain: "workspace", action: "upsert", id: "/workspace/codemode.md", sourceEvent: "domain.changed" })
    source.onDomainEvent!({ domain: "files", action: "upsert", id: "file-9", sourceEvent: "domain.changed" })
    source.onDomainEvent!({ domain: "schedules", action: "upsert", id: "sched-9", sourceEvent: "domain.changed" })
    source.onDomainEvent!({ domain: "tasks", action: "delete", id: "t-del", sourceEvent: "domain.changed" })
    source.onDomainEvent!({ domain: "deliverables", action: "delete", id: "d-del", sourceEvent: "domain.changed" })

    await flushMicrotasks(12)

    expect(workspace.workspaceFiles.map((f) => f.path)).toEqual(["/workspace/codemode.md"])
    expect(workspace.files.map((f) => f.name)).toEqual(["deck.pdf"])
    expect(workspace.schedules.map((s) => s.name)).toEqual(["Daily Digest"])
    expect(workspace.tasks).toEqual([])
    expect(workspace.makes).toEqual([])
    expect(workspace.changed).toEqual([])
  })
})
