import { createContext, Show, useContext, type ComponentProps } from "solid-js"
import type { JSX } from "@solidjs/web"
import * as R from "@ui-sdk/solid/radio"
import * as T from "@ui-sdk/solid/toggle"

/**
 * Options to pick one of, or several of, behind one shape. One is ui-sdk RadioGroup: a single tab stop, arrow keys
 * move and select, and each option is a radio. Several is ui-sdk ToggleGroup: each option is a pressed-or-not button.
 * The parts are unstyled; the caller draws the option (a card, a chip, a row) and reads whether it is chosen from the
 * value it holds.
 */
const Multiple = createContext<() => boolean>(() => false)

export function ChoiceGroup(props: {
  multiple?: boolean
  /** The chosen values: at most one unless `multiple`. */
  value: readonly string[]
  onValueChange: (value: string[]) => void
  disabled?: boolean
  class?: string
  "aria-label"?: string
  "aria-labelledby"?: string
  children: JSX.Element
}) {
  return (
    <Multiple value={() => props.multiple === true}>
      <Show
        when={props.multiple}
        fallback={
          <R.RadioGroup
            value={props.value[0] ?? null}
            onValueChange={(value) => props.onValueChange(value === null ? [] : [value])}
            disabled={props.disabled}
            class={props.class}
            aria-label={props["aria-label"]}
            aria-labelledby={props["aria-labelledby"]}
          >
            {props.children}
          </R.RadioGroup>
        }
      >
        <T.ToggleGroup
          multiple
          value={[...props.value]}
          onValueChange={(value) => props.onValueChange(value)}
          disabled={props.disabled}
          class={props.class}
          aria-label={props["aria-label"]}
          aria-labelledby={props["aria-labelledby"]}
        >
          {props.children}
        </T.ToggleGroup>
      </Show>
    </Multiple>
  )
}

/** One option of a ChoiceGroup: a radio in a pick-one group, a toggle in a pick-several one. */
export function Choice(props: { value: string; disabled?: boolean; class?: string; children: JSX.Element }) {
  const multiple = useContext(Multiple)
  return (
    <Show
      when={multiple()}
      fallback={
        <R.Radio value={props.value} disabled={props.disabled} class={props.class}>
          {props.children}
        </R.Radio>
      }
    >
      <T.Toggle value={props.value} disabled={props.disabled} class={props.class}>
        {props.children}
      </T.Toggle>
    </Show>
  )
}

/** A button that is pressed or not (ui-sdk Toggle, aria-pressed): a step ticked off, a filter switched on. Unstyled. */
export function Toggle(props: ComponentProps<typeof T.Toggle>) {
  return <T.Toggle {...props} />
}
