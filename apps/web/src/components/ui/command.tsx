import type { JSX } from "@solidjs/web"
import { For, omit, Show, type ComponentProps } from "solid-js"
import * as C from "@ui-sdk/solid/command"
import * as D from "@ui-sdk/solid/dialog"
import { formatShortcut } from "@ui-sdk/solid/shortcuts"
import { DIALOG_BACKDROP_CLASS, DIALOG_POPUP_CLASS } from "./dialog-styles"
import { ScrollArea } from "./scroll-area"
import { cn } from "~/lib/utils"

/**
 * The command palette, t3code's (t3code:apps/web/src/components/ui/command.tsx, autocomplete.tsx, input.tsx, kbd.tsx,
 * CommandPaletteResults.tsx, CommandPaletteContent.tsx @f0a25747): its borderless lg search input with the start addon,
 * the list padded 8px, autocomplete rows (min-h-7, text-body, foreground 9% highlight) with a 20px icon slot, title,
 * muted timestamp and a shortcut label, muted group labels, and the tinted footer of Kbd hints. ui-sdk Command owns
 * filtering, highlight and keyboard. The sheet itself is Duet's search dialog (screen 22): 672px wide on the popover
 * surface, the field over a hairline, rows 12px in on an 8px radius that take the selected fill when highlighted.
 */
export const { CommandGroup } = C

/**
 * t3code's CommandDialogPopup: the dialog backdrop, then the popup at max-h-105 max-w-xl. Its CommandDialogViewport
 * (flex-col items-center px-4, 4vh then 10vh from the top on sm and up) has no element of its own, because ui-sdk puts
 * the popup in the top layer; its placement is the popup's.
 */
export function CommandDialogPopup(props: Omit<ComponentProps<typeof D.DialogContent>, "class" | "children"> & { class?: string; children?: JSX.Element }) {
  return (
    <>
      <D.DialogBackdrop class={cn(DIALOG_BACKDROP_CLASS, "data-closed:pointer-events-none")} />
      <D.DialogContent
        initialFocus="input"
        {...(props as object)}
        class={cn(
          DIALOG_POPUP_CLASS,
          "pointer-events-auto max-w-168 rounded-[calc(var(--cds-radius)+var(--spacing)*1.5)] text-primary data-closed:pointer-events-none",
          "fixed inset-x-0 top-[max(--spacing(4),16vh)] bottom-auto z-50 mx-auto my-0 w-[calc(100%-2rem)] max-h-[min(--spacing(105),calc(100%-2*max(--spacing(4),16vh)))]",
          props.class,
        )}
      >
        {props.children}
      </D.DialogContent>
    </>
  )
}

export function Command(props: ComponentProps<typeof C.Command>) {
  return <C.Command {...omit(props, "class")} class="flex min-h-0 flex-1 flex-col" />
}

/** The search field. With an `icon` it sits at the start, and an optional `badge` sits before the text input. */
export function CommandInput(props: ComponentProps<typeof C.CommandInput> & { icon?: JSX.Element; badge?: JSX.Element }) {
  return (
    <div class="flex-none border-b border-line">
      <span data-slot="input-control" class="relative inline-flex w-full items-center text-base text-primary pointer-fine:text-body">
        <Show when={props.icon}>
          <span data-slot="autocomplete-start-addon" class="pointer-events-none ms-4 flex shrink-0 items-center text-secondary [&_svg:not([class*='size-'])]:size-4" aria-hidden="true">
            {props.icon}
          </span>
        </Show>
        <Show when={props.badge}>
          <span class="ms-2 flex shrink-0 items-center">{props.badge}</span>
        </Show>
        <C.CommandInput
          {...omit(props, "icon", "badge", "class")}
          data-slot="autocomplete-input"
          class={cn("h-11 w-full min-w-0 flex-1 bg-transparent px-4 outline-none placeholder:text-muted", (props.icon || props.badge) && "ps-2.5")}
        />
      </span>
    </div>
  )
}
/** The listbox, in a ScrollArea capped at Duet's list height; it leaves the layout while the empty message shows. */
export function CommandList(props: ComponentProps<typeof C.CommandList>) {
  return (
    <ScrollArea class="h-auto max-h-[min(24rem,60vh)] flex-1 [[data-slot=command-empty][data-empty]~&]:hidden" viewportClass="scroll-py-2 overflow-x-hidden [scrollbar-gutter:stable]">
      <C.CommandList {...omit(props, "class")} class="p-2" />
    </ScrollArea>
  )
}
/** Shown while nothing matches. It sits beside the list, never inside it: a listbox holds only options and groups. */
export function CommandEmpty(props: ComponentProps<typeof C.CommandEmpty>) {
  return <C.CommandEmpty {...omit(props, "class")} class="py-10 text-center text-body text-secondary empty:hidden" />
}
/** The polite live region for loading and result counts: heard, not seen. */
export function CommandStatus(props: ComponentProps<typeof C.CommandStatus>) {
  return <C.CommandStatus {...omit(props, "class")} class="sr-only" />
}
export function CommandGroupLabel(props: ComponentProps<typeof C.CommandGroupLabel>) {
  return <C.CommandGroupLabel {...omit(props, "class")} data-slot="command-group-label" class="px-3 pt-2 pb-1 text-footnote font-medium text-muted" />
}
export function CommandItem(props: ComponentProps<typeof C.CommandItem>) {
  return (
    <C.CommandItem
      {...omit(props, "class")}
      data-slot="command-item"
      class="flex min-h-9 cursor-default select-none items-center gap-xs rounded-lg px-3 py-2 text-base text-primary outline-none data-disabled:pointer-events-none data-disabled:opacity-disabled pointer-fine:text-body [&_svg:not([class*='text-'])]:text-secondary data-highlighted:bg-fill-ghost-selected"
    />
  )
}

/** t3code's CommandPaletteTitleIcon: a 20px slot the row's icon sits in. */
export function CommandItemIcon(props: { class?: string; children: JSX.Element }) {
  return <span class={"flex h-5 shrink-0 items-center self-start pt-0.5" + (props.class ? " " + props.class : "")}>{props.children}</span>
}
/** The row title, t3code's single-line title span. */
export function CommandItemTitle(props: { dir?: "ltr" | "rtl" | "auto"; children: JSX.Element }) {
  return (
    <span class="flex min-w-0 flex-1 items-center gap-1.5 text-body text-primary">
      <span class="truncate" dir={props.dir}>{props.children}</span>
    </span>
  )
}
/** t3code's timestamp column. */
export function CommandItemTime(props: { children: JSX.Element }) {
  return <span class="min-w-12 shrink-0 text-right text-caption tabular-nums text-secondary">{props.children}</span>
}
/** t3code's CommandShortcut: the shortcut as text, not key caps, written for this platform (⌘K or Ctrl+K). */
export function CommandShortcut(props: { keys: string }) {
  return <kbd data-slot="command-shortcut" class="ms-auto font-medium font-sans text-secondary text-caption">{formatShortcut(props.keys)}</kbd>
}

/** Key caps, t3code's Kbd and KbdGroup. */
function Kbd(props: { children: JSX.Element }) {
  return (
    <kbd data-slot="kbd" class="pointer-events-none inline-flex h-5 min-w-5 select-none items-center justify-center gap-1 rounded-sm px-1 font-medium font-sans text-secondary text-caption [&_svg:not([class*='size-'])]:size-3">
      {props.children}
    </kbd>
  )
}
export function Keys(props: { keys: readonly string[] }) {
  return (
    <span data-slot="kbd-group" class="inline-flex items-center gap-1">
      <For each={props.keys} keyed={false}>{(key) => <Kbd>{key()}</Kbd>}</For>
    </span>
  )
}

/** The palette's footer, t3code's CommandFooter with its KbdGroup hints. */
export function CommandFoot(props: { hints: readonly [readonly string[], string][] }) {
  return (
    <div
      data-slot="command-footer"
      class="relative flex flex-none items-center justify-between gap-2 rounded-b-[calc(var(--cds-radius)+var(--spacing)*1.5)] bg-neutral px-(--command-content-inset) py-2.5 font-medium text-body text-secondary [&_[data-slot=kbd-group]]:font-sans [&_[data-slot=kbd]]:bg-fill-ghost-hover [&_[data-slot=kbd]]:text-primary [&_[data-slot=kbd]]:ring-0"
      aria-hidden="true"
    >
      <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
        <For each={props.hints} keyed={false}>
          {(hint) => (
            <span data-slot="kbd-group" class="inline-flex items-center gap-1">
              <For each={hint()[0]} keyed={false}>{(key) => <Kbd>{key()}</Kbd>}</For>
              <span>{hint()[1]}</span>
            </span>
          )}
        </For>
      </div>
    </div>
  )
}
