import { omit, type ComponentProps } from "solid-js"
import * as S from "@ui-sdk/solid/segmented-control"
import { cn } from "~/lib/utils"

/**
 * Duet's segmented control at the sm size, on ui-sdk SegmentedControl (a radio group drawn as buttons): a control-height
 * neutral track with a hairline of padding, and items in body text at the control weight; the checked one takes the
 * secondary fill and the card ring.
 */
export function SegmentedControl<T extends string = string>(props: Omit<ComponentProps<typeof S.SegmentedControl<T>>, "class"> & { class?: string }) {
  return <S.SegmentedControl<T> data-size="sm" {...(omit(props, "class") as ComponentProps<typeof S.SegmentedControl<T>>)} class={cn("inline-flex h-control items-stretch rounded bg-neutral p-px", props.class)} />
}

export function SegmentedControlItem(props: Omit<ComponentProps<typeof S.SegmentedControlItem>, "class"> & { class?: string }) {
  return (
    <S.SegmentedControlItem
      {...omit(props, "class")}
      class={cn(
        "relative inline-flex h-full cursor-pointer items-center rounded-[calc(var(--cds-radius)-2px)] px-2.5 text-body font-control text-secondary outline-none hover:text-primary focus-visible:shadow-focus data-checked:bg-fill-secondary data-checked:text-primary data-checked:shadow-card-ring data-disabled:pointer-events-none data-disabled:opacity-disabled",
        props.class,
      )}
    />
  )
}
