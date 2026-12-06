import { cn } from "~/lib/utils"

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
