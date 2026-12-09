import { mergeStatements } from "@openuidev/lang-core"

export interface VisualElement {
  readonly type: string
  readonly props: Record<string, unknown>
  readonly children?: readonly string[]
}

/** Legacy JSON spec shape retained purely for graceful read-only fallback on historical threads. */
export interface VisualSpec {
  readonly root: string
  readonly elements: Record<string, VisualElement>
  readonly state?: Record<string, unknown>
}

export interface VisualDocument {
  readonly id: string
  readonly version: number
  readonly title?: string
  /** OpenUI Lang program source (primary format). */
  readonly openui?: string
  /** Optional initial reactive $state / form state map. */
  readonly state?: Record<string, unknown>
  /** Historical JSON spec (for pre-OpenUI transcripts only). */
  readonly spec?: VisualSpec
  readonly status: "open" | "closed"
  readonly updatedAt: number
  readonly channelId?: string | null
  readonly streaming?: boolean
}

export interface VisualStatePatch {
  readonly path: string
  readonly value: unknown
}

export interface VisualSpecPatch {
  readonly op: "add" | "replace" | "remove"
  readonly path: string
  readonly value?: unknown
}

export function isOpenUICode(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.includes("=")
}

export function isVisualSpec(value: unknown): value is VisualSpec {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false
  const rec = value as Record<string, unknown>
  return (
    typeof rec.root === "string" &&
    rec.root.length > 0 &&
    typeof rec.elements === "object" &&
    rec.elements !== null &&
    !Array.isArray(rec.elements)
  )
}

/**
 * Merge a partial OpenUI Lang patch into an existing program by statement name,
 * garbage-collecting unreachable statements via @openuidev/lang-core.
 */
export function mergeOpenUI(existing: string, patch: string, rootId = "root"): string {
  if (!existing.trim()) return patch.trim()
  if (!patch.trim()) return existing.trim()
  return mergeStatements(existing, patch, rootId)
}
