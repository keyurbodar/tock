export interface FileTreeEntryLike {
  readonly path: string
  readonly kind: "file" | "directory"
}

export interface FileTreeExpansionModel {
  getItem(path: string): unknown
}

type DirectoryHandle = {
  isDirectory(): boolean
  isExpanded(): boolean
  expand(): void
  collapse(): void
}

function asDirectoryHandle(item: unknown): DirectoryHandle | null {
  if (
    typeof item !== "object" ||
    item === null ||
    !("isDirectory" in item) ||
    typeof item.isDirectory !== "function" ||
    !item.isDirectory() ||
    !("isExpanded" in item) ||
    typeof item.isExpanded !== "function" ||
    !("expand" in item) ||
    typeof item.expand !== "function" ||
    !("collapse" in item) ||
    typeof item.collapse !== "function"
  ) {
    return null
  }
  return item as DirectoryHandle
}

export function subscribeOncePerTask(
  model: { subscribe(listener: () => void): () => void },
  listener: () => void,
): () => void {
  let queued = false
  let subscribed = true
  const unsubscribe = model.subscribe(() => {
    if (queued) return
    queued = true
    queueMicrotask(() => {
      queued = false
      if (subscribed) listener()
    })
  })
  return () => {
    subscribed = false
    unsubscribe()
  }
}

export function areAllDirectoriesExpanded(
  model: FileTreeExpansionModel,
  directoryPaths: readonly string[],
): boolean {
  return (
    directoryPaths.length > 0 &&
    directoryPaths.every((path) => {
      const item = asDirectoryHandle(model.getItem(path))
      return item !== null && item.isExpanded()
    })
  )
}

export function setAllDirectoriesExpanded(
  model: FileTreeExpansionModel,
  directoryPaths: readonly string[],
  expanded: boolean,
): void {
  for (const path of directoryPaths) {
    const item = asDirectoryHandle(model.getItem(path))
    if (item === null || item.isExpanded() === expanded) continue
    if (expanded) item.expand()
    else item.collapse()
  }
}

export function onlyChildren<T extends FileTreeEntryLike>(
  entries: readonly T[],
): ReadonlyMap<string, T | null> {
  const result = new Map<string, T | null>()
  for (const entry of entries) {
    const parent = entry.path.slice(0, Math.max(0, entry.path.lastIndexOf("/")))
    result.set(parent, result.has(parent) ? null : entry)
  }
  return result
}

export function coalesceReentrantCalls(run: () => void): () => void {
  let running = false
  let calledAgain = false
  return () => {
    if (running) {
      calledAgain = true
      return
    }
    running = true
    try {
      do {
        calledAgain = false
        run()
      } while (calledAgain)
    } finally {
      running = false
    }
  }
}

const EXPANDED_DIRECTORIES_STORAGE_KEY = "kiko.fileTreeExpandedDirectories"
const MAX_STORED_ROOTS = 20
const MAX_STORED_PATHS_PER_ROOT = 100

interface StoredExpandedRoot {
  readonly root: string
  readonly paths: readonly string[]
}

function readStoredExpandedDirectories(): readonly StoredExpandedRoot[] {
  if (typeof window === "undefined") return []
  try {
    const raw = window.localStorage.getItem(EXPANDED_DIRECTORIES_STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const valid: StoredExpandedRoot[] = []
    for (const item of parsed) {
      if (
        typeof item === "object" &&
        item !== null &&
        typeof (item as { root?: unknown }).root === "string" &&
        Array.isArray((item as { paths?: unknown }).paths)
      ) {
        const paths = ((item as { paths: unknown[] }).paths).filter(
          (p): p is string => typeof p === "string",
        )
        valid.push({ root: (item as { root: string }).root, paths })
      }
    }
    return valid
  } catch {
    return []
  }
}

function nearestToRoot(paths: readonly string[]): readonly string[] {
  if (paths.length <= MAX_STORED_PATHS_PER_ROOT) return paths
  const depth = (path: string) => path.split("/").length
  return paths
    .toSorted((left, right) => depth(left) - depth(right))
    .slice(0, MAX_STORED_PATHS_PER_ROOT)
}

export function readExpandedDirectories(root: string): readonly string[] {
  return nearestToRoot(
    readStoredExpandedDirectories().find((entry) => entry.root === root)?.paths ?? [],
  )
}

export function writeExpandedDirectories(root: string, paths: readonly string[]): void {
  if (typeof window === "undefined") return
  const others = readStoredExpandedDirectories().filter((entry) => entry.root !== root)
  const next = paths.length > 0 ? [{ root, paths: nearestToRoot(paths) }, ...others] : others
  try {
    window.localStorage.setItem(
      EXPANDED_DIRECTORIES_STORAGE_KEY,
      JSON.stringify(next.slice(0, MAX_STORED_ROOTS)),
    )
  } catch {
    // Storage quota or private mode; ignore.
  }
}
