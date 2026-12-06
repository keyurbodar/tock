import { omit, type ComponentProps } from "solid-js"
import * as T from "@ui-sdk/solid/toggle"
import { buttonClass, type ButtonSize, type ButtonVariant } from "./button"

/** A button that stays pressed, on ui-sdk Toggle, drawn as Duet's ghost Button: accent while pressed (aria-pressed). */
export const { ToggleGroup, ToggleIcon } = T

export function Toggle(props: Omit<ComponentProps<typeof T.Toggle>, "class"> & { class?: string; variant?: ButtonVariant; size?: ButtonSize }) {
  return <T.Toggle {...omit(props, "class", "variant", "size")} class={buttonClass(props.variant ?? "ghost", props.size ?? "sm", props.class)} />
}
