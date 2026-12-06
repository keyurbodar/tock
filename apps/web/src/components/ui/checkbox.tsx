import { omit, type ComponentProps } from "solid-js"
import * as C from "@ui-sdk/solid/checkbox"
import { Icon } from "./icon"
import { cn } from "~/lib/utils"

/**
 * Duet's checkbox on ui-sdk Checkbox, which owns the toggle, the keyboard and the hidden native input: the checkbox
 * size and radius from its [data-size] scope, a strong hairline while empty, the primary fill and a 12px check when on.
 */
/** The unstyled ui-sdk checkbox, for composites that draw their own mark (a task's tick). */
export const CheckboxPrimitive = C.Checkbox

export function Checkbox(props: Omit<ComponentProps<typeof C.Checkbox>, "class" | "children"> & { class?: string }) {
  return (
    <C.Checkbox
      {...omit(props, "class")}
      class={cn(
        "grid size-(--cds-checkbox) shrink-0 cursor-pointer place-items-center rounded-(--cds-checkbox-radius) border border-strong outline-none focus-visible:shadow-focus data-checked:border-transparent data-checked:bg-fill-primary data-checked:text-on-primary data-disabled:pointer-events-none data-disabled:opacity-disabled",
        props.class,
      )}
    >
      <C.CheckboxIndicator class="grid place-items-center">
        <Icon class="size-3" name="check" />
      </C.CheckboxIndicator>
    </C.Checkbox>
  )
}

/** t3code:apps/web/src/components/ui/checkbox.tsx (CheckboxMark): the checkbox's look without its behaviour, for rows that own the click. */
const rootClassName =
  "relative inline-flex size-4.5 shrink-0 items-center justify-center rounded-sm bg-fill-secondary shadow-sm outline-none sm:size-4 [[data-checked]]:shadow-none"
const indicatorClassName = "inset-0 absolute flex items-center justify-center rounded-sm text-on-accent data-unchecked:hidden data-checked:bg-fill-accent"
const variantClassNames = { default: "", contrast: "bg-fill-secondary" }

export function CheckboxMark(props: { checked: boolean; variant?: keyof typeof variantClassNames }) {
  const state = () => (props.checked ? { "data-checked": "" } : { "data-unchecked": "" })
  return (
    <span aria-hidden="true" data-slot="checkbox" class={cn(rootClassName, variantClassNames[props.variant ?? "default"])} {...state()}>
      <span class={indicatorClassName} data-slot="checkbox-indicator" {...state()}>
        <svg class="size-3.5 text-current sm:size-3" fill="none" height="24" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="3" viewBox="0 0 24 24" width="24" xmlns="http://www.w3.org/2000/svg">
          <path d="M5.252 12.7 10.2 18.63 18.748 5.37" />
        </svg>
      </span>
    </span>
  )
}
