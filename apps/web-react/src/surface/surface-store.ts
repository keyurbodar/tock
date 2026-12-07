import { create } from "zustand"
import {
  getPointer,
  isBinding,
  resolveBindable,
  type Bindable,
  type SurfaceDocument,
  type SurfaceNode,
} from "@tock/protocol/surface"
import { onDomainChange } from "~/lib/live-sync"
import { rpc } from "~/lib/rpc"

const MAX_CACHED_SURFACES = 100

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isSurfaceDocument(value: unknown): value is SurfaceDocument {
  if (!isRecord(value)) return false
  return (
    typeof value.id === "string" &&
    value.id.length > 0 &&
    typeof value.version === "number" &&
    Array.isArray(value.layout) &&
    isRecord(value.data) &&
    (value.status === "open" || value.status === "closed")
  )
}

function extractSurfaceFromPayload(payload: unknown): SurfaceDocument | null {
  if (isSurfaceDocument(payload)) return payload
  if (isRecord(payload) && isSurfaceDocument(payload.surface)) return payload.surface
  return null
}

function pruneSurfaces(
  record: Readonly<Record<string, SurfaceDocument>>,
  max: number,
): Record<string, SurfaceDocument> {
  const keys = Object.keys(record)
  if (keys.length <= max) return { ...record }
  const next: Record<string, SurfaceDocument> = {}
  for (const key of keys.slice(keys.length - max)) {
    const doc = record[key]
    if (doc) next[key] = doc
  }
  return next
}

function collectStepStates(surface: SurfaceDocument): Map<string, boolean> {
  const out = new Map<string, boolean>()
  const visit = (nodes: readonly SurfaceNode[]) => {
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

export interface SurfaceActionDispatchParams {
  readonly sessionId: string
  readonly surface: SurfaceDocument
  readonly target: string
  readonly fields?: readonly string[]
  readonly extraValues?: Readonly<Record<string, unknown>>
}

export interface SurfaceActionDispatchResult {
  readonly ok: boolean
  readonly error?: string
}

interface SurfaceStoreState {
  readonly surfaces: Readonly<Record<string, SurfaceDocument>>
  readonly drafts: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  readonly stepTicks: Readonly<Record<string, Readonly<Record<string, boolean>>>>
  readonly pendingTargets: Readonly<Record<string, string | null>>
  readonly errors: Readonly<Record<string, string | null>>

  receiveSurfaceUpdate: (surface: SurfaceDocument) => void
  removeSurface: (surfaceId: string) => void
  setDraftValue: (surfaceId: string, field: string, value: unknown) => void
  clearDraft: (surfaceId: string) => void
  toggleStepTick: (surfaceId: string, stepKey: string, currentDone: boolean) => boolean
  clearError: (surfaceId: string) => void
  dispatchAction: (params: SurfaceActionDispatchParams) => Promise<SurfaceActionDispatchResult>
}

export const useSurfaceStore = create<SurfaceStoreState>((set, get) => ({
  surfaces: {},
  drafts: {},
  stepTicks: {},
  pendingTargets: {},
  errors: {},

  receiveSurfaceUpdate: (surface) => {
    set((prev) => {
      const existing = prev.surfaces[surface.id]
      if (existing && existing.version > surface.version) return prev
      const versionChanged = !existing || existing.version < surface.version

      const nextSurfaces = pruneSurfaces(prev.surfaces, MAX_CACHED_SURFACES - 1)
      delete nextSurfaces[surface.id]
      nextSurfaces[surface.id] = surface

      let nextDrafts = prev.drafts
      let nextStepTicks = prev.stepTicks

      if (versionChanged) {
        const existingDrafts = prev.drafts[surface.id]
        if (existingDrafts) {
          const keptDrafts: Record<string, unknown> = {}
          let changed = false
          for (const [ptr, draftVal] of Object.entries(existingDrafts)) {
            const nextVal = getPointer(surface.data, ptr)
            const prevVal = existing ? getPointer(existing.data, ptr) : undefined
            if (Object.is(nextVal, prevVal)) {
              keptDrafts[ptr] = draftVal
            } else {
              changed = true
            }
          }
          if (changed) {
            nextDrafts = { ...prev.drafts, [surface.id]: keptDrafts }
          }
        }

        const existingSteps = prev.stepTicks[surface.id]
        if (existingSteps) {
          const nextStepsMap = collectStepStates(surface)
          const prevStepsMap = existing ? collectStepStates(existing) : new Map<string, boolean>()
          const keptSteps: Record<string, boolean> = {}
          let changed = false
          for (const [stepKey, tickVal] of Object.entries(existingSteps)) {
            if (nextStepsMap.get(stepKey) === prevStepsMap.get(stepKey)) {
              keptSteps[stepKey] = tickVal
            } else {
              changed = true
            }
          }
          if (changed) {
            nextStepTicks = { ...prev.stepTicks, [surface.id]: keptSteps }
          }
        }
      }

      return {
        surfaces: nextSurfaces,
        drafts: nextDrafts,
        stepTicks: nextStepTicks,
      }
    })
  },

  removeSurface: (surfaceId) => {
    set((prev) => {
      if (!(surfaceId in prev.surfaces)) return prev
      const nextSurfaces = { ...prev.surfaces }
      delete nextSurfaces[surfaceId]
      const nextDrafts = { ...prev.drafts }
      delete nextDrafts[surfaceId]
      const nextStepTicks = { ...prev.stepTicks }
      delete nextStepTicks[surfaceId]
      const nextPending = { ...prev.pendingTargets }
      delete nextPending[surfaceId]
      const nextErrors = { ...prev.errors }
      delete nextErrors[surfaceId]
      return {
        surfaces: nextSurfaces,
        drafts: nextDrafts,
        stepTicks: nextStepTicks,
        pendingTargets: nextPending,
        errors: nextErrors,
      }
    })
  },

  setDraftValue: (surfaceId, field, value) => {
    set((prev) => ({
      drafts: {
        ...prev.drafts,
        [surfaceId]: {
          ...prev.drafts[surfaceId],
          [field]: value,
        },
      },
    }))
  },

  clearDraft: (surfaceId) => {
    set((prev) => {
      if (!(surfaceId in prev.drafts)) return prev
      const nextDrafts = { ...prev.drafts }
      delete nextDrafts[surfaceId]
      return { drafts: nextDrafts }
    })
  },

  toggleStepTick: (surfaceId, stepKey, currentDone) => {
    const next = !currentDone
    set((prev) => ({
      stepTicks: {
        ...prev.stepTicks,
        [surfaceId]: {
          ...prev.stepTicks[surfaceId],
          [stepKey]: next,
        },
      },
    }))
    return next
  },

  clearError: (surfaceId) => {
    set((prev) => {
      if (!prev.errors[surfaceId]) return prev
      const nextErrors = { ...prev.errors }
      delete nextErrors[surfaceId]
      return { errors: nextErrors }
    })
  },

  dispatchAction: async ({ sessionId, surface, target, fields, extraValues }) => {
    const state = get()
    if (surface.status === "closed") {
      return { ok: false, error: "Surface is closed." }
    }
    if (state.pendingTargets[surface.id] === target) {
      return { ok: false, error: "Action already in progress." }
    }

    const surfaceDrafts = state.drafts[surface.id] ?? {}
    const values: Record<string, unknown> = {}
    for (const field of fields ?? []) {
      const val = field in surfaceDrafts ? surfaceDrafts[field] : getPointer(surface.data, field)
      if (val !== undefined) values[field] = val
    }
    if (extraValues) {
      Object.assign(values, extraValues)
    }

    set((prev) => ({
      pendingTargets: { ...prev.pendingTargets, [surface.id]: target },
      errors: { ...prev.errors, [surface.id]: null },
    }))

    try {
      const res = await rpc.call("surface.action", {
        sessionId,
        surfaceId: surface.id,
        version: surface.version,
        target,
        values,
      })
      const ok = isRecord(res) ? res.ok !== false : true
      if (ok) {
        get().clearDraft(surface.id)
        return { ok: true }
      }
      const errMsg =
        isRecord(res) && typeof res.error === "string" && res.error.trim().length > 0
          ? res.error.trim()
          : "Couldn't submit that action."
      set((prev) => ({
        errors: { ...prev.errors, [surface.id]: errMsg },
      }))
      return { ok: false, error: errMsg }
    } catch (err) {
      const errMsg =
        err instanceof Error && err.message.trim().length > 0
          ? err.message.trim()
          : "Couldn't submit that action."
      set((prev) => ({
        errors: { ...prev.errors, [surface.id]: errMsg },
      }))
      return { ok: false, error: errMsg }
    } finally {
      set((prev) => {
        if (!(surface.id in prev.pendingTargets)) return prev
        const nextPending = { ...prev.pendingTargets }
        delete nextPending[surface.id]
        return { pendingTargets: nextPending }
      })
    }
  },
}))

export function receiveSurfaceUpdate(surface: SurfaceDocument): void {
  useSurfaceStore.getState().receiveSurfaceUpdate(surface)
}

export function resolveSurfaceBindable<T>(
  surface: SurfaceDocument,
  drafts: Readonly<Record<string, unknown>> | undefined,
  value: Bindable<T> | undefined,
): T | undefined {
  if (value === undefined) return undefined
  if (!isBinding(value)) return value
  if (drafts && value.$bind in drafts && drafts[value.$bind] !== undefined) {
    return drafts[value.$bind] as T
  }
  return resolveBindable<T>(value, surface.data)
}

// Subscribe once to live-sync "surfaces" domain events
onDomainChange("surfaces", (event) => {
  if (event.action === "delete") {
    if (event.id) useSurfaceStore.getState().removeSurface(event.id)
    return
  }
  const direct = extractSurfaceFromPayload(event.payload)
  if (direct) {
    useSurfaceStore.getState().receiveSurfaceUpdate(direct)
    return
  }
  if (event.id) {
    const surfaceId = event.id
    void rpc
      .call("surface.get", { surfaceId })
      .then((res) => {
        const fetched = extractSurfaceFromPayload(res)
        if (fetched) useSurfaceStore.getState().receiveSurfaceUpdate(fetched)
      })
      .catch(() => {
        // Ignore transient fetch errors; subsequent domain updates or reconnects reconcile state.
      })
  }
})
