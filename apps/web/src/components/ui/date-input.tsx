import * as D from "@ui-sdk/solid/date-input"
import { cn } from "~/lib/utils"

/**
 * A date, or a date and time, typed a part at a time on ui-sdk DateInput: the parts follow the page's language, arrow
 * keys step each one, and the value is the ISO text a native date field gives (2026-11-02, or 2026-11-02T14:30 with
 * `time`). Drawn as Duet's TextInput (the field fill, the hairline ring that strengthens on hover, the focus shadow),
 * with the part being typed taking the selected fill.
 */
const field =
  "inline-flex h-control w-full min-w-0 items-center rounded bg-fill-field px-md text-base pointer-fine:text-body font-normal text-primary tabular-nums shadow-field-ring outline-none transition duration-fast [&:hover:not(:focus-within)]:shadow-field-hover focus-within:shadow-focus data-invalid:shadow-field-invalid data-disabled:pointer-events-none data-disabled:opacity-disabled"
const segments =
  "[&_[data-slot=date-input-segment]]:rounded-sm [&_[data-slot=date-input-segment]]:bg-transparent [&_[data-slot=date-input-segment]]:px-px [&_[data-slot=date-input-segment]]:outline-none [&_[data-slot=date-input-segment]]:caret-transparent [&_input]:field-sizing-content [&_input]:min-w-[2ch] [&_input]:text-center [&_[data-slot=date-input-segment]:focus]:bg-fill-ghost-selected [&_[data-slot=date-input-segment][data-empty]]:text-muted [&_[data-slot=date-input-segment][data-type=literal]]:text-muted"

export function DateInput(props: {
  /** An ISO date, or date and time with `time`; empty when nothing is entered. */
  value: string
  onValueChange: (value: string) => void
  time?: boolean
  required?: boolean
  disabled?: boolean
  class?: string
  "aria-label"?: string
  "aria-labelledby"?: string
}) {
  return (
    <D.DateInput
      value={props.value || null}
      onValueChange={(value) => props.onValueChange(value ?? "")}
      granularity={props.time ? "minute" : "day"}
      required={props.required}
      disabled={props.disabled}
      aria-label={props["aria-label"]}
      aria-labelledby={props["aria-labelledby"]}
      class={cn(field, segments, props.class)}
    />
  )
}
