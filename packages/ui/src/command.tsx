import type { ComponentProps } from "solid-js"
import type { JSX } from "@solidjs/web"
import { For } from "solid-js"
import * as C from "@ui-sdk/solid/command"

/**
 * The command list, Capy's palette (CDS Components · Command Palette, measured): a 44px search row at 13px, groups under
 * 28px 12px labels, 40px rows that highlight on the popover-hover ground, a 40px foot of key hints. ui-sdk Command owns
 * filtering, highlight and keyboard.
 */
export const { Command, CommandGroup } = C

export function CommandInput(props: ComponentProps<typeof C.CommandInput> & { icon?: JSX.Element }) {
  return (
    <div class="flex h-11 flex-none items-center gap-2 border-b border-border-1 px-4 text-muted-foreground-2">
      {props.icon}
      <C.CommandInput {...props} class="h-full min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground-2" />
    </div>
  )
}
export function CommandList(props: ComponentProps<typeof C.CommandList>) {
  return <C.CommandList {...props} class="max-h-[min(var(--container-sm),60vh)] min-h-0 overflow-y-auto p-1.5" />
}
export function CommandEmpty(props: ComponentProps<typeof C.CommandEmpty>) {
  return <C.CommandEmpty {...props} class="px-4 py-6 text-center text-sm text-muted-foreground-2 empty:hidden" />
}
export function CommandGroupLabel(props: ComponentProps<typeof C.CommandGroupLabel>) {
  return <C.CommandGroupLabel {...props} class="flex h-7 items-center px-2.5 text-xs text-muted-foreground-2" />
}
export function CommandItem(props: ComponentProps<typeof C.CommandItem>) {
  return <C.CommandItem {...props} class="flex h-palette-row min-w-0 cursor-default items-center gap-3 rounded-md px-2.5 text-sm text-foreground outline-none select-none data-disabled:opacity-50 data-highlighted:bg-popover-hover" />
}

/** Key caps for hints and shortcuts (CDS Primitives · Kbd). */
export function Keys(props: { keys: readonly string[] }) {
  return (
    <span class="inline-flex gap-0.5">
      <For each={props.keys} keyed={false}>
        {(key) => <kbd class="inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-sm bg-secondary px-1 font-sans text-2xs text-muted-foreground-1">{key()}</kbd>}
      </For>
    </span>
  )
}

/** The palette's foot: key hints, 40px, hairline above. */
export function CommandFoot(props: { hints: readonly [readonly string[], string][] }) {
  return (
    <div class="flex h-10 flex-none items-center gap-4 border-t border-border-1 px-4 text-xs text-muted-foreground-2" aria-hidden="true">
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
