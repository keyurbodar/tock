import { Slider as Base, SliderControl, SliderIndicator, SliderThumb, SliderTrack } from "@ui-sdk/solid/slider"

/** A slider (CDS Primitives · Inputs): a 4px muted track filling with the foreground, a 12px thumb. ui-sdk Slider owns drag and keys. */
export function Slider(props: { label: string; min: number; max: number; step?: number; value: number; onValueChange: (value: number) => void; class?: string }) {
  return (
    <Base min={props.min} max={props.max} step={props.step} value={props.value} onValueChange={(value: number | readonly number[]) => props.onValueChange(Array.isArray(value) ? (value[0] as number) : (value as number))} class={"flex h-6 min-w-0 flex-1 items-center " + (props.class ?? "")}>
      <SliderControl class="flex h-full w-full items-center">
        <SliderTrack class="relative h-1 w-full rounded-rounded bg-bgShade">
          <SliderIndicator class="absolute h-full rounded-rounded bg-labelBase" />
          <SliderThumb aria-label={props.label} class="size-3 rounded-rounded bg-labelBase shadow-border/5 outline-none focus-visible:ring-2 focus-visible:ring-focusColor" />
        </SliderTrack>
      </SliderControl>
    </Base>
  )
}
