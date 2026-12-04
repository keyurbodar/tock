import { pierreIcons } from "~/components/chat/PierreEntryIcon"
import { cn } from "~/lib/utils"

/**
 * t3code:apps/web/src/components/ContextChip.tsx: the class strings of an inline chip (a citation, a file, a thread),
 * its label and its small action button, verbatim. Tock draws composer chips as editor nodes, so it takes the classes.
 */
const contextChipBase =
  "inline-flex max-w-full items-center gap-[0.2em] font-medium leading-[normal] text-(--context-chip-ink) [--context-chip-ink:var(--context-chip-message-ink,var(--context-chip-accent))] [--document-icon-stroke:var(--context-chip-ink)] [&_svg]:block [&_svg]:size-[1em] [&_svg]:shrink-0 [&_svg]:self-center [button&,a&,[data-popup-open]&,[data-mention]&]:cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current rounded-sm disabled:cursor-default"

const contextChipKind = {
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

/** t3code's chip states: unresolved falls back to the text colour; invalid takes the invalid accent. */
export const contextChipStateClass =
  "data-[state=unresolved]:[--context-chip-accent:currentColor] data-[state=invalid]:[--context-chip-accent:var(--context-chip-invalid,var(--destructive-foreground))] data-[state=invalid]:[--context-chip-ink:var(--context-chip-message-ink,var(--context-chip-accent))]"

/**
 * Tock's chip leads, which t3code's chips have no counterpart for (an avatar letter, a picture, a skill's slash, a site's
 * favicon), sized to the chip's 1em icon box and selected as t3code's composer chips are.
 */
export const chipLead = {
  slot: "inline-grid size-[1em] flex-none place-items-center self-center",
  avatar: "rounded-full bg-(--context-chip-accent)/17 text-[0.6em] font-semibold",
  thumb: "rounded-sm object-cover",
  slash: "text-muted-foreground",
  favicon: "relative [&>img]:absolute [&>img]:inset-0 [&>img]:size-full [&>img]:rounded-sm [&>svg]:absolute [&>svg]:inset-0",
  selected: "[&.ProseMirror-selectednode]:bg-(--context-chip-accent,var(--color-foreground))/17 [&.ProseMirror-selectednode]:outline-none",
} as const

/** t3code's documentChipKindForFileName (t3code:apps/web/src/pierre-icons.ts): a file whose Pierre icon is a document takes that document's hue; until the icons load a file chip keeps the file hue. */
export function documentChipKind(fileName: string): ContextChipKind | undefined {
  return pierreIcons()?.documentChipKindForFileName(fileName) as Extract<ContextChipKind, `doc-${string}`> | undefined
}

export type ContextChipKind = keyof typeof contextChipKind

export const contextChipClass = (kind: ContextChipKind = "neutral", extra?: string) => cn(contextChipBase, contextChipKind[kind], extra)

export const contextChipLabelClass =
  "block min-w-0 self-baseline overflow-x-clip text-ellipsis whitespace-nowrap underline decoration-transparent decoration-1 underline-offset-[0.2em] transition-colors motion-reduce:transition-none [:is(button:enabled,a,[data-mention]):hover>&]:decoration-current"
