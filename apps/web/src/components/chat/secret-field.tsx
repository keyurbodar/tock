import { PasswordInputRoot as PasswordInput, PasswordInputControl, PasswordInputToggle } from "~/components/ui/password-input"
import { buttonClass } from "~/components/ui/button"
import { Icon } from "~/components/ui/icon"

/**
 * The secret request's field: ui-sdk PasswordInput on the input ground, its toggle keeping the caret where it was, and
 * every password manager told to stay away (the value goes to the vault, never to a login).
 */
export function SecretField(props: {
  ref: (el: HTMLInputElement) => void
  id: string
  label: string
  placeholder: string
  value: string
  disabled: boolean
  invalid: boolean
  describedBy: string
  onValueChange: (value: string) => void
}) {
  return (
    <PasswordInput
      value={props.value}
      onValueChange={(next: string) => props.onValueChange(next)}
      disabled={props.disabled}
      autoComplete="off"
      class="flex h-7 min-w-0 flex-1 items-center rounded-md bg-line-strong ps-2.5 pe-1 focus-within:ring-1 focus-within:ring-strong"
    >
      <PasswordInputControl
        ref={props.ref}
        id={props.id}
        autocorrect="off"
        autocapitalize="off"
        spellcheck={false}
        data-1p-ignore=""
        data-lpignore="true"
        data-bwignore=""
        class="w-full min-w-0 bg-transparent font-mono text-base pointer-fine:text-body text-primary outline-none placeholder:text-secondary"
        placeholder={props.placeholder}
        aria-invalid={props.invalid ? "true" : undefined}
        aria-describedby={props.describedBy}
      />
      <PasswordInputToggle class={buttonClass("ghost", "icon-xs", "shrink-0")} aria-label={"Show " + props.label}>
        <Icon name="eye" />
      </PasswordInputToggle>
    </PasswordInput>
  )
}
