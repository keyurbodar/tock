import type { ComponentProps } from "solid-js"
import type { JSX } from "@solidjs/web"
import { For } from "solid-js"
import * as C from "@ui-sdk/solid/command"

/**
 * The command palette, t3code's (t3code:apps/web/src/components/ui/command.tsx, autocomplete.tsx, kbd.tsx @f0a25747):
 * the borderless search row in the dialog glass, autocomplete rows at min-h-7 that highlight at foreground 9%, muted
 * group labels and the tinted footer of key hints. ui-sdk Command owns filtering, highlight and keyboard.
 */
export const { CommandGroup } = C

export function Command(props: ComponentProps<typeof C.Command>) {
  return <C.Command {...props} class="flex min-h-0 flex-1 flex-col" />
}

export function CommandInput(props: ComponentProps<typeof C.CommandInput> & { icon?: JSX.Element }) {
  return (
    <div class="flex flex-none items-center gap-2 px-(--command-shell-inset) py-1.5">
      <span class="flex translate-x-0.5 items-center ps-[calc(var(--command-shell-inset)+0.0625rem)] text-icon-muted [&_svg:not([class*='size-'])]:size-4">{props.icon}</span>
      <C.CommandInput {...props} class="h-9 min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-placeholder sm:h-8 sm:text-sm" />
    </div>
  )
}
export function CommandList(props: ComponentProps<typeof C.CommandList>) {
  return <C.CommandList {...props} class="min-h-0 flex-1 overflow-y-auto not-empty:scroll-py-2 not-empty:p-2" />
}
export function CommandEmpty(props: ComponentProps<typeof C.CommandEmpty>) {
  return <C.CommandEmpty {...props} class="empty:hidden not-empty:p-2 text-center text-base text-muted-foreground sm:text-sm" />
}
export function CommandGroupLabel(props: ComponentProps<typeof C.CommandGroupLabel>) {
  return <C.CommandGroupLabel {...props} class="px-2 py-1.5 font-medium text-muted-foreground text-xs" />
}
export function CommandItem(props: ComponentProps<typeof C.CommandItem>) {
  return (
    <C.CommandItem
      {...props}
      class="flex min-h-8 cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 text-base outline-none data-disabled:pointer-events-none data-disabled:opacity-64 sm:min-h-7 sm:text-sm [&_svg:not([class*='text-'])]:text-muted-foreground data-selected:bg-foreground/[0.06] data-highlighted:bg-foreground/[0.09] data-highlighted:text-foreground"
    />
  )
}

/** Key caps, t3code's Kbd. */
export function Keys(props: { keys: readonly string[] }) {
  return (
    <span data-slot="kbd-group" class="inline-flex items-center gap-1">
      <For each={props.keys} keyed={false}>
        {(key) => (
          <kbd data-slot="kbd" class="pointer-events-none inline-flex h-5 min-w-5 select-none items-center justify-center gap-1 rounded px-1 font-medium font-sans text-muted-foreground text-xs [&_svg:not([class*='size-'])]:size-3">
            {key()}
          </kbd>
        )}
      </For>
    </span>
  )
}

/** The palette's footer, t3code's CommandFooter. */
export function CommandFoot(props: { hints: readonly [readonly string[], string][] }) {
  return (
    <div
      data-slot="command-footer"
      class="relative flex flex-none items-center gap-4 border-t border-foreground/[0.07] bg-foreground/[0.025] px-(--command-content-inset) py-2.5 font-medium text-sm text-muted-foreground [&_[data-slot=kbd-group]]:font-sans [&_[data-slot=kbd]]:bg-foreground/[0.08] [&_[data-slot=kbd]]:text-foreground [&_[data-slot=kbd]]:ring-0"
      aria-hidden="true"
    >
      <For each={props.hints} keyed={false}>
        {(hint) => (
          <span class="inline-flex items-center gap-1.5">
            <Keys keys={hint()[0]} /> {hint()[1]}
          </span>
        )}
      </For>
    </div>
  )
}
