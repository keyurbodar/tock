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
        "hit-coarse relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full bg-switch-track transition-colors duration-snap ease-out outline-none focus-visible:ring-2 focus-visible:ring-fill-accent disabled:pointer-events-none disabled:opacity-64 data-checked:bg-fill-accent",
        props.class,
      )}
    >
      <SwitchThumb class="size-3.5 translate-x-1 rounded-full bg-paper transition-transform duration-snap ease-out data-checked:translate-x-4.5" />
    </BaseSwitch>
  )
}
