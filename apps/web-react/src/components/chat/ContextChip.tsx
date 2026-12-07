import { formatAttachmentSize, middleTruncateAttachmentName } from "@tock/client/chat/attachmentFormat"
import { fileParts, type MentionKind } from "@tock/protocol"
import {
  CheckCircle2,
  CircleDashed,
  Clock,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Film,
  Folder,
  Globe,
  Hash,
  Image as ImageIcon,
  Plug,
  Presentation,
  Quote,
} from "lucide-react"
import { useState, type MouseEvent, type ReactNode } from "react"
import { Tooltip, TooltipContent, TooltipTrigger } from "~/components/ui/tooltip"
import { cn } from "~/lib/utils"

/**
 * Exact t3code ContextChip class strings (`apps/web/src/components/chat/context-chip.tsx`),
 * driven by `--context-chip-*` variables from `@tock/client/contextChipPalette`.
 */
const CONTEXT_CHIP_BASE =
  "inline-flex max-w-full items-center gap-[0.2em] font-medium leading-[normal] text-(--context-chip-ink) [--context-chip-ink:var(--context-chip-message-ink,var(--context-chip-accent))] [--document-icon-stroke:var(--context-chip-ink)] [&_svg]:block [&_svg]:size-[1em] [&_svg]:shrink-0 [&_svg]:self-center [button&,a&,[data-open]&,[data-mention]&]:cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current rounded-sm disabled:cursor-default"

const CONTEXT_CHIP_KIND = {
  neutral: "[--context-chip-accent:currentColor]",
  image: "[--context-chip-accent:var(--context-chip-image)]",
  video: "[--context-chip-accent:var(--context-chip-video)]",
  file: "[--context-chip-accent:var(--context-chip-file)]",
  mention: "[--context-chip-accent:var(--context-chip-mention)]",
  terminal: "[--context-chip-accent:var(--context-chip-terminal)]",
  skill: "[--context-chip-accent:var(--context-chip-skill)]",
  model: "[--context-chip-accent:var(--context-chip-model)]",
  thread: "[--context-chip-accent:var(--context-chip-thread)]",
  environment: "[--context-chip-accent:var(--context-chip-environment)]",
  citation: "[--context-chip-accent:var(--context-chip-citation)]",
  "doc-pdf":
    "[--context-chip-accent:var(--context-chip-doc-pdf)] [--context-chip-ink:var(--context-chip-message-ink,currentColor)] [--document-icon-stroke:var(--context-chip-message-ink,var(--context-chip-accent))]",
  "doc-word": "[--context-chip-accent:var(--context-chip-doc-word)]",
  "doc-spreadsheet": "[--context-chip-accent:var(--context-chip-doc-spreadsheet)]",
  "doc-slides": "[--context-chip-accent:var(--context-chip-doc-slides)]",
  "doc-epub": "[--context-chip-accent:var(--context-chip-doc-epub)]",
} as const

export type ContextChipKind = keyof typeof CONTEXT_CHIP_KIND

export const CONTEXT_CHIP_STATE_CLASS =
  "data-[state=unresolved]:[--context-chip-accent:currentColor] data-[state=invalid]:[--context-chip-accent:var(--context-chip-invalid,var(--cds-text-danger))] data-[state=invalid]:[--context-chip-ink:var(--context-chip-message-ink,var(--context-chip-accent))]"

export const CONTEXT_CHIP_LABEL_CLASS =
  "block min-w-0 self-baseline overflow-x-clip text-ellipsis whitespace-nowrap underline decoration-transparent decoration-1 underline-offset-[0.2em] transition-colors [:is(button:enabled,a,[data-mention]):hover>&]:decoration-current"

export const contextChipClass = (kind: ContextChipKind = "neutral", extra?: string): string =>
  cn(CONTEXT_CHIP_BASE, CONTEXT_CHIP_KIND[kind], CONTEXT_CHIP_STATE_CLASS, extra)

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|svg|ico|bmp|heic)$/i
const VIDEO_EXT = /\.(mp4|mov|webm|m4v|mkv|avi)$/i
const PDF_EXT = /\.pdf$/i
const WORD_EXT = /\.(docx?|rtf|odt|pages)$/i
const SHEET_EXT = /\.(xlsx?|csv|tsv|ods|numbers)$/i
const SLIDES_EXT = /\.(pptx?|key|odp)$/i
const EPUB_EXT = /\.epub$/i
const CODE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|py|rs|go|java|c|cpp|h|hpp|cs|rb|php|sh|bash|zsh|sql|json|ya?ml|toml|xml|html?|css|scss|md|mdx)$/i

export function documentChipKindForFileName(fileName: string): ContextChipKind | undefined {
  if (PDF_EXT.test(fileName)) return "doc-pdf"
  if (WORD_EXT.test(fileName)) return "doc-word"
  if (SHEET_EXT.test(fileName)) return "doc-spreadsheet"
  if (SLIDES_EXT.test(fileName)) return "doc-slides"
  if (EPUB_EXT.test(fileName)) return "doc-epub"
  return undefined
}

export function chipKindForMention(
  kind: MentionKind | "link" | "citation" | "code",
  label: string,
): ContextChipKind {
  switch (kind) {
    case "file": {
      const doc = documentChipKindForFileName(label)
      if (doc) return doc
      if (IMAGE_EXT.test(label)) return "image"
      if (VIDEO_EXT.test(label)) return "video"
      return "file"
    }
    case "folder":
      return "file"
    case "channel":
    case "task":
      return "thread"
    case "skill":
      return "skill"
    case "helper":
      return "model"
    case "citation":
      return "citation"
    case "link":
    case "code":
      return "neutral"
    default:
      return "mention"
  }
}

export const KNOWN_APPS: Readonly<Record<string, { readonly label: string; readonly note: string; readonly href: string }>> = {
  github: { label: "GitHub", note: "Can read repositories and open pull requests.", href: "https://github.com" },
  notion: { label: "Notion", note: "Can read and write pages you share with Tock.", href: "https://www.notion.so" },
  drive: { label: "Google Drive", note: "Can read the files you pick.", href: "https://drive.google.com" },
}

export const KNOWN_HELPERS: Readonly<Record<string, { readonly label: string; readonly note: string }>> = {
  claude: { label: "Claude", note: "Your agent, in every chat" },
}

export function formatMentionDate(value: string): string {
  const at = new Date(value)
  if (Number.isNaN(at.getTime())) return value
  return `${at.toLocaleDateString("en-US", { weekday: "short" })} ${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")}`
}

export function shortLinkHost(href: string): string {
  try {
    const u = new URL(href)
    const host = u.hostname.replace(/^www\./, "")
    const path = u.pathname === "/" ? "" : u.pathname.replace(/\/$/, "")
    return path ? `${host}${path.length > 22 ? `${path.slice(0, 22)}…` : path}` : host
  } catch {
    return href
  }
}

function FaviconLead({ href }: { readonly href: string }) {
  const [failed, setFailed] = useState(false)
  let host = ""
  try {
    host = new URL(href).hostname.replace(/^www\./, "")
  } catch {
    host = ""
  }
  if (!host || failed) {
    return <Globe className="size-[1em] shrink-0" aria-hidden="true" />
  }
  return (
    <span className="relative inline-grid size-[1em] shrink-0 place-items-center self-center" aria-hidden="true">
      <img
        src={`/api/link/icon?host=${encodeURIComponent(host)}`}
        alt=""
        decoding="async"
        draggable={false}
        onError={() => setFailed(true)}
        className="size-[1em] rounded-xs object-cover"
      />
    </span>
  )
}

function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .map((part) => Array.from(part)[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase()
}

function FileLeadIcon({ name, gone, thumbSrc }: { readonly name: string; readonly gone?: boolean; readonly thumbSrc?: string }) {
  if (gone) return <CircleDashed className="size-[1em] shrink-0" aria-hidden="true" />
  if (IMAGE_EXT.test(name)) {
    if (thumbSrc) {
      return (
        <img
          src={thumbSrc}
          alt=""
          draggable={false}
          decoding="async"
          className="size-[1em] shrink-0 self-center rounded-xs object-cover"
        />
      )
    }
    return <ImageIcon className="size-[1em] shrink-0" aria-hidden="true" />
  }
  if (VIDEO_EXT.test(name)) return <Film className="size-[1em] shrink-0" aria-hidden="true" />
  if (SHEET_EXT.test(name)) return <FileSpreadsheet className="size-[1em] shrink-0" aria-hidden="true" />
  if (SLIDES_EXT.test(name)) return <Presentation className="size-[1em] shrink-0" aria-hidden="true" />
  if (CODE_EXT.test(name)) return <FileCode2 className="size-[1em] shrink-0" aria-hidden="true" />
  return <FileText className="size-[1em] shrink-0" aria-hidden="true" />
}

export interface ContextChipProps {
  readonly kind: MentionKind | "link" | "citation"
  readonly value: string
  readonly label?: string
  readonly sizeBytes?: number
  readonly thumbSrc?: string
  readonly tooltip?: string
  readonly href?: string
  readonly external?: boolean
  readonly gone?: boolean
  readonly selected?: boolean
  readonly suffix?: string
  readonly onClick?: (event: MouseEvent<HTMLElement>) => void
  readonly className?: string
}

export function ContextChip({
  kind,
  value,
  label: explicitLabel,
  sizeBytes,
  thumbSrc,
  tooltip: explicitTooltip,
  href,
  external,
  gone,
  selected,
  suffix,
  onClick,
  className,
}: ContextChipProps) {
  const fileInfo = kind === "file" ? fileParts(value) : null
  const resolvedLabel =
    explicitLabel ??
    (kind === "file" && fileInfo
      ? fileInfo.name !== fileInfo.id
        ? fileInfo.name
        : `file-${fileInfo.id.slice(0, 8)}`
      : kind === "helper"
        ? KNOWN_HELPERS[value]?.label ?? value
        : kind === "app"
          ? KNOWN_APPS[value]?.label ?? value
          : kind === "date"
            ? formatMentionDate(value)
            : kind === "link"
              ? shortLinkHost(value)
              : value)

  const chipKind = chipKindForMention(kind, resolvedLabel)
  const sizeText = sizeBytes && sizeBytes > 0 ? formatAttachmentSize(sizeBytes) : undefined

  const defaultTooltip = gone
    ? `${resolvedLabel} is gone`
    : kind === "file"
      ? sizeText
        ? `${resolvedLabel}\n${sizeText}`
        : resolvedLabel
      : kind === "link"
        ? value
        : kind === "helper"
          ? KNOWN_HELPERS[value]?.note ?? resolvedLabel
          : kind === "app"
            ? KNOWN_APPS[value]?.note ?? resolvedLabel
            : kind === "date"
              ? new Date(value).toLocaleString()
              : kind === "channel"
                ? `#${resolvedLabel}`
                : kind === "skill"
                  ? `/${resolvedLabel}`
                  : resolvedLabel

  const tipText = explicitTooltip ?? defaultTooltip

  let lead: ReactNode
  switch (kind) {
    case "file":
      lead = <FileLeadIcon name={resolvedLabel} gone={gone} thumbSrc={thumbSrc} />
      break
    case "folder":
      lead = <Folder className="size-[1em] shrink-0" aria-hidden="true" />
      break
    case "channel":
      lead = <Hash className="size-[1em] shrink-0" aria-hidden="true" />
      break
    case "task":
      lead = <CheckCircle2 className="size-[1em] shrink-0" aria-hidden="true" />
      break
    case "skill":
      lead = (
        <span className="inline-grid size-[1em] shrink-0 place-items-center font-mono opacity-80" aria-hidden="true">
          /
        </span>
      )
      break
    case "helper":
    case "person":
      lead = (
        <span
          className="inline-grid size-[1em] shrink-0 place-items-center rounded-full bg-context-chip text-[0.6em] font-semibold"
          aria-hidden="true"
        >
          {initialsOf(resolvedLabel)}
        </span>
      )
      break
    case "app":
      lead = <Plug className="size-[1em] shrink-0" aria-hidden="true" />
      break
    case "date":
      lead = <Clock className="size-[1em] shrink-0" aria-hidden="true" />
      break
    case "link":
      lead = <FaviconLead href={value} />
      break
    case "citation":
      lead = <Quote className="size-[1em] shrink-0" aria-hidden="true" />
      break
  }

  const displayName =
    kind === "file" ? middleTruncateAttachmentName(resolvedLabel) : resolvedLabel

  const content = (
    <>
      {lead}
      <span
        data-slot="context-chip-label"
        className={cn(
          CONTEXT_CHIP_LABEL_CLASS,
          kind === "file" && "flex items-baseline gap-[0.33em]",
        )}
      >
        <span className={kind === "file" ? "min-w-0 max-w-72 overflow-x-clip text-ellipsis whitespace-nowrap" : undefined}>
          {kind === "citation" ? `“${displayName}”` : displayName}
        </span>
        {sizeText && <span className="shrink-0 text-3xs text-current opacity-75">{sizeText}</span>}
        {suffix && <span className="shrink-0 text-3xs text-current opacity-75">{suffix}</span>}
      </span>
    </>
  )

  const sharedClass = contextChipClass(
    chipKind,
    cn(
      "align-baseline",
      selected && "bg-context-chip px-1",
      className,
    ),
  )

  const commonAttrs = {
    "data-slot": "context-chip",
    "data-mention": "",
    "data-kind": kind,
    "data-value": value,
    "data-state": gone ? "unresolved" : undefined,
    className: sharedClass,
  }

  const element = onClick ? (
    <button
      type="button"
      {...commonAttrs}
      onClick={onClick}
    >
      {content}
    </button>
  ) : href ? (
    <a
      {...commonAttrs}
      href={href}
      target={external ? "_blank" : undefined}
      rel={external ? "noopener noreferrer" : undefined}
    >
      {content}
    </a>
  ) : (
    <span {...commonAttrs}>{content}</span>
  )

  if (!tipText) return element

  return (
    <Tooltip>
      <TooltipTrigger render={element} />
      <TooltipContent side="top" className="max-w-80 whitespace-pre-wrap break-words">
        {tipText}
      </TooltipContent>
    </Tooltip>
  )
}
