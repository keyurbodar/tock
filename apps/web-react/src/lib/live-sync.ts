import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as Stream from "effect/Stream"
import * as SubscriptionRef from "effect/SubscriptionRef"
import type { AppEvent, SyncDomain } from "@tock/protocol"
import { queryClient } from "./query-client"
import { rpc } from "./rpc"

export interface DomainChangeEvent {
  readonly domain: SyncDomain
  readonly action: "upsert" | "delete" | "refresh"
  readonly id?: string | null
  readonly channelId?: string | null
  readonly sourceEvent?: AppEvent["event"]
  readonly payload?: unknown
}

export type DomainListener = (event: DomainChangeEvent) => void
export type ReconnectListener = () => void

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

const readString = (record: Record<string, unknown>, key: string): string | null =>
  typeof record[key] === "string" ? record[key] : null

export function normalizeAppEvent(ev: AppEvent): DomainChangeEvent | null {
  switch (ev.event) {
    case "domain.changed":
      return {
        domain: ev.payload.domain,
        action: ev.payload.action,
        ...(ev.payload.id !== undefined ? { id: ev.payload.id } : {}),
        ...(ev.payload.channelId !== undefined ? { channelId: ev.payload.channelId } : {}),
        sourceEvent: ev.event,
        payload: ev.payload,
      }
    case "workspace.updated":
      return {
        domain: "workspace",
        action:
          ev.payload.action === "delete"
            ? "delete"
            : ev.payload.action === "move"
              ? "refresh"
              : "upsert",
        id: ev.payload.path,
        channelId: ev.payload.channelId ?? null,
        sourceEvent: ev.event,
        payload: ev.payload,
      }
    case "artifact.updated":
      return {
        domain: "artifacts",
        action: ev.payload.action === "delete" ? "delete" : "upsert",
        id: ev.payload.artifactId,
        channelId: ev.payload.channelId ?? null,
        sourceEvent: ev.event,
        payload: ev.payload,
      }
    case "task.updated": {
      const rec = isRecord(ev.payload) ? ev.payload : null
      return {
        domain: "tasks",
        action: "upsert",
        id: rec ? readString(rec, "id") : null,
        channelId: rec ? readString(rec, "channelId") : null,
        sourceEvent: ev.event,
        payload: ev.payload,
      }
    }
    case "deliverable.published": {
      const rec = isRecord(ev.payload) ? ev.payload : null
      return {
        domain: "deliverables",
        action: "upsert",
        id: rec ? readString(rec, "id") : null,
        channelId: rec ? readString(rec, "channelId") : null,
        sourceEvent: ev.event,
        payload: ev.payload,
      }
    }
    case "thread.meta":
      return {
        domain: "threads",
        action: "upsert",
        id: ev.payload.threadId,
        sourceEvent: ev.event,
        payload: ev.payload,
      }
    case "thread.created":
      return {
        domain: "threads",
        action: "upsert",
        sourceEvent: ev.event,
        payload: ev.payload,
      }
    case "surface.updated": {
      const rec = isRecord(ev.payload) ? ev.payload : null
      return {
        domain: "surfaces",
        action: "upsert",
        id: rec ? readString(rec, "id") : null,
        channelId: rec ? readString(rec, "channelId") : null,
        sourceEvent: ev.event,
        payload: ev.payload,
      }
    }
    default:
      return null
  }
}

export interface LiveSyncHub {
  readonly onDomainChange: (
    domains: SyncDomain | readonly SyncDomain[],
    listener: DomainListener,
  ) => () => void
  readonly onReconnect: (listener: ReconnectListener) => () => void
  readonly dispatchEvent: (event: AppEvent) => void
  readonly dispatchDomain: (change: DomainChangeEvent) => void
  readonly dispatchReconnect: () => void
}

export function createLiveSyncHub(): LiveSyncHub {
  const domainListeners = new Map<SyncDomain, Set<DomainListener>>()
  const reconnectListeners = new Set<ReconnectListener>()

  const onDomainChange = (
    domains: SyncDomain | readonly SyncDomain[],
    listener: DomainListener,
  ): (() => void) => {
    const list = Array.isArray(domains) ? domains : [domains]
    for (const domain of list) {
      let bucket = domainListeners.get(domain)
      if (!bucket) {
        bucket = new Set()
        domainListeners.set(domain, bucket)
      }
      bucket.add(listener)
    }
    return () => {
      for (const domain of list) {
        const bucket = domainListeners.get(domain)
        if (!bucket) continue
        bucket.delete(listener)
        if (bucket.size === 0) domainListeners.delete(domain)
      }
    }
  }

  const onReconnect = (listener: ReconnectListener): (() => void) => {
    reconnectListeners.add(listener)
    return () => {
      reconnectListeners.delete(listener)
    }
  }

  const dispatchDomain = (change: DomainChangeEvent): void => {
    // Central TanStack Query invalidation: every query keyed by [domain, ...] auto-refreshes.
    void queryClient.invalidateQueries({ queryKey: [change.domain] })
    if (
      change.domain === "mcp" ||
      change.domain === "plugins" ||
      change.domain === "skills"
    ) {
      void queryClient.invalidateQueries({ queryKey: ["catalog"] })
    }
    const bucket = domainListeners.get(change.domain)
    if (!bucket || bucket.size === 0) return
    for (const listener of Array.from(bucket)) {
      try {
        listener(change)
      } catch {
        // Isolate subscriber faults.
      }
    }
  }

  const dispatchEvent = (event: AppEvent): void => {
    const normalized = normalizeAppEvent(event)
    if (normalized) dispatchDomain(normalized)
  }

  const dispatchReconnect = (): void => {
    void queryClient.invalidateQueries()
    for (const listener of Array.from(reconnectListeners)) {
      try {
        listener()
      } catch {
        // Isolate reconnect faults.
      }
    }
  }

  return {
    onDomainChange,
    onReconnect,
    dispatchEvent,
    dispatchDomain,
    dispatchReconnect,
  }
}

const hub = createLiveSyncHub()

// Single Effect v4 consumer feeding TanStack Query + all domain listeners from rpc.appEvents.
Effect.runFork(
  Stream.fromPubSub(rpc.appEvents).pipe(
    Stream.runForEach((event) =>
      Effect.sync(() => hub.dispatchEvent(event)).pipe(
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) => Effect.logError(`[live-sync] dispatchEvent(${event.event}) failed`, cause),
        ),
      ),
    ),
  ),
)

// Single reconnect observer reconciling every active TanStack Query on WebSocket reopen.
Effect.runFork(
  SubscriptionRef.changes(rpc.stateRef).pipe(
    Stream.drop(1),
    Stream.runForEach((state) =>
      state === "open"
        ? Effect.sync(() => hub.dispatchReconnect()).pipe(
            Effect.catchCauseIf(
              (cause) => !Cause.hasInterruptsOnly(cause),
              (cause) => Effect.logError("[live-sync] dispatchReconnect failed", cause),
            ),
          )
        : Effect.void,
    ),
  ),
)

export const onDomainChange = hub.onDomainChange
export const onReconnect = hub.onReconnect
