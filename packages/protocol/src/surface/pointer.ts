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

function splitPointer(pointer: string): string[] {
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
    if (typeof current === "object" && current !== null && Object.hasOwn(current, part)) {
      current = (current as Record<string, unknown>)[part]
      continue
    }
    return undefined
  }
  return current
}

function arrayIndex(key: string): number | undefined {
  if (!/^\d+$/.test(key)) return undefined
  const idx = Number(key)
  return Number.isSafeInteger(idx) ? idx : undefined
}

function setPointer(data: Readonly<Record<string, unknown>>, pointer: string, value: unknown): Record<string, unknown> {
  const parts = splitPointer(pointer)
  if (parts.length === 0) return { ...data }
  if (parts.some((part) => UNSAFE_KEYS.has(part))) return { ...data }
  const root: Record<string, unknown> = { ...data }
  let cursor: Record<string, unknown> | unknown[] = root
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i]!
    const nextKey = parts[i + 1]!
    let existing: unknown
    if (Array.isArray(cursor)) {
      const idx = arrayIndex(key)
      if (idx === undefined) return { ...data }
      existing = cursor[idx]
    } else {
      existing = cursor[key]
    }
    const next: Record<string, unknown> | unknown[] = Array.isArray(existing)
      ? [...existing]
      : typeof existing === "object" && existing !== null
        ? { ...existing }
        : arrayIndex(nextKey) !== undefined
          ? []
          : {}
    if (Array.isArray(cursor)) {
      cursor[arrayIndex(key)!] = next
    } else {
      cursor[key] = next
    }
    cursor = next
  }
  const leaf = parts[parts.length - 1]!
  if (Array.isArray(cursor)) {
    const idx = arrayIndex(leaf)
    if (idx === undefined) return { ...data }
    if (value === undefined) {
      if (idx < cursor.length) cursor.splice(idx, 1)
    } else {
      cursor[idx] = value
    }
  } else if (value === undefined) {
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
