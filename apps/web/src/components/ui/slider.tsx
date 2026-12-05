import { Slider as Base, SliderControl, SliderIndicator, SliderThumb, SliderTrack } from "@ui-sdk/solid/slider"
import { cn } from "~/lib/utils"

/** A slider on ui-sdk Slider: high-contrast track/fill across both themes, focus ring bound to the inner range input. */
export function Slider(props: {
  label: string
  min: number
  max: number
  step?: number
  value: number
  disabled?: boolean
  onValueChange: (value: number) => void
  class?: string
}) {
  return (
    <Base
      min={props.min}
      max={props.max}
      step={props.step}
      value={props.value}
      disabled={props.disabled}
      onValueChange={(value: number | readonly number[]) => props.onValueChange(Array.isArray(value) ? (value[0] as number) : (value as number))}
      class={cn("flex h-6 w-full min-w-0 shrink-0 items-center data-disabled:opacity-64", props.class)}
    >
      <SliderControl class="flex h-full w-full cursor-pointer items-center data-disabled:cursor-not-allowed">
        <SliderTrack class="relative h-1.5 w-full rounded-rounded bg-wash-strong">
          <SliderIndicator class="absolute h-full rounded-rounded bg-fg" />
          <SliderThumb
            aria-label={props.label}
            class="size-4 rounded-rounded bg-surface-raised shadow-low outline-none ring-1 ring-fg-muted has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-focus"
          />
        </SliderTrack>
      </SliderControl>
    </Base>
  )
}
