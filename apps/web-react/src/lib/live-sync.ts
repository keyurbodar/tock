import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as Stream from "effect/Stream"
import * as SubscriptionRef from "effect/SubscriptionRef"
import type { AppEvent, SyncDomain } from "@kiko/protocol"
import { toastManager } from "~/components/ui/toast"
import { queryClient } from "./query-client"
import { rpc } from "./rpc"

const MCP_FAILURE_DEDUPE_WINDOW_MS = 60_000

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
    case "mcp.failure": {
      const rec = isRecord(ev.payload) ? ev.payload : null
      return {
        domain: "mcp",
        action: "refresh",
        id: rec
          ? (readString(rec, "serverId") ??
            readString(rec, "serverName") ??
            readString(rec, "server"))
          : null,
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

function fallbackMcpFailureMessage(kind: string | null): string {
  switch (kind) {
    case "auth":
      return "Authentication required. Reconnect this MCP server in Settings."
    case "rate_limited":
      return "Rate limit reached. Try again shortly."
    case "unreachable":
      return "Server is unreachable. Check its connection in Settings."
    default:
      return "MCP server needs attention"
  }
}

export function createLiveSyncHub(): LiveSyncHub {
  const domainListeners = new Map<SyncDomain, Set<DomainListener>>()
  const reconnectListeners = new Set<ReconnectListener>()
  const lastMcpFailureToastAt = new Map<string, number>()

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
    // A models change also reshapes the provider list, so refresh both query families.
    if ((change.domain as string) === "models") {
      void queryClient.invalidateQueries({ queryKey: ["providers"] })
    }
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

  const maybeToastMcpFailure = (payload: unknown): void => {
    const rec = isRecord(payload) ? payload : null
    const serverId =
      (rec &&
        (readString(rec, "serverId") ??
          readString(rec, "serverName") ??
          readString(rec, "server"))) ||
      "mcp"
    const now = Date.now()
    const prev = lastMcpFailureToastAt.get(serverId)
    if (prev !== undefined && now - prev < MCP_FAILURE_DEDUPE_WINDOW_MS) {
      return
    }
    lastMcpFailureToastAt.set(serverId, now)
    if (lastMcpFailureToastAt.size > 64) {
      for (const [key, ts] of lastMcpFailureToastAt) {
        if (now - ts >= MCP_FAILURE_DEDUPE_WINDOW_MS) {
          lastMcpFailureToastAt.delete(key)
        }
      }
    }

    const serverName =
      rec &&
      (readString(rec, "serverName") ??
        readString(rec, "server") ??
        readString(rec, "serverId"))
    const rawMessage =
      rec && (readString(rec, "message") ?? readString(rec, "error"))?.trim()
    const kind = rec ? readString(rec, "kind") : null
    const description = rawMessage || fallbackMcpFailureMessage(kind)

    toastManager.add({
      type: "error",
      title: serverName ? `MCP error (${serverName})` : "MCP server needs attention",
      description,
    })
  }

  const dispatchEvent = (event: AppEvent): void => {
    if (event.event === "mcp.failure") {
      maybeToastMcpFailure(event.payload)
    }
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
