import { omit, type ComponentProps } from "solid-js"
import * as P from "@ui-sdk/solid/password-input"
import { buttonClass } from "./button"
import { Icon } from "./icon"
import { cn } from "~/lib/utils"

/**
 * A password field on ui-sdk PasswordInput, drawn as Duet's TextInput (field.tsx): the field fill and its hairline ring
 * on the root, which takes the focus shadow while the input inside has focus, and a ghost toggle that shows the password.
 */
export const { PasswordInput: PasswordInputRoot, PasswordInputControl, PasswordInputToggle } = P

export function PasswordInput(props: Omit<ComponentProps<typeof P.PasswordInput>, "class" | "children"> & { class?: string; placeholder?: string; inputId?: string }) {
  return (
    <P.PasswordInput
      {...omit(props, "class", "placeholder", "inputId")}
      class={cn(
        "flex h-control w-full min-w-0 items-center rounded bg-fill-field ps-md pe-0.5 text-base font-normal text-primary shadow-field-ring transition duration-fast [&:hover:not(:focus-within)]:shadow-field-hover has-focus-visible:shadow-focus data-invalid:shadow-field-invalid data-disabled:pointer-events-none data-disabled:opacity-disabled pointer-fine:text-body",
        props.class,
      )}
    >
      <P.PasswordInputControl id={props.inputId} placeholder={props.placeholder} class="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted" />
      <P.PasswordInputToggle aria-label="Show password" class={buttonClass("ghost-muted", "icon-xs")}>
        <Icon name="eye" />
      </P.PasswordInputToggle>
    </P.PasswordInput>
  )
}
