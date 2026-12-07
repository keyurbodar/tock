import { createEffect, createSignal, onCleanup, type Accessor } from "solid-js"
import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as Stream from "effect/Stream"
import * as SubscriptionRef from "effect/SubscriptionRef"
import type { AppEvent, SyncDomain } from "@tock/protocol"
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

/** Maps any protocol AppEvent into a canonical DomainChangeEvent (or null for non-domain events). */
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
    case "workspace.updated": {
      const action =
        ev.payload.action === "delete"
          ? "delete"
          : ev.payload.action === "move"
            ? "refresh"
            : "upsert"
      return {
        domain: "workspace",
        action,
        id: ev.payload.path,
        channelId: ev.payload.channelId ?? null,
        sourceEvent: ev.event,
        payload: ev.payload,
      }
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

/**
 * Coalesces bursts of domain invalidations into at most one in-flight run plus one
 * trailing re-run, guaranteeing zero overlapping fetches and zero dropped updates.
 */
export function createDomainCoalescer(run: () => Promise<void> | void): () => Promise<void> {
  let inflight: Promise<void> | null = null
  let dirty = false

  return () => {
    if (inflight) {
      dirty = true
      return inflight
    }
    inflight = (async () => {
      try {
        do {
          dirty = false
          await run()
        } while (dirty)
      } finally {
        inflight = null
      }
    })()
    return inflight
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

/** Creates an isolated live-sync registry (also used by unit tests). */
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
    const bucket = domainListeners.get(change.domain)
    if (!bucket || bucket.size === 0) return
    for (const listener of Array.from(bucket)) {
      try {
        listener(change)
      } catch {
        // Isolate subscriber faults so other live surfaces keep updating.
      }
    }
  }

  const dispatchEvent = (event: AppEvent): void => {
    const normalized = normalizeAppEvent(event)
    if (normalized) dispatchDomain(normalized)
  }

  const dispatchReconnect = (): void => {
    for (const listener of Array.from(reconnectListeners)) {
      try {
        listener()
      } catch {
        // Isolate reconnect listener faults.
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

// Single Effect consumer feeding all domain subscribers from the shared RPC PubSub.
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

// Single reconnect observer so every live viewer/query reconciles after drops or sleep.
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

export interface DomainInvalidationOptions {
  readonly match?: (event: DomainChangeEvent) => boolean
  readonly enabled?: () => boolean
  readonly onReconnect?: boolean
}

/**
 * SolidJS 2.0 hook: invokes `onInvalidate` whenever any subscribed server domain
 * mutates (or when the WebSocket reconnects), with automatic cleanup on unmount.
 */
export function useDomainInvalidation(
  domains: SyncDomain | readonly SyncDomain[],
  onInvalidate: (event: DomainChangeEvent | null) => void,
  opts?: DomainInvalidationOptions,
): void {
  const unsubDomain = onDomainChange(domains, (event) => {
    if (opts?.enabled && !opts.enabled()) return
    if (opts?.match && !opts.match(event)) return
    onInvalidate(event)
  })
  const unsubReconnect =
    opts?.onReconnect === false
      ? undefined
      : onReconnect(() => {
          if (opts?.enabled && !opts.enabled()) return
          onInvalidate(null)
        })
  onCleanup(() => {
    unsubDomain()
    unsubReconnect?.()
  })
}

export interface LiveQueryOptions<T> {
  readonly domains: SyncDomain | readonly SyncDomain[]
  readonly load: () => Promise<T>
  readonly initial: T
  readonly match?: (event: DomainChangeEvent) => boolean
  readonly enabled?: () => boolean
  readonly onReconnect?: boolean
  readonly source?: LiveSyncHub
}

export interface LiveQueryResult<T> {
  readonly data: Accessor<T>
  readonly loading: Accessor<boolean>
  readonly error: Accessor<Error | null>
  readonly refresh: () => Promise<void>
}

/**
 * Reusable SolidJS 2.0 reactive query backed by the central live-sync registry.
 * Any panel, viewer, drawer, or palette can stay 100% live in 3 lines with zero polling.
 */
export function createLiveQuery<T>(opts: LiveQueryOptions<T>): LiveQueryResult<T> {
  const targetHub = opts.source ?? hub
  const [box, setBox] = createSignal<{ readonly value: T }>({ value: opts.initial })
  const data: Accessor<T> = () => box().value
  const [loading, setLoading] = createSignal(false)
  const [error, setError] = createSignal<Error | null>(null)
  let alive = true
  let seq = 0

  const refresh = createDomainCoalescer(async () => {
    if (!alive) return
    if (opts.enabled && !opts.enabled()) return
    const runSeq = ++seq
    setLoading(true)
    try {
      const next = await opts.load()
      if (!alive || runSeq !== seq) return
      setBox({ value: next })
      setError(null)
    } catch (err) {
      if (!alive || runSeq !== seq) return
      setError(err instanceof Error ? err : new Error(String(err)))
    } finally {
      if (alive && runSeq === seq) setLoading(false)
    }
  })

  let wasActive = opts.enabled ? opts.enabled() : true
  if (wasActive) void refresh()

  if (opts.enabled) {
    const enabled = opts.enabled
    createEffect(
      () => enabled(),
      (active) => {
        const becameActive = active && !wasActive
        wasActive = active
        if (becameActive) void refresh()
      },
    )
  }

  const unsubDomain = targetHub.onDomainChange(opts.domains, (event) => {
    if (opts.enabled && !opts.enabled()) return
    if (opts.match && !opts.match(event)) return
    void refresh()
  })
  const unsubReconnect =
    opts.onReconnect === false
      ? undefined
      : targetHub.onReconnect(() => {
          if (opts.enabled && !opts.enabled()) return
          void refresh()
        })

  onCleanup(() => {
    alive = false
    unsubDomain()
    unsubReconnect?.()
  })

  return { data, loading, error, refresh }
}
