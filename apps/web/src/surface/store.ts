import { createSignal, type Signal } from "solid-js"
import { getPointer, isBinding, resolveBindable, type Bindable, type SurfaceDocument } from "@tock/protocol/surface"

const MAX_CACHED_SURFACES = 100

/**
 * Fine-grained reactive store for Generative Surfaces.
 *
 * Instead of one global `drafts` object signal (which previously forced every sibling Sketch,
 * Diagram, and Chart to recompute on every single keystroke or slider tick), each
 * `(surfaceId, pointer)` pair gets its own Solid signal. Editing `/budget/workers` wakes ONLY
 * the DOM nodes bound to `/budget/workers` (< 1ms).
 */

const [liveSurfaces, setLiveSurfaces] = createSignal<Readonly<Record<string, SurfaceDocument>>>({})
const [pendingTargets, setPendingTargets] = createSignal<Readonly<Record<string, string | null>>>({})

const fieldSignals = new Map<string, Map<string, Signal<unknown>>>()
const stepSignals = new Map<string, Map<string, Signal<boolean | undefined>>>()

function pruneRecord<T>(record: Readonly<Record<string, T>>, max: number): Record<string, T> {
  const keys = Object.keys(record)
  if (keys.length <= max) return { ...record }
  const next: Record<string, T> = {}
  for (const key of keys.slice(keys.length - max)) next[key] = record[key]!
  return next
}

function touchMap<K, V>(map: Map<K, V>, key: K, val: V): void {
  map.delete(key)
  map.set(key, val)
}

function getFieldSignal(surfaceId: string, field: string): Signal<unknown> {
  let byField = fieldSignals.get(surfaceId)
  if (!byField) {
    if (fieldSignals.size >= MAX_CACHED_SURFACES) {
      const oldest = fieldSignals.keys().next().value
      if (oldest !== undefined) fieldSignals.delete(oldest)
    }
    byField = new Map()
  }
  touchMap(fieldSignals, surfaceId, byField)
  let sig = byField.get(field)
  if (!sig) {
    sig = createSignal<unknown>(undefined)
    byField.set(field, sig)
  }
  return sig
}

function getStepSignal(surfaceId: string, stepKey: string): Signal<boolean | undefined> {
  let byStep = stepSignals.get(surfaceId)
  if (!byStep) {
    if (stepSignals.size >= MAX_CACHED_SURFACES) {
      const oldest = stepSignals.keys().next().value
      if (oldest !== undefined) stepSignals.delete(oldest)
    }
    byStep = new Map()
  }
  touchMap(stepSignals, surfaceId, byStep)
  let sig = byStep.get(stepKey)
  if (!sig) {
    sig = createSignal<boolean | undefined>(undefined)
    byStep.set(stepKey, sig)
  }
  return sig
}

function collectStepStates(surface: SurfaceDocument): Map<string, boolean> {
  const out = new Map<string, boolean>()
  const visit = (nodes: SurfaceDocument["layout"]) => {
    for (const node of nodes) {
      if (node.type === "Steps") {
        const raw = isBinding(node.items) ? resolveBindable(node.items, surface.data) : node.items
        if (Array.isArray(raw)) {
          raw.forEach((step, idx) => {
            out.set(`${node.id}:${idx}`, step.state === "done")
          })
        }
      } else if (
        node.type === "Section" ||
        node.type === "Split" ||
        node.type === "Form" ||
        node.type === "Disclosure" ||
        node.type === "Modal"
      ) {
        visit(node.children)
      } else if (node.type === "Tabs") {
        for (const tab of node.items) visit(tab.children)
      }
    }
  }
  visit(surface.layout)
  return out
}

export function receiveSurfaceUpdate(surface: SurfaceDocument): void {
  let previous: SurfaceDocument | undefined
  let versionChanged = false
  setLiveSurfaces((prev) => {
    const existing = prev[surface.id]
    if (existing && existing.version > surface.version) return prev
    if (!existing || existing.version < surface.version) {
      previous = existing
      versionChanged = true
    }
    const next = pruneRecord(prev, MAX_CACHED_SURFACES - 1)
    delete next[surface.id]
    next[surface.id] = surface
    return next
  })
  if (versionChanged) {
    // Only clear drafts whose server value actually changed, so unrelated patches never wipe half-typed inputs.
    const byField = fieldSignals.get(surface.id)
    if (byField) {
      for (const [ptr, [, set]] of byField.entries()) {
        const nextVal = getPointer(surface.data, ptr)
        const prevVal = previous ? getPointer(previous.data, ptr) : undefined
        if (!Object.is(nextVal, prevVal)) set(() => undefined)
      }
    }
    // Only clear optimistic step ticks once the server actually changed that step's state (never wipe on action version bump).
    const byStep = stepSignals.get(surface.id)
    if (byStep) {
      const nextSteps = collectStepStates(surface)
      const prevSteps = previous ? collectStepStates(previous) : new Map<string, boolean>()
      for (const [key, [, set]] of byStep.entries()) {
        if (nextSteps.get(key) !== prevSteps.get(key)) set(() => undefined)
      }
    }
  }
}

export function resolveSurface(initial: SurfaceDocument): SurfaceDocument {
  const live = liveSurfaces()[initial.id]
  if (live && live.version >= initial.version) return live
  return initial
}

/** Fine-grained read: subscribes ONLY to `(surface.id, field)`, never to sibling fields. */
export function readDraftValue(surface: SurfaceDocument, field: string): unknown {
  const [get] = getFieldSignal(surface.id, field)
  const local = get()
  if (local !== undefined) return local
  return getPointer(surface.data, field)
}

/** Fine-grained write: updates ONLY `(surfaceId, field)` without touching unrelated nodes. */
export function writeDraftValue(surfaceId: string, field: string, value: unknown): void {
  const [, set] = getFieldSignal(surfaceId, field)
  set(() => value)
}

/**
 * Fine-grained bindable resolver:
 * - Literal values return immediately with ZERO draft signal subscription.
 * - `{ $bind: "/ptr" }` subscribes ONLY to that exact pointer's signal!
 */
export function readBindableValue<T>(surface: SurfaceDocument, value: Bindable<T> | undefined): T | undefined {
  if (value === undefined) return undefined
  if (!isBinding(value)) return value as T
  const local = readDraftValue(surface, value.$bind)
  if (local !== undefined) return local as T
  return resolveBindable<T>(value, surface.data)
}

export function clearSurfaceDraft(surfaceId: string): void {
  const byField = fieldSignals.get(surfaceId)
  if (!byField) return
  for (const [, set] of byField.values()) set(() => undefined)
}

/** Optimistic local step tick (0ms response even before server/LLM updates, or when `tick` is omitted). */
export function readStepDone(surfaceId: string, stepKey: string, serverDone: boolean): boolean {
  const [get] = getStepSignal(surfaceId, stepKey)
  const local = get()
  return local !== undefined ? local : serverDone
}

export function toggleStepDone(surfaceId: string, stepKey: string, currentDone: boolean): boolean {
  const next = !currentDone
  const [, set] = getStepSignal(surfaceId, stepKey)
  set(() => next)
  return next
}

export function collectSurfaceValues(
  surface: SurfaceDocument,
  fields: readonly string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const field of fields) {
    const val = readDraftValue(surface, field)
    if (val !== undefined) out[field] = val
  }
  return out
}

export function surfacePendingTarget(surfaceId: string): string | null {
  return pendingTargets()[surfaceId] ?? null
}

export function isTargetPending(surfaceId: string, target: string): boolean {
  return surfacePendingTarget(surfaceId) === target
}

export function setSurfacePending(surfaceId: string, target: string | null): void {
  setPendingTargets((prev) => {
    if (target === null) {
      if (!(surfaceId in prev)) return prev
      const next = { ...prev }
      delete next[surfaceId]
      return next
    }
    return { ...prev, [surfaceId]: target }
  })
}
