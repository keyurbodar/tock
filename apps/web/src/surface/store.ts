import { createSignal } from "solid-js"
import { getPointer, setPointer, type SurfaceDocument } from "@tock/protocol/surface"

const [liveSurfaces, setLiveSurfaces] = createSignal<Readonly<Record<string, SurfaceDocument>>>({})
const [drafts, setDrafts] = createSignal<Readonly<Record<string, Readonly<Record<string, unknown>>>>>({})
const [pendingActions, setPendingActions] = createSignal<Readonly<Record<string, boolean>>>({})

export function receiveSurfaceUpdate(surface: SurfaceDocument): void {
  setLiveSurfaces((prev) => {
    const existing = prev[surface.id]
    if (existing && existing.version > surface.version) return prev
    return { ...prev, [surface.id]: surface }
  })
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
  setDrafts((prev) => ({
    ...prev,
    [surfaceId]: { ...prev[surfaceId], [field]: value },
  }))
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

export function isSurfacePending(surfaceId: string): boolean {
  return pendingActions()[surfaceId] === true
}

export function setSurfacePending(surfaceId: string, busy: boolean): void {
  setPendingActions((prev) => ({ ...prev, [surfaceId]: busy }))
}
