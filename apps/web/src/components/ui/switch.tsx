import { Switch as BaseSwitch, SwitchThumb } from "@ui-sdk/solid/switch"
import { cn } from "~/lib/utils"

export function Switch(props: {
  checked: boolean
  disabled?: boolean
  label: string
  onCheckedChange: (checked: boolean) => void
  class?: string
}) {
  return (
    <BaseSwitch
      checked={props.checked}
      disabled={props.disabled}
      aria-label={props.label}
      onCheckedChange={(checked) => props.onCheckedChange(checked)}
      class={cn(
        "relative inline-flex h-5 w-9 shrink-0 items-center rounded-rounded bg-surface-selected transition-colors duration-(--speed-feedback) ease-out-quint outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-60 data-checked:bg-accent",
        props.class,
      )}
    >
      <SwitchThumb class="size-3.5 translate-x-1 rounded-rounded bg-paper transition-transform duration-(--speed-feedback) ease-out-quint data-checked:translate-x-4.5" />
    </BaseSwitch>
  )
}
