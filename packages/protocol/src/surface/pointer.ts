import type { Bindable, SurfaceBinding, SurfaceDataPatch } from "./types"

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"])

export function isBinding(value: unknown): value is SurfaceBinding {
  return typeof value === "object" && value !== null && "$bind" in value && typeof (value as { $bind?: unknown }).$bind === "string"
}

export function normalizePointer(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ""
  if (trimmed.startsWith("/")) return trimmed
  return "/" + trimmed.replaceAll(".", "/")
}

export function splitPointer(pointer: string): string[] {
  const normalized = normalizePointer(pointer)
  if (!normalized || normalized === "/") return []
  return normalized
    .slice(1)
    .split("/")
    .map((segment) => segment.replaceAll("~1", "/").replaceAll("~0", "~"))
}

export function getPointer(data: Readonly<Record<string, unknown>>, pointer: string): unknown {
  const parts = splitPointer(pointer)
  let current: unknown = data
  for (const part of parts) {
    if (UNSAFE_KEYS.has(part)) return undefined
    if (Array.isArray(current)) {
      const idx = Number(part)
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) return undefined
      current = current[idx]
      continue
    }
    if (typeof current === "object" && current !== null && part in current) {
      current = (current as Record<string, unknown>)[part]
      continue
    }
    return undefined
  }
  return current
}

export function setPointer(data: Readonly<Record<string, unknown>>, pointer: string, value: unknown): Record<string, unknown> {
  const parts = splitPointer(pointer)
  if (parts.length === 0) return { ...data }
  const root: Record<string, unknown> = { ...data }
  let cursor: Record<string, unknown> = root
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i]!
    if (UNSAFE_KEYS.has(key)) return root
    const existing = cursor[key]
    const next: Record<string, unknown> =
      typeof existing === "object" && existing !== null && !Array.isArray(existing)
        ? { ...(existing as Record<string, unknown>) }
        : {}
    cursor[key] = next
    cursor = next
  }
  const leaf = parts[parts.length - 1]!
  if (UNSAFE_KEYS.has(leaf)) return root
  if (value === null || value === undefined) {
    delete cursor[leaf]
  } else {
    cursor[leaf] = value
  }
  return root
}

export function applyDataPatches(
  data: Readonly<Record<string, unknown>>,
  patches: readonly SurfaceDataPatch[],
): Record<string, unknown> {
  let next: Record<string, unknown> = { ...data }
  for (const patch of patches) {
    next = setPointer(next, patch.path, patch.value)
  }
  return next
}

export function resolveBindable<T>(value: Bindable<T> | undefined, data: Readonly<Record<string, unknown>>): T | undefined {
  if (value === undefined) return undefined
  if (isBinding(value)) return getPointer(data, value.$bind) as T | undefined
  return value
}
