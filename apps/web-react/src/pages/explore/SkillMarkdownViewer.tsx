import { ArrowDown01Icon, ArrowRight01Icon, CodeIcon, Copy01Icon, Folder01Icon, RefreshIcon, Tick02Icon, ViewIcon } from "@hugeicons/core-free-icons"
import { AppIcon } from "~/components/ui/huge-icon"
import { type ReactElement, useEffect, useMemo, useState } from "react"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { Skeleton } from "~/components/ui/controls"
import { toast } from "~/components/ui/toast"
import { cn } from "~/lib/utils"
import { ICON_BUTTON_CLASS, formatShortDate } from "./explore-shared"

export type SkillViewMode = "md" | "raw"

interface TreeFolderNode {
  readonly kind: "folder"
  readonly name: string
  readonly path: string
  readonly children: TreeNode[]
}

interface TreeFileNode {
  readonly kind: "file"
  readonly name: string
  readonly path: string
}

type TreeNode = TreeFolderNode | TreeFileNode

function buildFileTree(paths: readonly string[]): TreeNode[] {
  const root: TreeFolderNode = { kind: "folder", name: "", path: "", children: [] }

  for (const rawPath of paths) {
    const clean = rawPath.replace(/^\/+/, "")
    if (!clean) continue
    const parts = clean.split("/").filter(Boolean)
    let cursor = root
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i]!
      const currentPath = parts.slice(0, i + 1).join("/")
      const isFile = i === parts.length - 1
      if (isFile) {
        if (!cursor.children.some((c) => c.kind === "file" && c.path === rawPath)) {
          cursor.children.push({ kind: "file", name: part, path: rawPath })
        }
      } else {
        let folder = cursor.children.find(
          (c): c is TreeFolderNode => c.kind === "folder" && c.path === currentPath,
        )
        if (!folder) {
          folder = { kind: "folder", name: part, path: currentPath, children: [] }
          cursor.children.push(folder)
        }
        cursor = folder
      }
    }
  }

  const sortNodes = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1
      return a.name.localeCompare(b.name)
    })
    for (const node of nodes) {
      if (node.kind === "folder") sortNodes(node.children)
    }
  }
  sortNodes(root.children)
  return root.children
}

function stripYamlFrontmatter(markdown: string): string {
  const trimmed = markdown.replace(/^\uFEFF/, "")
  if (!trimmed.startsWith("---\n") && !trimmed.startsWith("---\r\n")) return markdown
  const end = trimmed.indexOf("\n---", 4)
  if (end === -1) return markdown
  const after = trimmed.indexOf("\n", end + 4)
  return after === -1 ? "" : trimmed.slice(after + 1)
}

function collectAncestorFolders(filePath: string): string[] {
  const parts = filePath.replace(/^\/+/, "").split("/").filter(Boolean)
  const folders: string[] = []
  for (let i = 0; i < parts.length - 1; i += 1) {
    folders.push(parts.slice(0, i + 1).join("/"))
  }
  return folders
}

function renderHighlightedRawLine(line: string, inFrontmatter: boolean): ReactElement {
  if (inFrontmatter) {
    const match = /^([a-zA-Z0-9_-]+)(\s*:\s*)(.*)$/.exec(line)
    if (match) {
      return (
        <>
          <span className="text-tint-red">{match[1]}</span>
          <span>{match[2]}</span>
          <span className="text-tint-green">{match[3]}</span>
        </>
      )
    }
  }
  if (/^#{1,6}\s/.test(line)) {
    return <span className="text-tint-violet">{line}</span>
  }
  return <>{line || " "}</>
}

export interface SkillMarkdownViewerProps {
  readonly files: Readonly<Record<string, string>>
  readonly filePaths?: readonly string[]
  readonly onReadFile?: (path: string) => Promise<string>
  readonly title: string
  readonly version?: string
  readonly commitSha?: string | null
  readonly syncedFromRepo?: boolean
  readonly syncedAt?: number | null
  readonly selectedFile?: string
  readonly onSelectFile?: (path: string) => void
  readonly viewMode?: SkillViewMode
  readonly onViewModeChange?: (mode: SkillViewMode) => void
  readonly onRefresh?: () => void
  readonly isRefreshing?: boolean
  readonly className?: string
}

export function SkillMarkdownViewer({
  files,
  filePaths: externalFilePaths,
  onReadFile,
  title,
  version,
  commitSha,
  syncedFromRepo = false,
  syncedAt,
  selectedFile: controlledFile,
  onSelectFile,
  viewMode: controlledView,
  onViewModeChange,
  onRefresh,
  isRefreshing = false,
  className,
}: SkillMarkdownViewerProps): ReactElement {
  const allFilePaths = useMemo(() => {
    const merged = new Set<string>(Object.keys(files))
    if (externalFilePaths) {
      for (const path of externalFilePaths) {
        if (path) merged.add(path)
      }
    }
    return [...merged].sort((a, b) => a.localeCompare(b))
  }, [files, externalFilePaths])

  const allFilePathSet = useMemo(() => new Set(allFilePaths), [allFilePaths])

  const defaultFile = useMemo(() => {
    const skillMd = allFilePaths.find((p) => p.endsWith("SKILL.md"))
    const readmeMd = allFilePaths.find((p) => /^readme\.md$/i.test(p.replace(/^\/+/, "")))
    return skillMd ?? readmeMd ?? allFilePaths[0] ?? ""
  }, [allFilePaths])

  const [internalFile, setInternalFile] = useState(defaultFile)
  const [internalView, setInternalView] = useState<SkillViewMode>("md")
  const [copied, setCopied] = useState(false)
  const [loadedFiles, setLoadedFiles] = useState<Readonly<Record<string, string>>>({})
  const [loadingPath, setLoadingPath] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<{
    readonly path: string
    readonly message: string
  } | null>(null)
  const [retryNonce, setRetryNonce] = useState(0)

  const activeFile =
    controlledFile && (allFilePathSet.has(controlledFile) || Boolean(onReadFile))
      ? controlledFile
      : internalFile && allFilePathSet.has(internalFile)
        ? internalFile
        : defaultFile
  const viewMode = controlledView ?? internalView

  useEffect(() => {
    setLoadedFiles({})
    setLoadingPath(null)
    setLoadError(null)
  }, [title, commitSha, syncedAt])

  const hasInlineContent = activeFile !== "" && files[activeFile] !== undefined
  const hasCachedContent = activeFile !== "" && loadedFiles[activeFile] !== undefined

  useEffect(() => {
    if (!activeFile || hasInlineContent || hasCachedContent || !onReadFile) {
      setLoadingPath(null)
      setLoadError((prev) => (prev?.path === activeFile ? null : prev))
      return
    }

    let cancelled = false
    setLoadingPath(activeFile)
    setLoadError(null)

    void onReadFile(activeFile)
      .then((content) => {
        if (cancelled) return
        setLoadedFiles((prev) => ({ ...prev, [activeFile]: content }))
        setLoadingPath((prev) => (prev === activeFile ? null : prev))
      })
      .catch((err) => {
        if (cancelled) return
        setLoadError({
          path: activeFile,
          message: err instanceof Error ? err.message : "Failed to load file contents.",
        })
        setLoadingPath((prev) => (prev === activeFile ? null : prev))
      })

    return () => {
      cancelled = true
    }
  }, [activeFile, hasInlineContent, hasCachedContent, onReadFile, retryNonce])

  const [openFolders, setOpenFolders] = useState<ReadonlySet<string>>(
    () => new Set(collectAncestorFolders(activeFile)),
  )

  useEffect(() => {
    if (!activeFile) return
    const ancestors = collectAncestorFolders(activeFile)
    if (ancestors.length === 0) return
    setOpenFolders((prev) => {
      let changed = false
      const next = new Set(prev)
      for (const folder of ancestors) {
        if (!next.has(folder)) {
          next.add(folder)
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [activeFile])

  const tree = useMemo(() => buildFileTree(allFilePaths), [allFilePaths])
  const activeContent = files[activeFile] ?? loadedFiles[activeFile] ?? ""
  const activeLoadError = loadError?.path === activeFile ? loadError.message : null
  const isLoadingActive =
    loadingPath === activeFile ||
    (Boolean(activeFile) &&
      !hasInlineContent &&
      !hasCachedContent &&
      Boolean(onReadFile) &&
      !activeLoadError)
  const isMarkdownFile = activeFile.toLowerCase().endsWith(".md")
  const shortSha = commitSha?.trim() ? commitSha.trim().slice(0, 7) : null
  const showRepoReadOnly = syncedFromRepo || Boolean(shortSha)

  const handleSelectFile = (path: string) => {
    setInternalFile(path)
    onSelectFile?.(path)
  }

  const handleViewChange = (mode: SkillViewMode) => {
    setInternalView(mode)
    onViewModeChange?.(mode)
  }

  const toggleFolder = (folderPath: string) => {
    setOpenFolders((prev) => {
      const next = new Set(prev)
      if (next.has(folderPath)) next.delete(folderPath)
      else next.add(folderPath)
      return next
    })
  }

  const handleCopy = () => {
    if (isLoadingActive || !activeContent) return
    void navigator.clipboard
      .writeText(activeContent)
      .then(() => {
        setCopied(true)
      })
      .catch(() => toast.error("Couldn't copy file contents"))
  }

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1800) // lint-tokens-ignore: clipboard copied indicator reset
    return () => window.clearTimeout(timer)
  }, [copied])

  const rawLines = useMemo(() => activeContent.split("\n"), [activeContent])
  const frontmatterEndLine = useMemo(() => {
    if (rawLines[0]?.trim() !== "---") return -1
    for (let i = 1; i < rawLines.length; i += 1) {
      if (rawLines[i]?.trim() === "---") return i
    }
    return -1
  }, [rawLines])

  const renderTreeNodes = (nodes: readonly TreeNode[], depth: number): ReactElement[] =>
    nodes.map((node) => {
      const paddingLeft = 12 + depth * 12
      if (node.kind === "folder") {
        const expanded = openFolders.has(node.path)
        return (
          <div key={`folder:${node.path}`}>
            <button
              type="button"
              onClick={() => toggleFolder(node.path)}
              style={{ paddingLeft }}
              className="flex h-[24px] w-full cursor-pointer items-center gap-[7px] rounded-[7px] pr-1.5 text-left text-footnote text-primary transition-colors duration-fast ease-out hover:bg-fill-ghost-hover"
            >
              <AppIcon icon={Folder01Icon} className="size-[14px] shrink-0 text-secondary" />
              <span className="min-w-0 flex-1 truncate">{node.name}</span>
              <span className="grid shrink-0 place-items-center text-secondary">
                {expanded ? (
                  <AppIcon icon={ArrowDown01Icon} className="size-3" />
                ) : (
                  <AppIcon icon={ArrowRight01Icon} className="size-3" />
                )}
              </span>
            </button>
            {expanded ? renderTreeNodes(node.children, depth + 1) : null}
          </div>
        )
      }

      const selected = node.path === activeFile
      return (
        <button
          key={`file:${node.path}`}
          type="button"
          onClick={() => handleSelectFile(node.path)}
          style={{ paddingLeft }}
          className={cn(
            "flex h-[24px] w-full cursor-pointer items-center gap-[7px] rounded-[7px] pr-1.5 text-left text-footnote text-primary transition-colors duration-fast ease-out hover:bg-fill-ghost-hover",
            selected && "bg-fill-ghost-selected",
          )}
        >
          <span className="min-w-0 flex-1 truncate">{node.name}</span>
        </button>
      )
    })

  if (allFilePaths.length === 0) {
    return (
      <div
        className={cn(
          "rounded-[12px] bg-fill-ghost-hover px-4 py-8 text-center text-footnote text-secondary",
          className,
        )}
      >
        No files available for this package yet.
      </div>
    )
  }

  return (
    <div className={className}>
      <div className="-mt-1.5 mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex h-[26px] items-center rounded-[7px] bg-fill-ghost-hover px-2 text-footnote text-primary">
            <span>{title}</span>
            {version ? (
              <>
                <span className="px-1 text-secondary">·</span>
                <span className="text-secondary">{version}</span>
              </>
            ) : null}
            {shortSha && shortSha !== version ? (
              <>
                <span className="px-1 text-secondary">·</span>
                <span className="font-mono text-caption text-secondary">{shortSha}</span>
              </>
            ) : null}
            {syncedAt ? (
              <>
                <span className="px-1 text-secondary">·</span>
                <span className="text-secondary">synced {formatShortDate(syncedAt)}</span>
              </>
            ) : null}
            <span className="px-1 text-secondary">·</span>
            <span className="text-secondary">current</span>
          </div>
          {showRepoReadOnly ? (
            <span className="text-caption text-secondary">
              Synced from a repository · read-only
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleCopy}
            disabled={isLoadingActive || !activeContent}
            title="Copy file contents"
            aria-label="Copy file contents"
            className={ICON_BUTTON_CLASS}
          >
            {copied ? <AppIcon icon={Tick02Icon} className="size-4 text-tint-green" /> : <AppIcon icon={Copy01Icon} className="size-4" />}
          </button>
          {onRefresh ? (
            <button
              type="button"
              onClick={onRefresh}
              disabled={isRefreshing}
              title="Refresh files"
              aria-label="Refresh files"
              className={ICON_BUTTON_CLASS}
            >
              <AppIcon icon={RefreshIcon} className={cn("size-4", isRefreshing && "animate-spin")} />
            </button>
          ) : null}
        </div>
      </div>

      <div className="flex h-[428px] min-h-[360px] overflow-hidden rounded-[12px] shadow-card-ring max-sm:h-auto max-sm:flex-col">
        <div className="w-[212px] shrink-0 overflow-auto border-r border-hairline p-1.5 tk-scroll max-sm:max-h-[140px] max-sm:w-full max-sm:border-r-0 max-sm:border-b">
          {renderTreeNodes(tree, 0)}
        </div>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col max-sm:min-h-[300px] max-sm:max-h-[420px]">
          <div className="flex items-center justify-between gap-2 px-3 pt-2 pb-1">
            <span className="truncate font-mono text-caption text-muted">
              /{activeFile.replace(/^\/+/, "")}
            </span>
            {isMarkdownFile ? (
            <div className="flex shrink-0 items-center rounded-[8px] bg-fill-ghost-hover p-0.5">
              <button
                type="button"
                aria-label="Rendered markdown view"
                aria-pressed={viewMode === "md"}
                onClick={() => handleViewChange("md")}
                className={cn(
                  "grid h-6 w-6 cursor-pointer place-items-center rounded-[7px] text-secondary transition-colors duration-fast ease-out hover:text-primary",
                  viewMode === "md" && "bg-fill-ghost-selected text-primary shadow-card-ring",
                )}
              >
                <AppIcon icon={ViewIcon} className="size-3.5" />
              </button>
              <button
                type="button"
                aria-label="Raw source view"
                aria-pressed={viewMode === "raw"}
                onClick={() => handleViewChange("raw")}
                className={cn(
                  "grid h-6 w-6 cursor-pointer place-items-center rounded-[7px] text-secondary transition-colors duration-fast ease-out hover:text-primary",
                  viewMode === "raw" && "bg-fill-ghost-selected text-primary shadow-card-ring",
                )}
              >
                <AppIcon icon={CodeIcon} className="size-3.5" />
              </button>
            </div>
            ) : null}
          </div>

          <div className="flex-1 overflow-auto px-[15px] pt-0.5 pb-5 tk-scroll">
            {isLoadingActive ? (
              <div className="space-y-2.5 pt-2" aria-busy="true" aria-label="Loading file contents">
                <Skeleton className="h-5 w-48 rounded-[6px]" />
                <Skeleton className="h-3.5 w-full rounded-[6px]" />
                <Skeleton className="h-3.5 w-11/12 rounded-[6px]" />
                <Skeleton className="h-3.5 w-4/5 rounded-[6px]" />
                <Skeleton className="mt-4 h-24 w-full rounded-[9px]" />
                <Skeleton className="h-3.5 w-5/6 rounded-[6px]" />
                <Skeleton className="h-3.5 w-2/3 rounded-[6px]" />
              </div>
            ) : activeLoadError ? (
              <div className="mt-2 rounded-[10px] bg-fill-ghost-hover px-3.5 py-3 text-footnote text-secondary">
                <p className="m-0 text-primary">Could not load this file.</p>
                <p className="mt-1 mb-0 text-caption text-secondary">{activeLoadError}</p>
                {onReadFile ? (
                  <button
                    type="button"
                    onClick={() => setRetryNonce((n) => n + 1)}
                    className="mt-2.5 inline-flex h-6 cursor-pointer items-center rounded-[6px] bg-fill-ghost-selected px-2.5 text-caption text-primary transition-colors duration-fast ease-out hover:bg-fill-secondary-hover"
                  >
                    Retry
                  </button>
                ) : null}
              </div>
            ) : viewMode === "md" && isMarkdownFile ? (
              <div className="text-footnote text-primary">
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  components={{
                    h1: ({ children }) => (
                      <h3 className="mt-2 mb-2.5 text-heading font-semibold text-primary">
                        {children}
                      </h3>
                    ),
                    h2: ({ children }) => (
                      <h4 className="mt-4 mb-2 text-body font-semibold text-primary">{children}</h4>
                    ),
                    h3: ({ children }) => (
                      <h5 className="mt-3.5 mb-1.5 text-footnote font-semibold text-primary">
                        {children}
                      </h5>
                    ),
                    p: ({ children }) => <p className="mt-0 mb-2 text-footnote text-primary">{children}</p>,
                    blockquote: ({ children }) => (
                      <blockquote className="mt-0 mb-2.5 border-l-2 border-strong pl-3.5 text-caption text-muted">
                        {children}
                      </blockquote>
                    ),
                    ul: ({ children }) => (
                      <ul className="mt-0 mb-2 list-disc pl-5 text-footnote text-primary">
                        {children}
                      </ul>
                    ),
                    ol: ({ children }) => (
                      <ol className="mt-0 mb-2 list-decimal pl-5 text-footnote text-primary">
                        {children}
                      </ol>
                    ),
                    li: ({ children }) => <li className="my-0.5">{children}</li>,
                    strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
                    code: ({ className: codeClass, children }) => {
                      const text =
                        typeof children === "string"
                          ? children
                          : Array.isArray(children)
                            ? children.map((c) => (typeof c === "string" ? c : "")).join("")
                            : ""
                      const isBlock = Boolean(codeClass) || text.includes("\n")
                      if (isBlock) {
                        return <code className="font-mono text-caption">{children}</code>
                      }
                      return (
                        <code className="rounded bg-fill-ghost-hover px-1 py-0.5 font-mono text-caption text-primary">
                          {children}
                        </code>
                      )
                    },
                    pre: ({ children }) => (
                      <pre className="mt-0 mb-2 overflow-x-auto rounded-[9px] px-3 py-3 font-mono text-caption text-primary shadow-card-ring [&>code]:rounded-none [&>code]:bg-transparent [&>code]:p-0">
                        {children}
                      </pre>
                    ),
                    table: ({ children }) => (
                      <table className="mt-0.5 mb-2.5 w-full border-collapse text-caption">
                        {children}
                      </table>
                    ),
                    th: ({ children }) => (
                      <th className="border-b border-strong py-1.5 pr-2 text-left font-medium text-primary">
                        {children}
                      </th>
                    ),
                    td: ({ children }) => (
                      <td className="border-b border-hairline py-1.5 pr-2 align-top text-primary">
                        {children}
                      </td>
                    ),
                    a: ({ href, children }) => {
                      const isExternal = Boolean(href && /^https?:\/\//i.test(href))
                      return (
                        <a
                          href={href}
                          target={isExternal ? "_blank" : undefined}
                          rel={isExternal ? "noopener noreferrer" : undefined}
                          className="text-tint-blue underline underline-offset-2"
                        >
                          {children}
                        </a>
                      )
                    },
                  }}
                >
                  {stripYamlFrontmatter(activeContent)}
                </ReactMarkdown>
              </div>
            ) : (
              <div className="-ml-1 font-mono text-caption text-primary">
                {rawLines.map((line, index) => {
                  const inFm = frontmatterEndLine > 0 && index > 0 && index < frontmatterEndLine
                  return (
                    <div key={index} className="flex gap-3">
                      <span className="min-w-7 shrink-0 select-none text-right tabular-nums text-muted">
                        {index + 1}
                      </span>
                      <span className="min-w-0 break-words whitespace-pre-wrap">
                        {renderHighlightedRawLine(line, inFm)}
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
