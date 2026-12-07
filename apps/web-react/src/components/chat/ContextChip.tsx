import { formatAttachmentSize, middleTruncateAttachmentName } from "@tock/client/chat/attachmentFormat"
import { fileParts, type MentionKind } from "@tock/protocol"
import {
  CheckCircle2,
  CircleDashed,
  Clock,
  Film,
  Folder,
  Globe,
  Hash,
  Image as ImageIcon,
  Plug,
  Quote,
} from "lucide-react"
import { useState, type MouseEvent, type ReactNode } from "react"
import { PierreEntryIcon, pierreIcons, usePierreIcons } from "~/components/chat/PierreEntryIcon"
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
  // PDF red reads as the invalid state, so only the icon carries it.
  "doc-pdf":
    "[--context-chip-accent:var(--context-chip-doc-pdf)] [--context-chip-ink:var(--context-chip-message-ink,currentColor)] [--document-icon-stroke:var(--context-chip-message-ink,var(--context-chip-accent))]",
  "doc-word": "[--context-chip-accent:var(--context-chip-doc-word)]",
  "doc-spreadsheet": "[--context-chip-accent:var(--context-chip-doc-spreadsheet)]",
  "doc-slides": "[--context-chip-accent:var(--context-chip-doc-slides)]",
  "doc-epub": "[--context-chip-accent:var(--context-chip-doc-epub)]",
} as const

export type ContextChipKind = keyof typeof CONTEXT_CHIP_KIND

/** t3code's chip states: unresolved falls back to the text colour; invalid takes the invalid accent. */
export const CONTEXT_CHIP_STATE_CLASS =
  "data-[state=unresolved]:[--context-chip-accent:currentColor] data-[state=invalid]:[--context-chip-accent:var(--context-chip-invalid,var(--cds-text-danger))] data-[state=invalid]:[--context-chip-ink:var(--context-chip-message-ink,var(--context-chip-accent))]"

export const contextChipStateClass = CONTEXT_CHIP_STATE_CLASS

/**
 * Tock's chip leads, sized to the chip's 1em icon box and selected as t3code's composer chips are.
 */
export const chipLead = {
  slot: "inline-grid size-[1em] flex-none place-items-center self-center",
  avatar: "rounded-full bg-context-chip text-[0.6em] font-semibold",
  thumb: "rounded-sm object-cover",
  slash: "text-secondary",
  favicon: "relative [&>img]:absolute [&>img]:inset-0 [&>img]:size-full [&>img]:rounded-sm [&>svg]:absolute [&>svg]:inset-0",
  selected: "[&.ProseMirror-selectednode]:bg-context-chip [&.ProseMirror-selectednode]:outline-none",
} as const

export const CONTEXT_CHIP_LABEL_CLASS =
  "block min-w-0 self-baseline overflow-x-clip text-ellipsis whitespace-nowrap underline decoration-transparent decoration-1 underline-offset-[0.2em] transition-colors [:is(button:enabled,a,[data-mention]):hover>&]:decoration-current"

export const contextChipLabelClass = CONTEXT_CHIP_LABEL_CLASS

/** t3code:components/contextChipParts.tsx ImageChipButton/FileChipContent's label: middle-truncated name, size and suffix in text-3xs. */
export const FILE_CHIP_LABEL_CLASS = "flex items-baseline gap-[0.33em]"
export const FILE_CHIP_NAME_CLASS = "min-w-0 max-w-72 overflow-x-clip text-ellipsis whitespace-nowrap"
export const FILE_CHIP_SIZE_CLASS = "shrink-0 text-3xs text-current"

export const contextChipClass = (kind: ContextChipKind = "neutral", extra?: string): string =>
  cn(CONTEXT_CHIP_BASE, CONTEXT_CHIP_KIND[kind], CONTEXT_CHIP_STATE_CLASS, extra)

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|bmp|heic|heif)$/i
const VIDEO_EXT = /\.(mp4|mov|webm|m4v|mkv|avi)$/i
const PDF_EXT = /\.pdf$/i
const WORD_EXT = /\.(docx?|rtf|odt|pages)$/i
const SHEET_EXT = /\.(xlsx?|csv|tsv|ods|numbers)$/i
const SLIDES_EXT = /\.(pptx?|key|odp)$/i
const EPUB_EXT = /\.epub$/i

export function documentChipKindForFileName(fileName: string): ContextChipKind | undefined {
  const fromPierre = pierreIcons()?.documentChipKindForFileName(fileName) as
    | Extract<ContextChipKind, `doc-${string}`>
    | undefined
  if (fromPierre) return fromPierre
  if (PDF_EXT.test(fileName)) return "doc-pdf"
  if (WORD_EXT.test(fileName)) return "doc-word"
  if (SHEET_EXT.test(fileName)) return "doc-spreadsheet"
  if (SLIDES_EXT.test(fileName)) return "doc-slides"
  if (EPUB_EXT.test(fileName)) return "doc-epub"
  return undefined
}

export const documentChipKind = documentChipKindForFileName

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
  const bare = href.replace(/^https?:\/\//i, "").replace(/^www\./, "").replace(/\/$/, "")
  return bare.length > 26 ? `${bare.slice(0, 26).replace(/[./-]+$/, "")}…` : bare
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
    <span className={cn(chipLead.slot, chipLead.favicon)} aria-hidden="true">
      <Globe data-fav-glyph="" className="size-[1em] shrink-0" />
      <img
        src={`/api/link/icon?host=${encodeURIComponent(host)}`}
        alt=""
        decoding="async"
        draggable={false}
        onLoad={(event) => {
          event.currentTarget.parentElement?.querySelector<SVGElement>("[data-fav-glyph]")?.style.setProperty("opacity", "0")
        }}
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
  return (
    <span className={chipLead.slot} data-lead="pierre" aria-hidden="true">
      <PierreEntryIcon pathValue={name} kind="file" className="size-[1em]" />
    </span>
  )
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
  readonly invalid?: boolean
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
  invalid,
  selected,
  suffix,
  onClick,
  className,
}: ContextChipProps) {
  usePierreIcons()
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
        <span className={cn(chipLead.slot, chipLead.slash)} aria-hidden="true">
          /
        </span>
      )
      break
    case "helper":
    case "person":
      lead = (
        <span className={cn(chipLead.slot, chipLead.avatar)} aria-hidden="true">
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
          kind === "file" && FILE_CHIP_LABEL_CLASS,
        )}
      >
        <span className={kind === "file" ? FILE_CHIP_NAME_CLASS : undefined}>
          {kind === "citation" ? `“${displayName}”` : displayName}
        </span>
        {sizeText && <span className={FILE_CHIP_SIZE_CLASS}>{sizeText}</span>}
        {kind === "file" ? (
          <span className="text-3xs text-current empty:hidden" data-slot="context-chip-suffix">
            {suffix ?? ""}
          </span>
        ) : suffix ? (
          <span className="text-3xs text-current" data-slot="context-chip-suffix">
            {suffix}
          </span>
        ) : null}
      </span>
    </>
  )

  const sharedClass = contextChipClass(
    chipKind,
    cn(
      "align-baseline",
      chipLead.selected,
      selected && "bg-context-chip px-1",
      className,
    ),
  )

  const commonAttrs = {
    "data-slot": "context-chip",
    "data-mention": "",
    "data-kind": kind,
    "data-value": value,
    ...(kind === "file" ? { "data-label": resolvedLabel } : {}),
    "data-state": gone ? "unresolved" : invalid ? "invalid" : undefined,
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
