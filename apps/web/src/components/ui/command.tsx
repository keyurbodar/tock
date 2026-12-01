import type { ComponentProps } from "solid-js"
import type { JSX } from "@solidjs/web"
import { For } from "solid-js"
import * as C from "@ui-sdk/solid/command"
import * as D from "@ui-sdk/solid/dialog"
import { DIALOG_BACKDROP_CLASS, DIALOG_POPUP_CLASS } from "./dialog-styles"
import { cn } from "~/lib/utils"

/**
 * The command palette, t3code's (t3code:apps/web/src/components/ui/command.tsx, autocomplete.tsx, input.tsx, kbd.tsx,
 * CommandPaletteResults.tsx, CommandPaletteContent.tsx @f0a25747): its borderless lg search input with the start addon,
 * the list padded 8px, autocomplete rows (min-h-7, text-sm, foreground 9% highlight) with a 20px icon slot, title,
 * muted timestamp and a shortcut label, muted group labels, and the tinted footer of Kbd hints. ui-sdk Command owns
 * filtering, highlight and keyboard.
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
      <D.DialogBackdrop class={cn(DIALOG_BACKDROP_CLASS, "data-ending-style:pointer-events-none")} />
      <D.DialogContent
        container={document.body}
        initialFocus="input"
        {...(props as object)}
        class={cn(
          DIALOG_POPUP_CLASS,
          "pointer-events-auto max-h-105 max-w-xl text-foreground data-ending-style:pointer-events-none",
          "fixed inset-x-0 top-[max(--spacing(4),4vh)] bottom-auto z-50 mx-auto my-0 w-[calc(100%-2rem)] max-h-[min(--spacing(105),calc(100%-2*max(--spacing(4),4vh)))] sm:top-[10vh] sm:max-h-[min(--spacing(105),80vh)]",
          props.class,
        )}
      >
        {props.children}
      </D.DialogContent>
    </>
  )
}

export function Command(props: ComponentProps<typeof C.Command>) {
  return <C.Command {...props} class="flex min-h-0 flex-1 flex-col" />
}

export function CommandInput(props: ComponentProps<typeof C.CommandInput> & { icon?: JSX.Element }) {
  return (
    <div class="flex-none px-(--command-shell-inset) py-1.5">
      <span data-slot="input-control" data-size="lg" class="relative inline-flex w-full rounded-lg text-base text-foreground sm:text-sm">
        <span data-slot="autocomplete-start-addon" class="pointer-events-none absolute inset-y-0 start-px z-10 flex items-center ps-[calc(var(--command-shell-inset)+0.0625rem)] opacity-80 [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4">
          <span class="flex translate-x-0.5 items-center text-icon-muted">{props.icon}</span>
        </span>
        <C.CommandInput
          {...props}
          data-slot="autocomplete-input"
          class="h-9.5 w-full min-w-0 rounded-[inherit] bg-transparent ps-9 pe-[calc(--spacing(3)-1px)] leading-9.5 outline-none placeholder:text-placeholder sm:h-8.5 sm:ps-[calc(var(--command-shell-inset)+1.5rem)] sm:leading-8.5"
        />
      </span>
    </div>
  )
}
export function CommandList(props: ComponentProps<typeof C.CommandList>) {
  return <C.CommandList {...props} class="min-h-0 flex-1 scroll-py-6 overflow-x-hidden overflow-y-auto overscroll-y-contain px-2 py-2" />
}
export function CommandEmpty(props: ComponentProps<typeof C.CommandEmpty>) {
  return <C.CommandEmpty {...props} class="py-10 text-center text-sm text-muted-foreground empty:hidden" />
}
export function CommandGroupLabel(props: ComponentProps<typeof C.CommandGroupLabel>) {
  return <C.CommandGroupLabel {...props} data-slot="command-group-label" class="px-2 py-1.5 font-medium text-muted-foreground text-xs" />
}
export function CommandItem(props: ComponentProps<typeof C.CommandItem>) {
  return (
    <C.CommandItem
      {...props}
      data-slot="command-item"
      class="flex min-h-8 cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 text-base outline-none data-disabled:pointer-events-none data-disabled:opacity-64 sm:min-h-7 sm:text-sm [&_svg:not([class*='text-'])]:text-muted-foreground data-selected:bg-foreground/[0.06] data-highlighted:bg-foreground/[0.09] data-highlighted:text-foreground"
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
    <span class="flex min-w-0 flex-1 items-center gap-1.5 text-sm text-foreground">
      <span class="truncate" dir={props.dir}>{props.children}</span>
    </span>
  )
}
/** t3code's timestamp column. */
export function CommandItemTime(props: { children: JSX.Element }) {
  return <span class="min-w-12 shrink-0 text-right text-xs tabular-nums text-muted-foreground/70">{props.children}</span>
}
/** t3code's CommandShortcut: the shortcut as text, not key caps. */
export function CommandShortcut(props: { keys: readonly string[] }) {
  const symbols = () => props.keys.every((key) => key.length === 1)
  return <kbd data-slot="command-shortcut" class="ms-auto font-medium font-sans text-secondary-label text-xs tracking-widest">{props.keys.join(symbols() ? "" : "+")}</kbd>
}

/** Key caps, t3code's Kbd and KbdGroup. */
export function Kbd(props: { children: JSX.Element }) {
  return (
    <kbd data-slot="kbd" class="pointer-events-none inline-flex h-5 min-w-5 select-none items-center justify-center gap-1 rounded px-1 font-medium font-sans text-muted-foreground text-xs [&_svg:not([class*='size-'])]:size-3">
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
      class="relative flex flex-none items-center justify-between gap-2 rounded-b-[calc(var(--radius-2xl)-1px)] border-t border-foreground/[0.07] bg-foreground/[0.025] px-(--command-content-inset) py-2.5 font-medium text-sm text-muted-foreground [&_[data-slot=kbd-group]]:font-sans [&_[data-slot=kbd]]:bg-foreground/[0.08] [&_[data-slot=kbd]]:text-foreground [&_[data-slot=kbd]]:ring-0"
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
