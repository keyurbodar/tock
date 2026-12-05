import { For } from "solid-js"
import {
  Select as BaseSelect,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectItemText,
  SelectList,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/solid/select"
import { Icon } from "~/components/ui/icon"
import { cn } from "~/lib/utils"

export interface SelectOption {
  readonly label: string
  readonly value: string
  readonly detail?: string
}

export function Select(props: {
  value: string
  options: readonly SelectOption[]
  placeholder?: string
  disabled?: boolean
  label: string
  onValueChange: (value: string) => void
  class?: string
}) {
  return (
    <BaseSelect
      value={props.value || undefined}
      disabled={props.disabled}
      onValueChange={(next) => {
        if (typeof next === "string") props.onValueChange(next)
      }}
    >
      <SelectTrigger
        aria-label={props.label}
        class={cn(
          "hit-coarse relative flex h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-6 bg-control px-2.5 text-base text-fg shadow-xs transition-colors duration-(--speed-feedback) ease-out-quint outline-none hover:bg-control-hover focus-visible:ring-2 focus-visible:ring-focus disabled:pointer-events-none disabled:opacity-64 pointer-fine:text-sm",
          props.class,
        )}
      >
        <SelectValue placeholder={props.placeholder ?? "Choose…"} class="truncate data-placeholder:text-fg-muted" />
        <Icon name="caret-down" class="size-3.5 shrink-0 text-fg-muted" />
      </SelectTrigger>
      <SelectContent
        container={document.body}
        side="bottom"
        align="start"
        sideOffset={4}
        class="glass-menu z-[130] max-h-(--available-height) min-w-44 rounded-8 p-1 shadow-high outline-none"
      >
        <SelectList class="flex max-h-60 flex-col gap-0.5 overflow-y-auto">
          <For each={props.options}>
            {(opt) => (
              <SelectItem
                value={opt.value}
                label={opt.label}
                class="hit-coarse relative flex cursor-default items-center justify-between gap-2 rounded-6 px-2.5 py-1.5 text-sm text-fg outline-none data-highlighted:bg-surface-pressed data-selected:bg-surface-selected data-selected:text-fg-strong"
              >
                <SelectItemText class="truncate">{opt.label}</SelectItemText>
                <SelectItemIndicator class="text-accent">
                  <Icon name="check" class="size-3.5" />
                </SelectItemIndicator>
              </SelectItem>
            )}
          </For>
        </SelectList>
      </SelectContent>
    </BaseSelect>
  )
}
