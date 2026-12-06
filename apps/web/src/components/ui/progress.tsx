import { omit, type ComponentProps } from "solid-js"
import * as P from "@ui-sdk/solid/progress"
import { cn } from "~/lib/utils"

/** Progress on ui-sdk Progress: a 4px neutral track with the accent fill. */
export const { ProgressLabel, ProgressValue } = P

export function Progress(props: Omit<ComponentProps<typeof P.Progress>, "class"> & { class?: string }) {
  return (
    <P.Progress {...omit(props, "class", "children")} class={cn("flex w-full flex-col gap-1", props.class)}>
      {props.children}
      <P.ProgressTrack class="relative h-1 w-full overflow-hidden rounded-full bg-neutral">
        <P.ProgressIndicator class="h-full rounded-full bg-fill-accent transition-[width] duration-base ease-out" />
      </P.ProgressTrack>
    </P.Progress>
  )
}
