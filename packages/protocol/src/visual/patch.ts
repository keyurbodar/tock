import type { Spec, UIElement } from "@json-render/core"

export type VisualElement = UIElement<string, Record<string, unknown>>

export interface VisualSpec extends Spec {
  readonly root: string
  readonly elements: Record<string, VisualElement>
  readonly state?: Record<string, unknown>
}

export interface VisualDocument {
  readonly id: string
  readonly version: number
  readonly title?: string
  readonly spec: VisualSpec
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

const FORBIDDEN_KEYS = new Set(["__proto__", "prototype", "constructor"])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function isVisualSpec(value: unknown): value is VisualSpec {
  return (
    isRecord(value) &&
    typeof value.root === "string" &&
    value.root.length > 0 &&
    isRecord(value.elements)
  )
}

export function isVisualDocument(value: unknown): value is VisualDocument {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    value.id.length > 0 &&
    typeof value.version === "number" &&
    isVisualSpec(value.spec) &&
    (value.status === "open" || value.status === "closed")
  )
}

export function parseVisualPointer(rawPath: string): string[] | null {
  const parts = (rawPath.startsWith("/") ? rawPath.slice(1).split("/") : rawPath.split("."))
    .filter((seg) => seg.length > 0)
    .map((seg) => seg.replace(/~1/g, "/").replace(/~0/g, "~"))
  if (parts.length === 0 || parts.some((seg) => FORBIDDEN_KEYS.has(seg))) return null
  return parts
}

function setNestedValue(
  target: Record<string, unknown>,
  segments: readonly string[],
  value: unknown,
): Record<string, unknown> {
  const root: Record<string, unknown> = { ...target }
  let cursor: Record<string, unknown> = root
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i]!
    const existing = cursor[seg]
    const next: Record<string, unknown> = isRecord(existing) ? { ...existing } : {}
    cursor[seg] = next
    cursor = next
  }
  cursor[segments[segments.length - 1]!] = value
  return root
}

function deleteNestedValue(
  target: Record<string, unknown>,
  segments: readonly string[],
): Record<string, unknown> {
  const root: Record<string, unknown> = { ...target }
  let cursor: Record<string, unknown> = root
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i]!
    const existing = cursor[seg]
    if (!isRecord(existing)) return root
    const next: Record<string, unknown> = { ...existing }
    cursor[seg] = next
    cursor = next
  }
  delete cursor[segments[segments.length - 1]!]
  return root
}

export function applyVisualStatePatches(
  spec: VisualSpec,
  patches: readonly VisualStatePatch[],
): VisualSpec {
  let nextState: Record<string, unknown> = isRecord(spec.state) ? { ...spec.state } : {}
  for (const patch of patches) {
    if (!patch || typeof patch.path !== "string") continue
    const segments = parseVisualPointer(patch.path)
    if (!segments) continue
    nextState = setNestedValue(nextState, segments, patch.value)
  }
  return {
    ...spec,
    state: nextState,
  }
}

export function applyVisualSpecPatches(
  spec: VisualSpec,
  patches: readonly VisualSpecPatch[],
): VisualSpec {
  let next: Record<string, unknown> = {
    root: spec.root,
    elements: { ...spec.elements },
    ...(spec.state ? { state: { ...spec.state } } : {}),
  }
  for (const patch of patches) {
    if (!patch || typeof patch.path !== "string") continue
    const segments = parseVisualPointer(patch.path)
    if (!segments) continue
    if (patch.op === "remove") {
      next = deleteNestedValue(next, segments)
    } else if (patch.op === "add" || patch.op === "replace") {
      next = setNestedValue(next, segments, patch.value)
    }
  }
  return next as unknown as VisualSpec
}
