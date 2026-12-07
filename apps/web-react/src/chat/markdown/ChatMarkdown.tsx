import { assistantCitationLabel, parseAssistantCitationHref } from "@tock/client/shared/assistantCitations"
import { parseMarkdownFileLink } from "@tock/client/shared/markdownLinks"
import { fileParts, splitMentions, type MentionKind } from "@tock/protocol"
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  FileText,
  Folder,
  Hash,
  MessageSquare,
  Plug,
  Quote,
  Sparkles,
  User,
} from "lucide-react"
import {
  createContext,
  memo,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from "react"
import Markdown, { type Components, type ExtraProps, type Options } from "react-markdown"
import remarkGfm from "remark-gfm"
import { safeHref } from "~/lib/safe-href"
import { cn } from "~/lib/utils"
import { titleOf, useSessions } from "~/state/app-store"
import { useArtifactsQuery, useStoredFilesQuery } from "~/state/queries"
import { FogTextLeaf, FogTotalReporter, StreamPlayoutScope } from "./AiryStreamingText"
import { MarkdownCodeBlock } from "./MarkdownCodeBlock"
import { createIncrementalBlockSplitter, splitOpenUISegments } from "./splitOpenUISegments"

export interface ChatMarkdownProps {
  readonly text: string
  readonly isStreaming?: boolean
  readonly side?: "me" | "agent"
  readonly className?: string
  readonly onSend?: (text: string) => void
  readonly onOpenFile?: (fileId: string, label: string) => void
  readonly onOpenThread?: (threadId: string) => void
  readonly onOpenImage?: (src: string, alt: string) => void
  readonly renderOpenUI?: (code: string, isStreaming: boolean, index: number) => ReactNode
}

interface MarkdownActionsContextValue {
  readonly hasOpenFile: boolean
  readonly hasOpenThread: boolean
  readonly hasOpenImage: boolean
  readonly openFile: (fileId: string, label: string) => void
  readonly openThread: (threadId: string) => void
  readonly openImage: (src: string, alt: string) => void
}

const MarkdownActionsContext = createContext<MarkdownActionsContextValue>({
  hasOpenFile: false,
  hasOpenThread: false,
  hasOpenImage: false,
  openFile: () => {},
  openThread: () => {},
  openImage: () => {},
})

interface HastTextNode {
  readonly type: "text"
  readonly value: string
}

interface HastElementNode {
  readonly type: "element"
  readonly tagName: string
  readonly properties?: Record<string, unknown>
  readonly data?: Record<string, unknown>
  readonly children: HastChildNode[]
}

interface HastRootNode {
  readonly type: "root"
  readonly children: HastChildNode[]
}

type HastChildNode = HastTextNode | HastElementNode | { readonly type: string; readonly children?: HastChildNode[] }

const SKIP_FOG_SUBTREE_TAGS = new Set(["pre", "style", "script"])
const SKIP_MENTION_SUBTREE_TAGS = new Set(["pre", "code", "a", "style", "script"])
const STRUCTURAL_CONTAINER_TAGS = new Set(["table", "thead", "tbody", "tfoot", "tr", "ul", "ol"])

function rehypeMentions() {
  return (tree: HastRootNode) => {
    const walk = (parent: { children: HastChildNode[] }, parentTag: string | null) => {
      const nextChildren: HastChildNode[] = []
      const structural = parentTag !== null && STRUCTURAL_CONTAINER_TAGS.has(parentTag)

      for (const child of parent.children) {
        if (
          !structural &&
          child.type === "text" &&
          "value" in child &&
          typeof child.value === "string" &&
          (child.value.includes("@") || child.value.includes("#") || child.value.includes("/"))
        ) {
          const parts = splitMentions(child.value)
          if (parts.length === 1 && typeof parts[0] === "string") {
            nextChildren.push(child)
            continue
          }
          for (const part of parts) {
            if (typeof part === "string") {
              if (part.length > 0) {
                nextChildren.push({ type: "text", value: part })
              }
            } else {
              nextChildren.push({
                type: "element",
                tagName: "span",
                properties: {
                  "data-tk-mention-kind": part.kind,
                  "data-tk-mention-value": part.value,
                },
                children: [],
              })
            }
          }
          continue
        }

        if (child.type === "element" && "tagName" in child && Array.isArray(child.children)) {
          if (!SKIP_MENTION_SUBTREE_TAGS.has(child.tagName)) {
            walk(child, child.tagName)
          }
          nextChildren.push(child)
          continue
        }

        nextChildren.push(child)
      }

      parent.children = nextChildren
    }

    walk(tree, null)
  }
}

function rehypeFogText() {
  return (tree: HastRootNode) => {
    let offset = 0

    const walk = (parent: { children: HastChildNode[] }, parentTag: string | null) => {
      const nextChildren: HastChildNode[] = []
      const structural = parentTag !== null && STRUCTURAL_CONTAINER_TAGS.has(parentTag)

      for (const child of parent.children) {
        if (child.type === "text" && "value" in child && typeof child.value === "string") {
          const value = child.value
          if (structural && value.trim() === "") {
            nextChildren.push(child)
            continue
          }
          const start = offset
          offset += value.length
          nextChildren.push({
            type: "element",
            tagName: "span",
            properties: {
              "data-tk-fog-start": String(start),
              "data-tk-fog-text": value,
            },
            children: [],
          })
          continue
        }

        if (child.type === "element" && "tagName" in child && Array.isArray(child.children)) {
          if (!SKIP_FOG_SUBTREE_TAGS.has(child.tagName)) {
            walk(child, child.tagName)
          }
          nextChildren.push(child)
          continue
        }

        nextChildren.push(child)
      }

      parent.children = nextChildren
    }

    walk(tree, null)
    tree.children.push({
      type: "element",
      tagName: "span",
      properties: { "data-tk-fog-total": String(offset) },
      children: [],
    })
  }
}

const REMARK_PLUGINS: NonNullable<Options["remarkPlugins"]> = [remarkGfm]
const SETTLED_REHYPE_PLUGINS: NonNullable<Options["rehypePlugins"]> = [rehypeMentions as never]
const FOG_REHYPE_PLUGINS: NonNullable<Options["rehypePlugins"]> = [
  rehypeMentions as never,
  rehypeFogText as never,
]

const TOCK_FILE_HREF = /^(?:tock-file:|\/tock-file\/)([\w.-]+)$/i
const TOCK_THREAD_HREF = /^(?:tock-thread:|\/tock-thread\/)([\w.-]+)$/i
const CODE_LANG_RE = /(?:^|\s)language-([^\s]+)/
const FENCE_TITLE_ATTR_RE = /(?:^|\s)(?:title|file(?:name)?)=(?:"([^"]+)"|'([^']+)'|(\S+))/i
const FENCE_FILENAME_TOKEN_RE = /^[\w@][\w@./-]*\.[A-Za-z0-9]+$/
const MAILTO_RE = /^mailto:[^\s]+$/i

function tockUrlTransform(url: string): string {
  const trimmed = url.trim()
  if (!trimmed) return ""
  if (
    trimmed.startsWith("#") ||
    trimmed.startsWith("t3-citation://") ||
    TOCK_FILE_HREF.test(trimmed) ||
    TOCK_THREAD_HREF.test(trimmed) ||
    trimmed.startsWith("/api/files/") ||
    MAILTO_RE.test(trimmed)
  ) {
    return trimmed
  }
  const safe = safeHref(trimmed)
  if (safe !== undefined) return safe
  if (parseMarkdownFileLink(trimmed) !== null) return trimmed
  return ""
}

function hastPlainText(node: unknown): string {
  if (!node || typeof node !== "object") return ""
  const candidate = node as { type?: string; value?: unknown; children?: unknown[] }
  if (candidate.type === "text" && typeof candidate.value === "string") return candidate.value
  if (candidate.type === "element") {
    const props = (node as { properties?: Record<string, unknown> }).properties
    const fogText = props?.["data-tk-fog-text"] ?? props?.dataTkFogText
    if (typeof fogText === "string") return fogText
  }
  if (!Array.isArray(candidate.children)) return ""
  let out = ""
  for (const child of candidate.children) out += hastPlainText(child)
  return out
}

function extractFenceTitle(meta: unknown): string | null {
  if (typeof meta !== "string" || !meta.trim()) return null
  const attr = FENCE_TITLE_ATTR_RE.exec(meta)
  const attrTitle = attr?.[1] ?? attr?.[2] ?? attr?.[3]
  if (attrTitle) return attrTitle
  return meta.trim().split(/\s+/).find((token) => FENCE_FILENAME_TOKEN_RE.test(token)) ?? null
}

function extractCodeElement(node: ExtraProps["node"]): {
  readonly code: string
  readonly language: string
  readonly title: string | null
} | null {
  if (!node || !Array.isArray(node.children)) return null
  const meaningful = node.children.filter(
    (child) => child.type !== "text" || (typeof child.value === "string" && child.value.trim() !== ""),
  )
  const only = meaningful.length === 1 ? meaningful[0] : undefined
  if (!only || only.type !== "element" || only.tagName !== "code") return null

  const classProp = only.properties?.className
  const className = Array.isArray(classProp)
    ? classProp.join(" ")
    : typeof classProp === "string"
      ? classProp
      : undefined
  const language = CODE_LANG_RE.exec(className ?? "")?.[1] ?? "text"
  const meta = (only.data as { meta?: unknown } | undefined)?.meta ?? only.properties?.dataCodeMeta
  return {
    code: hastPlainText(only),
    language,
    title: extractFenceTitle(meta),
  }
}

function MarkdownAnchor({
  href,
  children,
  node,
}: ComponentPropsWithoutRef<"a"> & ExtraProps) {
  const actions = useContext(MarkdownActionsContext)
  const rawHref = typeof href === "string" ? href.trim() : ""

  if (!rawHref) {
    return <span>{children}</span>
  }

  const citation = parseAssistantCitationHref(rawHref)
  if (citation) {
    const label = assistantCitationLabel(citation)
    const title = citation.comment ? `${citation.text} — ${citation.comment}` : citation.text
    const pillClass =
      "inline-flex max-w-full items-center gap-1 rounded-chip bg-accent px-1.5 py-0.5 align-baseline text-footnote font-medium text-accent transition-colors duration-snap ease-out hover:bg-accent-muted"
    if (actions.hasOpenThread) {
      return (
        <button
          type="button"
          title={title}
          onClick={() => actions.openThread(citation.threadId)}
          className={pillClass}
        >
          <Quote className="size-3 shrink-0" aria-hidden="true" />
          <span className="truncate">“{label}”</span>
        </button>
      )
    }
    return (
      <a href={`/t/${encodeURIComponent(citation.threadId)}`} title={title} className={pillClass}>
        <Quote className="size-3 shrink-0" aria-hidden="true" />
        <span className="truncate">“{label}”</span>
      </a>
    )
  }

  const fileMatch = TOCK_FILE_HREF.exec(rawHref)
  if (fileMatch) {
    const fileId = fileMatch[1]!
    const label = hastPlainText(node).trim() || fileId
    const chipClass =
      "inline-flex max-w-full items-center gap-1 rounded-chip border border-hairline bg-fill-control px-1.5 py-0.5 align-baseline text-footnote font-medium text-primary transition-colors duration-snap ease-out hover:bg-fill-control-hover"
    if (actions.hasOpenFile) {
      return (
        <button type="button" onClick={() => actions.openFile(fileId, label)} className={chipClass}>
          <FileText className="size-3 shrink-0 text-secondary" aria-hidden="true" />
          <span className="truncate">{children}</span>
        </button>
      )
    }
    return (
      <a href={`/api/files/${encodeURIComponent(fileId)}`} target="_blank" rel="noopener noreferrer" className={chipClass}>
        <FileText className="size-3 shrink-0 text-secondary" aria-hidden="true" />
        <span className="truncate">{children}</span>
      </a>
    )
  }

  const threadMatch = TOCK_THREAD_HREF.exec(rawHref)
  if (threadMatch) {
    const threadId = threadMatch[1]!
    const chipClass =
      "inline-flex max-w-full items-center gap-1 rounded-chip border border-hairline bg-fill-control px-1.5 py-0.5 align-baseline text-footnote font-medium text-primary transition-colors duration-snap ease-out hover:bg-fill-control-hover"
    if (actions.hasOpenThread) {
      return (
        <button type="button" onClick={() => actions.openThread(threadId)} className={chipClass}>
          <MessageSquare className="size-3 shrink-0 text-secondary" aria-hidden="true" />
          <span className="truncate">{children}</span>
        </button>
      )
    }
    return (
      <a href={`/t/${encodeURIComponent(threadId)}`} className={chipClass}>
        <MessageSquare className="size-3 shrink-0 text-secondary" aria-hidden="true" />
        <span className="truncate">{children}</span>
      </a>
    )
  }

  if (rawHref.startsWith("#")) {
    return (
      <a
        href={rawHref}
        className="text-accent underline decoration-border-strong underline-offset-2 transition-colors duration-snap hover:decoration-border-accent"
      >
        {children}
      </a>
    )
  }

  const safeExternal = safeHref(rawHref) ?? (MAILTO_RE.test(rawHref) ? rawHref : undefined)
  if (safeExternal) {
    return (
      <a
        href={safeExternal}
        target="_blank"
        rel="noopener noreferrer"
        className="text-accent underline decoration-border-strong underline-offset-2 transition-colors duration-snap hover:decoration-border-accent"
      >
        {children}
      </a>
    )
  }

  const fileLink = parseMarkdownFileLink(rawHref)
  if (fileLink && actions.hasOpenFile) {
    const label = hastPlainText(node).trim() || fileLink.path
    return (
      <button
        type="button"
        onClick={() => actions.openFile(fileLink.path, label)}
        className="inline-flex max-w-full items-center gap-1 rounded-chip border border-hairline bg-fill-control px-1.5 py-0.5 align-baseline text-footnote font-medium text-primary transition-colors duration-snap ease-out hover:bg-fill-control-hover"
      >
        <FileText className="size-3 shrink-0 text-secondary" aria-hidden="true" />
        <span className="truncate">{children}</span>
      </button>
    )
  }

  return <span>{children}</span>
}

function MarkdownTable({ children }: ComponentPropsWithoutRef<"table"> & ExtraProps) {
  return (
    <div className="my-[0.65rem] max-w-full overflow-x-auto rounded-lg border border-hairline bg-fill-card tk-scroll">
      <table>{children}</table>
    </div>
  )
}

function MarkdownMentionChip({
  kind,
  value,
}: {
  readonly kind: MentionKind
  readonly value: string
}) {
  const actions = useContext(MarkdownActionsContext)
  const sessions = useSessions()
  const { data: storedFiles = [] } = useStoredFilesQuery()
  const { data: artifacts = [] } = useArtifactsQuery()

  const baseChip =
    "inline-flex max-w-full items-center gap-1 rounded-chip bg-fill-control px-1.5 py-0.5 align-baseline text-footnote font-medium text-primary transition-colors duration-snap ease-out hover:bg-fill-control-hover"

  if (kind === "file") {
    const parts = fileParts(value)
    const matchedFile = storedFiles.find((f) => f.id === parts.id)
    const matchedArtifact = artifacts.find((a) => a.id === parts.id)
    const label =
      parts.name !== parts.id
        ? parts.name
        : matchedFile?.name ?? matchedArtifact?.title ?? `file-${parts.id.slice(0, 8)}`

    if (actions.hasOpenFile) {
      return (
        <button
          type="button"
          data-slot="context-chip"
          data-mention=""
          data-kind="file"
          data-value={value}
          onClick={() => actions.openFile(parts.id, label)}
          className={cn(baseChip, "cursor-pointer")}
          title={label}
        >
          <FileText className="size-3 shrink-0 text-secondary" aria-hidden="true" />
          <span className="truncate">{label}</span>
        </button>
      )
    }

    return (
      <a
        href={`/api/files/${encodeURIComponent(parts.id)}`}
        target="_blank"
        rel="noopener noreferrer"
        data-slot="context-chip"
        data-mention=""
        data-kind="file"
        data-value={value}
        className={baseChip}
        title={label}
      >
        <FileText className="size-3 shrink-0 text-secondary" aria-hidden="true" />
        <span className="truncate">{label}</span>
      </a>
    )
  }

  if (kind === "channel") {
    const session = sessions.find((s) => s.id === value)
    const label = session ? titleOf(session) : value
    if (actions.hasOpenThread) {
      return (
        <button
          type="button"
          data-slot="context-chip"
          data-mention=""
          data-kind="channel"
          data-value={value}
          onClick={() => actions.openThread(value)}
          className={cn(baseChip, "cursor-pointer")}
          title={`#${label}`}
        >
          <Hash className="size-3 shrink-0 text-secondary" aria-hidden="true" />
          <span className="truncate">{label}</span>
        </button>
      )
    }
    return (
      <a
        href={`/t/${encodeURIComponent(value)}`}
        data-slot="context-chip"
        data-mention=""
        data-kind="channel"
        data-value={value}
        className={baseChip}
      >
        <Hash className="size-3 shrink-0 text-secondary" aria-hidden="true" />
        <span className="truncate">{label}</span>
      </a>
    )
  }

  if (kind === "skill") {
    return (
      <span
        data-slot="context-chip"
        data-mention=""
        data-kind="skill"
        data-value={value}
        className={baseChip}
      >
        <span className="font-mono text-secondary" aria-hidden="true">
          /
        </span>
        <span className="truncate">{value}</span>
      </span>
    )
  }

  const icon =
    kind === "folder" ? (
      <Folder className="size-3 shrink-0 text-secondary" aria-hidden="true" />
    ) : kind === "task" ? (
      <CheckCircle2 className="size-3 shrink-0 text-secondary" aria-hidden="true" />
    ) : kind === "date" ? (
      <Clock className="size-3 shrink-0 text-secondary" aria-hidden="true" />
    ) : kind === "app" ? (
      <Plug className="size-3 shrink-0 text-secondary" aria-hidden="true" />
    ) : (
      <User className="size-3 shrink-0 text-secondary" aria-hidden="true" />
    )

  return (
    <span
      data-slot="context-chip"
      data-mention=""
      data-kind={kind}
      data-value={value}
      className={baseChip}
    >
      {icon}
      <span className="truncate">{value}</span>
    </span>
  )
}

function MarkdownImage({ src, alt, title }: ComponentPropsWithoutRef<"img"> & ExtraProps) {
  const actions = useContext(MarkdownActionsContext)
  const raw = typeof src === "string" ? src.trim() : ""
  const tockFile = TOCK_FILE_HREF.exec(raw)
  const resolved = tockFile ? `/api/files/${encodeURIComponent(tockFile[1]!)}` : safeHref(raw)
  if (!resolved) return null
  return (
    <img
      src={resolved}
      alt={alt ?? ""}
      title={title}
      loading="lazy"
      decoding="async"
      data-markdown-image=""
      onClick={
        actions.hasOpenImage
          ? (event) => {
              if ((event.currentTarget as HTMLElement).closest("a")) return
              event.preventDefault()
              event.stopPropagation()
              actions.openImage(resolved, alt ?? title ?? "Image")
            }
          : undefined
      }
      className={cn(
        "my-2 max-h-[30rem] max-w-full rounded-lg object-contain",
        actions.hasOpenImage && "cursor-zoom-in [a_&]:cursor-pointer",
      )}
    />
  )
}

function makeMarkdownComponents(isStreaming: boolean, withFog: boolean): Components {
  return {
    a: MarkdownAnchor,
    table: MarkdownTable,
    img: MarkdownImage,
    pre({ node, children }) {
      const extracted = extractCodeElement(node)
      if (!extracted) return <pre>{children}</pre>
      return (
        <MarkdownCodeBlock
          code={extracted.code}
          language={extracted.language}
          title={extracted.title}
          isStreaming={isStreaming}
        />
      )
    },
    code({ children, className }) {
      return <code className={className}>{children}</code>
    },
    span(props: ComponentPropsWithoutRef<"span"> & ExtraProps) {
      const data = props as Record<string, unknown>
      const mentionKind = data["data-tk-mention-kind"]
      const mentionValue = data["data-tk-mention-value"]
      if (typeof mentionKind === "string" && typeof mentionValue === "string") {
        return <MarkdownMentionChip kind={mentionKind as MentionKind} value={mentionValue} />
      }
      if (withFog) {
        const totalAttr = data["data-tk-fog-total"]
        if (totalAttr !== undefined) {
          const parsed = Number(totalAttr)
          return <FogTotalReporter total={Number.isFinite(parsed) ? parsed : 0} />
        }
        const startAttr = data["data-tk-fog-start"]
        const textAttr = data["data-tk-fog-text"]
        if (startAttr !== undefined && typeof textAttr === "string") {
          const start = Number(startAttr)
          return <FogTextLeaf start={Number.isFinite(start) ? start : 0} value={textAttr} />
        }
      }
      const { node: _node, ...rest } = props
      return <span {...rest} />
    },
  }
}

const SETTLED_COMPONENTS = makeMarkdownComponents(false, false)
const STREAMING_FOG_COMPONENTS = makeMarkdownComponents(true, true)
const DRAINING_FOG_COMPONENTS = makeMarkdownComponents(false, true)

const SealedMarkdownBlock = memo(function SealedMarkdownBlock({ content }: { readonly content: string }) {
  return (
    <Markdown
      remarkPlugins={REMARK_PLUGINS}
      rehypePlugins={SETTLED_REHYPE_PLUGINS}
      components={SETTLED_COMPONENTS}
      urlTransform={tockUrlTransform}
    >
      {content}
    </Markdown>
  )
})

function TrailingMarkdownBlock({
  content,
  isStreaming,
}: {
  readonly content: string
  readonly isStreaming: boolean
}) {
  return (
    <StreamPlayoutScope isStreaming={isStreaming} initialEstimate={content.length}>
      {(live) =>
        live ? (
          <Markdown
            remarkPlugins={REMARK_PLUGINS}
            rehypePlugins={FOG_REHYPE_PLUGINS}
            components={isStreaming ? STREAMING_FOG_COMPONENTS : DRAINING_FOG_COMPONENTS}
            urlTransform={tockUrlTransform}
          >
            {content}
          </Markdown>
        ) : (
          <SealedMarkdownBlock content={content} />
        )
      }
    </StreamPlayoutScope>
  )
}

function OpenUIFallbackCard({ code, isStreaming }: { readonly code: string; readonly isStreaming: boolean }) {
  const [expanded, setExpanded] = useState(false)
  return (
    <div className="my-2 overflow-hidden rounded-card border border-hairline bg-fill-card">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-start text-footnote font-medium text-primary transition-colors duration-snap hover:bg-fill-card-hover"
      >
        <span className="inline-flex min-w-0 items-center gap-2">
          <Sparkles className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
          <span className="truncate">{isStreaming ? "Generating interactive visual…" : "Interactive visual"}</span>
        </span>
        {expanded ? (
          <ChevronDown className="size-3.5 shrink-0 text-secondary" aria-hidden="true" />
        ) : (
          <ChevronRight className="size-3.5 shrink-0 text-secondary" aria-hidden="true" />
        )}
      </button>
      {expanded ? (
        <div className="border-t border-hairline px-2 pb-1">
          <MarkdownCodeBlock code={code} language="openui" isStreaming={isStreaming} className="my-1.5" />
        </div>
      ) : null}
    </div>
  )
}

function ProseSegment({
  text,
  isStreaming,
}: {
  readonly text: string
  readonly isStreaming: boolean
}) {
  const blocks = useMemo(() => createIncrementalBlockSplitter().push(text), [text])
  if (blocks.length === 0) return null

  const sealed = blocks.slice(0, -1)
  const trailing = blocks[blocks.length - 1] ?? ""

  return (
    <>
      {sealed.map((block, index) => (
        <SealedMarkdownBlock key={index} content={block} />
      ))}
      <TrailingMarkdownBlock key={sealed.length} content={trailing} isStreaming={isStreaming} />
    </>
  )
}

export function ChatMarkdown({
  text,
  isStreaming = false,
  side = "agent",
  className,
  onSend,
  onOpenFile,
  onOpenThread,
  onOpenImage,
  renderOpenUI,
}: ChatMarkdownProps) {
  const callbacksRef = useRef({ onOpenFile, onOpenThread, onOpenImage, onSend })
  useLayoutEffect(() => {
    callbacksRef.current = { onOpenFile, onOpenThread, onOpenImage, onSend }
  })

  const hasOpenFile = Boolean(onOpenFile)
  const hasOpenThread = Boolean(onOpenThread)
  const hasOpenImage = Boolean(onOpenImage)
  const actions = useMemo<MarkdownActionsContextValue>(
    () => ({
      hasOpenFile,
      hasOpenThread,
      hasOpenImage,
      openFile: (fileId, label) => callbacksRef.current.onOpenFile?.(fileId, label),
      openThread: (threadId) => callbacksRef.current.onOpenThread?.(threadId),
      openImage: (src, alt) => callbacksRef.current.onOpenImage?.(src, alt),
    }),
    [hasOpenFile, hasOpenThread, hasOpenImage],
  )

  const segments = useMemo(() => splitOpenUISegments(text, isStreaming), [text, isStreaming])

  if (segments.length === 0) return null

  let openUICount = 0

  return (
    <MarkdownActionsContext value={actions}>
      <div className={cn("chat-markdown", className)} data-side={side}>
        {segments.map((segment, index) => {
          if (segment.kind === "openui") {
            const openUIIndex = openUICount++
            return (
              <div key={`openui-${openUIIndex}`} className="tk-viz-in my-2">
                {renderOpenUI ? (
                  renderOpenUI(segment.code, segment.open, openUIIndex)
                ) : (
                  <OpenUIFallbackCard code={segment.code} isStreaming={segment.open} />
                )}
              </div>
            )
          }

          const segmentStreaming = isStreaming && side !== "me" && index === segments.length - 1
          return <ProseSegment key={`prose-${index}`} text={segment.text} isStreaming={segmentStreaming} />
        })}
      </div>
    </MarkdownActionsContext>
  )
}
