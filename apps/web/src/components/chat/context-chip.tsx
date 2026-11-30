/**
 * t3code:apps/web/src/components/ContextChip.tsx: the class strings of an inline chip (a citation, a file, a thread),
 * its label and its small action button, verbatim. Tock draws composer chips as editor nodes, so it takes the classes.
 */
const contextChipBase =
  "inline-flex max-w-full items-center gap-[0.2em] font-medium leading-[normal] text-(--context-chip-ink) [--context-chip-ink:var(--context-chip-message-ink,var(--context-chip-accent))] [--document-icon-stroke:var(--context-chip-ink)] [&_svg]:block [&_svg]:size-[1em] [&_svg]:shrink-0 [&_svg]:self-center [button&,a&,[data-popup-open]&]:cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current rounded-sm disabled:cursor-default"

const contextChipKind = {
  neutral: "[--context-chip-accent:currentColor]",
  file: "[--context-chip-accent:var(--context-chip-file)]",
  mention: "[--context-chip-accent:var(--context-chip-mention)]",
  skill: "[--context-chip-accent:var(--context-chip-skill)]",
  thread: "[--context-chip-accent:var(--context-chip-thread)]",
  citation: "[--context-chip-accent:var(--context-chip-citation)]",
} as const

/** t3code's chip states: unresolved (a chip whose target is gone) falls back to the text colour. */
export const contextChipStateClass = "data-[state=unresolved]:[--context-chip-accent:currentColor]"

/**
 * Tock's chip leads, which t3code's chips have no counterpart for (an avatar letter, a picture, a skill's slash, a site's
 * favicon), sized to the chip's 1em icon box and selected as t3code's composer chips are.
 */
export const chipLead = {
  slot: "inline-grid size-[1em] flex-none place-items-center self-center",
  avatar: "rounded-full bg-muted text-[0.6em] font-semibold text-foreground",
  thumb: "rounded-xs object-cover",
  slash: "text-muted-foreground",
  favicon: "relative [&>img]:absolute [&>img]:inset-0 [&>img]:size-full [&>img]:rounded-xs [&>svg]:absolute [&>svg]:inset-0",
  selected: "[&.ProseMirror-selectednode]:bg-accent [&.ProseMirror-selectednode]:outline-none",
} as const

export type ContextChipKind = keyof typeof contextChipKind

export const contextChipClass = (kind: ContextChipKind = "neutral", extra?: string) => contextChipBase + " " + contextChipKind[kind] + (extra ? " " + extra : "")

export const contextChipLabelClass =
  "block min-w-0 self-baseline overflow-x-clip text-ellipsis whitespace-nowrap underline decoration-transparent decoration-1 underline-offset-[0.2em] transition-colors motion-reduce:transition-none [:is(button:enabled,a):hover>&]:decoration-current"

export const contextChipActionClass =
  "ml-[0.17em] inline-flex size-[1em] shrink-0 cursor-pointer items-center justify-center rounded-sm text-current transition-colors hover:bg-(--context-chip-accent,var(--color-foreground))/17 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none [&_svg]:size-[0.85em]"

const svgIcon = (name: string, cls: string) => ["http://www.w3.org/2000/svg svg", { class: `tds-icon ${cls}`, "aria-hidden": "true" }, ["http://www.w3.org/2000/svg use", { href: `#i-${name}` }]] as const

/**
 * t3code's AssistantCitationChip in the composer as an editor DOM spec: the quote mark and the label as its source link,
 * then the pencil that opens the comment editor.
 */
export const citationChipSpec = (href: string, label: string, commented: boolean) =>
  [
    "span",
    { class: contextChipClass("citation"), "data-slot": "context-chip", "data-assistant-citation-chip": "true", "data-href": href, contenteditable: "false" },
    ["span", { class: "inline-flex min-w-0 items-center gap-[0.2em] self-baseline text-inherit no-underline rounded-sm", "aria-label": `View cited assistant text: ${label}`, "data-citation-source-link": "true" }, svgIcon("quotes", "!size-[1em]"), ["span", { class: contextChipLabelClass + " max-w-[16em]", "data-slot": "context-chip-label", dir: "auto" }, label]],
    ["button", { type: "button", class: contextChipActionClass, "data-slot": "context-chip-action", "data-citation-comment-trigger": "true", "aria-label": commented ? "Edit citation comment" : "Add comment to citation" }, svgIcon("pencil-simple", "!size-[0.85em]")],
  ] as const
