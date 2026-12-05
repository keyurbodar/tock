import { createSignal } from "solid-js"
import { getPointer, setPointer, type SurfaceDocument } from "@tock/protocol/surface"

const MAX_CACHED_SURFACES = 100

const [liveSurfaces, setLiveSurfaces] = createSignal<Readonly<Record<string, SurfaceDocument>>>({})
const [drafts, setDrafts] = createSignal<Readonly<Record<string, Readonly<Record<string, unknown>>>>>({})
const [pendingTargets, setPendingTargets] = createSignal<Readonly<Record<string, string | null>>>({})

function pruneRecord<T>(record: Readonly<Record<string, T>>, max: number): Record<string, T> {
  const keys = Object.keys(record)
  if (keys.length <= max) return { ...record }
  const next: Record<string, T> = {}
  for (const key of keys.slice(keys.length - max)) next[key] = record[key]!
  return next
}

export function receiveSurfaceUpdate(surface: SurfaceDocument): void {
  let versionChanged = false
  setLiveSurfaces((prev) => {
    const existing = prev[surface.id]
    if (existing && existing.version > surface.version) return prev
    if (!existing || existing.version < surface.version) versionChanged = true
    const next = pruneRecord(prev, MAX_CACHED_SURFACES - 1)
    next[surface.id] = surface
    return next
  })
  if (versionChanged) clearSurfaceDraft(surface.id)
}

export function resolveSurface(initial: SurfaceDocument): SurfaceDocument {
  const live = liveSurfaces()[initial.id]
  if (live && live.version >= initial.version) return live
  return initial
}

export function readDraftValue(surface: SurfaceDocument, field: string): unknown {
  const local = drafts()[surface.id]
  if (local && field in local) return local[field]
  return getPointer(surface.data, field)
}

export function writeDraftValue(surfaceId: string, field: string, value: unknown): void {
  setDrafts((prev) => {
    const next = pruneRecord(prev, MAX_CACHED_SURFACES - 1)
    next[surfaceId] = { ...prev[surfaceId], [field]: value }
    return next
  })
}

export function clearSurfaceDraft(surfaceId: string): void {
  setDrafts((prev) => {
    if (!(surfaceId in prev)) return prev
    const next = { ...prev }
    delete next[surfaceId]
    return next
  })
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

export function mergedSurfaceData(surface: SurfaceDocument): Readonly<Record<string, unknown>> {
  const local = drafts()[surface.id]
  if (!local) return surface.data
  let merged: Record<string, unknown> = { ...surface.data }
  for (const [ptr, val] of Object.entries(local)) {
    merged = setPointer(merged, ptr, val)
  }
  return merged
}

export function surfacePendingTarget(surfaceId: string): string | null {
  return pendingTargets()[surfaceId] ?? null
}

export function isSurfacePending(surfaceId: string): boolean {
  return surfacePendingTarget(surfaceId) !== null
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
